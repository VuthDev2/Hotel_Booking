import crypto from 'node:crypto'
import { ensurePgSeeded, queryAll, queryOne, withPgTransaction, type DbClient } from './pg'
import { checkIdempotencyKey, saveIdempotencyKey } from './idempotency'
import { calculateServerQuote } from './pricing'
import { getOrgPayableAccountId, postBalancedJournal, type JournalLineInput } from './ledger'

const DEFAULT_HOLD_TTL_SECONDS = 15 * 60

export function getWebhookSecret(provider: string): string {
  return process.env[`WEBHOOK_SECRET_${provider.toUpperCase()}`] || `staywise-webhook-secret-${provider}`
}

export function signWebhookPayload(provider: string, rawBody: string): string {
  return crypto.createHmac('sha256', getWebhookSecret(provider)).update(rawBody).digest('hex')
}

export function verifyWebhookSignature(provider: string, rawBody: string, signature?: string | null): boolean {
  if (!signature) return false
  const expected = signWebhookPayload(provider, rawBody)
  const a = Buffer.from(signature, 'hex')
  const b = Buffer.from(expected, 'hex')
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

async function recordAudit(
  db: DbClient,
  params: {
    actorUserId?: string | null
    orgId?: string | null
    action: string
    targetType: string
    targetId: string
    metadata?: Record<string, unknown>
    requestId?: string
  }
): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs (id, actor_user_id, org_id, action, target_type, target_id, metadata_json, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      `aud_${crypto.randomUUID()}`,
      params.actorUserId ?? null,
      params.orgId ?? null,
      params.action,
      params.targetType,
      params.targetId,
      JSON.stringify(params.metadata ?? {}),
      params.requestId ?? `req_${crypto.randomUUID().slice(0, 8)}`,
    ]
  )
}

async function queueBotNotification(
  db: DbClient,
  params: { userId: string; bookingId: string; eventType: string; messageText: string }
): Promise<void> {
  const user = await queryOne<{ telegram_user_id: number | null }>(
    db,
    'SELECT telegram_user_id FROM users WHERE id = $1',
    [params.userId]
  )

  await db.query(
    `INSERT INTO bot_notifications (id, telegram_user_id, booking_id, event_type, message_text, status)
     VALUES ($1, $2, $3, $4, $5, 'SENT')`,
    [`msg_${crypto.randomUUID()}`, user?.telegram_user_id ?? null, params.bookingId, params.eventType, params.messageText]
  )
}

async function checkVelocityAndFlag(db: DbClient, userId: string, bookingId: string): Promise<void> {
  const row = await queryOne<{ cnt: string }>(
    db,
    `SELECT COUNT(*) AS cnt FROM bookings
     WHERE user_id = $1 AND created_at >= NOW() - INTERVAL '10 minutes'`,
    [userId]
  )
  const cnt = Number(row?.cnt || 0)
  if (cnt >= 5) {
    await db.query(
      `INSERT INTO fraud_signals (id, user_id, booking_id, signal_type, severity, status, details)
       VALUES ($1, $2, $3, 'HIGH_HOLD_VELOCITY', 'MEDIUM', 'OPEN', $4)`,
      [`frd_${crypto.randomUUID()}`, userId, bookingId, `User created ${cnt} holds in the last 10 minutes`]
    )
  }
}

