import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { issueRefreshToken, issueSessionToken, verifyPassword, type RbacRole } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryOne, withPgTransaction } from '@/lib/engine/pg'

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      email?: string
      password?: string
      mfa_code?: string
    }

    const email = body.email?.trim().toLowerCase()
    const password = body.password || ''

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required' }, { status: 400 })
    }

    const pool = getPgPool()
    await ensurePgSeeded()

    const user = await queryOne<{
      id: string
      full_name: string
      email: string
      password_hash: string | null
      telegram_user_id: number | null
      avatar_initials: string
    }>(
      pool,
      'SELECT id, full_name, email, password_hash, telegram_user_id, avatar_initials FROM users WHERE LOWER(email) = $1',
      [email]
    )

    if (!user || !verifyPassword(password, user.password_hash)) {
      return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 })
    }

    const membership = await queryOne<{ role: RbacRole; org_id: string | null; mfa_enabled: boolean }>(
      pool,
      'SELECT role, org_id, mfa_enabled FROM org_memberships WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1',
      [user.id]
    )

    const role: RbacRole = membership?.role ?? 'GUEST'
    const requiresMfa = role === 'PLATFORM_ADMIN' || Boolean(membership?.mfa_enabled)

    if (requiresMfa && !body.mfa_code) {
      return NextResponse.json({
        mfa_required: true,
        role,
        message: 'Enter your 6-digit MFA code to continue (demo code: 246810).',
      })
    }

    if (requiresMfa && body.mfa_code !== '246810') {
      return NextResponse.json({ error: 'Invalid MFA verification code' }, { status: 401 })
    }

    const { accessToken, refreshToken, expiresAt } = await withPgTransaction(async (tx) => {
      const { token: accToken, claims } = issueSessionToken({
        sub: user.id,
        tgId: user.telegram_user_id ? Number(user.telegram_user_id) : undefined,
        role,
        orgId: membership?.org_id ?? null,
        mfaVerified: true,
      })
      const refToken = await issueRefreshToken(tx, user.id)

      await tx.query(
        `INSERT INTO audit_logs (id, actor_user_id, org_id, action, target_type, target_id, metadata_json, request_id)
         VALUES ($1, $2, $3, 'AUTH_LOGIN', 'user', $2, $4, $5)`,
        [
          `aud_${crypto.randomUUID()}`,
          user.id,
          membership?.org_id ?? null,
          JSON.stringify({ email: user.email, role, mfa: requiresMfa }),
          `req_${crypto.randomUUID().slice(0, 8)}`,
        ]
      )

      return {
        accessToken: accToken,
        refreshToken: refToken,
        expiresAt: new Date(claims.exp * 1000).toISOString(),
      }
    })

    const res = NextResponse.json({
      token: accessToken,
      expires_at: expiresAt,
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        avatar_initials: user.avatar_initials,
        role,
        org_id: membership?.org_id ?? null,
        mfa_verified: true,
      },
    })

    res.cookies.set('staywise_access', accessToken, {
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
    return NextResponse.json({ error: 'Login failed' }, { status: 400 })
  }
}
