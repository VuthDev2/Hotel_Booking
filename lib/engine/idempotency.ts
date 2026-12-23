import crypto from 'node:crypto'
import { queryOne, type DbClient } from './pg'

export interface IdempotencyCheckResult {
  hit: boolean
  conflict?: boolean
  statusCode?: number
  responseBody?: unknown
}

export function hashPayload(payload: unknown): string {
  const canonical = JSON.stringify(payload ?? {})
  return crypto.createHash('sha256').update(canonical).digest('hex')
}

export async function checkIdempotencyKey(
  db: DbClient,
  params: { key: string; route: string; actorId: string; payload: unknown }
): Promise<IdempotencyCheckResult> {
  const requestHash = hashPayload(params.payload)
  const existing = await queryOne<{ request_hash: string; status_code: number; response_body: string }>(
    db,
    `SELECT request_hash, status_code, response_body
     FROM idempotency_keys
     WHERE key = $1 AND route = $2 AND actor_id = $3`,
    [params.key, params.route, params.actorId]
  )

  if (!existing) return { hit: false }
  if (existing.request_hash !== requestHash) return { hit: true, conflict: true }

  return {
    hit: true,
    conflict: false,
    statusCode: existing.status_code,
    responseBody: JSON.parse(existing.response_body),
  }
}

export async function saveIdempotencyKey(
  db: DbClient,
  params: {
    key: string
    route: string
    actorId: string
    payload: unknown
    statusCode: number
    responseBody: unknown
  }
): Promise<void> {
  const requestHash = hashPayload(params.payload)
  await db.query(
    `INSERT INTO idempotency_keys (key, route, actor_id, request_hash, status_code, response_body)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [params.key, params.route, params.actorId, requestHash, params.statusCode, JSON.stringify(params.responseBody)]
  )
}
