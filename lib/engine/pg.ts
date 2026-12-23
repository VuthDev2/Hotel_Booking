import { Pool, type PoolClient, type QueryResultRow } from 'pg'
import crypto from 'node:crypto'

export type DbClient = Pool | PoolClient

let pool: Pool | null = null
let activeUrl: string | null = null

export function getPgPool(): Pool {
  const connectionString =
    process.env.DATABASE_URL || 'postgresql://macos@127.0.0.1:5432/staywise'
  if (pool && activeUrl === connectionString) return pool
  if (pool) {
    void pool.end().catch(() => {})
  }
  activeUrl = connectionString
  pool = new Pool({
    connectionString,
    max: 25,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  })
  return pool
}

export async function resetPgPoolForTests(connectionString: string): Promise<void> {
  process.env.DATABASE_URL = connectionString
  if (pool) {
    await pool.end().catch(() => {})
    pool = null
    activeUrl = null
  }
}

export async function queryOne<T extends QueryResultRow = Record<string, unknown>>(
  client: DbClient,
  sql: string,
  params: unknown[] = []
): Promise<T | undefined> {
  const res = await client.query<T>(sql, params)
  return res.rows[0]
}

export async function queryAll<T extends QueryResultRow = Record<string, unknown>>(
  client: DbClient,
  sql: string,
  params: unknown[] = []
): Promise<T[]> {
  const res = await client.query<T>(sql, params)
  return res.rows
}

/**
 * Executes `fn` inside a PostgreSQL ACID transaction (`BEGIN` ... `COMMIT` / `ROLLBACK`).
 * Supports row-level `SELECT ... FOR UPDATE` locking.
 */
export async function withPgTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPgPool().connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

