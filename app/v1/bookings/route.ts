import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryAll } from '@/lib/engine/pg'
import { expireStaleHolds } from '@/lib/engine/bookings'

export async function GET(req: NextRequest) {
  const auth = requireAuth(req.headers)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const pool = getPgPool()
  await ensurePgSeeded()
  await expireStaleHolds(new Date())

  const { role, sub, orgId } = auth.claims
  let rows: Record<string, unknown>[] = []

  const selectCols = `
    b.id, b.reference_code, b.user_id, b.org_id, b.hotel_id, b.room_type_id,
    TO_CHAR(b.check_in, 'YYYY-MM-DD') AS check_in,
    TO_CHAR(b.check_out, 'YYYY-MM-DD') AS check_out,
    b.nights, b.guests, b.rooms_count, b.status, b.currency,
    b.subtotal_cents, b.discount_cents, b.tax_cents, b.vat_cents, b.accommodation_tax_cents,
    b.fee_cents, b.total_cents, b.hold_expires_at, b.voucher_qr_payload,
    b.fpcs_status, b.room_number, b.housekeeping_status, b.refunded_cents,
    h.name AS hotel_name, h.slug AS hotel_slug, h.city, h.country, h.timezone,
    rt.name AS room_name, u.full_name AS guest_name, u.avatar_initials AS guest_initials,
    EXISTS(SELECT 1 FROM reviews r WHERE r.booking_id = b.id) AS has_review
  `

  if (role === 'GUEST') {
    rows = await queryAll(
      pool,
      `SELECT ${selectCols}
       FROM bookings b
       JOIN hotels h ON h.id = b.hotel_id
       JOIN room_types rt ON rt.id = b.room_type_id
       JOIN users u ON u.id = b.user_id
       WHERE b.user_id = $1
       ORDER BY b.created_at DESC`,
      [sub]
    )
  } else if (role === 'HOTEL_OPERATOR' && orgId) {
    rows = await queryAll(
      pool,
      `SELECT ${selectCols}
       FROM bookings b
       JOIN hotels h ON h.id = b.hotel_id
       JOIN room_types rt ON rt.id = b.room_type_id
       JOIN users u ON u.id = b.user_id
       WHERE b.org_id = $1
       ORDER BY b.created_at DESC`,
      [orgId]
    )
  } else {
    rows = await queryAll(
      pool,
      `SELECT ${selectCols}
       FROM bookings b
       JOIN hotels h ON h.id = b.hotel_id
       JOIN room_types rt ON rt.id = b.room_type_id
       JOIN users u ON u.id = b.user_id
       ORDER BY b.created_at DESC`
    )
  }

  return NextResponse.json({
    server_now: new Date().toISOString(),
    bookings: rows,
  })
}
