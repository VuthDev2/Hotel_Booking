import assert from 'node:assert/strict'
import { ensurePgSeeded, getPgPool, resetPgPoolForTests } from '../lib/engine/pg'
import {
  issueSessionToken,
  parseStartAppParam,
  requireAuth,
  signTelegramInitData,
  verifyTelegramInitData,
} from '../lib/engine/auth'
import {
  createAtomicHold,
  createPaymentIntent,
  expireStaleHolds,
  processPaymentWebhook,
  signWebhookPayload,
} from '../lib/engine/bookings'
import { verifyLedgerAndReconcile } from '../lib/engine/ledger'

async function runReleaseGates() {
  const testUrl = process.env.TEST_DATABASE_URL || 'postgresql://macos@127.0.0.1:5432/staywise_test'
  await resetPgPoolForTests(testUrl)
  const pool = getPgPool()

  // Clean test tables for deterministic run
  await pool.query(`
    TRUNCATE TABLE
      folio_charges, bot_notifications, fraud_signals, audit_logs, reviews,
      payout_batches, ledger_entries, ledger_accounts, webhook_events,
      payment_intents, idempotency_keys, bookings, room_inventory_days,
      rate_plans, room_types, hotels, org_memberships, users, organizations
    CASCADE
  `)
  await ensurePgSeeded()

  console.log('1. Testing Gate: Auth (initData HMAC-SHA256, expiry, deep links, cross-org 403)...')
  const nowSec = Math.floor(Date.now() / 1000)
  const validInitData = signTelegramInitData({
    user: { id: 999888, first_name: 'Elena', username: 'elena_tg' },
    auth_date: nowSec,
    start_param: 'hotel_angkor-pavilion-siem-reap',
  })
  const v1 = verifyTelegramInitData(validInitData, undefined, nowSec)
  assert.equal(v1.valid, true)
  assert.equal(parseStartAppParam(v1.startParam)?.value, 'angkor-pavilion-siem-reap')

  const forged = validInitData.replace('Elena', 'Mallory')
  assert.equal(verifyTelegramInitData(forged, undefined, nowSec).valid, false)

  const expiredInitData = signTelegramInitData({
    user: { id: 999888, first_name: 'Elena' },
    auth_date: nowSec - 600,
  })
  assert.equal(verifyTelegramInitData(expiredInitData, undefined, nowSec).valid, false)

  const { token: nordicOpToken } = issueSessionToken({
    sub: 'usr_op_freja',
    role: 'HOTEL_OPERATOR',
    orgId: 'org_nordic',
    mfaVerified: true,
  })
  const crossOrgHeaders = new Headers({ Authorization: `Bearer ${nordicOpToken}` })
  const crossOrgCheck = requireAuth(crossOrgHeaders, ['HOTEL_OPERATOR'], 'org_mori')
  assert.equal(crossOrgCheck.ok, false)
  if (!crossOrgCheck.ok) assert.equal(crossOrgCheck.status, 403)

  console.log('2. Testing Gate: Concurrency (20 parallel PG FOR UPDATE holds for last room -> 1x 201, 19x 409)...')
  await pool.query(
    `UPDATE room_inventory_days SET available_units = 1
     WHERE room_type_id = 'rm_angkor_pool_villa' AND stay_date IN ('2026-12-26', '2026-12-27')`
  )

  const holdResults = await Promise.all(
    Array.from({ length: 20 }, (_, idx) =>
      createAtomicHold({
        userId: 'usr_guest_avery',
        roomTypeId: 'rm_angkor_pool_villa',
        checkIn: '2026-12-26',
        checkOut: '2026-12-28',
        guests: 2,
        idempotencyKey: `conc_hold_${idx}`,
      })
    )
  )
  const createdCount = holdResults.filter((r) => r.status === 201).length
  const conflictCount = holdResults.filter((r) => r.status === 409).length
  assert.equal(createdCount, 1, 'Exactly 1 hold must succeed')
  assert.equal(conflictCount, 19, 'Exactly 19 holds must fail with 409')

  const remainingRes = await pool.query<{ available_units: number }>(
    `SELECT available_units FROM room_inventory_days
     WHERE room_type_id = 'rm_angkor_pool_villa' AND stay_date = '2026-12-26'`
  )
  assert.equal(remainingRes.rows[0]?.available_units, 0, 'Zero oversells')

  console.log('3. Testing Gate: Expiry (Expired holds restore available_units & block stale checkout)...')
  const winningHold = holdResults.find((r) => r.status === 201)!.body.booking as { id: string }
  const futureTime = new Date(Date.now() + 20 * 60 * 1000)
  const expRes = await expireStaleHolds(futureTime)
  assert.equal(expRes.expiredCount, 1)
  assert.equal(expRes.expiredBookingIds[0], winningHold.id)

  const restoredRes = await pool.query<{ available_units: number }>(
    `SELECT available_units FROM room_inventory_days
     WHERE room_type_id = 'rm_angkor_pool_villa' AND stay_date = '2026-12-26'`
  )
  assert.equal(restoredRes.rows[0]?.available_units, 1, 'Inventory restored on expiry')

  const stalePi = await createPaymentIntent({
    bookingId: winningHold.id,
    userId: 'usr_guest_avery',
    provider: 'stripe',
    idempotencyKey: 'stale_pi_1',
    now: futureTime,
  })
  assert.equal(stalePi.status, 409, 'Stale checkout blocked after expiry')

  console.log('4. Testing Gate: Idempotency & Webhook Deduplication...')
  const freshHold = await createAtomicHold({
    userId: 'usr_guest_avery',
    roomTypeId: 'rm_angkor_pool_villa',
    checkIn: '2026-12-26',
    checkOut: '2026-12-28',
    guests: 2,
    idempotencyKey: 'idem_fresh_1',
  })
  assert.equal(freshHold.status, 201)

  const replayHold = await createAtomicHold({
    userId: 'usr_guest_avery',
    roomTypeId: 'rm_angkor_pool_villa',
    checkIn: '2026-12-26',
    checkOut: '2026-12-28',
    guests: 2,
    idempotencyKey: 'idem_fresh_1',
  })
  assert.equal(replayHold.status, 201)
  assert.equal(
    (replayHold.body.booking as { id: string }).id,
    (freshHold.body.booking as { id: string }).id
  )

  const conflictHold = await createAtomicHold({
    userId: 'usr_guest_avery',
    roomTypeId: 'rm_angkor_pool_villa',
    checkIn: '2026-12-26',
    checkOut: '2026-12-29',
    guests: 2,
    idempotencyKey: 'idem_fresh_1',
  })
  assert.equal(conflictHold.status, 409)

  const freshBookingId = (freshHold.body.booking as { id: string }).id
  const pi = await createPaymentIntent({
    bookingId: freshBookingId,
    userId: 'usr_guest_avery',
    provider: 'telegram_payments',
    idempotencyKey: 'pi_fresh_1',
  })
  assert.equal(pi.status, 201)
  const providerIntentId = (pi.body.payment_intent as { provider_intent_id: string }).provider_intent_id
  const rawWh = JSON.stringify({
    event_id: 'evt_dedup_1',
    event_type: 'payment.succeeded',
    provider_intent_id: providerIntentId,
  })
  const sig = signWebhookPayload('telegram_payments', rawWh)

  const wh1 = await processPaymentWebhook({
    provider: 'telegram_payments',
    eventId: 'evt_dedup_1',
    eventType: 'payment.succeeded',
    providerIntentId,
    rawBody: rawWh,
    signature: sig,
  })
  assert.equal(wh1.status, 200)
  assert.equal(wh1.body.booking_status, 'CONFIRMED')

  const wh2 = await processPaymentWebhook({
    provider: 'telegram_payments',
    eventId: 'evt_dedup_1',
    eventType: 'payment.succeeded',
    providerIntentId,
    rawBody: rawWh,
    signature: sig,
  })
  assert.equal(wh2.status, 200)
  assert.equal(wh2.body.deduplicated, true)

  console.log('5. Testing Gate: Ledger (sum(DEBIT) == sum(CREDIT) & PSP reconciliation)...')
  const ledgerCheck = await verifyLedgerAndReconcile(pool)
  assert.equal(ledgerCheck.balanced, true, 'All journals must balance')
  assert.equal(ledgerCheck.unbalancedJournals.length, 0)
  assert.equal(ledgerCheck.pspReconciled, true, 'Cash clearing must equal PSP succeeded total')

  console.log('ALL 5 SRS-THB-2.0-GA POSTGRESQL RELEASE GATES PASSED!')
  await pool.end()
}

runReleaseGates().catch((err) => {
  console.error('Release gate failure:', err)
  process.exit(1)
})
