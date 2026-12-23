import { NextRequest, NextResponse } from 'next/server'
import { rotateRefreshToken } from '@/lib/engine/auth'

export async function POST(req: NextRequest) {
  const cookieToken = req.cookies.get('staywise_refresh')?.value
  const body = (await req.json().catch(() => ({}))) as { refresh_token?: string }
  const rawToken = cookieToken || body.refresh_token

  if (!rawToken) {
    return NextResponse.json({ error: 'Missing refresh token' }, { status: 401 })
  }

  const rotated = await rotateRefreshToken(rawToken)
  if (!rotated.ok) {
    return NextResponse.json({ error: rotated.error }, { status: 401 })
  }

  const res = NextResponse.json({
    token: rotated.accessToken,
    expires_at: new Date(rotated.claims.exp * 1000).toISOString(),
  })

  res.cookies.set('staywise_access', rotated.accessToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 3600,
  })
  res.cookies.set('staywise_refresh', rotated.refreshToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 14 * 86400,
  })
  return res
}
