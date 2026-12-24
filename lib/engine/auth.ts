import crypto from 'node:crypto'
import { ensurePgSeeded, getPgPool, queryOne, withPgTransaction, type DbClient } from './pg'

export type RbacRole = 'GUEST' | 'HOTEL_OPERATOR' | 'FINANCE_SUPPORT' | 'PLATFORM_ADMIN'

export interface SessionClaims {
  sub: string // internal user_id
  tgId?: number
  role: RbacRole
  orgId: string | null
  mfaVerified: boolean
  jti: string
  iat: number
  exp: number
}

export interface StartAppAttribution {
  type: 'hotel' | 'booking' | 'promo' | 'unknown'
  value: string
  raw: string
}

const SESSION_TTL_SECONDS = 3600 // 1 hour short-lived rotatable token
const REFRESH_TTL_DAYS = 14
const AUTH_DATE_MAX_SKEW_SECONDS = 300 // 5 minutes per FR-AUTH-01

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${derived}`
}

export function verifyPassword(password: string, storedHash?: string | null): boolean {
  if (!storedHash || !storedHash.includes(':')) return false
  const [salt, keyHex] = storedHash.split(':')
  if (!salt || !keyHex) return false
  const derived = crypto.scryptSync(password, salt, 64)
  const storedBuf = Buffer.from(keyHex, 'hex')
  return derived.length === storedBuf.length && crypto.timingSafeEqual(derived, storedBuf)
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex')
}

export async function issueRefreshToken(db: DbClient, userId: string): Promise<string> {
  const rawToken = `rt_${crypto.randomBytes(32).toString('hex')}`
  const tokenHash = hashToken(rawToken)
  const expiresAt = new Date(Date.now() + REFRESH_TTL_DAYS * 86_400_000).toISOString()
  await db.query(
    `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
     VALUES ($1, $2, $3, $4::timestamptz)`,
    [`rtk_${crypto.randomUUID().slice(0, 12)}`, userId, tokenHash, expiresAt]
  )
  return rawToken
}

export async function rotateRefreshToken(rawRefreshToken: string): Promise<{
  ok: true
  accessToken: string
  refreshToken: string
  claims: SessionClaims
} | { ok: false; error: string }> {
  const tokenHash = hashToken(rawRefreshToken)
  return withPgTransaction(async (tx) => {
    const row = await queryOne<{ id: string; user_id: string; expires_at: Date | string; revoked_at: Date | string | null }>(
      tx,
      `SELECT id, user_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
      [tokenHash]
    )
    if (!row || row.revoked_at || new Date(row.expires_at).getTime() <= Date.now()) {
      return { ok: false, error: 'Invalid or expired refresh token' }
    }

    await tx.query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1', [row.id])

    const user = await queryOne<{ id: string; telegram_user_id: number | null }>(
      tx,
      'SELECT id, telegram_user_id FROM users WHERE id = $1',
      [row.user_id]
    )
    if (!user) return { ok: false, error: 'User not found' }

    const mem = await queryOne<{ role: RbacRole; org_id: string | null; mfa_enabled: boolean }>(
      tx,
      'SELECT role, org_id, mfa_enabled FROM org_memberships WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1',
      [user.id]
    )

    const { token: accessToken, claims } = issueSessionToken({
      sub: user.id,
      tgId: user.telegram_user_id ? Number(user.telegram_user_id) : undefined,
      role: mem?.role ?? 'GUEST',
      orgId: mem?.org_id ?? null,
      mfaVerified: true,
    })
    const refreshToken = await issueRefreshToken(tx, user.id)
    return { ok: true, accessToken, refreshToken, claims }
  })
}

export async function revokeRefreshToken(rawRefreshToken: string): Promise<void> {
  const pool = getPgPool()
  await pool.query('UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1', [
    hashToken(rawRefreshToken),
  ])
}

function getSessionSecret(): string {
  const secret = process.env.SESSION_SIGNING_SECRET
  if (!secret && process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SIGNING_SECRET must be set in production')
  }
  return secret || 'staywise-dev-session-secret-rotate-in-prod'
}

export function getTelegramBotToken(): string {
  return process.env.TELEGRAM_BOT_TOKEN || 'test-telegram-bot-token-srs-2-0'
}

/**
 * FR-AUTH-01: Verifies Telegram Mini App `initData` using HMAC-SHA256
 * with key = HMAC_SHA256("WebAppData", botToken) and checks auth_date skew.
 */
