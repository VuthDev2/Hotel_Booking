import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryAll } from '@/lib/engine/pg'
import { verifyLedgerAndReconcile } from '@/lib/engine/ledger'

export async function GET(req: NextRequest) {
  const auth = requireAuth(req.headers, ['FINANCE_SUPPORT', 'PLATFORM_ADMIN', 'HOTEL_OPERATOR'])
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const pool = getPgPool()
  await ensurePgSeeded()

  const reconciliation = await verifyLedgerAndReconcile(pool)
  const entries = await queryAll(
    pool,
    `SELECT le.id, le.journal_id, le.direction, le.amount_cents, le.currency, le.description, le.created_at,
            la.code AS account_code, la.name AS account_name, b.reference_code
     FROM ledger_entries le
     JOIN ledger_accounts la ON la.id = le.account_id
     LEFT JOIN bookings b ON b.id = le.booking_id
     ORDER BY le.created_at DESC
     LIMIT 50`
  )

  return NextResponse.json({
    reconciliation,
    entries,
  })
}
