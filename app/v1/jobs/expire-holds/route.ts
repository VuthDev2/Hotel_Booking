import { NextResponse } from 'next/server'
import { expireStaleHolds } from '@/lib/engine/bookings'

export async function POST() {
  const res = await expireStaleHolds(new Date())
  return NextResponse.json({ ok: true, ...res })
}