export async function createAtomicHold(params: {
  userId: string
  roomTypeId: string
  ratePlanId?: string
  checkIn: string
  checkOut: string
  guests: number
  roomsCount?: number
  promoCode?: string | null
  attributionSource?: string | null
  displayCurrency?: string
  idempotencyKey: string
  ttlSeconds?: number
  now?: Date
}): Promise<{ status: number; body: Record<string, unknown> }> {
  await ensurePgSeeded()

  const roomsCount = params.roomsCount ?? 1
  const now = params.now ?? new Date()
  const ttlSeconds = params.ttlSeconds ?? DEFAULT_HOLD_TTL_SECONDS
  const route = 'POST /v1/holds'

  return withPgTransaction(async (tx) => {
    const idem = await checkIdempotencyKey(tx, {
      key: params.idempotencyKey,
      route,
      actorId: params.userId,
      payload: {
        roomTypeId: params.roomTypeId,
        ratePlanId: params.ratePlanId ?? null,
        checkIn: params.checkIn,
        checkOut: params.checkOut,
        guests: params.guests,
        roomsCount,
        promoCode: params.promoCode ?? null,
      },
    })

    if (idem.hit) {
      if (idem.conflict) {
        return { status: 409, body: { error: 'Idempotency-Key reused with conflicting payload' } }
      }
      return { status: idem.statusCode!, body: idem.responseBody as Record<string, unknown> }
    }

    const room = await queryOne<{
      id: string
      hotel_id: string
      max_occupancy: number
      org_id: string
      hotel_name: string
      resolved_rate_plan_id: string | null
    }>(
      tx,
      `SELECT rt.id, rt.hotel_id, rt.max_occupancy, h.org_id, h.name AS hotel_name,
              COALESCE($1::text, (SELECT id FROM rate_plans WHERE room_type_id = rt.id AND is_default = TRUE LIMIT 1)) AS resolved_rate_plan_id
       FROM room_types rt
       JOIN hotels h ON h.id = rt.hotel_id
       WHERE rt.id = $2 AND h.status = 'LIVE'`,
      [params.ratePlanId ?? null, params.roomTypeId]
    )

    if (!room || !room.resolved_rate_plan_id) {
      return { status: 404, body: { error: 'Room type or rate plan not found' } }
    }

    if (params.guests > room.max_occupancy * roomsCount) {
      return {
        status: 400,
        body: { error: `Occupancy exceeds room limit (${room.max_occupancy * roomsCount} max)` },
      }
    }

    // Locks (room_type_id, stay_date) rows in deterministic order with FOR UPDATE
    const quoteRes = await calculateServerQuote(tx, {
      roomTypeId: params.roomTypeId,
      ratePlanId: room.resolved_rate_plan_id,
      checkIn: params.checkIn,
      checkOut: params.checkOut,
      roomsCount,
      promoCode: params.promoCode,
      displayCurrency: params.displayCurrency,
      lockForUpdate: true,
    })

    if (!quoteRes.ok) {
      return { status: 409, body: { error: quoteRes.reason } }
    }

    const { quote } = quoteRes

    for (const dateStr of quote.nightDates) {
      const upd = await tx.query(
        `UPDATE room_inventory_days
         SET available_units = available_units - $1, version = version + 1
         WHERE room_type_id = $2 AND stay_date = $3::date AND available_units >= $1 AND is_blackout = FALSE`,
        [roomsCount, params.roomTypeId, dateStr]
      )
      if (upd.rowCount !== 1) {
        throw new Error(`Inventory contention on ${dateStr}`)
      }
    }

    const bookingId = `bkg_${crypto.randomUUID().slice(0, 12)}`
    const referenceCode = `TH-${Math.floor(10000 + Math.random() * 89999)}`
    const serverNowIso = now.toISOString()
    const holdExpiresIso = new Date(now.getTime() + ttlSeconds * 1000).toISOString()

    await tx.query(
      `INSERT INTO bookings (
        id, reference_code, user_id, org_id, hotel_id, room_type_id, rate_plan_id,
        check_in, check_out, nights, guests, rooms_count, status, currency,
        subtotal_cents, discount_cents, tax_cents, vat_cents, accommodation_tax_cents, fee_cents, total_cents,
        promo_code, attribution_source, hold_expires_at, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, $10, $11, $12, 'HELD', $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23::timestamptz, $24::timestamptz, $24::timestamptz)`,
      [
        bookingId,
        referenceCode,
        params.userId,
        room.org_id,
        room.hotel_id,
        params.roomTypeId,
        room.resolved_rate_plan_id,
        params.checkIn,
        params.checkOut,
        quote.nights,
        params.guests,
        roomsCount,
        quote.currency,
        quote.subtotalCents,
        quote.discountCents,
        quote.taxCents,
        quote.vatCents,
        quote.accommodationTaxCents,
        quote.feeCents,
        quote.totalCents,
        params.promoCode ?? null,
        params.attributionSource ?? null,
        holdExpiresIso,
        serverNowIso,
      ]
    )

    await checkVelocityAndFlag(tx, params.userId, bookingId)
    await recordAudit(tx, {
      actorUserId: params.userId,
      orgId: room.org_id,
      action: 'BOOKING_HELD',
      targetType: 'booking',
      targetId: bookingId,
      metadata: { referenceCode, nights: quote.nights, totalCents: quote.totalCents },
    })

    const responseBody = {
      booking: {
        id: bookingId,
        reference_code: referenceCode,
        status: 'HELD',
        hotel_id: room.hotel_id,
        hotel_name: room.hotel_name,
        room_type_id: params.roomTypeId,
        check_in: params.checkIn,
        check_out: params.checkOut,
        nights: quote.nights,
        guests: params.guests,
        rooms_count: roomsCount,
        quote,
        hold_expires_at: holdExpiresIso,
        server_now: serverNowIso,
      },
    }

    await saveIdempotencyKey(tx, {
      key: params.idempotencyKey,
      route,
      actorId: params.userId,
      payload: {
        roomTypeId: params.roomTypeId,
        ratePlanId: params.ratePlanId ?? null,
        checkIn: params.checkIn,
        checkOut: params.checkOut,
        guests: params.guests,
        roomsCount,
        promoCode: params.promoCode ?? null,
      },
      statusCode: 201,
      responseBody,
    })

    return { status: 201, body: responseBody }
  })
}

