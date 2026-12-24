import { NextRequest, NextResponse } from 'next/server'
import {
  issueRefreshToken,
  issueSessionToken,
  parseStartAppParam,
  resolveOrCreateTelegramUser,
  verifyTelegramInitData,
} from '@/lib/engine/auth'
import { getPgPool } from '@/lib/engine/pg'

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { initData?: string }
    const verified = verifyTelegramInitData(body.initData ?? '')
    if (!verified.valid || !verified.telegramUser) {
      return NextResponse.json(
        { error: verified.reason || 'Invalid Telegram initData' },
        { status: 401 }
      )
    }

    const user = await resolveOrCreateTelegramUser(verified.telegramUser)
    const attribution = parseStartAppParam(verified.startParam)

    const { token, claims } = issueSessionToken({
      sub: user.userId,
      tgId: verified.telegramUser.id,
      role: user.role,
      orgId: user.orgId,
      mfaVerified: !user.mfaEnabled,
    })
    const refreshToken = await issueRefreshToken(getPgPool(), user.userId)

    const res = NextResponse.json({
      token,
      expires_at: new Date(claims.exp * 1000).toISOString(),
      user: {
        id: user.userId,
        telegram_user_id: verified.telegramUser.id,
        full_name: user.fullName,
        role: user.role,
        org_id: user.orgId,
      },
      attribution,
    })

    res.cookies.set('staywise_access', token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 3600,
    })
    res.cookies.set('staywise_refresh', refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 14 * 86400,
    })
    return res
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }
}
