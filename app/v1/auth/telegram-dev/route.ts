import { NextRequest, NextResponse } from 'next/server'
import {
  issueRefreshToken,
  issueSessionToken,
  resolveOrCreateTelegramUser,
  signTelegramInitData,
  verifyTelegramInitData,
} from '@/lib/engine/auth'
import { getPgPool } from '@/lib/engine/pg'

/**
 * Local development / sandbox helper: signs a synthetic Telegram initData payload
 * using the configured bot token, verifies it via verifyTelegramInitData(),
 * and binds/creates the Telegram user in PostgreSQL 19.
 */
export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_TELEGRAM_DEV_SIM !== 'true') {
    return NextResponse.json({ error: 'Disabled in production' }, { status: 403 })
  }

  try {
    const body = (await req.json()) as {
      telegram_id?: number
      first_name?: string
      username?: string
      start_param?: string
    }

    const tgId = Number(body.telegram_id) || 1001001
    const firstName = body.first_name?.trim() || 'Avery'
    const username = body.username?.trim().replace(/^@/, '') || 'avery_travel'

    const initData = signTelegramInitData({
      user: { id: tgId, first_name: firstName, username },
      auth_date: Math.floor(Date.now() / 1000),
      start_param: body.start_param,
    })

    const verified = verifyTelegramInitData(initData)
    if (!verified.valid || !verified.telegramUser) {
      return NextResponse.json({ error: 'HMAC verification failed' }, { status: 401 })
    }

    const user = await resolveOrCreateTelegramUser(verified.telegramUser)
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
    return NextResponse.json({ error: 'Invalid Telegram simulator payload' }, { status: 400 })
  }
}