export async function expireStaleHolds(now: Date = new Date()): Promise<{
  expiredCount: number
  expiredBookingIds: string[]
}> {
  await ensurePgSeeded()
  const nowIso = now.toISOString()

  return withPgTransaction(async (tx) => {
    const stale = await queryAll<{
      id: string
      org_id: string
      room_type_id: string
      check_in: string
      check_out: string
      rooms_count: number
    }>(
      tx,
      `SELECT id, org_id, room_type_id, TO_CHAR(check_in, 'YYYY-MM-DD') AS check_in,
              TO_CHAR(check_out, 'YYYY-MM-DD') AS check_out, rooms_count
       FROM bookings
       WHERE status = 'HELD' AND hold_expires_at IS NOT NULL AND hold_expires_at <= $1::timestamptz
       FOR UPDATE`,
      [nowIso]
    )

    const expiredIds: string[] = []
    for (const b of stale) {
      const upd = await tx.query(
        `UPDATE bookings SET status = 'EXPIRED', updated_at = $1::timestamptz WHERE id = $2 AND status = 'HELD'`,
        [nowIso, b.id]
      )
      if (upd.rowCount === 1) {
        await tx.query(
          `UPDATE room_inventory_days
           SET available_units = available_units + $1, version = version + 1
           WHERE room_type_id = $2 AND stay_date >= $3::date AND stay_date < $4::date`,
          [b.rooms_count, b.room_type_id, b.check_in, b.check_out]
        )
        await recordAudit(tx, {
          actorUserId: 'system_expiry_worker',
          orgId: b.org_id,
          action: 'BOOKING_HOLD_EXPIRED',
          targetType: 'booking',
          targetId: b.id,
          metadata: { restoredUnits: b.rooms_count, checkIn: b.check_in, checkOut: b.check_out },
        })
        expiredIds.push(b.id)
      }
    }

    return { expiredCount: expiredIds.length, expiredBookingIds: expiredIds }
  })
}

