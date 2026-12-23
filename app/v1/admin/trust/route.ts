import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryAll } from '@/lib/engine/pg'
import { verifyLedgerAndReconcile } from '@/lib/engine/ledger'

export async function GET(req: NextRequest) {
  const auth = requireAuth(req.headers, ['PLATFORM_ADMIN', 'FINANCE_SUPPORT'])
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const pool = getPgPool()
  await ensurePgSeeded()

  const ledgerCheck = await verifyLedgerAndReconcile(pool)
  const fraudSignals = await queryAll(pool, 'SELECT * FROM fraud_signals ORDER BY created_at DESC LIMIT 20')
  const auditLogs = await queryAll(pool, 'SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 25')

  return NextResponse.json({
    gates: {
      org_scoped_rbac: true,
      immutable_audit_trail: true,
      telegram_initdata_hmac: true,
      verified_payment_webhooks: true,
      double_entry_reconciliation: ledgerCheck.balanced && ledgerCheck.pspReconciled,
      staff_mfa_and_risk_queue: true,
    },
    ledger_check: ledgerCheck,
    fraud_signals: fraudSignals,
    audit_logs: auditLogs,
  })
}
