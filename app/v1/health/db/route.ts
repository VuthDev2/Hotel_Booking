import { NextResponse } from 'next/server'
import { ensurePgSeeded, getPgPool } from '@/lib/engine/pg'

export async function GET() {
  try {
    const seedRes = await ensurePgSeeded()
    const pool = getPgPool()
    const versionRes = await pool.query<{ version: string }>('SELECT version()')
    const countsRes = await pool.query<{ hotels: string; rooms: string; bookings: string; ledger_entries: string }>(`
      SELECT
        (SELECT COUNT(*) FROM hotels) AS hotels,
        (SELECT COUNT(*) FROM room_types) AS rooms,
        (SELECT COUNT(*) FROM bookings) AS bookings,
        (SELECT COUNT(*) FROM ledger_entries) AS ledger_entries
    `)
    return NextResponse.json({
      ok: true,
      engine: 'postgresql',
      version: versionRes.rows[0]?.version,
      seeded: seedRes.seeded,
      counts: countsRes.rows[0],
    })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'PostgreSQL connection failed' },
      { status: 500 }
    )
  }
}
