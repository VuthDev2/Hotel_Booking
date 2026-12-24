# Staywise (SRS-THB-2.0-GA) — Production Deployment Guide

This guide covers deploying **Staywise** for real hotel clients, connecting **pgAdmin 4** to cloud PostgreSQL, and enabling live **Telegram + Cambodia (Bakong KHQR / ABA PayWay)** payments.

---

## 1. Production Environment Variables
Set these in your hosting provider (Vercel, Railway, Fly.io, or VPS):

```env
DATABASE_URL="postgresql://<user>:<password>@<cloud-pg-host>:5432/staywise?sslmode=require"
SESSION_SIGNING_SECRET="<64-char-random-hex>"
TELEGRAM_BOT_TOKEN="<your-botfather-token>"
NEXT_PUBLIC_TELEGRAM_BOT_USERNAME="<your_bot_username>"
CRON_SECRET="<32-char-random-hex>"
WEBHOOK_SECRET_STRIPE="<stripe-webhook-secret>"
WEBHOOK_SECRET_LOCAL_RAILS="<bakong-or-aba-payway-webhook-secret>"
```

> **Security defaults enforced in `NODE_ENV=production`:**
> - `/v1/auth/demo`, `/v1/auth/telegram-dev`, and `/v1/checkout/simulate` automatically return `403 Forbidden`.
> - Quick-fill demo buttons are hidden on the Sign In screen.
> - `SESSION_SIGNING_SECRET` is strictly required (no fallback).

---

## 2. Cloud PostgreSQL & pgAdmin 4
1. Provision a managed PostgreSQL 16+ database (Neon, Supabase, Railway, or AWS RDS) with automated backups (`RPO <= 5m`).
2. Apply the production schema:
   ```bash
   psql "$DATABASE_URL" -f db/schema.sql
   ```
3. In **pgAdmin 4**, right-click **Servers → Register → Server**, enter your cloud PostgreSQL host, port `5432`, SSL mode `Require`, and credentials to manage hotels, bookings, FPCS status, and ledger journals live.

---

## 3. Hold-Expiry Background Worker
`vercel.json` schedules `POST /v1/jobs/expire-holds` every minute (`* * * * *`).
If self-hosting (VPS / Docker), run a 1-minute cron:
```bash
* * * * * curl -s -X POST https://your-domain.com/v1/jobs/expire-holds -H "Authorization: Bearer $CRON_SECRET"
```

---

## 4. Telegram Bot & Mini App (`@BotFather`)
Once your production domain `https://your-domain.com` is live:
1. `/setdomain` → `your-domain.com`
2. `/setmenubutton` or `/editapp` → `https://your-domain.com/guest`
3. Register webhook:
   ```text
   https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook?url=https://your-domain.com/v1/telegram/webhook
   ```

---

## 5. Verification Before Going Live
Run the full SRS release-gate suite against a test database:
```bash
npm run test:gates
```
All 5 gates (**Auth**, **20x Concurrency**, **Hold Expiry**, **Idempotency**, and **Double-Entry Ledger**) must pass.
