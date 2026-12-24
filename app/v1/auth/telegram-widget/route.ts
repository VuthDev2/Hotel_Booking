import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import {
  issueRefreshToken,
  issueSessionToken,
  resolveOrCreateTelegramUser,
  verifyTelegramWidgetData,
} from '@/lib/engine/auth'
import { getPgPool } from '@/lib/engine/pg'

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, string | number | undefined>
    const verified = verifyTelegramWidgetData(body)
    if (!verified.valid || !verified.telegramUser) {
      return NextResponse.json(
        { error: verified.reason || 'Invalid Telegram widget signature' },
        { status: 401 }
      )
    }

    const user = await resolveOrCreateTelegramUser(verified.telegramUser)
    const pool = getPgPool()

    const { token, claims } = issueSessionToken({
      sub: user.userId,
      tgId: verified.telegramUser.id,
      role: user.role,
      orgId: user.orgId,
      mfaVerified: !user.mfaEnabled,
    })
    const refreshToken = await issueRefreshToken(pool, user.userId)

    await pool.query(
      `INSERT INTO audit_logs (id, actor_user_id, org_id, action, target_type, target_id, metadata_json, request_id)
       VALUES ($1, $2, $3, 'AUTH_TELEGRAM_WIDGET', 'user', $2, $4, $5)`,
      [
        `aud_${crypto.randomUUID()}`,
        user.userId,
        user.orgId,
        JSON.stringify({ telegramUserId: verified.telegramUser.id, username: verified.telegramUser.username }),
        `req_${crypto.randomUUID().slice(0, 8)}`,
      ]
    )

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
    return NextResponse.json({ error: 'Invalid Telegram widget payload' }, { status: 400 })
  }
}
