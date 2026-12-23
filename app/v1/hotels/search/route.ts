import { NextRequest, NextResponse } from 'next/server'
import { ensurePgSeeded, getPgPool, queryAll, queryOne } from '@/lib/engine/pg'
import { calculateServerQuote, enumerateStayNights } from '@/lib/engine/pricing'

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const destination = (sp.get('destination') || '').trim().toLowerCase()
  const checkIn = sp.get('check_in') || '2026-12-24'
  const checkOut = sp.get('check_out') || '2026-12-28'
  const guests = Math.max(1, Number(sp.get('guests') || '2'))
  const rooms = Math.max(1, Number(sp.get('rooms') || '1'))
  const currency = (sp.get('currency') || 'USD').toUpperCase()
  const minRating = Number(sp.get('min_rating') || '0')
  const maxPrice = sp.get('max_price') ? Number(sp.get('max_price')) : null
  const amenity = (sp.get('amenity') || '').trim().toLowerCase()
  const cancellationPolicy = sp.get('cancellation_policy') || ''
  const mealPlan = sp.get('meal_plan') || ''
  const promoCode = sp.get('promo_code') || null
  const sort = sp.get('sort') || 'recommended'

  try {
    enumerateStayNights(checkIn, checkOut)
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Invalid dates' },
      { status: 400 }
    )
  }

  const pool = getPgPool()
  await ensurePgSeeded()

  const hotels = await queryAll<{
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
  }>(pool, `SELECT * FROM hotels WHERE status = 'LIVE'`)

  const results: Record<string, unknown>[] = []

  for (const hotel of hotels) {
    if (destination && !`${hotel.city} ${hotel.country} ${hotel.name}`.toLowerCase().includes(destination)) {
      continue
    }
    const ratingNum = Number(hotel.rating)
    if (ratingNum < minRating) continue
    if (cancellationPolicy && hotel.cancellation_policy !== cancellationPolicy) continue

    const amenities: string[] = JSON.parse(hotel.amenities_json || '[]')
    if (amenity && !amenities.some((a) => a.toLowerCase().includes(amenity))) continue

    const roomTypes = await queryAll<{
      id: string
      name: string
      max_occupancy: number
      base_rate_cents: number
      meal_plan: string
    }>(pool, 'SELECT * FROM room_types WHERE hotel_id = $1 AND max_occupancy * $2 >= $3', [
      hotel.id,
      rooms,
      guests,
    ])

    let bestRoom: Record<string, unknown> | null = null
    let lowestNightlyCents = Infinity

    for (const rt of roomTypes) {
      if (mealPlan && rt.meal_plan !== mealPlan) continue
      const rp = await queryOne<{ id: string }>(
        pool,
        'SELECT id FROM rate_plans WHERE room_type_id = $1 AND is_default = TRUE LIMIT 1',
        [rt.id]
      )
      if (!rp) continue

      const quoteRes = await calculateServerQuote(pool, {
        roomTypeId: rt.id,
        ratePlanId: rp.id,
        checkIn,
        checkOut,
        roomsCount: rooms,
        promoCode,
        displayCurrency: currency,
      })
      if (!quoteRes.ok) continue

      const avgNightlyCents = Math.round(quoteRes.quote.subtotalCents / quoteRes.quote.nights)
      if (maxPrice !== null && avgNightlyCents / 100 > maxPrice) continue

      const minAvail = Math.min(...quoteRes.inventoryRows.map((r) => r.availableUnits))

      if (avgNightlyCents < lowestNightlyCents) {
        lowestNightlyCents = avgNightlyCents
        bestRoom = {
          room_type_id: rt.id,
          rate_plan_id: rp.id,
          name: rt.name,
          meal_plan: rt.meal_plan,
          available_units: minAvail,
          nightly_cents: avgNightlyCents,
          quote: quoteRes.quote,
        }
      }
    }

    if (bestRoom) {
      results.push({
        id: hotel.id,
        slug: hotel.slug,
        name: hotel.name,
        city: hotel.city,
        country: hotel.country,
        timezone: hotel.timezone,
        rating: ratingNum,
        review_count: hotel.review_count,
        amenities,
        cancellation_policy: hotel.cancellation_policy,
        cancellation_cutoff_hours: hotel.cancellation_cutoff_hours,
        description: hotel.description,
        image_key: hotel.image_key,
        starting_nightly_cents: lowestNightlyCents,
        best_room: bestRoom,
      })
    }
  }

  if (sort === 'price_asc') {
    results.sort((a, b) => Number(a.starting_nightly_cents) - Number(b.starting_nightly_cents))
  } else if (sort === 'price_desc') {
    results.sort((a, b) => Number(b.starting_nightly_cents) - Number(a.starting_nightly_cents))
  } else if (sort === 'rating') {
    results.sort((a, b) => Number(b.rating) - Number(a.rating))
  }

  return NextResponse.json({
    check_in: checkIn,
    check_out: checkOut,
    guests,
    rooms,
    currency,
    count: results.length,
    hotels: results,
  })
}
