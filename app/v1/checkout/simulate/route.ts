import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { processPaymentWebhook, signWebhookPayload } from '@/lib/engine/bookings'

/**
 * Server-side PSP settlement bridge for the Guest Mini App checkout.
 * Signs and dispatches a real verified webhook internally so webhook secrets
 * are never exposed to the browser.
 */
export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_PAYMENT_SIMULATION !== 'true') {
    return NextResponse.json(
      { error: 'Simulated checkout is disabled in production; use verified PSP webhooks' },
      { status: 403 }
    )
  }

  const auth = requireAuth(req.headers)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  try {
    const body = (await req.json()) as {
      provider: string
      provider_intent_id: string
      event_type?: 'payment.succeeded' | 'payment.failed'
    }
    const provider = body.provider || 'telegram_payments'
    const eventType = body.event_type || 'payment.succeeded'
    const eventId = `evt_${crypto.randomUUID().slice(0, 14)}`

    const rawBody = JSON.stringify({
      event_id: eventId,
      event_type: eventType,
      provider_intent_id: body.provider_intent_id,
    })
    const signature = signWebhookPayload(provider, rawBody)

    const res = await processPaymentWebhook({
      provider,
      eventId,
      eventType,
      providerIntentId: body.provider_intent_id,
      rawBody,
      signature,
    })

    return NextResponse.json(res.body, { status: res.status })
  } catch {
    return NextResponse.json({ error: 'Invalid settlement request' }, { status: 400 })
  }
}
