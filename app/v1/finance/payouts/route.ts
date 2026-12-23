import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryAll, queryOne, withPgTransaction } from '@/lib/engine/pg'
import { getOrgPayableAccountId, postBalancedJournal } from '@/lib/engine/ledger'

export async function GET(req: NextRequest) {
  const auth = requireAuth(req.headers, ['HOTEL_OPERATOR', 'FINANCE_SUPPORT', 'PLATFORM_ADMIN'])
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const pool = getPgPool()
  await ensurePgSeeded()

  const whereOrg = auth.claims.role === 'HOTEL_OPERATOR' && auth.claims.orgId ? 'WHERE pb.org_id = $1' : ''
  const args = auth.claims.role === 'HOTEL_OPERATOR' && auth.claims.orgId ? [auth.claims.orgId] : []

  const batches = await queryAll(
    pool,
    `SELECT pb.*, o.name AS org_name, o.payout_account_mask
     FROM payout_batches pb
     JOIN organizations o ON o.id = pb.org_id
     ${whereOrg}
     ORDER BY pb.created_at DESC`,
    args
  )

  return NextResponse.json({ payout_batches: batches })
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req.headers, ['PLATFORM_ADMIN'])
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  await ensurePgSeeded()

  try {
    const body = (await req.json()) as { org_id: string }
    if (!body.org_id) {
      return NextResponse.json({ error: 'org_id is required' }, { status: 400 })
    }

    const result = await withPgTransaction(async (tx) => {
      const payableAcct = await getOrgPayableAccountId(tx, body.org_id, 'USD')
      const balRow = await queryOne<{ balance: string }>(
        tx,
        `SELECT COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount_cents ELSE -amount_cents END), 0) AS balance
         FROM ledger_entries
         WHERE account_id = $1`,
        [payableAcct]
      )
      const balance = Number(balRow?.balance || 0)

      if (balance <= 0) {
        return { status: 409, body: { error: 'No positive payable balance available for payout' } }
      }

      const batchId = `pb_${crypto.randomUUID().slice(0, 10)}`
      const today = new Date().toISOString().slice(0, 10)

      await tx.query(
        `INSERT INTO payout_batches (id, org_id, period_start, period_end, total_cents, currency, status, settled_at)
         VALUES ($1, $2, '2026-12-01', $3::date, $4, 'USD', 'PAID', NOW())`,
        [batchId, body.org_id, today, balance]
      )

      await postBalancedJournal(tx, `jrn_payout_${batchId}`, [
        {
          accountId: payableAcct,
          direction: 'DEBIT',
          amountCents: balance,
          currency: 'USD',
          description: `Payout batch settlement · ${batchId}`,
        },
        {
          accountId: 'acct_platform_cash',
          direction: 'CREDIT',
          amountCents: balance,
          currency: 'USD',
          description: `Bank payout disbursement · ${batchId}`,
        },
      ])

      await tx.query(
        `INSERT INTO audit_logs (id, actor_user_id, org_id, action, target_type, target_id, metadata_json, request_id)
         VALUES ($1, $2, $3, 'PAYOUT_BATCH_APPROVED', 'payout_batch', $4, $5, $6)`,
        [
          `aud_${crypto.randomUUID()}`,
          auth.claims.sub,
          body.org_id,
          batchId,
          JSON.stringify({ totalCents: balance }),
          `req_${crypto.randomUUID().slice(0, 8)}`,
        ]
      )

      return { status: 201, body: { ok: true, batch_id: batchId, total_cents: balance } }
    })

    return NextResponse.json(result.body, { status: result.status })
  } catch {
    return NextResponse.json({ error: 'Invalid payout request' }, { status: 400 })
  }
}
