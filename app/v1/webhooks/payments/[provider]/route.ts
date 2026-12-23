import { NextRequest, NextResponse } from 'next/server'
import { processPaymentWebhook } from '@/lib/engine/bookings'

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ provider: string }> }
) {
  const { provider } = await context.params
  const rawBody = await req.text()
  const signature = req.headers.get('x-webhook-signature')

  try {
    const parsed = JSON.parse(rawBody) as {
      event_id: string
      event_type: 'payment.succeeded' | 'payment.failed' | 'refund.succeeded'
      provider_intent_id: string
    }
    if (!parsed.event_id || !parsed.event_type || !parsed.provider_intent_id) {
      return NextResponse.json({ error: 'Malformed webhook payload' }, { status: 400 })
    }

    const res = await processPaymentWebhook({
      provider,
      eventId: parsed.event_id,
      eventType: parsed.event_type,
      providerIntentId: parsed.provider_intent_id,
      rawBody,
      signature,
    })

    return NextResponse.json(res.body, { status: res.status })
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 })
  }
}