export async function ensurePgSeeded(): Promise<{ seeded: boolean; hotelCount: number }> {
  const p = getPgPool()
  const existing = await p.query<{ cnt: string }>('SELECT COUNT(*) AS cnt FROM hotels')
  const count = Number(existing.rows[0]?.cnt || 0)
  if (count > 0) {
    return { seeded: false, hotelCount: count }
  }

  await withPgTransaction(async (tx) => {
    const check = await tx.query<{ cnt: string }>('SELECT COUNT(*) AS cnt FROM hotels')
    if (Number(check.rows[0]?.cnt || 0) > 0) return

    await tx.query(`
      INSERT INTO organizations (id, name, slug, status, payout_currency, payout_account_mask)
      VALUES
        ('org_mori', 'Mori Hospitality', 'mori-hospitality', 'ACTIVE', 'USD', '•••• 4831'),
        ('org_nordic', 'Nordic Stays', 'nordic-stays', 'ACTIVE', 'USD', '•••• 9104')
      ON CONFLICT DO NOTHING
    `)

    const defaultSalt = 'staywise2026salt'
    const defaultHash = `${defaultSalt}:${crypto.scryptSync('Staywise2026!', defaultSalt, 64).toString('hex')}`

    await tx.query(
      `INSERT INTO users (id, telegram_user_id, telegram_username, full_name, email, password_hash, avatar_initials)
       VALUES
         ('usr_guest_avery', 1001001, 'avery_travel', 'Avery Morgan', 'avery@staywise.travel', $1, 'AM'),
         ('usr_guest_sofia', 1001002, 'sofia_c', 'Sofia Chen', 'sofia@example.com', $1, 'SC'),
         ('usr_guest_luca', 1001003, 'luca_m', 'Luca Moretti', 'luca@example.com', $1, 'LM'),
         ('usr_op_jamie', 2001001, 'jamie_mori', 'Jamie Lee', 'jamie@morihospitality.jp', $1, 'JL'),
         ('usr_op_freja', 2001002, 'freja_nordic', 'Freja Lind', 'freja@nordicstays.dk', $1, 'FL'),
         ('usr_fin_riley', 3001001, 'riley_fin', 'Riley Chen', 'riley@staywise.travel', $1, 'RC'),
         ('usr_adm_alex', 4001001, 'alex_admin', 'Alex Morgan', 'alex@staywise.travel', $1, 'AM')
       ON CONFLICT DO NOTHING`,
      [defaultHash]
    )

    await tx.query(`
      INSERT INTO org_memberships (id, user_id, org_id, role, mfa_enabled, mfa_secret)
      VALUES
        ('mem_guest_1', 'usr_guest_avery', NULL, 'GUEST', FALSE, NULL),
        ('mem_guest_2', 'usr_guest_sofia', NULL, 'GUEST', FALSE, NULL),
        ('mem_guest_3', 'usr_guest_luca', NULL, 'GUEST', FALSE, NULL),
        ('mem_op_mori', 'usr_op_jamie', 'org_mori', 'HOTEL_OPERATOR', FALSE, NULL),
        ('mem_op_nordic', 'usr_op_freja', 'org_nordic', 'HOTEL_OPERATOR', FALSE, NULL),
        ('mem_fin_1', 'usr_fin_riley', NULL, 'FINANCE_SUPPORT', TRUE, 'JBSWY3DPEHPK3PXP'),
        ('mem_adm_1', 'usr_adm_alex', NULL, 'PLATFORM_ADMIN', TRUE, 'JBSWY3DPEHPK3PXP')
      ON CONFLICT DO NOTHING
    `)

    await tx.query(`
      INSERT INTO hotels (
        id, org_id, slug, name, city, country, latitude, longitude, timezone, currency,
        rating, review_count, amenities_json, cancellation_cutoff_hours, cancellation_policy,
        description, image_key, status
      ) VALUES
        ('htl_mori', 'org_mori', 'mori-house-kyoto', 'Mori House Kyoto', 'Kyoto', 'Japan', 35.0037, 135.7785, 'Asia/Tokyo', 'USD', 4.92, 214, '["Fast Wi-Fi","Soaking bath","Local breakfast"]', 48, 'FREE_48H', 'A serene 18-room machiya-inspired sanctuary in Gion.', 'mori', 'LIVE'),
        ('htl_aster', 'org_nordic', 'the-aster-house', 'The Aster House', 'Copenhagen', 'Denmark', 55.6696, 12.5515, 'Europe/Copenhagen', 'USD', 4.86, 112, '["Fast Wi-Fi","Local breakfast","Courtyard garden"]', 24, 'MODERATE_24H', 'Warm Nordic minimalism in Vesterbro.', 'aster', 'LIVE'),
        ('htl_river', 'org_mori', 'riverside-still', 'Riverside Still', 'Kyoto', 'Japan', 35.0116, 135.6761, 'Asia/Tokyo', 'USD', 4.78, 89, '["Fast Wi-Fi","Soaking bath","River view"]', 48, 'FREE_48H', 'Intimate riverside retreat in Arashiyama.', 'river', 'LIVE'),
        ('htl_angkor', 'org_mori', 'angkor-pavilion-siem-reap', 'Angkor Pavilion', 'Siem Reap', 'Cambodia', 13.3633, 103.8564, 'Asia/Phnom_Penh', 'USD', 4.94, 168, '["Fast Wi-Fi","Saltwater pool","KHQR accepted","FPCS express"]', 48, 'FREE_48H', 'Minimalist Khmer-modernist sanctuary minutes from Angkor Wat.', 'mori', 'LIVE'),
        ('htl_mekong', 'org_mori', 'mekong-house-phnom-penh', 'Mekong House', 'Phnom Penh', 'Cambodia', 11.5681, 104.9317, 'Asia/Phnom_Penh', 'USD', 4.88, 94, '["Fast Wi-Fi","Riverfront terrace","KHQR accepted","FPCS express"]', 24, 'MODERATE_24H', 'Calm riverside suites along Sisowath Quay.', 'river', 'LIVE')
      ON CONFLICT DO NOTHING
    `)

    await tx.query(`
      INSERT INTO room_types (id, hotel_id, name, max_occupancy, total_units, base_rate_cents, meal_plan, amenities_json, color_token)
      VALUES
        ('rm_mori_garden', 'htl_mori', 'Garden Suite', 2, 6, 32000, 'BREAKFAST_INCLUDED', '["Soaking bath"]', 'room-sage'),
        ('rm_mori_corner', 'htl_mori', 'Corner King', 2, 6, 26500, 'ROOM_ONLY', '["Fast Wi-Fi"]', 'room-blue'),
        ('rm_aster_courtyard', 'htl_aster', 'Courtyard Room', 2, 8, 24800, 'BREAKFAST_INCLUDED', '["Courtyard garden"]', 'room-rose'),
        ('rm_river_still', 'htl_river', 'Arashiyama Twin', 2, 2, 27600, 'ROOM_ONLY', '["River view"]', 'room-amber'),
        ('rm_angkor_courtyard', 'htl_angkor', 'Teak Courtyard King', 2, 6, 16500, 'BREAKFAST_INCLUDED', '["Saltwater pool"]', 'room-sage'),
        ('rm_angkor_villa', 'htl_angkor', 'Pavilion Pool Suite', 4, 3, 24000, 'HALF_BOARD', '["Private plunge pool"]', 'room-amber'),
        ('rm_mekong_river', 'htl_mekong', 'Mekong River Studio', 2, 5, 14500, 'BREAKFAST_INCLUDED', '["River view"]', 'room-blue')
      ON CONFLICT DO NOTHING
    `)

    await tx.query(`
      INSERT INTO rate_plans (id, room_type_id, name, meal_plan, cancellation_policy, los_min_nights, los_discount_bps, tax_rate_bps, vat_rate_bps, accommodation_tax_bps, service_fee_bps, is_default)
      VALUES
        ('rp_mori_garden', 'rm_mori_garden', 'Flexible + Breakfast', 'BREAKFAST_INCLUDED', 'FREE_48H', 3, 1000, 1000, 1000, 0, 600, TRUE),
        ('rp_mori_corner', 'rm_mori_corner', 'Standard Flexible', 'ROOM_ONLY', 'FREE_48H', 3, 1000, 1000, 1000, 0, 600, TRUE),
        ('rp_aster_courtyard', 'rm_aster_courtyard', 'Morning Bakery Rate', 'BREAKFAST_INCLUDED', 'MODERATE_24H', 3, 800, 1200, 1200, 0, 600, TRUE),
        ('rp_river_still', 'rm_river_still', 'Riverside Standard', 'ROOM_ONLY', 'FREE_48H', 3, 1000, 1000, 1000, 0, 600, TRUE),
        ('rp_angkor_courtyard', 'rm_angkor_courtyard', 'Cambodia Flexible (10% VAT + 2% Accom)', 'BREAKFAST_INCLUDED', 'FREE_48H', 3, 1000, 1200, 1000, 200, 600, TRUE),
        ('rp_angkor_villa', 'rm_angkor_villa', 'Pavilion Retreat Rate', 'HALF_BOARD', 'FREE_48H', 3, 1000, 1200, 1000, 200, 600, TRUE),
        ('rp_mekong_river', 'rm_mekong_river', 'Riverside Business Rate', 'BREAKFAST_INCLUDED', 'MODERATE_24H', 3, 1000, 1200, 1000, 200, 600, TRUE)
      ON CONFLICT DO NOTHING
    `)

    const rooms = [
      { id: 'rm_mori_garden', units: 6, rate: 32000 },
      { id: 'rm_mori_corner', units: 6, rate: 26500 },
      { id: 'rm_aster_courtyard', units: 8, rate: 24800 },
      { id: 'rm_river_still', units: 2, rate: 27600 },
      { id: 'rm_angkor_courtyard', units: 6, rate: 16500 },
      { id: 'rm_angkor_villa', units: 3, rate: 24000 },
      { id: 'rm_mekong_river', units: 5, rate: 14500 },
    ]
    for (let offset = 0; offset < 45; offset++) {
      const dateStr = addDays('2026-12-20', offset)
      for (const r of rooms) {
        await tx.query(
          `INSERT INTO room_inventory_days (room_type_id, stay_date, available_units, rate_cents, is_blackout, version)
           VALUES ($1, $2, $3, $4, FALSE, 1) ON CONFLICT DO NOTHING`,
          [r.id, dateStr, r.units, r.rate]
        )
      }
    }

    await tx.query(`
      INSERT INTO ledger_accounts (id, org_id, code, name, account_type, currency)
      VALUES
        ('acct_platform_cash', NULL, 'CASH_CLEARING', 'PSP Cash Clearing', 'ASSET', 'USD'),
        ('acct_platform_rev', NULL, 'PLATFORM_REVENUE', 'Platform Service Fee Revenue', 'REVENUE', 'USD'),
        ('acct_platform_tax', NULL, 'TAX_PAYABLE', 'Occupancy & City Tax Payable', 'LIABILITY', 'USD'),
        ('acct_platform_vat', NULL, 'VAT_PAYABLE', 'Cambodia VAT Payable (10%)', 'LIABILITY', 'USD'),
        ('acct_platform_accom_tax', NULL, 'ACCOM_TAX_PAYABLE', 'Cambodia Accommodation Tax (2%)', 'LIABILITY', 'USD'),
        ('acct_platform_refund', NULL, 'REFUND_CLEARING', 'Refund Clearing', 'LIABILITY', 'USD'),
        ('acct_mori_payable', 'org_mori', 'HOTEL_PAYABLE', 'Mori Hospitality Payable', 'LIABILITY', 'USD'),
        ('acct_nordic_payable', 'org_nordic', 'HOTEL_PAYABLE', 'Nordic Stays Payable', 'LIABILITY', 'USD')
      ON CONFLICT DO NOTHING
    `)

    await tx.query(`
      INSERT INTO bookings (
        id, reference_code, user_id, org_id, hotel_id, room_type_id, rate_plan_id,
        check_in, check_out, nights, guests, rooms_count, status, currency,
        subtotal_cents, discount_cents, tax_cents, vat_cents, accommodation_tax_cents, fee_cents, total_cents,
        voucher_qr_payload, fpcs_status, room_number, housekeeping_status
      ) VALUES
        ('bkg_completed_1', 'TH-48210', 'usr_guest_avery', 'org_mori', 'htl_mori', 'rm_mori_garden', 'rp_mori_garden', '2026-12-10', '2026-12-12', 2, 2, 1, 'COMPLETED', 'USD', 64000, 0, 6400, 6400, 0, 3840, 74240, 'STAYWISE:TH-48210:htl_mori:COMPLETED', 'CHECKED_OUT', '102', 'CLEAN'),
        ('bkg_confirmed_1', 'TH-48291', 'usr_guest_sofia', 'org_mori', 'htl_mori', 'rm_mori_garden', 'rp_mori_garden', '2026-12-24', '2026-12-28', 4, 2, 1, 'CONFIRMED', 'USD', 128000, 12800, 11520, 11520, 0, 6912, 133632, 'STAYWISE:TH-48291:htl_mori:CONFIRMED', 'PENDING', NULL, 'CLEAN'),
        ('bkg_checkedin_1', 'TH-48287', 'usr_guest_luca', 'org_mori', 'htl_mori', 'rm_mori_corner', 'rp_mori_corner', '2026-12-23', '2026-12-26', 3, 2, 1, 'CHECKED_IN', 'USD', 79500, 7950, 7155, 7155, 0, 4293, 82998, 'STAYWISE:TH-48287:htl_mori:CHECKED_IN', 'REGISTERED', '105', 'INSPECTED'),
        ('bkg_kh_1', 'TH-51024', 'usr_guest_avery', 'org_mori', 'htl_angkor', 'rm_angkor_courtyard', 'rp_angkor_courtyard', '2026-12-25', '2026-12-28', 3, 2, 1, 'CONFIRMED', 'USD', 49500, 4950, 5346, 4455, 891, 2673, 52569, 'STAYWISE:TH-51024:htl_angkor:CONFIRMED', 'REGISTERED', '204', 'INSPECTED')
      ON CONFLICT DO NOTHING
    `)

    await tx.query(`
      INSERT INTO payment_intents (id, booking_id, provider, provider_intent_id, amount_cents, currency, status)
      VALUES
        ('pi_seed_1', 'bkg_completed_1', 'stripe', 'pi_stripe_seed_1', 74240, 'USD', 'SUCCEEDED'),
        ('pi_seed_2', 'bkg_confirmed_1', 'stripe', 'pi_stripe_seed_2', 133632, 'USD', 'SUCCEEDED'),
        ('pi_seed_3', 'bkg_checkedin_1', 'stripe', 'pi_stripe_seed_3', 82998, 'USD', 'SUCCEEDED'),
        ('pi_kh_1', 'bkg_kh_1', 'local_rails', 'bakong_khqr_seed_1', 52569, 'USD', 'SUCCEEDED')
      ON CONFLICT DO NOTHING
    `)

    await tx.query(`
      INSERT INTO ledger_entries (id, journal_id, account_id, booking_id, direction, amount_cents, currency, description)
      VALUES
        ('le_s1_d1', 'jrn_seed_1', 'acct_platform_cash', 'bkg_completed_1', 'DEBIT', 74240, 'USD', 'Guest settlement · TH-48210'),
        ('le_s1_c1', 'jrn_seed_1', 'acct_mori_payable', 'bkg_completed_1', 'CREDIT', 64000, 'USD', 'Hotel net payable · TH-48210'),
        ('le_s1_c2', 'jrn_seed_1', 'acct_platform_tax', 'bkg_completed_1', 'CREDIT', 6400, 'USD', 'Occupancy tax · TH-48210'),
        ('le_s1_c3', 'jrn_seed_1', 'acct_platform_rev', 'bkg_completed_1', 'CREDIT', 3840, 'USD', 'Platform service fee · TH-48210'),

        ('le_s2_d1', 'jrn_seed_2', 'acct_platform_cash', 'bkg_confirmed_1', 'DEBIT', 133632, 'USD', 'Guest settlement · TH-48291'),
        ('le_s2_c1', 'jrn_seed_2', 'acct_mori_payable', 'bkg_confirmed_1', 'CREDIT', 115200, 'USD', 'Hotel net payable · TH-48291'),
        ('le_s2_c2', 'jrn_seed_2', 'acct_platform_tax', 'bkg_confirmed_1', 'CREDIT', 11520, 'USD', 'Occupancy tax · TH-48291'),
        ('le_s2_c3', 'jrn_seed_2', 'acct_platform_rev', 'bkg_confirmed_1', 'CREDIT', 6912, 'USD', 'Platform service fee · TH-48291'),

        ('le_s3_d1', 'jrn_seed_3', 'acct_platform_cash', 'bkg_checkedin_1', 'DEBIT', 82998, 'USD', 'Guest settlement · TH-48287'),
        ('le_s3_c1', 'jrn_seed_3', 'acct_mori_payable', 'bkg_checkedin_1', 'CREDIT', 71550, 'USD', 'Hotel net payable · TH-48287'),
        ('le_s3_c2', 'jrn_seed_3', 'acct_platform_tax', 'bkg_checkedin_1', 'CREDIT', 7155, 'USD', 'Occupancy tax · TH-48287'),
        ('le_s3_c3', 'jrn_seed_3', 'acct_platform_rev', 'bkg_checkedin_1', 'CREDIT', 4293, 'USD', 'Platform service fee · TH-48287'),

        ('le_kh_d1', 'jrn_kh_seed_1', 'acct_platform_cash', 'bkg_kh_1', 'DEBIT', 52569, 'USD', 'Bakong KHQR settlement · TH-51024'),
        ('le_kh_c1', 'jrn_kh_seed_1', 'acct_mori_payable', 'bkg_kh_1', 'CREDIT', 44550, 'USD', 'Hotel net payable · TH-51024'),
        ('le_kh_c2', 'jrn_kh_seed_1', 'acct_platform_vat', 'bkg_kh_1', 'CREDIT', 4455, 'USD', 'Cambodia VAT (10%) · TH-51024'),
        ('le_kh_c3', 'jrn_kh_seed_1', 'acct_platform_accom_tax', 'bkg_kh_1', 'CREDIT', 891, 'USD', 'Cambodia Accom Tax (2%) · TH-51024'),
        ('le_kh_c4', 'jrn_kh_seed_1', 'acct_platform_rev', 'bkg_kh_1', 'CREDIT', 2673, 'USD', 'Platform service fee · TH-51024')
      ON CONFLICT DO NOTHING
    `)

    await tx.query(`
      INSERT INTO reviews (id, booking_id, hotel_id, user_id, rating, comment, moderated_status)
      VALUES ('rev_seed_1', 'bkg_confirmed_1', 'htl_mori', 'usr_guest_sofia', 5, 'A quiet little world in the middle of Kyoto. The garden suite was beautiful, and the team made everything feel effortless.', 'PUBLISHED')
      ON CONFLICT DO NOTHING
    `)

    await tx.query(`
      INSERT INTO fraud_signals (id, user_id, booking_id, signal_type, severity, status, details)
      VALUES ('frd_seed_1', 'usr_guest_luca', 'bkg_checkedin_1', 'VELOCITY_CHECK', 'LOW', 'REVIEWED', '2 holds within 10 minutes — verified legitimate traveler')
      ON CONFLICT DO NOTHING
    `)

    await tx.query(`
      INSERT INTO audit_logs (id, actor_user_id, org_id, action, target_type, target_id, metadata_json, request_id)
      VALUES ('aud_seed_1', 'usr_adm_alex', 'org_mori', 'SYSTEM_SEED', 'organization', 'org_mori', '{"version":"SRS-THB-2.0-GA"}', 'req_seed_001')
      ON CONFLICT DO NOTHING
    `)
  })

  const after = await p.query<{ cnt: string }>('SELECT COUNT(*) AS cnt FROM hotels')
  return { seeded: true, hotelCount: Number(after.rows[0]?.cnt || 0) }
}
