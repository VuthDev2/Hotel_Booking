import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryAll, withPgTransaction } from '@/lib/engine/pg'

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

export async function GET(req: NextRequest) {
  const auth = requireAuth(req.headers, ['HOTEL_OPERATOR', 'PLATFORM_ADMIN', 'FINANCE_SUPPORT'])
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const pool = getPgPool()
  await ensurePgSeeded()

  const whereOrg = auth.claims.role === 'HOTEL_OPERATOR' && auth.claims.orgId ? 'WHERE h.org_id = $1' : ''
  const args = auth.claims.role === 'HOTEL_OPERATOR' && auth.claims.orgId ? [auth.claims.orgId] : []

  const hotels = await queryAll<Record<string, unknown>>(
    pool,
    `SELECT h.*,
            (SELECT COALESCE(SUM(rt.total_units), 0) FROM room_types rt WHERE rt.hotel_id = h.id) AS total_rooms,
            (SELECT COALESCE(SUM(b.total_cents), 0) FROM bookings b WHERE b.hotel_id = h.id AND b.status IN ('CONFIRMED','CHECKED_IN','COMPLETED')) AS gross_cents,
            (SELECT COUNT(*) FROM bookings b WHERE b.hotel_id = h.id AND b.status IN ('CONFIRMED','CHECKED_IN')) AS active_bookings
     FROM hotels h
     ${whereOrg}
     ORDER BY h.created_at DESC`,
    args
  )

  const withRooms = []
  for (const h of hotels) {
    const rooms = await queryAll(
      pool,
      'SELECT id, name, max_occupancy, total_units, base_rate_cents, meal_plan FROM room_types WHERE hotel_id = $1',
      [String(h.id)]
    )
    withRooms.push({
      ...h,
      rating: Number(h.rating),
      total_rooms: Number(h.total_rooms),
      gross_cents: Number(h.gross_cents),
      active_bookings: Number(h.active_bookings),
      amenities: JSON.parse(String(h.amenities_json || '[]')),
      room_types: rooms,
    })
  }

  return NextResponse.json({ properties: withRooms })
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req.headers, ['HOTEL_OPERATOR', 'PLATFORM_ADMIN'])
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  await ensurePgSeeded()

  try {
    const body = (await req.json()) as {
      name: string
      city: string
      country?: string
      timezone?: string
      room_name: string
      room_units: number
      nightly_rate_usd: number
      cancellation_policy?: 'FREE_48H' | 'MODERATE_24H' | 'NON_REFUNDABLE'
      description?: string
    }

    if (!body.name?.trim() || !body.city?.trim() || !body.room_name?.trim() || !body.nightly_rate_usd) {
      return NextResponse.json({ error: 'Name, city, room name, and nightly rate are required' }, { status: 400 })
    }

    const orgId = auth.claims.orgId || 'org_mori'
    const hotelId = `htl_${crypto.randomUUID().slice(0, 8)}`
    const slug = `${body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${hotelId.slice(-4)}`
    const roomId = `rm_${crypto.randomUUID().slice(0, 8)}`
    const ratePlanId = `rp_${crypto.randomUUID().slice(0, 8)}`
    const rateCents = Math.round(body.nightly_rate_usd * 100)
    const units = Math.max(1, Math.round(body.room_units || 4))
    const isCambodia = (body.country || 'Cambodia').toLowerCase() === 'cambodia'

    await withPgTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO hotels (
          id, org_id, slug, name, city, country, latitude, longitude, timezone, currency,
          rating, review_count, amenities_json, cancellation_cutoff_hours, cancellation_policy,
          description, image_key, status
        ) VALUES ($1, $2, $3, $4, $5, $6, 11.56, 104.92, $7, 'USD', 4.90, 0, $8, $9, $10, $11, 'mori', 'LIVE')`,
        [
          hotelId,
          orgId,
          slug,
          body.name.trim(),
          body.city.trim(),
          body.country?.trim() || 'Cambodia',
          body.timezone || (isCambodia ? 'Asia/Phnom_Penh' : 'UTC'),
          JSON.stringify(['Fast Wi-Fi', 'KHQR accepted', 'FPCS express']),
          body.cancellation_policy === 'MODERATE_24H' ? 24 : 48,
          body.cancellation_policy || 'FREE_48H',
          body.description?.trim() || `Thoughtful independent stay in ${body.city.trim()}.`,
        ]
      )

      await tx.query(
        `INSERT INTO room_types (id, hotel_id, name, max_occupancy, total_units, base_rate_cents, meal_plan, amenities_json, color_token)
         VALUES ($1, $2, $3, 2, $4, $5, 'BREAKFAST_INCLUDED', '["Fast Wi-Fi"]', 'room-sage')`,
        [roomId, hotelId, body.room_name.trim(), units, rateCents]
      )

      await tx.query(
        `INSERT INTO rate_plans (
          id, room_type_id, name, meal_plan, cancellation_policy, los_min_nights,
          los_discount_bps, tax_rate_bps, vat_rate_bps, accommodation_tax_bps, service_fee_bps, is_default
        ) VALUES ($1, $2, 'Standard Flexible', 'BREAKFAST_INCLUDED', $3, 3, 1000, $4, 1000, $5, 600, TRUE)`,
        [roomId ? ratePlanId : '', roomId, body.cancellation_policy || 'FREE_48H', isCambodia ? 1200 : 1000, isCambodia ? 200 : 0]
      )

      for (let i = 0; i < 45; i++) {
        await tx.query(
          `INSERT INTO room_inventory_days (room_type_id, stay_date, available_units, rate_cents, is_blackout, version)
           VALUES ($1, $2::date, $3, $4, FALSE, 1)`,
          [roomId, addDays('2026-12-20', i), units, rateCents]
        )
      }

      await tx.query(
        `INSERT INTO audit_logs (id, actor_user_id, org_id, action, target_type, target_id, metadata_json, request_id)
         VALUES ($1, $2, $3, 'PROPERTY_ONBOARDED', 'hotel', $4, $5, $6)`,
        [
          `aud_${crypto.randomUUID()}`,
          auth.claims.sub,
          orgId,
          hotelId,
          JSON.stringify({ name: body.name, city: body.city, units, rateCents }),
          `req_${crypto.randomUUID().slice(0, 8)}`,
        ]
      )
    })

    return NextResponse.json({ ok: true, hotel_id: hotelId, slug }, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Unable to onboard property' }, { status: 400 })
  }
}
