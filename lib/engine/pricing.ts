import { queryAll, queryOne, type DbClient } from './pg'

export interface NightRate {
  stayDate: string
  rateCents: number
  availableUnits: number
  isBlackout: boolean
}

export interface ServerQuote {
  nights: number
  nightDates: string[]
  nightlyRates: { stayDate: string; rateCents: number }[]
  currency: string
  displayCurrency: string
  exchangeRate: number
  subtotalCents: number
  discountCents: number
  discountReason: string | null
  vatCents: number
  accommodationTaxCents: number
  taxCents: number
  feeCents: number
  totalCents: number
  displayTotalCents: number
}

const CURRENCY_RATES: Record<string, number> = {
  USD: 1,
  KHR: 4050,
  EUR: 0.92,
  JPY: 152,
  GBP: 0.79,
  DKK: 6.88,
}

const PROMO_CODES: Record<string, { bps: number; label: string }> = {
  WELCOME10: { bps: 1000, label: 'Promo WELCOME10 (10% off)' },
  WINTER15: { bps: 1500, label: 'Promo WINTER15 (15% off)' },
  VIP20: { bps: 2000, label: 'Promo VIP20 (20% off)' },
}

export function getExchangeRate(currency: string): number {
  return CURRENCY_RATES[currency.toUpperCase()] ?? 1
}

/**
 * FR-SRCH-03: Enumerate [check_in, check_out) nights in property-local calendar dates.
 * Validates check_in < check_out and max 30 nights.
 */
export function enumerateStayNights(checkIn: string, checkOut: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkIn) || !/^\d{4}-\d{2}-\d{2}$/.test(checkOut)) {
    throw new Error('Invalid date format; expected YYYY-MM-DD')
  }
  const [y1, m1, d1] = checkIn.split('-').map(Number)
  const [y2, m2, d2] = checkOut.split('-').map(Number)
  const start = Date.UTC(y1, m1 - 1, d1)
  const end = Date.UTC(y2, m2 - 1, d2)

  if (end <= start) {
    throw new Error('check_out must be strictly after check_in')
  }

  const nightsCount = Math.round((end - start) / 86_400_000)
  if (nightsCount > 30) {
    throw new Error('Maximum stay length is 30 nights')
  }

  const dates: string[] = []
  for (let i = 0; i < nightsCount; i++) {
    dates.push(new Date(start + i * 86_400_000).toISOString().slice(0, 10))
  }
  return dates
}

/**
 * Returns today's date string (YYYY-MM-DD) in the property's IANA timezone.
 */
export function getPropertyLocalDate(timezone: string, now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  return formatter.format(now)
}

/**
 * FR-PRC-01: Strictly server-side calculation of base rates, LOS/promo rules,
 * taxes, and platform fees. Client-supplied prices are never trusted.
 */
export async function calculateServerQuote(
  db: DbClient,
  params: {
    roomTypeId: string
    ratePlanId: string
    checkIn: string
    checkOut: string
    roomsCount: number
    promoCode?: string | null
    displayCurrency?: string
    lockForUpdate?: boolean
  }
): Promise<{ ok: true; quote: ServerQuote; inventoryRows: NightRate[] } | { ok: false; reason: string }> {
  let nightDates: string[]
  try {
    nightDates = enumerateStayNights(params.checkIn, params.checkOut)
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'Invalid dates' }
  }

  const ratePlan = await queryOne<{
    id: string
    los_min_nights: number
    los_discount_bps: number
    tax_rate_bps: number
    vat_rate_bps: number
    accommodation_tax_bps: number
    service_fee_bps: number
    currency: string
    timezone: string
  }>(
    db,
    `SELECT rp.*, rt.hotel_id, h.currency, h.timezone
     FROM rate_plans rp
     JOIN room_types rt ON rt.id = rp.room_type_id
     JOIN hotels h ON h.id = rt.hotel_id
     WHERE rp.id = $1 AND rp.room_type_id = $2`,
    [params.ratePlanId, params.roomTypeId]
  )

  if (!ratePlan) {
    return { ok: false, reason: 'Invalid room_type_id or rate_plan_id' }
  }

  // Deterministic sorted order by stay_date ASC (+ FOR UPDATE when locking inside transaction)
  const lockClause = params.lockForUpdate ? 'FOR UPDATE' : ''
  const rows = await queryAll<{
    stay_date: Date | string
    available_units: number
    rate_cents: number
    is_blackout: boolean
  }>(
    db,
    `SELECT TO_CHAR(stay_date, 'YYYY-MM-DD') AS stay_date, available_units, rate_cents, is_blackout
     FROM room_inventory_days
     WHERE room_type_id = $1 AND stay_date = ANY($2::date[])
     ORDER BY stay_date ASC
     ${lockClause}`,
    [params.roomTypeId, nightDates]
  )

  if (rows.length !== nightDates.length) {
    return { ok: false, reason: 'Incomplete inventory coverage for requested dates' }
  }

  const inventoryRows: NightRate[] = rows.map((r) => ({
    stayDate: String(r.stay_date),
    rateCents: Number(r.rate_cents),
    availableUnits: Number(r.available_units),
    isBlackout: Boolean(r.is_blackout),
  }))

  for (const row of inventoryRows) {
    if (row.isBlackout) {
      return { ok: false, reason: `Date ${row.stayDate} is blacked out` }
    }
    if (row.availableUnits < params.roomsCount) {
      return { ok: false, reason: `Insufficient rooms on ${row.stayDate}` }
    }
  }

  const subtotalCents =
    inventoryRows.reduce((sum, r) => sum + r.rateCents, 0) * params.roomsCount

  let discountBps = 0
  let discountReason: string | null = null

  if (nightDates.length >= ratePlan.los_min_nights && ratePlan.los_discount_bps > 0) {
    discountBps = ratePlan.los_discount_bps
    discountReason = `Length-of-stay (${nightDates.length}+ nights)`
  }

  const normalizedPromo = params.promoCode?.trim().toUpperCase()
  if (normalizedPromo && PROMO_CODES[normalizedPromo]) {
    const promo = PROMO_CODES[normalizedPromo]
    if (promo.bps > discountBps) {
      discountBps = promo.bps
      discountReason = promo.label
    }
  }

  const discountCents = Math.round((subtotalCents * discountBps) / 10_000)
  const discountedSubtotal = subtotalCents - discountCents
  const vatBps = ratePlan.vat_rate_bps ?? ratePlan.tax_rate_bps
  const accomBps = ratePlan.accommodation_tax_bps ?? 0
  const vatCents = Math.round((discountedSubtotal * vatBps) / 10_000)
  const accommodationTaxCents = Math.round((discountedSubtotal * accomBps) / 10_000)
  const taxCents = vatCents + accommodationTaxCents
  const feeCents = Math.round((discountedSubtotal * ratePlan.service_fee_bps) / 10_000)
  const totalCents = discountedSubtotal + taxCents + feeCents

  const displayCurrency = (params.displayCurrency || ratePlan.currency).toUpperCase()
  const exchangeRate = getExchangeRate(displayCurrency)
  const displayTotalCents = Math.round(totalCents * exchangeRate)

  return {
    ok: true,
    inventoryRows,
    quote: {
      nights: nightDates.length,
      nightDates,
      nightlyRates: inventoryRows.map((r) => ({ stayDate: r.stayDate, rateCents: r.rateCents })),
      currency: ratePlan.currency,
      displayCurrency,
      exchangeRate,
      subtotalCents,
      discountCents,
      discountReason,
      vatCents,
      accommodationTaxCents,
      taxCents,
      feeCents,
      totalCents,
      displayTotalCents,
    },
  }
}
