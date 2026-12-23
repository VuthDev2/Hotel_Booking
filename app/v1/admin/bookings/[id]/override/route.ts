import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryOne, withPgTransaction } from '@/lib/engine/pg'

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = requireAuth(req.headers, ['PLATFORM_ADMIN'])
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const { id } = await context.params
  const pool = getPgPool()
  await ensurePgSeeded()

  try {
    const body = (await req.json()) as { reason?: string }
    const booking = await queryOne<{
      id: string
      org_id: string
      room_type_id: string
      check_in: string
      check_out: string
      rooms_count: number
      status: string
    }>(
      pool,
      `SELECT id, org_id, room_type_id,
              TO_CHAR(check_in, 'YYYY-MM-DD') AS check_in,
              TO_CHAR(check_out, 'YYYY-MM-DD') AS check_out,
              rooms_count, status
       FROM bookings WHERE id = $1`,
      [id]
    )

    if (!booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
    }

    await withPgTransaction(async (tx) => {
      if (['HELD', 'CONFIRMED'].includes(booking.status)) {
        await tx.query(
          `UPDATE room_inventory_days
           SET available_units = available_units + $1, version = version + 1
           WHERE room_type_id = $2 AND stay_date >= $3::date AND stay_date < $4::date`,
          [booking.rooms_count, booking.room_type_id, booking.check_in, booking.check_out]
        )
      }

      await tx.query(`UPDATE bookings SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1`, [booking.id])

      await tx.query(
        `INSERT INTO audit_logs (id, actor_user_id, org_id, action, target_type, target_id, metadata_json, request_id)
         VALUES ($1, $2, $3, 'ADMIN_FORCE_CANCEL', 'booking', $4, $5, $6)`,
        [
          `aud_${crypto.randomUUID()}`,
          auth.claims.sub,
          booking.org_id,
          booking.id,
          JSON.stringify({ previousStatus: booking.status, reason: body.reason || 'Incident override' }),
          `req_${crypto.randomUUID().slice(0, 8)}`,
        ]
      )
    })

    return NextResponse.json({ ok: true, booking_id: booking.id, status: 'CANCELLED' })
  } catch {
    return NextResponse.json({ error: 'Override failed' }, { status: 400 })
  }
}