export async function createPaymentIntent(params: {
  bookingId: string
  userId: string
  provider: 'telegram_payments' | 'stripe' | 'bakong_khqr' | 'local_rails'
  idempotencyKey: string
  now?: Date
}): Promise<{ status: number; body: Record<string, unknown> }> {
  await ensurePgSeeded()
  const now = params.now ?? new Date()
  const route = `POST /v1/bookings/${params.bookingId}/payment-intent`

  await expireStaleHolds(now)

  return withPgTransaction(async (tx) => {
    const idem = await checkIdempotencyKey(tx, {
      key: params.idempotencyKey,
      route,
      actorId: params.userId,
      payload: { bookingId: params.bookingId, provider: params.provider },
    })
    if (idem.hit) {
      if (idem.conflict) return { status: 409, body: { error: 'Idempotency-Key conflict' } }
      return { status: idem.statusCode!, body: idem.responseBody as Record<string, unknown> }
    }

    const booking = await queryOne<{
      id: string
      status: string
      total_cents: number
      currency: string
    }>(tx, 'SELECT id, status, total_cents, currency FROM bookings WHERE id = $1 AND user_id = $2', [
      params.bookingId,
      params.userId,
    ])

    if (!booking) return { status: 404, body: { error: 'Booking not found' } }
    if (booking.status === 'EXPIRED') {
      return { status: 409, body: { error: 'Hold has expired; please create a new hold' } }
    }
    if (booking.status !== 'HELD') {
      return { status: 409, body: { error: `Cannot start payment in status ${booking.status}` } }
    }

    const intentId = `pi_${crypto.randomUUID().slice(0, 12)}`
    const providerIntentId = `${params.provider}_${crypto.randomUUID().slice(0, 14)}`
    const clientSecret = `cs_${crypto.randomBytes(12).toString('hex')}`
    const dbProvider = params.provider === 'bakong_khqr' ? 'local_rails' : params.provider
    const amountUsd = (booking.total_cents / 100).toFixed(2)
    const khqrPayload =
      params.provider === 'bakong_khqr'
        ? `00020101021229300012bakong@staywise0109KHQR530384054${String(amountUsd.length).padStart(2, '0')}${amountUsd}5802KH5914STAYWISE HOTEL6010PHNOM PENH6304A1B2`
        : null

    await tx.query(
      `INSERT INTO payment_intents (id, booking_id, provider, provider_intent_id, amount_cents, currency, status, client_secret)
       VALUES ($1, $2, $3, $4, $5, $6, 'REQUIRES_PAYMENT', $7)`,
      [intentId, booking.id, dbProvider, providerIntentId, booking.total_cents, booking.currency, clientSecret]
    )

    const responseBody = {
      payment_intent: {
        id: intentId,
        booking_id: booking.id,
        provider: params.provider,
        provider_intent_id: providerIntentId,
        amount_cents: booking.total_cents,
        currency: booking.currency,
        status: 'REQUIRES_PAYMENT',
        client_secret: clientSecret,
        khqr_payload: khqrPayload,
      },
    }

    await saveIdempotencyKey(tx, {
      key: params.idempotencyKey,
      route,
      actorId: params.userId,
      payload: { bookingId: params.bookingId, provider: params.provider },
      statusCode: 201,
      responseBody,
    })

    return { status: 201, body: responseBody }
  })
}

