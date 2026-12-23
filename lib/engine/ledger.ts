import crypto from 'node:crypto'
import { queryAll, queryOne, type DbClient } from './pg'

export interface JournalLineInput {
  accountId: string
  bookingId?: string | null
  direction: 'DEBIT' | 'CREDIT'
  amountCents: number
  currency: string
  description: string
}

export async function postBalancedJournal(
  db: DbClient,
  journalId: string,
  lines: JournalLineInput[]
): Promise<void> {
  if (lines.length < 2) {
    throw new Error('Double-entry journal requires at least 2 lines')
  }

  const totalsByCurrency = new Map<string, { debit: number; credit: number }>()
  for (const line of lines) {
    if (!Number.isInteger(line.amountCents) || line.amountCents <= 0) {
      throw new Error(`Invalid ledger amountCents: ${line.amountCents}`)
    }
    const bucket = totalsByCurrency.get(line.currency) ?? { debit: 0, credit: 0 }
    if (line.direction === 'DEBIT') bucket.debit += line.amountCents
    else bucket.credit += line.amountCents
    totalsByCurrency.set(line.currency, bucket)
  }

  for (const [currency, totals] of totalsByCurrency.entries()) {
    if (totals.debit !== totals.credit) {
      throw new Error(
        `Unbalanced ledger journal ${journalId} (${currency}): DEBIT=${totals.debit} != CREDIT=${totals.credit}`
      )
    }
  }

  for (const line of lines) {
    await db.query(
      `INSERT INTO ledger_entries (id, journal_id, account_id, booking_id, direction, amount_cents, currency, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        `le_${crypto.randomUUID()}`,
        journalId,
        line.accountId,
        line.bookingId ?? null,
        line.direction,
        line.amountCents,
        line.currency,
        line.description,
      ]
    )
  }
}

export async function getOrgPayableAccountId(db: DbClient, orgId: string, currency = 'USD'): Promise<string> {
  const row = await queryOne<{ id: string }>(
    db,
    `SELECT id FROM ledger_accounts WHERE org_id = $1 AND code = 'HOTEL_PAYABLE' AND currency = $2`,
    [orgId, currency]
  )
  if (row) return row.id

  const newId = `acct_${orgId}_payable_${currency.toLowerCase()}`
  await db.query(
    `INSERT INTO ledger_accounts (id, org_id, code, name, account_type, currency)
     VALUES ($1, $2, 'HOTEL_PAYABLE', $3, 'LIABILITY', $4) ON CONFLICT DO NOTHING`,
    [newId, orgId, `Hotel Payable (${orgId})`, currency]
  )
  return newId
}

export async function verifyLedgerAndReconcile(db: DbClient): Promise<{
  balanced: boolean
  journalCount: number
  unbalancedJournals: { journal_id: string; currency: string; debit: number; credit: number }[]
  pspSucceededCents: number
  cashClearingNetCents: number
  pspReconciled: boolean
}> {
  const journalRows = await queryAll<{
    journal_id: string
    currency: string
    debit_sum: string
    credit_sum: string
  }>(
    db,
    `SELECT
       journal_id,
       currency,
       SUM(CASE WHEN direction = 'DEBIT' THEN amount_cents ELSE 0 END) AS debit_sum,
       SUM(CASE WHEN direction = 'CREDIT' THEN amount_cents ELSE 0 END) AS credit_sum
     FROM ledger_entries
     GROUP BY journal_id, currency`
  )

  const unbalancedJournals = journalRows
    .filter((r) => Number(r.debit_sum) !== Number(r.credit_sum))
    .map((r) => ({
      journal_id: r.journal_id,
      currency: r.currency,
      debit: Number(r.debit_sum),
      credit: Number(r.credit_sum),
    }))

  const pspRow = await queryOne<{ total: string }>(
    db,
    `SELECT COALESCE(SUM(amount_cents), 0) AS total
     FROM payment_intents
     WHERE status = 'SUCCEEDED'`
  )

  const cashRow = await queryOne<{ net: string }>(
    db,
    `SELECT COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount_cents ELSE -amount_cents END), 0) AS net
     FROM ledger_entries
     WHERE account_id = 'acct_platform_cash'`
  )

  const pspSucceededCents = Number(pspRow?.total || 0)
  const cashClearingNetCents = Number(cashRow?.net || 0)

  return {
    balanced: unbalancedJournals.length === 0,
    journalCount: journalRows.length,
    unbalancedJournals,
    pspSucceededCents,
    cashClearingNetCents,
    pspReconciled: pspSucceededCents === cashClearingNetCents,
  }
}
