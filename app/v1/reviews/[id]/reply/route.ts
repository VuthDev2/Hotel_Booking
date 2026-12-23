import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryOne } from '@/lib/engine/pg'

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params
  const pool = getPgPool()
  await ensurePgSeeded()

  const review = await queryOne<{ id: string; org_id: string }>(
    pool,
    `SELECT r.id, h.org_id FROM reviews r JOIN hotels h ON h.id = r.hotel_id WHERE r.id = $1`,
    [id]
  )

  if (!review) {
    return NextResponse.json({ error: 'Review not found' }, { status: 404 })
  }

  const auth = requireAuth(req.headers, ['HOTEL_OPERATOR', 'PLATFORM_ADMIN'], review.org_id)
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  try {
    const body = (await req.json()) as { reply?: string }
    if (!body.reply?.trim()) {
      return NextResponse.json({ error: 'Reply text is required' }, { status: 400 })
    }

    await pool.query('UPDATE reviews SET reply = $1, replied_at = NOW() WHERE id = $2', [
      body.reply.trim(),
      review.id,
    ])

    return NextResponse.json({ ok: true, review_id: review.id, reply: body.reply.trim() })
  } catch {
    return NextResponse.json({ error: 'Invalid reply payload' }, { status: 400 })
  }
}
