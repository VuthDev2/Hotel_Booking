import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryOne } from '@/lib/engine/pg'

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = requireAuth(req.headers)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const { id } = await context.params
  const pool = getPgPool()
  await ensurePgSeeded()

  const booking = await queryOne<{ id: string; user_id: string; org_id: string; [k: string]: unknown }>(
    pool,
    `SELECT b.*, TO_CHAR(b.check_in, 'YYYY-MM-DD') AS check_in, TO_CHAR(b.check_out, 'YYYY-MM-DD') AS check_out,
            h.name AS hotel_name, h.city, h.country, h.timezone, h.cancellation_policy,
            rt.name AS room_name, u.full_name AS guest_name
     FROM bookings b
     JOIN hotels h ON h.id = b.hotel_id
     JOIN room_types rt ON rt.id = b.room_type_id
     JOIN users u ON u.id = b.user_id
     WHERE b.id = $1 OR b.reference_code = $1`,
    [id]
  )

  if (!booking) {
    return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
  }

  if (auth.claims.role === 'GUEST' && booking.user_id !== auth.claims.sub) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  if (auth.claims.role === 'HOTEL_OPERATOR' && booking.org_id !== auth.claims.orgId) {
    return NextResponse.json({ error: 'Forbidden: cross-org access denied' }, { status: 403 })
  }

  return NextResponse.json({
    server_now: new Date().toISOString(),
    booking,
  })
}
