import { NextRequest, NextResponse } from 'next/server'
import { parseStartAppParam } from '@/lib/engine/auth'
import { ensurePgSeeded, getPgPool, queryAll } from '@/lib/engine/pg'

export async function POST(req: NextRequest) {
  try {
    const update = (await req.json()) as {
      message?: {
        chat?: { id: number }
        from?: { id: number; first_name?: string; username?: string }
        text?: string
      }
    }

    const text = update.message?.text?.trim() || ''
    const chatId = update.message?.chat?.id
    const tgUserId = update.message?.from?.id

    const pool = getPgPool()
    await ensurePgSeeded()

    let replyText = 'Welcome to Staywise! Tap "Open Staywise" below to search stays and manage your vouchers.'

    if (text.startsWith('/start')) {
      const param = text.split(/\s+/)[1]
      const attr = parseStartAppParam(param)
      if (attr?.type === 'hotel') {
        replyText = `Opening ${attr.value} in Staywise Mini App.`
      } else if (attr?.type === 'booking') {
        replyText = `Retrieving voucher for booking ${attr.value}.`
      } else if (attr?.type === 'promo') {
        replyText = `Promo code ${attr.value} applied to your Staywise session!`
      }
    } else if (text === '/trips' && tgUserId) {
      const rows = await queryAll<{
        reference_code: string
        status: string
        hotel_name: string
        check_in: string
        check_out: string
      }>(
        pool,
        `SELECT b.reference_code, b.status, h.name AS hotel_name,
                TO_CHAR(b.check_in, 'YYYY-MM-DD') AS check_in,
                TO_CHAR(b.check_out, 'YYYY-MM-DD') AS check_out
         FROM bookings b
         JOIN users u ON u.id = b.user_id
         JOIN hotels h ON h.id = b.hotel_id
         WHERE u.telegram_user_id = $1
         ORDER BY b.created_at DESC LIMIT 5`,
        [tgUserId]
      )

      replyText =
        rows.length > 0
          ? rows
              .map((r) => `• ${r.reference_code} (${r.status}) — ${r.hotel_name} (${r.check_in} → ${r.check_out})`)
              .join('\n')
          : 'You have no trips yet. Open the Staywise Mini App to book your next stay!'
    }

    return NextResponse.json({
      method: 'sendMessage',
      chat_id: chatId,
      text: replyText,
    })
  } catch {
    return NextResponse.json({ error: 'Invalid Telegram update' }, { status: 400 })
  }
}
