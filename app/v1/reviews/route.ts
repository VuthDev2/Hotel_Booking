import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryAll, queryOne, withPgTransaction } from '@/lib/engine/pg'

export async function GET(req: NextRequest) {
  const auth = requireAuth(req.headers, ['HOTEL_OPERATOR', 'FINANCE_SUPPORT', 'PLATFORM_ADMIN'])
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const pool = getPgPool()
  await ensurePgSeeded()

  const whereOrg = auth.claims.role === 'HOTEL_OPERATOR' && auth.claims.orgId ? 'WHERE h.org_id = $1' : ''
  const args = auth.claims.role === 'HOTEL_OPERATOR' && auth.claims.orgId ? [auth.claims.orgId] : []

  const reviews = await queryAll(
    pool,
    `SELECT r.id, r.booking_id, r.rating, r.comment, r.reply, r.moderated_status, r.created_at,
            h.name AS hotel_name, b.reference_code, u.full_name AS guest_name, u.avatar_initials AS guest_initials
     FROM reviews r
     JOIN hotels h ON h.id = r.hotel_id
     JOIN bookings b ON b.id = r.booking_id
     JOIN users u ON u.id = r.user_id
     ${whereOrg}
     ORDER BY r.created_at DESC`,
    args
  )

  return NextResponse.json({ reviews })
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req.headers)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const pool = getPgPool()
  await ensurePgSeeded()

  try {
    const body = (await req.json()) as {
      booking_id: string
      rating: number
      comment: string
    }

    if (!body.booking_id || !body.comment || body.rating < 1 || body.rating > 5) {
      return NextResponse.json({ error: 'Invalid review payload' }, { status: 400 })
    }

    const booking = await queryOne<{ id: string; user_id: string; hotel_id: string; status: string }>(
      pool,
      'SELECT id, user_id, hotel_id, status FROM bookings WHERE id = $1 OR reference_code = $1',
      [body.booking_id]
    )

    if (!booking || booking.user_id !== auth.claims.sub) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
    }

    if (booking.status !== 'COMPLETED') {
      return NextResponse.json(
        { error: 'Reviews are restricted to COMPLETED stays' },
        { status: 409 }
      )
    }

    const reviewId = `rev_${crypto.randomUUID().slice(0, 12)}`
    await withPgTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO reviews (id, booking_id, hotel_id, user_id, rating, comment, moderated_status)
         VALUES ($1, $2, $3, $4, $5, $6, 'PUBLISHED')`,
        [reviewId, booking.id, booking.hotel_id, auth.claims.sub, Math.round(body.rating), body.comment.trim()]
      )
    })

    return NextResponse.json({ ok: true, review_id: reviewId }, { status: 201 })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to submit review' },
      { status: 409 }
    )
  }
}
