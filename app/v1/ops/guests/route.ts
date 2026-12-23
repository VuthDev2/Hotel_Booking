import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryAll } from '@/lib/engine/pg'

export async function GET(req: NextRequest) {
  const auth = requireAuth(req.headers, ['HOTEL_OPERATOR', 'FINANCE_SUPPORT', 'PLATFORM_ADMIN'])
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const pool = getPgPool()
  await ensurePgSeeded()

  const maskedPii = auth.claims.role === 'FINANCE_SUPPORT'
  const whereOrg = auth.claims.role === 'HOTEL_OPERATOR' && auth.claims.orgId ? 'AND b.org_id = $1' : ''
  const args = auth.claims.role === 'HOTEL_OPERATOR' && auth.claims.orgId ? [auth.claims.orgId] : []

  const guests = await queryAll<Record<string, unknown>>(
    pool,
    `SELECT u.id, u.full_name, u.avatar_initials, u.telegram_user_id, u.telegram_username, u.email,
            COUNT(b.id) AS total_stays,
            COALESCE(SUM(CASE WHEN b.status IN ('CONFIRMED','CHECKED_IN','COMPLETED') THEN b.total_cents ELSE 0 END), 0) AS lifetime_spend_cents,
            TO_CHAR(MAX(b.check_in), 'YYYY-MM-DD') AS last_check_in,
            MAX(b.fpcs_status) AS latest_fpcs_status
     FROM users u
     JOIN bookings b ON b.user_id = u.id
     WHERE 1=1 ${whereOrg}
     GROUP BY u.id
     ORDER BY lifetime_spend_cents DESC`,
    args
  )

  const sanitizedGuests = guests.map((g) => ({
    ...g,
    total_stays: Number(g.total_stays),
    lifetime_spend_cents: Number(g.lifetime_spend_cents),
    email: maskedPii && g.email ? `${String(g.email).slice(0, 2)}***@***` : g.email,
    telegram_username: maskedPii && g.telegram_username ? `@${String(g.telegram_username).slice(0, 2)}***` : g.telegram_username,
  }))

  const staff = await queryAll(
    pool,
    `SELECT u.id, u.full_name, u.email, u.avatar_initials, om.role, om.org_id, om.mfa_enabled,
            o.name AS org_name
     FROM org_memberships om
     JOIN users u ON u.id = om.user_id
     LEFT JOIN organizations o ON o.id = om.org_id
     WHERE om.role != 'GUEST'
     ORDER BY om.role ASC`
  )

  return NextResponse.json({
    guests: sanitizedGuests,
    staff,
  })
}
