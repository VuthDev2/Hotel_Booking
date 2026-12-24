import { NextRequest, NextResponse } from 'next/server'
import { expireStaleHolds } from '@/lib/engine/bookings'

export async function POST(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (cronSecret) {
    const auth = req.headers.get('authorization') || ''
    if (auth !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized cron trigger' }, { status: 401 })
    }
  }

  const res = await expireStaleHolds(new Date())
  return NextResponse.json({ ok: true, ...res })
}
