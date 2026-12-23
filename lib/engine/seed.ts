import type { DatabaseSync } from 'node:sqlite'
import { getDb, withTransaction } from './db'

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

export function ensureSeeded(targetDb?: DatabaseSync): void {
  const db = targetDb ?? getDb()
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM organizations').get() as { cnt: number }
  if (row.cnt > 0) {
    ensureCambodiaPropertiesSeeded(db)
    return
  }

  withTransaction((tx) => {
    const check = tx.prepare('SELECT COUNT(*) AS cnt FROM organizations').get() as { cnt: number }
    if (check.cnt > 0) return

    // 1. Organizations
    const insertOrg = tx.prepare(
      `INSERT INTO organizations (id, name, slug, status, payout_currency, payout_account_mask)
       VALUES (?, ?, ?, 'ACTIVE', ?, ?)`
    )
    insertOrg.run('org_mori', 'Mori Hospitality', 'mori-hospitality', 'USD', '•••• 4831')
    insertOrg.run('org_nordic', 'Nordic Stays', 'nordic-stays', 'USD', '•••• 9104')

    // 2. Users
    const insertUser = tx.prepare(
      `INSERT INTO users (id, telegram_user_id, telegram_username, full_name, email, avatar_initials)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    insertUser.run('usr_guest_avery', 1001001, 'avery_travel', 'Avery Morgan', 'avery@staywise.travel', 'AM')
    insertUser.run('usr_guest_sofia', 1001002, 'sofia_c', 'Sofia Chen', 'sofia@example.com', 'SC')
    insertUser.run('usr_guest_luca', 1001003, 'luca_m', 'Luca Moretti', 'luca@example.com', 'LM')
    insertUser.run('usr_op_jamie', 2001001, 'jamie_mori', 'Jamie Lee', 'jamie@morihospitality.jp', 'JL')
    insertUser.run('usr_op_freja', 2001002, 'freja_nordic', 'Freja Lind', 'freja@nordicstays.dk', 'FL')
    insertUser.run('usr_fin_riley', 3001001, 'riley_fin', 'Riley Chen', 'riley@staywise.travel', 'RC')
    insertUser.run('usr_adm_alex', 4001001, 'alex_admin', 'Alex Morgan', 'alex@staywise.travel', 'AM')

    // 3. Org Memberships
    const insertMem = tx.prepare(
      `INSERT INTO org_memberships (id, user_id, org_id, role, mfa_enabled, mfa_secret)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    insertMem.run('mem_guest_1', 'usr_guest_avery', null, 'GUEST', 0, null)
    insertMem.run('mem_guest_2', 'usr_guest_sofia', null, 'GUEST', 0, null)
    insertMem.run('mem_guest_3', 'usr_guest_luca', null, 'GUEST', 0, null)
    insertMem.run('mem_op_mori', 'usr_op_jamie', 'org_mori', 'HOTEL_OPERATOR', 0, null)
    insertMem.run('mem_op_nordic', 'usr_op_freja', 'org_nordic', 'HOTEL_OPERATOR', 0, null)
    insertMem.run('mem_fin_1', 'usr_fin_riley', null, 'FINANCE_SUPPORT', 1, 'JBSWY3DPEHPK3PXP')
    insertMem.run('mem_adm_1', 'usr_adm_alex', null, 'PLATFORM_ADMIN', 1, 'JBSWY3DPEHPK3PXP')

    // 4. Hotels
    const insertHotel = tx.prepare(
      `INSERT INTO hotels (
        id, org_id, slug, name, city, country, latitude, longitude, timezone, currency,
        rating, review_count, amenities_json, cancellation_cutoff_hours, cancellation_policy,
        description, image_key, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'LIVE')`
    )
    insertHotel.run(
      'htl_mori',
      'org_mori',
      'mori-house-kyoto',
      'Mori House Kyoto',
      'Kyoto',
      'Japan',
      35.0037,
      135.7785,
      'Asia/Tokyo',
      'USD',
      4.92,
      214,
      JSON.stringify(['Fast Wi-Fi', 'Soaking bath', 'Local breakfast', 'Tea lounge', 'Concierge']),
      48,
      'FREE_48H',
      'A serene 18-room machiya-inspired sanctuary in Gion with cedar soaking tubs and seasonal kaiseki breakfast.',
      'mori'
    )
    insertHotel.run(
      'htl_aster',
      'org_nordic',
      'the-aster-house',
      'The Aster House',
      'Copenhagen',
      'Denmark',
      55.6696,
      12.5515,
      'Europe/Copenhagen',
      'USD',
      4.86,
      112,
      JSON.stringify(['Fast Wi-Fi', 'Local breakfast', 'Courtyard garden', 'Bike rental']),
      24,
      'MODERATE_24H',
      'Warm Nordic minimalism in Vesterbro with sunlit courtyard rooms and artisanal bakery mornings.',
      'aster'
    )
    insertHotel.run(
      'htl_river',
      'org_mori',
      'riverside-still',
      'Riverside Still',
      'Kyoto',
      'Japan',
      35.0116,
      135.6761,
      'Asia/Tokyo',
      'USD',
      4.78,
      89,
      JSON.stringify(['Fast Wi-Fi', 'Soaking bath', 'River view', 'Quiet zone']),
      48,
      'FREE_48H',
      'Intimate riverside retreat in Arashiyama designed for slow mornings and quiet contemplation.',
      'river'
    )

    // 5. Room Types
    const insertRoom = tx.prepare(
      `INSERT INTO room_types (id, hotel_id, name, max_occupancy, total_units, base_rate_cents, meal_plan, amenities_json, color_token)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    insertRoom.run('rm_mori_garden', 'htl_mori', 'Garden Suite', 2, 6, 32000, 'BREAKFAST_INCLUDED', JSON.stringify(['Soaking bath', 'Garden view']), 'room-sage')
    insertRoom.run('rm_mori_corner', 'htl_mori', 'Corner King', 2, 6, 26500, 'ROOM_ONLY', JSON.stringify(['Fast Wi-Fi', 'Desk']), 'room-blue')
    insertRoom.run('rm_mori_loft', 'htl_mori', 'Riverside Loft', 4, 4, 39000, 'HALF_BOARD', JSON.stringify(['Soaking bath', 'Balcony']), 'room-amber')
    insertRoom.run('rm_aster_courtyard', 'htl_aster', 'Courtyard Room', 2, 8, 24800, 'BREAKFAST_INCLUDED', JSON.stringify(['Courtyard garden', 'Fast Wi-Fi']), 'room-rose')
    insertRoom.run('rm_aster_atelier', 'htl_aster', 'Atelier Suite', 3, 4, 31000, 'BREAKFAST_INCLUDED', JSON.stringify(['Fast Wi-Fi', 'Espresso bar']), 'room-sage')
    insertRoom.run('rm_river_still', 'htl_river', 'Arashiyama Twin', 2, 2, 27600, 'ROOM_ONLY', JSON.stringify(['River view', 'Soaking bath']), 'room-amber')

    // 6. Rate Plans
    const insertPlan = tx.prepare(
      `INSERT INTO rate_plans (id, room_type_id, name, meal_plan, cancellation_policy, los_min_nights, los_discount_bps, tax_rate_bps, service_fee_bps, is_default)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    )
    insertPlan.run('rp_mori_garden', 'rm_mori_garden', 'Flexible + Breakfast', 'BREAKFAST_INCLUDED', 'FREE_48H', 3, 1000, 1000, 600)
    insertPlan.run('rp_mori_corner', 'rm_mori_corner', 'Standard Flexible', 'ROOM_ONLY', 'FREE_48H', 3, 1000, 1000, 600)
    insertPlan.run('rp_mori_loft', 'rm_mori_loft', 'Half-Board Retreat', 'HALF_BOARD', 'FREE_48H', 3, 1200, 1000, 600)
    insertPlan.run('rp_aster_courtyard', 'rm_aster_courtyard', 'Morning Bakery Rate', 'BREAKFAST_INCLUDED', 'MODERATE_24H', 3, 800, 1200, 600)
    insertPlan.run('rp_aster_atelier', 'rm_aster_atelier', 'Atelier Flexible', 'BREAKFAST_INCLUDED', 'MODERATE_24H', 3, 800, 1200, 600)
    insertPlan.run('rp_river_still', 'rm_river_still', 'Riverside Standard', 'ROOM_ONLY', 'FREE_48H', 3, 1000, 1000, 600)

    // 7. Room Inventory Days (45 days from 2026-12-20)
    const insertInv = tx.prepare(
      `INSERT INTO room_inventory_days (room_type_id, stay_date, available_units, rate_cents, is_blackout, version)
       VALUES (?, ?, ?, ?, 0, 1)`
    )
    const rooms = [
      { id: 'rm_mori_garden', units: 6, rate: 32000 },
      { id: 'rm_mori_corner', units: 6, rate: 26500 },
      { id: 'rm_mori_loft', units: 4, rate: 39000 },
      { id: 'rm_aster_courtyard', units: 8, rate: 24800 },
      { id: 'rm_aster_atelier', units: 4, rate: 31000 },
      { id: 'rm_river_still', units: 2, rate: 27600 },
    ]
    for (let offset = 0; offset < 45; offset++) {
      const dateStr = addDays('2026-12-20', offset)
      for (const r of rooms) {
        insertInv.run(r.id, dateStr, r.units, r.rate)
      }
    }

    // 8. Ledger Accounts
    const insertAcct = tx.prepare(
      `INSERT INTO ledger_accounts (id, org_id, code, name, account_type, currency)
       VALUES (?, ?, ?, ?, ?, 'USD')`
    )
    insertAcct.run('acct_platform_cash', null, 'CASH_CLEARING', 'PSP Cash Clearing', 'ASSET')
    insertAcct.run('acct_platform_rev', null, 'PLATFORM_REVENUE', 'Platform Service Fee Revenue', 'REVENUE')
    insertAcct.run('acct_platform_tax', null, 'TAX_PAYABLE', 'Occupancy & City Tax Payable', 'LIABILITY')
    insertAcct.run('acct_platform_refund', null, 'REFUND_CLEARING', 'Refund Clearing', 'LIABILITY')
    insertAcct.run('acct_mori_payable', 'org_mori', 'HOTEL_PAYABLE', 'Mori Hospitality Payable', 'LIABILITY')
    insertAcct.run('acct_nordic_payable', 'org_nordic', 'HOTEL_PAYABLE', 'Nordic Stays Payable', 'LIABILITY')

    // 9. Sample Bookings + Balanced Ledger Journals + Payment Intents + Reviews
    const insertBooking = tx.prepare(
      `INSERT INTO bookings (
        id, reference_code, user_id, org_id, hotel_id, room_type_id, rate_plan_id,
        check_in, check_out, nights, guests, rooms_count, status, currency,
        subtotal_cents, discount_cents, tax_cents, fee_cents, total_cents,
        voucher_qr_payload
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'USD', ?, ?, ?, ?, ?, ?)`
    )

    // Completed stay for Avery (allows testing FR-REV-01 verified review right away!)
    insertBooking.run(
      'bkg_completed_1', 'TH-48210', 'usr_guest_avery', 'org_mori', 'htl_mori', 'rm_mori_garden', 'rp_mori_garden',
      '2026-12-10', '2026-12-12', 2, 2, 'COMPLETED',
      64000, 0, 6400, 3840, 74240,
      'STAYWISE:TH-48210:htl_mori:COMPLETED'
    )
    // Confirmed upcoming stay for Sofia
    insertBooking.run(
      'bkg_confirmed_1', 'TH-48291', 'usr_guest_sofia', 'org_mori', 'htl_mori', 'rm_mori_garden', 'rp_mori_garden',
      '2026-12-24', '2026-12-28', 4, 2, 'CONFIRMED',
      128000, 12800, 11520, 6912, 133632,
      'STAYWISE:TH-48291:htl_mori:CONFIRMED'
    )
    // Checked-in stay for Luca
    insertBooking.run(
      'bkg_checkedin_1', 'TH-48287', 'usr_guest_luca', 'org_mori', 'htl_mori', 'rm_mori_corner', 'rp_mori_corner',
      '2026-12-23', '2026-12-26', 3, 2, 'CHECKED_IN',
      79500, 7950, 7155, 4293, 82998,
      'STAYWISE:TH-48287:htl_mori:CHECKED_IN'
    )
    // Confirmed upcoming stay for Avery (allows testing cancellation/modification)
    insertBooking.run(
      'bkg_confirmed_avery', 'TH-48299', 'usr_guest_avery', 'org_nordic', 'htl_aster', 'rm_aster_courtyard', 'rp_aster_courtyard',
      '2026-12-28', '2026-12-30', 2, 2, 'CONFIRMED',
      49600, 0, 5952, 2976, 58528,
      'STAYWISE:TH-48299:htl_aster:CONFIRMED'
    )

    // Balanced double-entry journals for seeded confirmed/completed bookings
    const insertEntry = tx.prepare(
      `INSERT INTO ledger_entries (id, journal_id, account_id, booking_id, direction, amount_cents, currency, description)
       VALUES (?, ?, ?, ?, ?, ?, 'USD', ?)`
    )
    const seedJournals = [
      { jid: 'jrn_seed_1', bkg: 'bkg_completed_1', total: 74240, hotel: 64000, tax: 6400, fee: 3840, payableAcct: 'acct_mori_payable', ref: 'TH-48210' },
      { jid: 'jrn_seed_2', bkg: 'bkg_confirmed_1', total: 133632, hotel: 115200, tax: 11520, fee: 6912, payableAcct: 'acct_mori_payable', ref: 'TH-48291' },
      { jid: 'jrn_seed_3', bkg: 'bkg_checkedin_1', total: 82998, hotel: 71550, tax: 7155, fee: 4293, payableAcct: 'acct_mori_payable', ref: 'TH-48287' },
      { jid: 'jrn_seed_4', bkg: 'bkg_confirmed_avery', total: 58528, hotel: 49600, tax: 5952, fee: 2976, payableAcct: 'acct_nordic_payable', ref: 'TH-48299' },
    ]
    for (const j of seedJournals) {
      insertEntry.run(`${j.jid}_d1`, j.jid, 'acct_platform_cash', j.bkg, 'DEBIT', j.total, `Guest settlement · ${j.ref}`)
      insertEntry.run(`${j.jid}_c1`, j.jid, j.payableAcct, j.bkg, 'CREDIT', j.hotel, `Hotel net payable · ${j.ref}`)
      insertEntry.run(`${j.jid}_c2`, j.jid, 'acct_platform_tax', j.bkg, 'CREDIT', j.tax, `Occupancy tax · ${j.ref}`)
      insertEntry.run(`${j.jid}_c3`, j.jid, 'acct_platform_rev', j.bkg, 'CREDIT', j.fee, `Platform service fee · ${j.ref}`)
    }

    // Seed Payment Intents
    const insertPi = tx.prepare(
      `INSERT INTO payment_intents (id, booking_id, provider, provider_intent_id, amount_cents, currency, status)
       VALUES (?, ?, 'stripe', ?, ?, 'USD', 'SUCCEEDED')`
    )
    insertPi.run('pi_seed_1', 'bkg_completed_1', 'pi_stripe_seed_1', 74240)
    insertPi.run('pi_seed_2', 'bkg_confirmed_1', 'pi_stripe_seed_2', 133632)
    insertPi.run('pi_seed_3', 'bkg_checkedin_1', 'pi_stripe_seed_3', 82998)
    insertPi.run('pi_seed_4', 'bkg_confirmed_avery', 'pi_stripe_seed_4', 58528)

    // Seed Reviews
    tx.prepare(
      `INSERT INTO reviews (id, booking_id, hotel_id, user_id, rating, comment, reply, moderated_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'PUBLISHED')`
    ).run(
      'rev_seed_1', 'bkg_confirmed_1', 'htl_mori', 'usr_guest_sofia', 5,
      'A quiet little world in the middle of Kyoto. The garden suite was beautiful, and the team made everything feel effortless.',
      null
    )

    // Seed Fraud Signal & Audit Log
    tx.prepare(
      `INSERT INTO fraud_signals (id, user_id, booking_id, signal_type, severity, status, details)
       VALUES ('frd_seed_1', 'usr_guest_luca', 'bkg_checkedin_1', 'VELOCITY_CHECK', 'LOW', 'REVIEWED', '2 holds within 10 minutes — verified legitimate traveler')`
    ).run()

    tx.prepare(
      `INSERT INTO audit_logs (id, actor_user_id, org_id, action, target_type, target_id, metadata_json, request_id)
       VALUES ('aud_seed_1', 'usr_adm_alex', 'org_mori', 'SYSTEM_SEED', 'organization', 'org_mori', '{"version":"SRS-THB-2.0-GA"}', 'req_seed_001')`
    ).run()
  })

  ensureCambodiaPropertiesSeeded(db)
}

export function ensureCambodiaPropertiesSeeded(db: DatabaseSync): void {
  const exists = db.prepare("SELECT 1 FROM hotels WHERE id = 'htl_angkor'").get()
  if (exists) return

  withTransaction((tx) => {
    if (tx.prepare("SELECT 1 FROM hotels WHERE id = 'htl_angkor'").get()) return

    tx.prepare(
      `INSERT OR IGNORE INTO ledger_accounts (id, org_id, code, name, account_type, currency)
       VALUES ('acct_platform_vat', NULL, 'VAT_PAYABLE', 'Cambodia VAT Payable (10%)', 'LIABILITY', 'USD'),
              ('acct_platform_accom_tax', NULL, 'ACCOM_TAX_PAYABLE', 'Cambodia Accommodation Tax (2%)', 'LIABILITY', 'USD')`
    ).run()

    const insertHotel = tx.prepare(
      `INSERT INTO hotels (
        id, org_id, slug, name, city, country, latitude, longitude, timezone, currency,
        rating, review_count, amenities_json, cancellation_cutoff_hours, cancellation_policy,
        description, image_key, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Asia/Phnom_Penh', 'USD', ?, ?, ?, ?, ?, ?, ?, 'LIVE')`
    )
    insertHotel.run(
      'htl_angkor',
      'org_mori',
      'angkor-pavilion-siem-reap',
      'Angkor Pavilion',
      'Siem Reap',
      'Cambodia',
      13.3633,
      103.8564,
      4.94,
      168,
      JSON.stringify(['Fast Wi-Fi', 'Saltwater pool', 'KHQR accepted', 'FPCS express', 'Tuk-tuk pickup']),
      48,
      'FREE_48H',
      'Minimalist Khmer-modernist sanctuary minutes from Angkor Wat with saltwater courtyard pool and seamless KHQR checkout.',
      'mori'
    )
    insertHotel.run(
      'htl_mekong',
      'org_mori',
      'mekong-house-phnom-penh',
      'Mekong House',
      'Phnom Penh',
      'Cambodia',
      11.5681,
      104.9317,
      4.88,
      94,
      JSON.stringify(['Fast Wi-Fi', 'Riverfront terrace', 'KHQR accepted', 'FPCS express']),
      24,
      'MODERATE_24H',
      'Calm riverside suites along Sisowath Quay designed for business and slow travelers in Phnom Penh.',
      'river'
    )

    const insertRoom = tx.prepare(
      `INSERT INTO room_types (id, hotel_id, name, max_occupancy, total_units, base_rate_cents, meal_plan, amenities_json, color_token)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    insertRoom.run('rm_angkor_courtyard', 'htl_angkor', 'Teak Courtyard King', 2, 6, 16500, 'BREAKFAST_INCLUDED', JSON.stringify(['Saltwater pool', 'Fast Wi-Fi']), 'room-sage')
    insertRoom.run('rm_angkor_villa', 'htl_angkor', 'Pavilion Pool Suite', 4, 3, 24000, 'HALF_BOARD', JSON.stringify(['Private plunge pool', 'Tuk-tuk pickup']), 'room-amber')
    insertRoom.run('rm_mekong_river', 'htl_mekong', 'Mekong River Studio', 2, 5, 14500, 'BREAKFAST_INCLUDED', JSON.stringify(['River view', 'Fast Wi-Fi']), 'room-blue')

    const insertPlan = tx.prepare(
      `INSERT INTO rate_plans (
        id, room_type_id, name, meal_plan, cancellation_policy, los_min_nights,
        los_discount_bps, tax_rate_bps, vat_rate_bps, accommodation_tax_bps, service_fee_bps, is_default
      ) VALUES (?, ?, ?, ?, ?, 3, 1000, 1200, 1000, 200, 600, 1)`
    )
    insertPlan.run('rp_angkor_courtyard', 'rm_angkor_courtyard', 'Cambodia Flexible (10% VAT + 2% Accom)', 'BREAKFAST_INCLUDED', 'FREE_48H')
    insertPlan.run('rp_angkor_villa', 'rm_angkor_villa', 'Pavilion Retreat Rate', 'HALF_BOARD', 'FREE_48H')
    insertPlan.run('rp_mekong_river', 'rm_mekong_river', 'Riverside Business Rate', 'BREAKFAST_INCLUDED', 'MODERATE_24H')

    const insertInv = tx.prepare(
      `INSERT INTO room_inventory_days (room_type_id, stay_date, available_units, rate_cents, is_blackout, version)
       VALUES (?, ?, ?, ?, 0, 1)`
    )
    const khRooms = [
      { id: 'rm_angkor_courtyard', units: 6, rate: 16500 },
      { id: 'rm_angkor_villa', units: 3, rate: 24000 },
      { id: 'rm_mekong_river', units: 5, rate: 14500 },
    ]
    for (let offset = 0; offset < 45; offset++) {
      const dateStr = addDays('2026-12-20', offset)
      for (const r of khRooms) {
        insertInv.run(r.id, dateStr, r.units, r.rate)
      }
    }

    // Seed one confirmed Cambodian booking with FPCS Registered + Room 204
    tx.prepare(
      `INSERT OR IGNORE INTO bookings (
        id, reference_code, user_id, org_id, hotel_id, room_type_id, rate_plan_id,
        check_in, check_out, nights, guests, rooms_count, status, currency,
        subtotal_cents, discount_cents, tax_cents, vat_cents, accommodation_tax_cents, fee_cents, total_cents,
        voucher_qr_payload, fpcs_status, room_number, housekeeping_status
      ) VALUES (
        'bkg_kh_1', 'TH-51024', 'usr_guest_avery', 'org_mori', 'htl_angkor', 'rm_angkor_courtyard', 'rp_angkor_courtyard',
        '2026-12-25', '2026-12-28', 3, 2, 1, 'CONFIRMED', 'USD',
        49500, 4950, 5346, 4455, 891, 2673, 52569,
        'STAYWISE:TH-51024:htl_angkor:CONFIRMED', 'REGISTERED', '204', 'INSPECTED'
      )`
    ).run()

    tx.prepare(
      `INSERT OR IGNORE INTO payment_intents (id, booking_id, provider, provider_intent_id, amount_cents, currency, status)
       VALUES ('pi_kh_1', 'bkg_kh_1', 'bakong_khqr', 'bakong_khqr_seed_1', 52569, 'USD', 'SUCCEEDED')`
    ).run()

    const insertEntry = tx.prepare(
      `INSERT OR IGNORE INTO ledger_entries (id, journal_id, account_id, booking_id, direction, amount_cents, currency, description)
       VALUES (?, 'jrn_kh_seed_1', ?, 'bkg_kh_1', ?, ?, 'USD', ?)`
    )
    insertEntry.run('le_kh_d1', 'acct_platform_cash', 'DEBIT', 52569, 'Bakong KHQR settlement · TH-51024')
    insertEntry.run('le_kh_c1', 'acct_mori_payable', 'CREDIT', 44550, 'Hotel net payable · TH-51024')
    insertEntry.run('le_kh_c2', 'acct_platform_vat', 'CREDIT', 4455, 'Cambodia VAT (10%) · TH-51024')
    insertEntry.run('le_kh_c3', 'acct_platform_accom_tax', 'CREDIT', 891, 'Cambodia Accom Tax (2%) · TH-51024')
    insertEntry.run('le_kh_c4', 'acct_platform_rev', 'CREDIT', 2673, 'Platform service fee · TH-51024')
  })
}
