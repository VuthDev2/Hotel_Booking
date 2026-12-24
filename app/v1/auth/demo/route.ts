import { NextRequest, NextResponse } from 'next/server'
import { issueSessionToken, type RbacRole } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryOne } from '@/lib/engine/pg'

const ROLE_TO_SEED_USER: Record<RbacRole, string> = {
  GUEST: 'usr_guest_avery',
  HOTEL_OPERATOR: 'usr_op_jamie',
  FINANCE_SUPPORT: 'usr_fin_riley',
  PLATFORM_ADMIN: 'usr_adm_alex',
}

export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_AUTH !== 'true') {
    return NextResponse.json({ error: 'Demo authentication is disabled in production' }, { status: 403 })
  }
  try {
    const body = (await req.json()) as { role?: RbacRole; mfaCode?: string }
    const role: RbacRole = body.role && body.role in ROLE_TO_SEED_USER ? body.role : 'GUEST'
    const pool = getPgPool()
    await ensurePgSeeded()

    const userId = ROLE_TO_SEED_USER[role]
    const user = await queryOne<{
      id: string
      full_name: string
      telegram_user_id: number | null
      email: string | null
      avatar_initials: string
    }>(pool, 'SELECT id, full_name, telegram_user_id, email, avatar_initials FROM users WHERE id = $1', [userId])

    if (!user) {
      return NextResponse.json({ error: 'Seed user not found' }, { status: 404 })
    }

    const membership = await queryOne<{ org_id: string | null; mfa_enabled: boolean }>(
      pool,
      'SELECT org_id, mfa_enabled FROM org_memberships WHERE user_id = $1 AND role = $2',
      [userId, role]
    )

    const mfaVerified = role !== 'PLATFORM_ADMIN' || body.mfaCode === '246810' || Boolean(membership?.mfa_enabled)

    const { token, claims } = issueSessionToken({
      sub: user.id,
      tgId: user.telegram_user_id ? Number(user.telegram_user_id) : undefined,
      role,
      orgId: membership?.org_id ?? null,
      mfaVerified,
    })

    return NextResponse.json({
      token,
      expires_at: new Date(claims.exp * 1000).toISOString(),
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        avatar_initials: user.avatar_initials,
        role,
        org_id: membership?.org_id ?? null,
        mfa_verified: mfaVerified,
      },
    })
  } catch {
    return NextResponse.json({ error: 'Invalid auth request' }, { status: 400 })
  }
}
