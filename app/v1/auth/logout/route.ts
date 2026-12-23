import { NextRequest, NextResponse } from 'next/server'
import { revokeRefreshToken } from '@/lib/engine/auth'

export async function POST(req: NextRequest) {
  const refreshCookie = req.cookies.get('staywise_refresh')?.value
  if (refreshCookie) {
    await revokeRefreshToken(refreshCookie).catch(() => {})
  }

  const res = NextResponse.json({ ok: true })
  res.cookies.delete('staywise_access')
  res.cookies.delete('staywise_refresh')
  return res
}
