import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryAll } from '@/lib/engine/pg'

export async function GET(req: NextRequest) {
  const auth = requireAuth(req.headers, ['HOTEL_OPERATOR', 'PLATFORM_ADMIN'])
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const pool = getPgPool()
  await ensurePgSeeded()

  const whereOrg = auth.claims.role === 'HOTEL_OPERATOR' && auth.claims.orgId ? 'AND b.org_id = $1' : ''
  const args = auth.claims.role === 'HOTEL_OPERATOR' && auth.claims.orgId ? [auth.claims.orgId] : []

  const bookings = await queryAll<Record<string, unknown>>(
    pool,
    `SELECT b.id, b.reference_code, b.status,
            TO_CHAR(b.check_in, 'YYYY-MM-DD') AS check_in,
            TO_CHAR(b.check_out, 'YYYY-MM-DD') AS check_out,
            b.nights, b.guests, b.total_cents, b.currency, b.fpcs_status, b.room_number, b.housekeeping_status,
            h.name AS hotel_name, h.city, h.country, rt.name AS room_name,
            u.full_name AS guest_name, u.avatar_initials AS guest_initials, u.telegram_username,
            COALESCE((SELECT SUM(fc.amount_cents) FROM folio_charges fc WHERE fc.booking_id = b.id), 0) AS incidentals_cents
     FROM bookings b
     JOIN hotels h ON h.id = b.hotel_id
     JOIN room_types rt ON rt.id = b.room_type_id
     JOIN users u ON u.id = b.user_id
     WHERE b.status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED') ${whereOrg}
     ORDER BY b.check_in ASC`,
    args
  )

  const normalized = bookings.map((b) => ({
    ...b,
    total_cents: Number(b.total_cents),
    incidentals_cents: Number(b.incidentals_cents),
  }))

  const arrivals = normalized.filter((b: Record<string, unknown>) => b.status === 'CONFIRMED')
  const inHouse = normalized.filter((b: Record<string, unknown>) => b.status === 'CHECKED_IN')
  const departures = normalized.filter((b: Record<string, unknown>) => b.status === 'COMPLETED')
  const fpcsPending = normalized.filter(
    (b: Record<string, unknown>) => b.fpcs_status === 'PENDING' && b.status !== 'COMPLETED'
  )

  return NextResponse.json({
    summary: {
      arrivals_count: arrivals.length,
      in_house_count: inHouse.length,
      departures_count: departures.length,
      fpcs_pending_count: fpcsPending.length,
    },
    bookings: normalized,
  })
}
