import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryAll, queryOne, withPgTransaction } from '@/lib/engine/pg'

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params
  const pool = getPgPool()
  await ensurePgSeeded()

  const hotel = await queryOne<{ id: string; org_id: string; name: string; slug: string; currency: string; timezone: string }>(
    pool,
    'SELECT id, org_id, name, slug, currency, timezone FROM hotels WHERE id = $1 OR slug = $1',
    [id]
  )

  if (!hotel) {
    return NextResponse.json({ error: 'Hotel not found' }, { status: 404 })
  }

  const auth = requireAuth(req.headers, ['HOTEL_OPERATOR', 'PLATFORM_ADMIN', 'FINANCE_SUPPORT'], hotel.org_id)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const startDate = req.nextUrl.searchParams.get('start_date') || '2026-12-22'
  const endDate = req.nextUrl.searchParams.get('end_date') || '2026-12-29'

  const rooms = await queryAll<{ id: string; name: string; max_occupancy: number; base_rate_cents: number; color_token: string }>(
    pool,
    'SELECT id, name, max_occupancy, base_rate_cents, color_token FROM room_types WHERE hotel_id = $1',
    [hotel.id]
  )

  const days = await queryAll(
    pool,
    `SELECT d.room_type_id, TO_CHAR(d.stay_date, 'YYYY-MM-DD') AS stay_date, d.available_units, d.rate_cents, d.is_blackout, d.version
     FROM room_inventory_days d
     JOIN room_types rt ON rt.id = d.room_type_id
     WHERE rt.hotel_id = $1 AND d.stay_date >= $2::date AND d.stay_date < $3::date
     ORDER BY d.stay_date ASC`,
    [hotel.id, startDate, endDate]
  )

  return NextResponse.json({ hotel, rooms, days })
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params
  const pool = getPgPool()
  await ensurePgSeeded()

  const hotel = await queryOne<{ id: string; org_id: string }>(
    pool,
    'SELECT id, org_id FROM hotels WHERE id = $1 OR slug = $1',
    [id]
  )

  if (!hotel) {
    return NextResponse.json({ error: 'Hotel not found' }, { status: 404 })
  }

  const auth = requireAuth(req.headers, ['HOTEL_OPERATOR', 'PLATFORM_ADMIN'], hotel.org_id)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  try {
    const body = (await req.json()) as {
      updates: { room_type_id: string; stay_date: string; available_units?: number; rate_cents?: number; is_blackout?: boolean }[]
    }
    if (!Array.isArray(body.updates) || body.updates.length === 0) {
      return NextResponse.json({ error: 'updates array is required' }, { status: 400 })
    }

    const updated = await withPgTransaction(async (tx) => {
      let count = 0
      for (const u of body.updates) {
        const room = await queryOne(tx, 'SELECT id FROM room_types WHERE id = $1 AND hotel_id = $2', [
          u.room_type_id,
          hotel.id,
        ])
        if (!room) continue

        if (typeof u.available_units === 'number' && u.available_units >= 0) {
          await tx.query(
            `UPDATE room_inventory_days SET available_units = $1, version = version + 1
             WHERE room_type_id = $2 AND stay_date = $3::date`,
            [u.available_units, u.room_type_id, u.stay_date]
          )
        }
        if (typeof u.rate_cents === 'number' && u.rate_cents > 0) {
          await tx.query(
            `UPDATE room_inventory_days SET rate_cents = $1, version = version + 1
             WHERE room_type_id = $2 AND stay_date = $3::date`,
            [u.rate_cents, u.room_type_id, u.stay_date]
          )
        }
        if (typeof u.is_blackout === 'boolean') {
          await tx.query(
            `UPDATE room_inventory_days SET is_blackout = $1, version = version + 1
             WHERE room_type_id = $2 AND stay_date = $3::date`,
            [u.is_blackout, u.room_type_id, u.stay_date]
          )
        }
        count++
      }

      await tx.query(
        `INSERT INTO audit_logs (id, actor_user_id, org_id, action, target_type, target_id, metadata_json, request_id)
         VALUES ($1, $2, $3, 'INVENTORY_UPDATED', 'hotel', $4, $5, $6)`,
        [
          `aud_${crypto.randomUUID()}`,
          auth.claims.sub,
          hotel.org_id,
          hotel.id,
          JSON.stringify({ updatedCount: count }),
          `req_${crypto.randomUUID().slice(0, 8)}`,
        ]
      )

      return count
    })

    return NextResponse.json({ ok: true, updated })
  } catch {
    return NextResponse.json({ error: 'Invalid inventory update payload' }, { status: 400 })
  }
}
