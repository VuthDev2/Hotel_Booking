import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryOne } from '@/lib/engine/pg'

export async function GET(req: NextRequest) {
  const auth = requireAuth(req.headers)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const pool = getPgPool()
  await ensurePgSeeded()

  const user = await queryOne<{
    id: string
    full_name: string
    email: string | null
    avatar_initials: string
    telegram_user_id: number | null
  }>(
    pool,
    'SELECT id, full_name, email, avatar_initials, telegram_user_id FROM users WHERE id = $1',
    [auth.claims.sub]
  )

  if (!user) {
    return NextResponse.json({ error: 'User not found' }, { status: 401 })
  }

  return NextResponse.json({
    user: {
      id: user.id,
      full_name: user.full_name,
      email: user.email,
      avatar_initials: user.avatar_initials,
      telegram_user_id: user.telegram_user_id,
      role: auth.claims.role,
      org_id: auth.claims.orgId,
      mfa_verified: auth.claims.mfaVerified,
    },
  })
}
