import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { modifyBookingDates } from '@/lib/engine/bookings'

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
    const body = (await req.json()) as { check_in: string; check_out: string }
    if (!body.check_in || !body.check_out) {
      return NextResponse.json({ error: 'check_in and check_out are required' }, { status: 400 })
    }
    const res = await modifyBookingDates({
      bookingId: id,
      userId: auth.claims.sub,
      newCheckIn: body.check_in,
      newCheckOut: body.check_out,
      idempotencyKey,
    })
    return NextResponse.json(res.body, { status: res.status })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Modification failed' },
      { status: 409 }
    )
  }
}
