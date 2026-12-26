import { NextRequest, NextResponse } from 'next/server'
import { ensurePgSeeded, getPgPool, queryAll, queryOne } from '@/lib/engine/pg'
import { calculateServerQuote } from '@/lib/engine/pricing'

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params
  const sp = req.nextUrl.searchParams
  const checkIn = sp.get('check_in') || '2026-12-24'
  const checkOut = sp.get('check_out') || '2026-12-28'
  const rooms = Math.max(1, Number(sp.get('rooms') || '1'))
  const currency = (sp.get('currency') || 'USD').toUpperCase()
  const promoCode = sp.get('promo_code') || null

  const pool = getPgPool()
  await ensurePgSeeded()

  const hotel = await queryOne<{
    id: string
    org_id: string
    slug: string
    name: string
    city: string
    country: string
    timezone: string
    currency: string
    rating: string | number
    review_count: number
    amenities_json: string
    cancellation_cutoff_hours: number
    cancellation_policy: string
    description: string
    image_key: string
  }>(pool, `SELECT * FROM hotels WHERE slug = $1 AND status = 'LIVE'`, [slug])

  if (!hotel) {
    return NextResponse.json({ error: 'Hotel not found' }, { status: 404 })
  }

  const roomTypes = await queryAll<{
    id: string
    name: string
    max_occupancy: number
    total_units: number
    base_rate_cents: number
    meal_plan: string
    amenities_json: string
  }>(pool, 'SELECT * FROM room_types WHERE hotel_id = $1', [hotel.id])

  const roomsWithQuotes = []
  for (const rt of roomTypes) {
    const ratePlans = await queryAll<{ id: string; name: string; meal_plan: string; cancellation_policy: string }>(
      pool,
      'SELECT id, name, meal_plan, cancellation_policy FROM rate_plans WHERE room_type_id = $1',
      [rt.id]
    )

    const defaultPlan = ratePlans[0]
    const quoteRes = defaultPlan
      ? await calculateServerQuote(pool, {
          roomTypeId: rt.id,
          ratePlanId: defaultPlan.id,
          checkIn,
          checkOut,
          roomsCount: rooms,
          promoCode,
          displayCurrency: currency,
        })
      : null

    roomsWithQuotes.push({
      id: rt.id,
      name: rt.name,
      max_occupancy: rt.max_occupancy,
      total_units: rt.total_units,
      base_rate_cents: rt.base_rate_cents,
      meal_plan: rt.meal_plan,
      amenities: JSON.parse(rt.amenities_json || '[]'),
      rate_plans: ratePlans,
      bookable: Boolean(quoteRes?.ok),
      available_units: quoteRes?.ok ? Math.min(...quoteRes.inventoryRows.map((r) => r.availableUnits)) : 0,
      unavailable_reason: quoteRes && !quoteRes.ok ? quoteRes.reason : null,
      quote: quoteRes?.ok ? quoteRes.quote : null,
    })
  }

  const reviews = await queryAll(
    pool,
    `SELECT r.id, r.rating, r.comment, r.reply, r.created_at, u.full_name, u.avatar_initials
     FROM reviews r
     JOIN users u ON u.id = r.user_id
     WHERE r.hotel_id = $1 AND r.moderated_status = 'PUBLISHED'
     ORDER BY r.created_at DESC
     LIMIT 10`,
    [hotel.id]
  )

  return NextResponse.json({
    hotel: {
      ...hotel,
      rating: Number(hotel.rating),
      amenities: JSON.parse(hotel.amenities_json || '[]'),
    },
    rooms: roomsWithQuotes,
    reviews,
  })
}