export function verifyTelegramInitData(
  initDataRaw: string,
  botToken: string = getTelegramBotToken(),
  nowSeconds: number = Math.floor(Date.now() / 1000)
): {
  valid: boolean
  reason?: string
  telegramUser?: { id: number; first_name: string; last_name?: string; username?: string }
  startParam?: string
  authDate?: number
} {
  if (!initDataRaw || typeof initDataRaw !== 'string') {
    return { valid: false, reason: 'Missing initData' }
  }

  const params = new URLSearchParams(initDataRaw)
  const hash = params.get('hash')
  if (!hash) {
    return { valid: false, reason: 'Missing hash in initData' }
  }

  const authDateStr = params.get('auth_date')
  const authDate = authDateStr ? Number(authDateStr) : NaN
  if (!Number.isFinite(authDate)) {
    return { valid: false, reason: 'Invalid auth_date' }
  }

  if (Math.abs(nowSeconds - authDate) > AUTH_DATE_MAX_SKEW_SECONDS) {
    return { valid: false, reason: 'initData auth_date expired or skewed' }
  }

  const pairs: string[] = []
  params.forEach((value, key) => {
    if (key !== 'hash') pairs.push(`${key}=${value}`)
  })
  pairs.sort()
  const dataCheckString = pairs.join('\n')

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest()
  const computedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex')

  const hashBuf = Buffer.from(hash, 'hex')
  const computedBuf = Buffer.from(computedHash, 'hex')
  if (hashBuf.length !== computedBuf.length || !crypto.timingSafeEqual(hashBuf, computedBuf)) {
    return { valid: false, reason: 'Invalid initData HMAC signature' }
  }

  const userJson = params.get('user')
  if (!userJson) {
    return { valid: false, reason: 'Missing user payload in initData' }
  }

  try {
    const telegramUser = JSON.parse(userJson) as {
      id: number
      first_name: string
      last_name?: string
      username?: string
    }
    if (!telegramUser.id) {
      return { valid: false, reason: 'Missing telegram user id' }
    }
    return {
      valid: true,
      telegramUser,
      startParam: params.get('start_param') ?? undefined,
      authDate,
    }
  } catch {
    return { valid: false, reason: 'Malformed user JSON in initData' }
  }
}

/**
 * Verifies official Telegram Login Widget callback payload using
 * secret_key = SHA256(botToken) and HMAC-SHA256(data_check_string, secret_key).
 */
