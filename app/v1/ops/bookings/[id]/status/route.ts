import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryOne, withPgTransaction } from '@/lib/engine/pg'

const ALLOWED_OPS_TRANSITIONS: Record<string, string[]> = {
  CONFIRMED: ['CHECKED_IN', 'NO_SHOW'],
  CHECKED_IN: ['COMPLETED'],
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params
  const pool = getPgPool()
  await ensurePgSeeded()

  const booking = await queryOne<{ id: string; org_id: string; status: string; reference_code: string; user_id: string }>(
    pool,
    'SELECT id, org_id, status, reference_code, user_id FROM bookings WHERE id = $1 OR reference_code = $1',
    [id]
  )

  if (!booking) {
    return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
  }

  const auth = requireAuth(req.headers, ['HOTEL_OPERATOR', 'PLATFORM_ADMIN'], booking.org_id)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  try {
    const body = (await req.json()) as {
      status?: string
      fpcs_status?: 'PENDING' | 'REGISTERED' | 'CHECKED_OUT'
      room_number?: string
      housekeeping_status?: 'CLEAN' | 'INSPECTED' | 'DIRTY'
      nationality?: string
      passport_last4?: string
    }
    const nextStatus = body.status
    if (nextStatus) {
      const allowed = ALLOWED_OPS_TRANSITIONS[booking.status] || []
      if (!allowed.includes(nextStatus)) {
        return NextResponse.json(
          { error: `Invalid transition from ${booking.status} to ${nextStatus}` },
          { status: 409 }
        )
      }
    }

    await withPgTransaction(async (tx) => {
      if (nextStatus) {
        await tx.query('UPDATE bookings SET status = $1, updated_at = NOW() WHERE id = $2', [nextStatus, booking.id])
      }
      if (body.fpcs_status) {
        await tx.query('UPDATE bookings SET fpcs_status = $1, updated_at = NOW() WHERE id = $2', [
          body.fpcs_status,
          booking.id,
        ])
      }
      if (body.room_number !== undefined) {
        await tx.query('UPDATE bookings SET room_number = $1, updated_at = NOW() WHERE id = $2', [
          body.room_number,
          booking.id,
        ])
      }
      if (body.housekeeping_status) {
        await tx.query('UPDATE bookings SET housekeeping_status = $1, updated_at = NOW() WHERE id = $2', [
          body.housekeeping_status,
          booking.id,
        ])
      }
      if (body.nationality || body.passport_last4) {
        await tx.query(
          'UPDATE users SET nationality = COALESCE($1, nationality), passport_last4 = COALESCE($2, passport_last4) WHERE id = $3',
          [body.nationality ?? null, body.passport_last4 ?? null, booking.user_id]
        )
      }
      await tx.query(
        `INSERT INTO audit_logs (id, actor_user_id, org_id, action, target_type, target_id, metadata_json, request_id)
         VALUES ($1, $2, $3, $4, 'booking', $5, $6, $7)`,
        [
          `aud_${crypto.randomUUID()}`,
          auth.claims.sub,
          booking.org_id,
          nextStatus ? `OPS_STATUS_${nextStatus}` : 'OPS_METADATA_UPDATED',
          booking.id,
          JSON.stringify({
            from: booking.status,
            to: nextStatus ?? booking.status,
            fpcs_status: body.fpcs_status,
            room_number: body.room_number,
            housekeeping_status: body.housekeeping_status,
            referenceCode: booking.reference_code,
          }),
          `req_${crypto.randomUUID().slice(0, 8)}`,
        ]
      )
    })

    return NextResponse.json({
      ok: true,
      booking_id: booking.id,
      reference_code: booking.reference_code,
      status: nextStatus ?? booking.status,
    })
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }
}
