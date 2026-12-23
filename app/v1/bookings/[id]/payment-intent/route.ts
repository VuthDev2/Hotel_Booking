import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { createPaymentIntent } from '@/lib/engine/bookings'

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = requireAuth(req.headers)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const idempotencyKey = req.headers.get('Idempotency-Key') || req.headers.get('idempotency-key')
  if (!idempotencyKey) {
    return NextResponse.json({ error: 'Idempotency-Key header is required' }, { status: 400 })
  }

  const { id } = await context.params
  try {
    const body = (await req.json().catch(() => ({}))) as {
      provider?: 'telegram_payments' | 'stripe' | 'bakong_khqr' | 'local_rails'
    }
    const provider = body.provider || 'telegram_payments'
    const res = await createPaymentIntent({
      bookingId: id,
      userId: auth.claims.sub,
      provider,
      idempotencyKey,
    })
    return NextResponse.json(res.body, { status: res.status })
  } catch {
    return NextResponse.json({ error: 'Invalid payment intent request' }, { status: 400 })
  }
}