export function verifyTelegramWidgetData(
  payload: Record<string, string | number | undefined>,
  botToken: string = getTelegramBotToken(),
  nowSeconds: number = Math.floor(Date.now() / 1000)
): {
  valid: boolean
  reason?: string
  telegramUser?: { id: number; first_name: string; last_name?: string; username?: string }
} {
  const hash = typeof payload.hash === 'string' ? payload.hash : ''
  const authDate = Number(payload.auth_date)
  const id = Number(payload.id)

  if (!hash || !Number.isFinite(authDate) || !Number.isFinite(id)) {
    return { valid: false, reason: 'Missing required Telegram widget fields' }
  }
  if (Math.abs(nowSeconds - authDate) > AUTH_DATE_MAX_SKEW_SECONDS) {
    return { valid: false, reason: 'Telegram widget auth_date expired' }
  }

  const pairs = Object.entries(payload)
    .filter(([k, v]) => k !== 'hash' && v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${v}`)
    .sort()

  const dataCheckString = pairs.join('\n')
  const secretKey = crypto.createHash('sha256').update(botToken).digest()
  const computedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex')

  const a = Buffer.from(hash, 'hex')
  const b = Buffer.from(computedHash, 'hex')
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'Invalid Telegram widget signature' }
  }

  return {
    valid: true,
    telegramUser: {
      id,
      first_name: String(payload.first_name || 'Telegram'),
      last_name: payload.last_name ? String(payload.last_name) : undefined,
      username: payload.username ? String(payload.username) : undefined,
    },
  }
}

/**
 * Helper to sign synthetic initData for tests & local Mini App simulation.
 */
export function signTelegramInitData(
  payload: {
    user: { id: number; first_name: string; last_name?: string; username?: string }
    auth_date: number
    start_param?: string
  },
  botToken: string = getTelegramBotToken()
): string {
  const params = new URLSearchParams()
  params.set('auth_date', String(payload.auth_date))
  params.set('user', JSON.stringify(payload.user))
  if (payload.start_param) params.set('start_param', payload.start_param)

  const pairs: string[] = []
  params.forEach((value, key) => pairs.push(`${key}=${value}`))
  pairs.sort()
  const dataCheckString = pairs.join('\n')

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest()
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex')
  params.set('hash', hash)
  return params.toString()
}

/**
 * FR-AUTH-03: Parse Telegram startapp deep links (hotel_<slug>, booking_<ref>, promo_<code>)
 */
export function parseStartAppParam(startParam?: string | null): StartAppAttribution | null {
  if (!startParam) return null
  if (startParam.startsWith('hotel_')) {
    return { type: 'hotel', value: startParam.slice('hotel_'.length), raw: startParam }
  }
  if (startParam.startsWith('booking_')) {
    return { type: 'booking', value: startParam.slice('booking_'.length), raw: startParam }
  }
  if (startParam.startsWith('promo_')) {
    return { type: 'promo', value: startParam.slice('promo_'.length).toUpperCase(), raw: startParam }
  }
  return { type: 'unknown', value: startParam, raw: startParam }
}

export function issueSessionToken(claims: Omit<SessionClaims, 'jti' | 'iat' | 'exp'>): {
  token: string
  claims: SessionClaims
} {
  const now = Math.floor(Date.now() / 1000)
  const fullClaims: SessionClaims = {
    ...claims,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  }
  const body = Buffer.from(JSON.stringify(fullClaims), 'utf8').toString('base64url')
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url')
  return { token: `${body}.${sig}`, claims: fullClaims }
}

export function verifySessionToken(token?: string | null): SessionClaims | null {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [body, sig] = parts
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url')
  const sigBuf = Buffer.from(sig)
  const expBuf = Buffer.from(expectedSig)
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null
  }
  try {
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionClaims
    const now = Math.floor(Date.now() / 1000)
    if (!claims.sub || !claims.role || claims.exp < now) {
      return null
    }
    return claims
  } catch {
    return null
  }
}

export function extractBearerToken(headers: Headers): string | null {
  const auth = headers.get('authorization') || headers.get('Authorization')
  if (auth?.startsWith('Bearer ')) return auth.slice(7).trim()

  const cookieHeader = headers.get('cookie') || headers.get('Cookie')
  if (cookieHeader) {
    for (const part of cookieHeader.split(';')) {
      const [k, ...rest] = part.trim().split('=')
      if (k === 'staywise_access') {
        return decodeURIComponent(rest.join('='))
      }
    }
  }
  return null
}

/**
 * FR-AUTH-02: Bind telegram_user_id to internal user_id and org-scoped RBAC roles.
 */
export async function resolveOrCreateTelegramUser(telegramUser: {
  id: number
  first_name: string
  last_name?: string
  username?: string
}): Promise<{ userId: string; fullName: string; role: RbacRole; orgId: string | null; mfaEnabled: boolean }> {
  const pool = getPgPool()
  await ensurePgSeeded()

  const existing = await queryOne<{ id: string; full_name: string }>(
    pool,
    'SELECT id, full_name FROM users WHERE telegram_user_id = $1',
    [telegramUser.id]
  )

  if (existing) {
    const mem = await queryOne<{ role: RbacRole; org_id: string | null; mfa_enabled: boolean }>(
      pool,
      'SELECT role, org_id, mfa_enabled FROM org_memberships WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1',
      [existing.id]
    )

    return {
      userId: existing.id,
      fullName: existing.full_name,
      role: mem?.role ?? 'GUEST',
      orgId: mem?.org_id ?? null,
      mfaEnabled: Boolean(mem?.mfa_enabled),
    }
  }

  const userId = `usr_tg_${telegramUser.id}`
  const fullName = [telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ') || 'Telegram Guest'
  const initials =
    fullName
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'TG'

  await pool.query(
    `INSERT INTO users (id, telegram_user_id, telegram_username, full_name, avatar_initials)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
    [userId, telegramUser.id, telegramUser.username ?? null, fullName, initials]
  )

  await pool.query(
    `INSERT INTO org_memberships (id, user_id, org_id, role, mfa_enabled)
     VALUES ($1, $2, NULL, 'GUEST', FALSE) ON CONFLICT DO NOTHING`,
    [`mem_tg_${telegramUser.id}`, userId]
  )

  return { userId, fullName, role: 'GUEST', orgId: null, mfaEnabled: false }
}

/**
 * RBAC & Org-scoping guard for API endpoints.
 */
export function requireAuth(
  headers: Headers,
  allowedRoles?: RbacRole[],
  requiredOrgId?: string
): { ok: true; claims: SessionClaims } | { ok: false; status: 401 | 403; error: string } {
  const token = extractBearerToken(headers)
  const claims = verifySessionToken(token)
  if (!claims) {
    return { ok: false, status: 401, error: 'Unauthorized: missing or invalid session token' }
  }
  if (allowedRoles && !allowedRoles.includes(claims.role)) {
    return { ok: false, status: 403, error: `Forbidden: role ${claims.role} cannot access this resource` }
  }
  if (claims.role === 'PLATFORM_ADMIN' && !claims.mfaVerified) {
    return { ok: false, status: 403, error: 'Forbidden: MFA verification required for Platform Admin' }
  }
  if (requiredOrgId && claims.role === 'HOTEL_OPERATOR' && claims.orgId !== requiredOrgId) {
    return { ok: false, status: 403, error: 'Forbidden: cross-organization access denied' }
  }
  return { ok: true, claims }
}
