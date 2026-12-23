import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { createAtomicHold } from '@/lib/engine/bookings'

export async function POST(req: NextRequest) {
  const auth = requireAuth(req.headers)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const idempotencyKey = req.headers.get('Idempotency-Key') || req.headers.get('idempotency-key')
  if (!idempotencyKey) {
    return NextResponse.json({ error: 'Idempotency-Key header is required' }, { status: 400 })
  }

  try {
    const body = (await req.json()) as {
      room_type_id: string
      rate_plan_id?: string
      check_in: string
      check_out: string
      guests: number
      rooms_count?: number
      promo_code?: string | null
      attribution_source?: string | null
      currency?: string
    }

    if (!body.room_type_id || !body.check_in || !body.check_out || !body.guests) {
      return NextResponse.json({ error: 'Missing required hold parameters' }, { status: 400 })
    }

    const res = await createAtomicHold({
      userId: auth.claims.sub,
      roomTypeId: body.room_type_id,
      ratePlanId: body.rate_plan_id,
      checkIn: body.check_in,
      checkOut: body.check_out,
      guests: body.guests,
      roomsCount: body.rooms_count ?? 1,
      promoCode: body.promo_code ?? null,
      attributionSource: body.attribution_source ?? null,
      displayCurrency: body.currency,
      idempotencyKey,
    })

    return NextResponse.json(res.body, { status: res.status })
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }
}