export async function processPaymentWebhook(params: {
  provider: string
  eventId: string
  eventType: 'payment.succeeded' | 'payment.failed' | 'refund.succeeded'
  providerIntentId: string
  rawBody: string
  signature: string | null
}): Promise<{ status: number; body: Record<string, unknown> }> {
  await ensurePgSeeded()

  if (!verifyWebhookSignature(params.provider, params.rawBody, params.signature)) {
    return { status: 401, body: { error: 'Invalid webhook signature' } }
  }

  return withPgTransaction(async (tx) => {
    const existingEvent = await queryOne<{ id: string }>(
      tx,
      'SELECT id FROM webhook_events WHERE provider = $1 AND event_id = $2',
      [params.provider, params.eventId]
    )
    if (existingEvent) {
      return { status: 200, body: { ok: true, deduplicated: true, event_id: params.eventId } }
    }

    const payloadHash = crypto.createHash('sha256').update(params.rawBody).digest('hex')
    await tx.query(
      `INSERT INTO webhook_events (id, provider, event_id, payload_hash, signature_valid, status)
       VALUES ($1, $2, $3, $4, TRUE, 'PROCESSED')`,
      [`wh_${crypto.randomUUID()}`, params.provider, params.eventId, payloadHash]
    )

    const pi = await queryOne<{ id: string; booking_id: string; status: string }>(
      tx,
      'SELECT id, booking_id, status FROM payment_intents WHERE provider_intent_id = $1 FOR UPDATE',
      [params.providerIntentId]
    )
    if (!pi) return { status: 404, body: { error: 'PaymentIntent not found' } }

    const booking = await queryOne<{
      id: string
      reference_code: string
      user_id: string
      org_id: string
      hotel_id: string
      room_type_id: string
      check_in: string
      check_out: string
      rooms_count: number
      status: string
      currency: string
      subtotal_cents: number
      discount_cents: number
      tax_cents: number
      vat_cents: number
      accommodation_tax_cents: number
      fee_cents: number
      total_cents: number
    }>(
      tx,
      `SELECT id, reference_code, user_id, org_id, hotel_id, room_type_id,
              TO_CHAR(check_in, 'YYYY-MM-DD') AS check_in,
              TO_CHAR(check_out, 'YYYY-MM-DD') AS check_out,
              rooms_count, status, currency, subtotal_cents, discount_cents,
              tax_cents, vat_cents, accommodation_tax_cents, fee_cents, total_cents
       FROM bookings WHERE id = $1 FOR UPDATE`,
      [pi.booking_id]
    )
    if (!booking) return { status: 404, body: { error: 'Booking not found' } }

    if (params.eventType === 'payment.failed') {
      await tx.query(`UPDATE payment_intents SET status = 'FAILED', updated_at = NOW() WHERE id = $1`, [pi.id])
      await queueBotNotification(tx, {
        userId: booking.user_id,
        bookingId: booking.id,
        eventType: 'PAYMENT_FAILED',
        messageText: `Payment failed for booking ${booking.reference_code}. Please retry before hold expiry.`,
      })
      return { status: 200, body: { ok: true, booking_status: booking.status } }
    }

    if (params.eventType === 'payment.succeeded') {
      if (pi.status === 'SUCCEEDED' && booking.status === 'CONFIRMED') {
        return { status: 200, body: { ok: true, deduplicated: true, booking_status: 'CONFIRMED' } }
      }

      await tx.query(`UPDATE payment_intents SET status = 'SUCCEEDED', updated_at = NOW() WHERE id = $1`, [pi.id])

      const payableAcct = await getOrgPayableAccountId(tx, booking.org_id, booking.currency)
      const hotelNet = booking.subtotal_cents - booking.discount_cents

      if (booking.status === 'EXPIRED') {
        const expectedNights = Math.round(
          (Date.parse(booking.check_out) - Date.parse(booking.check_in)) / 86_400_000
        )
        const avail = await queryOne<{ cnt: string }>(
          tx,
          `SELECT COUNT(*) AS cnt FROM room_inventory_days
           WHERE room_type_id = $1 AND stay_date >= $2::date AND stay_date < $3::date
             AND available_units >= $4 AND is_blackout = FALSE`,
          [booking.room_type_id, booking.check_in, booking.check_out, booking.rooms_count]
        )

        if (Number(avail?.cnt || 0) !== expectedNights) {
          await tx.query(
            `UPDATE bookings SET status = 'REFUND_PENDING', refunded_cents = $1, updated_at = NOW() WHERE id = $2`,
            [booking.total_cents, booking.id]
          )
          await postBalancedJournal(tx, `jrn_late_refund_${booking.id}`, [
            {
              accountId: 'acct_platform_cash',
              bookingId: booking.id,
              direction: 'DEBIT',
              amountCents: booking.total_cents,
              currency: booking.currency,
              description: `Late payment received after expiry · ${booking.reference_code}`,
            },
            {
              accountId: 'acct_platform_refund',
              bookingId: booking.id,
              direction: 'CREDIT',
              amountCents: booking.total_cents,
              currency: booking.currency,
              description: `Pending refund due to sold-out re-hold · ${booking.reference_code}`,
            },
          ])
          await recordAudit(tx, {
            actorUserId: 'system_webhook',
            orgId: booking.org_id,
            action: 'LATE_PAYMENT_REFUND_PENDING',
            targetType: 'booking',
            targetId: booking.id,
            metadata: { referenceCode: booking.reference_code },
          })
          return { status: 200, body: { ok: true, booking_status: 'REFUND_PENDING' } }
        }

        await tx.query(
          `UPDATE room_inventory_days
           SET available_units = available_units - $1, version = version + 1
           WHERE room_type_id = $2 AND stay_date >= $3::date AND stay_date < $4::date`,
          [booking.rooms_count, booking.room_type_id, booking.check_in, booking.check_out]
        )
      }

      const voucherQr = `STAYWISE:${booking.reference_code}:${booking.hotel_id}:CONFIRMED`
      await tx.query(
        `UPDATE bookings SET status = 'CONFIRMED', voucher_qr_payload = $1, updated_at = NOW() WHERE id = $2`,
        [voucherQr, booking.id]
      )

      const journalLines: JournalLineInput[] = [
        {
          accountId: 'acct_platform_cash',
          bookingId: booking.id,
          direction: 'DEBIT',
          amountCents: booking.total_cents,
          currency: booking.currency,
          description: `Guest settlement · ${booking.reference_code}`,
        },
        {
          accountId: payableAcct,
          bookingId: booking.id,
          direction: 'CREDIT',
          amountCents: hotelNet,
          currency: booking.currency,
          description: `Hotel net payable · ${booking.reference_code}`,
        },
      ]

      if (booking.accommodation_tax_cents > 0) {
        journalLines.push({
          accountId: 'acct_platform_vat',
          bookingId: booking.id,
          direction: 'CREDIT',
          amountCents: booking.vat_cents,
          currency: booking.currency,
          description: `Cambodia VAT (10%) · ${booking.reference_code}`,
        })
        journalLines.push({
          accountId: 'acct_platform_accom_tax',
          bookingId: booking.id,
          direction: 'CREDIT',
          amountCents: booking.accommodation_tax_cents,
          currency: booking.currency,
          description: `Cambodia Accom Tax (2%) · ${booking.reference_code}`,
        })
      } else if (booking.tax_cents > 0) {
        journalLines.push({
          accountId: 'acct_platform_tax',
          bookingId: booking.id,
          direction: 'CREDIT',
          amountCents: booking.tax_cents,
          currency: booking.currency,
          description: `Occupancy tax · ${booking.reference_code}`,
        })
      }

      if (booking.fee_cents > 0) {
        journalLines.push({
          accountId: 'acct_platform_rev',
          bookingId: booking.id,
          direction: 'CREDIT',
          amountCents: booking.fee_cents,
          currency: booking.currency,
          description: `Platform service fee · ${booking.reference_code}`,
        })
      }

      await postBalancedJournal(tx, `jrn_pay_${booking.id}`, journalLines)
      await recordAudit(tx, {
        actorUserId: booking.user_id,
        orgId: booking.org_id,
        action: 'BOOKING_CONFIRMED',
        targetType: 'booking',
        targetId: booking.id,
        metadata: { referenceCode: booking.reference_code, totalCents: booking.total_cents },
      })
      await queueBotNotification(tx, {
        userId: booking.user_id,
        bookingId: booking.id,
        eventType: 'BOOKING_CONFIRMED',
        messageText: `Booking ${booking.reference_code} is confirmed! Your digital voucher & QR pass are ready.`,
      })

      return { status: 200, body: { ok: true, booking_status: 'CONFIRMED', voucher_qr_payload: voucherQr } }
    }

    return { status: 200, body: { ok: true } }
  })
}

