import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { hashPassword, issueRefreshToken, issueSessionToken, type RbacRole } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryOne, withPgTransaction } from '@/lib/engine/pg'

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      full_name?: string
      email?: string
      password?: string
      role?: RbacRole
      organization_name?: string
    }

    const email = body.email?.trim().toLowerCase()
    const fullName = body.full_name?.trim()
    const password = body.password || ''

    if (!fullName || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: 'Valid full name and email are required' }, { status: 400 })
    }
    if (password.length < 8) {
      return NextResponse.json({ error: 'Password must be at least 8 characters' }, { status: 400 })
    }

    const allowedSelfSignupRoles: RbacRole[] = ['GUEST', 'HOTEL_OPERATOR']
    const role: RbacRole = body.role && allowedSelfSignupRoles.includes(body.role) ? body.role : 'GUEST'

    const pool = getPgPool()
    await ensurePgSeeded()

    const existing = await queryOne(pool, 'SELECT id FROM users WHERE LOWER(email) = $1', [email])
    if (existing) {
      return NextResponse.json({ error: 'An account with this email already exists' }, { status: 409 })
    }

    const userId = `usr_${crypto.randomUUID().slice(0, 12)}`
    const passwordHash = hashPassword(password)
    const initials =
      fullName
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() || '')
        .join('') || 'U'

    const { orgId, accessToken, refreshToken, expiresAt } = await withPgTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO users (id, full_name, email, password_hash, avatar_initials)
         VALUES ($1, $2, $3, $4, $5)`,
        [userId, fullName, email, passwordHash, initials]
      )

      let createdOrgId: string | null = null
      if (role === 'HOTEL_OPERATOR') {
        createdOrgId = `org_${crypto.randomUUID().slice(0, 8)}`
        const orgName = body.organization_name?.trim() || `${fullName.split(' ')[0]} Hospitality`
        const orgSlug = `${orgName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${createdOrgId.slice(-4)}`
        await tx.query(
          `INSERT INTO organizations (id, name, slug, status, payout_currency)
           VALUES ($1, $2, $3, 'ACTIVE', 'USD')`,
          [createdOrgId, orgName, orgSlug]
        )
      }

      await tx.query(
        `INSERT INTO org_memberships (id, user_id, org_id, role, mfa_enabled)
         VALUES ($1, $2, $3, $4, FALSE)`,
        [`mem_${crypto.randomUUID().slice(0, 10)}`, userId, createdOrgId, role]
      )

      const { token: accToken, claims } = issueSessionToken({
        sub: userId,
        role,
        orgId: createdOrgId,
        mfaVerified: true,
      })
      const refToken = await issueRefreshToken(tx, userId)

      await tx.query(
        `INSERT INTO audit_logs (id, actor_user_id, org_id, action, target_type, target_id, metadata_json, request_id)
         VALUES ($1, $2, $3, 'AUTH_REGISTER', 'user', $2, $4, $5)`,
        [
          `aud_${crypto.randomUUID()}`,
          userId,
          createdOrgId,
          JSON.stringify({ email, role }),
          `req_${crypto.randomUUID().slice(0, 8)}`,
        ]
      )

      return {
        orgId: createdOrgId,
        accessToken: accToken,
        refreshToken: refToken,
        expiresAt: new Date(claims.exp * 1000).toISOString(),
      }
    })

    const res = NextResponse.json(
      {
        token: accessToken,
        expires_at: expiresAt,
        user: {
          id: userId,
          full_name: fullName,
          email,
          avatar_initials: initials,
          role,
          org_id: orgId,
        },
      },
      { status: 201 }
    )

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
    return NextResponse.json({ error: 'Registration failed' }, { status: 400 })
  }
}
