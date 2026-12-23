import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryAll, queryOne, withPgTransaction } from '@/lib/engine/pg'
import { getOrgPayableAccountId, postBalancedJournal } from '@/lib/engine/ledger'

export async function GET(req: NextRequest) {
  const auth = requireAuth(req.headers, ['HOTEL_OPERATOR', 'FINANCE_SUPPORT', 'PLATFORM_ADMIN'])
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const bookingId = req.nextUrl.searchParams.get('booking_id')
  if (!bookingId) {
    return NextResponse.json({ error: 'booking_id is required' }, { status: 400 })
  }

  const pool = getPgPool()
  await ensurePgSeeded()

  const charges = await queryAll(
    pool,
    'SELECT * FROM folio_charges WHERE booking_id = $1 ORDER BY created_at DESC',
    [bookingId]
  )

  return NextResponse.json({ charges })
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req.headers, ['HOTEL_OPERATOR', 'PLATFORM_ADMIN'])
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const pool = getPgPool()
  await ensurePgSeeded()

  try {
    const body = (await req.json()) as {
      booking_id: string
      category: string
      description: string
      amount_usd: number
    }

    if (!body.booking_id || !body.description?.trim() || !body.amount_usd || body.amount_usd <= 0) {
      return NextResponse.json({ error: 'booking_id, description, and positive amount_usd required' }, { status: 400 })
    }

    const booking = await queryOne<{ id: string; org_id: string; reference_code: string; currency: string; status: string }>(
      pool,
      'SELECT id, org_id, reference_code, currency, status FROM bookings WHERE id = $1',
      [body.booking_id]
    )

    if (!booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
    }
    if (auth.claims.role === 'HOTEL_OPERATOR' && booking.org_id !== auth.claims.orgId) {
      return NextResponse.json({ error: 'Forbidden: cross-organization access denied' }, { status: 403 })
    }

    const amountCents = Math.round(body.amount_usd * 100)
    const chargeId = `fc_${crypto.randomUUID().slice(0, 10)}`

    await withPgTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO folio_charges (id, booking_id, org_id, category, description, amount_cents, currency, posted_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          chargeId,
          booking.id,
          booking.org_id,
          body.category || 'INCIDENTAL',
          body.description.trim(),
          amountCents,
          booking.currency,
          auth.claims.sub,
        ]
      )

      const payableAcct = await getOrgPayableAccountId(tx, booking.org_id, booking.currency)
      await postBalancedJournal(tx, `jrn_folio_${chargeId}`, [
        {
          accountId: 'acct_platform_cash',
          bookingId: booking.id,
          direction: 'DEBIT',
          amountCents,
          currency: booking.currency,
          description: `Folio charge (${body.description.trim()}) · ${booking.reference_code}`,
        },
        {
          accountId: payableAcct,
          bookingId: booking.id,
          direction: 'CREDIT',
          amountCents,
          currency: booking.currency,
          description: `Hotel incidental revenue · ${booking.reference_code}`,
        },
      ])

      await tx.query(
        `INSERT INTO audit_logs (id, actor_user_id, org_id, action, target_type, target_id, metadata_json, request_id)
         VALUES ($1, $2, $3, 'FOLIO_CHARGE_POSTED', 'booking', $4, $5, $6)`,
        [
          `aud_${crypto.randomUUID()}`,
          auth.claims.sub,
          booking.org_id,
          booking.id,
          JSON.stringify({ chargeId, category: body.category, amountCents }),
          `req_${crypto.randomUUID().slice(0, 8)}`,
        ]
      )
    })

    return NextResponse.json({ ok: true, charge_id: chargeId, amount_cents: amountCents }, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Unable to post folio charge' }, { status: 400 })
  }
}