export async function cancelBooking(params: {
  bookingId: string
  userId: string
  idempotencyKey: string
  now?: Date
}): Promise<{ status: number; body: Record<string, unknown> }> {
  await ensurePgSeeded()
  const now = params.now ?? new Date()
  const route = `POST /v1/bookings/${params.bookingId}/cancel`

  return withPgTransaction(async (tx) => {
    const idem = await checkIdempotencyKey(tx, {
      key: params.idempotencyKey,
      route,
      actorId: params.userId,
      payload: { bookingId: params.bookingId },
    })
    if (idem.hit) {
      if (idem.conflict) return { status: 409, body: { error: 'Idempotency-Key conflict' } }
      return { status: idem.statusCode!, body: idem.responseBody as Record<string, unknown> }
    }

    const booking = await queryOne<{
      id: string
      reference_code: string
      org_id: string
      room_type_id: string
      check_in: string
      check_out: string
      rooms_count: number
      status: string
      currency: string
      subtotal_cents: number
      discount_cents: number
      tax_cents: number
      fee_cents: number
      total_cents: number
      cancellation_cutoff_hours: number
      cancellation_policy: string
    }>(
      tx,
      `SELECT b.id, b.reference_code, b.org_id, b.room_type_id,
              TO_CHAR(b.check_in, 'YYYY-MM-DD') AS check_in,
              TO_CHAR(b.check_out, 'YYYY-MM-DD') AS check_out,
              b.rooms_count, b.status, b.currency, b.subtotal_cents, b.discount_cents,
              b.tax_cents, b.fee_cents, b.total_cents, h.cancellation_cutoff_hours, h.cancellation_policy
       FROM bookings b
       JOIN hotels h ON h.id = b.hotel_id
       WHERE b.id = $1 AND b.user_id = $2
       FOR UPDATE OF b`,
      [params.bookingId, params.userId]
    )

    if (!booking) return { status: 404, body: { error: 'Booking not found' } }
    if (!['HELD', 'CONFIRMED'].includes(booking.status)) {
      return { status: 409, body: { error: `Cannot cancel booking in status ${booking.status}` } }
    }

    await tx.query(
      `UPDATE room_inventory_days
       SET available_units = available_units + $1, version = version + 1
       WHERE room_type_id = $2 AND stay_date >= $3::date AND stay_date < $4::date`,
      [booking.rooms_count, booking.room_type_id, booking.check_in, booking.check_out]
    )

    let penaltyCents = 0
    let refundCents = 0

    if (booking.status === 'CONFIRMED') {
      const checkInMs = Date.parse(`${booking.check_in}T15:00:00Z`)
      const hoursUntilCheckIn = (checkInMs - now.getTime()) / 3_600_000
      if (booking.cancellation_policy === 'NON_REFUNDABLE') {
        penaltyCents = booking.total_cents
      } else if (hoursUntilCheckIn < booking.cancellation_cutoff_hours) {
        penaltyCents = Math.round(booking.total_cents * 0.5)
      }
      refundCents = Math.max(0, booking.total_cents - penaltyCents)

      if (refundCents > 0) {
        const payableAcct = await getOrgPayableAccountId(tx, booking.org_id, booking.currency)
        const hotelShare = Math.min(refundCents, booking.subtotal_cents - booking.discount_cents)
        const remaining = refundCents - hotelShare
        const taxShare = Math.min(remaining, booking.tax_cents)
        const feeShare = remaining - taxShare

        const lines: JournalLineInput[] = [
          {
            accountId: 'acct_platform_cash',
            bookingId: booking.id,
            direction: 'CREDIT',
            amountCents: refundCents,
            currency: booking.currency,
            description: `Cancellation refund · ${booking.reference_code}`,
          },
        ]
        if (hotelShare > 0) {
          lines.push({
            accountId: payableAcct,
            bookingId: booking.id,
            direction: 'DEBIT',
            amountCents: hotelShare,
            currency: booking.currency,
            description: `Reversal hotel payable · ${booking.reference_code}`,
          })
        }
        if (taxShare > 0) {
          lines.push({
            accountId: 'acct_platform_tax',
            bookingId: booking.id,
            direction: 'DEBIT',
            amountCents: taxShare,
            currency: booking.currency,
            description: `Reversal tax · ${booking.reference_code}`,
          })
        }
        if (feeShare > 0) {
          lines.push({
            accountId: 'acct_platform_rev',
            bookingId: booking.id,
            direction: 'DEBIT',
            amountCents: feeShare,
            currency: booking.currency,
            description: `Reversal fee · ${booking.reference_code}`,
          })
        }
        await postBalancedJournal(tx, `jrn_cancel_${booking.id}`, lines)
      }
    }

    await tx.query(
      `UPDATE bookings
       SET status = 'CANCELLED', cancellation_penalty_cents = $1, refunded_cents = $2, updated_at = NOW()
       WHERE id = $3`,
      [penaltyCents, refundCents, booking.id]
    )

    await recordAudit(tx, {
      actorUserId: params.userId,
      orgId: booking.org_id,
      action: 'BOOKING_CANCELLED',
      targetType: 'booking',
      targetId: booking.id,
      metadata: { penaltyCents, refundCents },
    })

    const responseBody = {
      booking_id: booking.id,
      reference_code: booking.reference_code,
      status: 'CANCELLED',
      penalty_cents: penaltyCents,
      refunded_cents: refundCents,
    }

    await saveIdempotencyKey(tx, {
      key: params.idempotencyKey,
      route,
      actorId: params.userId,
      payload: { bookingId: params.bookingId },
      statusCode: 200,
      responseBody,
    })

    return { status: 200, body: responseBody }
  })
}

