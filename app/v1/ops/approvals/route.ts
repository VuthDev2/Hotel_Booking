import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryAll, queryOne } from '@/lib/engine/pg'

type AuditApprovalRow = {
  id: string
  actor_user_id: string
  org_id: string | null
  action: string
  target_type: string
  target_id: string
  metadata_json: string
  created_at: string
}

export async function GET(req: NextRequest) {
  const auth = requireAuth(req.headers, ['PLATFORM_ADMIN', 'FINANCE_SUPPORT'])
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const pool = getPgPool()
  await ensurePgSeeded()

  const rows = await queryAll<AuditApprovalRow>(
    pool,
    `SELECT id, actor_user_id, org_id, action, target_type, target_id, metadata_json, created_at
     FROM audit_logs
     WHERE action IN ('APPROVAL_REQUESTED', 'APPROVAL_APPROVED', 'APPROVAL_REJECTED')
     ORDER BY created_at DESC
     LIMIT 100`
  )

  const resolvedIds = new Set<string>()
  for (const r of rows) {
    if (r.action === 'APPROVAL_APPROVED' || r.action === 'APPROVAL_REJECTED') {
      try {
        const meta = JSON.parse(r.metadata_json || '{}') as { request_audit_id?: string }
        if (meta.request_audit_id) resolvedIds.add(meta.request_audit_id)
      } catch {
        // Ignore malformed metadata
      }
    }
  }

  const pending = rows
    .filter((r) => r.action === 'APPROVAL_REQUESTED' && !resolvedIds.has(r.id))
    .map((r) => {
      let meta: Record<string, unknown> = {}
      try {
        meta = JSON.parse(r.metadata_json || '{}')
      } catch {
        meta = {}
      }
      return {
        id: r.id,
        booking_id: r.target_id,
        reference_code: String(meta.reference_code || r.target_id),
        guest_name: String(meta.guest_name || 'Guest'),
        reason: String(meta.reason || 'Refund / discount review'),
        requested_by: String(meta.requested_by || 'Front Desk'),
        created_at: r.created_at,
      }
    })

  return NextResponse.json({ pending })
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req.headers, ['HOTEL_OPERATOR', 'PLATFORM_ADMIN'])
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const pool = getPgPool()
  await ensurePgSeeded()

  const body = (await req.json()) as {
    booking_id: string
    reason?: string
  }
  if (!body.booking_id) {
    return NextResponse.json({ error: 'booking_id is required' }, { status: 400 })
  }

  const booking = await queryOne<{ id: string; org_id: string; reference_code: string; guest_name: string }>(
    pool,
    `SELECT b.id, b.org_id, b.reference_code, u.full_name AS guest_name
     FROM bookings b
     JOIN users u ON u.id = b.user_id
     WHERE b.id = $1 OR b.reference_code = $1`,
    [body.booking_id]
  )
  if (!booking) {
    return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
  }

  const id = `aud_req_${crypto.randomUUID()}`
  await pool.query(
    `INSERT INTO audit_logs (id, actor_user_id, org_id, action, target_type, target_id, metadata_json, request_id)
     VALUES ($1, $2, $3, 'APPROVAL_REQUESTED', 'booking', $4, $5, $6)`,
    [
      id,
      auth.claims.sub,
      booking.org_id,
      booking.id,
      JSON.stringify({
        reference_code: booking.reference_code,
        guest_name: booking.guest_name,
        reason: body.reason?.trim() || 'Refund / discount review requested by Front Desk',
        requested_by: auth.claims.role === 'HOTEL_OPERATOR' ? 'Front Desk' : 'Admin',
      }),
      `req_${crypto.randomUUID().slice(0, 8)}`,
    ]
  )

  return NextResponse.json({ ok: true, id, reference_code: booking.reference_code }, { status: 201 })
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req.headers, ['PLATFORM_ADMIN'])
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  const pool = getPgPool()
  await ensurePgSeeded()

  const body = (await req.json()) as {
    request_audit_id: string
    booking_id: string
    decision: 'APPROVE' | 'REJECT'
    note?: string
  }
  if (!body.request_audit_id || !body.booking_id || !['APPROVE', 'REJECT'].includes(body.decision)) {
    return NextResponse.json({ error: 'Invalid approval resolution payload' }, { status: 400 })
  }

  const action = body.decision === 'APPROVE' ? 'APPROVAL_APPROVED' : 'APPROVAL_REJECTED'
  const id = `aud_res_${crypto.randomUUID()}`
  await pool.query(
    `INSERT INTO audit_logs (id, actor_user_id, org_id, action, target_type, target_id, metadata_json, request_id)
     VALUES ($1, $2, 'org_mori', $3, 'booking', $4, $5, $6)`,
    [
      id,
      auth.claims.sub,
      action,
      body.booking_id,
      JSON.stringify({
        request_audit_id: body.request_audit_id,
        decision: body.decision,
        note: body.note?.trim() || null,
      }),
      `req_${crypto.randomUUID().slice(0, 8)}`,
    ]
  )

  return NextResponse.json({ ok: true, id, action })
}