export async function modifyBookingDates(params: {
  bookingId: string
  userId: string
  newCheckIn: string
  newCheckOut: string
  idempotencyKey: string
}): Promise<{ status: number; body: Record<string, unknown> }> {
  await ensurePgSeeded()
  const route = `POST /v1/bookings/${params.bookingId}/modify`

  return withPgTransaction(async (tx) => {
    const idem = await checkIdempotencyKey(tx, {
      key: params.idempotencyKey,
      route,
      actorId: params.userId,
      payload: { newCheckIn: params.newCheckIn, newCheckOut: params.newCheckOut },
    })
    if (idem.hit) {
      if (idem.conflict) return { status: 409, body: { error: 'Idempotency-Key conflict' } }
      return { status: idem.statusCode!, body: idem.responseBody as Record<string, unknown> }
    }

    const booking = await queryOne<{
      id: string
      org_id: string
      room_type_id: string
      rate_plan_id: string
      check_in: string
      check_out: string
      rooms_count: number
      status: string
      promo_code: string | null
    }>(
      tx,
      `SELECT id, org_id, room_type_id, rate_plan_id,
              TO_CHAR(check_in, 'YYYY-MM-DD') AS check_in,
              TO_CHAR(check_out, 'YYYY-MM-DD') AS check_out,
              rooms_count, status, promo_code
       FROM bookings WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [params.bookingId, params.userId]
    )

    if (!booking) return { status: 404, body: { error: 'Booking not found' } }
    if (booking.status !== 'CONFIRMED') {
      return { status: 409, body: { error: 'Only CONFIRMED bookings can be modified' } }
    }

    await tx.query(
      `UPDATE room_inventory_days
       SET available_units = available_units + $1, version = version + 1
       WHERE room_type_id = $2 AND stay_date >= $3::date AND stay_date < $4::date`,
      [booking.rooms_count, booking.room_type_id, booking.check_in, booking.check_out]
    )

    const quoteRes = await calculateServerQuote(tx, {
      roomTypeId: booking.room_type_id,
      ratePlanId: booking.rate_plan_id,
      checkIn: params.newCheckIn,
      checkOut: params.newCheckOut,
      roomsCount: booking.rooms_count,
      promoCode: booking.promo_code,
      lockForUpdate: true,
    })

    if (!quoteRes.ok) throw new Error(quoteRes.reason)

    for (const d of quoteRes.quote.nightDates) {
      const r = await tx.query(
        `UPDATE room_inventory_days
         SET available_units = available_units - $1, version = version + 1
         WHERE room_type_id = $2 AND stay_date = $3::date AND available_units >= $1 AND is_blackout = FALSE`,
        [booking.rooms_count, booking.room_type_id, d]
      )
      if (r.rowCount !== 1) throw new Error(`Unavailable on ${d}`)
    }

    await tx.query(
      `UPDATE bookings
       SET check_in = $1::date, check_out = $2::date, nights = $3, subtotal_cents = $4, discount_cents = $5,
           tax_cents = $6, vat_cents = $7, accommodation_tax_cents = $8, fee_cents = $9, total_cents = $10, updated_at = NOW()
       WHERE id = $11`,
      [
        params.newCheckIn,
        params.newCheckOut,
        quoteRes.quote.nights,
        quoteRes.quote.subtotalCents,
        quoteRes.quote.discountCents,
        quoteRes.quote.taxCents,
        quoteRes.quote.vatCents,
        quoteRes.quote.accommodationTaxCents,
        quoteRes.quote.feeCents,
        quoteRes.quote.totalCents,
        booking.id,
      ]
    )

    await recordAudit(tx, {
      actorUserId: params.userId,
      orgId: booking.org_id,
      action: 'BOOKING_MODIFIED',
      targetType: 'booking',
      targetId: booking.id,
      metadata: { oldCheckIn: booking.check_in, oldCheckOut: booking.check_out, newCheckIn: params.newCheckIn, newCheckOut: params.newCheckOut },
    })

    const responseBody = {
      booking_id: booking.id,
      status: 'CONFIRMED',
      check_in: params.newCheckIn,
      check_out: params.newCheckOut,
      quote: quoteRes.quote,
    }

    await saveIdempotencyKey(tx, {
      key: params.idempotencyKey,
      route,
      actorId: params.userId,
      payload: { newCheckIn: params.newCheckIn, newCheckOut: params.newCheckOut },
      statusCode: 200,
      responseBody,
    })

    return { status: 200, body: responseBody }
  })
}
