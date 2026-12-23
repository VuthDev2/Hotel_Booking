'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Bell, CalendarDays, CheckCircle2, ChevronDown, Clock3, CreditCard,
  Heart, MapPin, QrCode, Search, ShieldCheck, SlidersHorizontal,
  Sparkles, Star, TicketCheck, UserRound, Wifi, Waves, X,
} from 'lucide-react'
import { ensureApiSession, initTelegramMiniApp } from '@/lib/telegram/webapp'

type Tab = 'Explore' | 'Trips' | 'Profile'

interface ServerQuote {
  nights: number
  currency: string
  displayCurrency: string
  subtotalCents: number
  discountCents: number
  discountReason: string | null
  vatCents?: number
  accommodationTaxCents?: number
  taxCents: number
  feeCents: number
  totalCents: number
  displayTotalCents: number
}

interface SearchHotel {
  id: string
  slug: string
  name: string
  city: string
  country: string
  rating: number
  review_count: number
  amenities: string[]
  cancellation_policy: string
  cancellation_cutoff_hours: number
  description: string
  image_key: string
  starting_nightly_cents: number
  best_room: {
    room_type_id: string
    rate_plan_id: string
    name: string
    meal_plan: string
    available_units: number
    quote: ServerQuote
  }
}

interface RoomDetail {
  id: string
  name: string
  max_occupancy: number
  meal_plan: string
  available_units: number
  bookable: boolean
  rate_plans: { id: string; name: string }[]
  quote: ServerQuote | null
}

interface GuestBooking {
  id: string
  reference_code: string
  hotel_id: string
  hotel_name: string
  room_name: string
  city: string
  country: string
  check_in: string
  check_out: string
  nights: number
  guests: number
  status: string
  currency: string
  subtotal_cents: number
  discount_cents: number
  tax_cents: number
  fee_cents: number
  total_cents: number
  hold_expires_at: string | null
  voucher_qr_payload: string | null
  fpcs_status?: string
  room_number?: string | null
  refunded_cents: number
  has_review: number
}

function formatCents(cents: number, currency = 'USD') {
  if (currency === 'KHR') {
    const riels = Math.round((cents / 100) * 4050)
    return `${riels.toLocaleString('en-US')} ៛`
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: currency === 'JPY' ? 0 : 2,
  }).format(cents / 100)
}

function formatCountdown(msLeft: number): string {
  if (msLeft <= 0) return '00:00'
  const totalSec = Math.floor(msLeft / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export default function GuestBookingApp() {
  const [tab, setTab] = useState<Tab>('Explore')
  const [token, setToken] = useState<string | null>(null)
  const [favorite, setFavorite] = useState<string[]>([])
  const [destination, setDestination] = useState('')
  const [checkIn, setCheckIn] = useState('2026-12-24')
  const [checkOut, setCheckOut] = useState('2026-12-28')
  const [guests, setGuests] = useState(2)
  const [currency, setCurrency] = useState<'USD' | 'KHR'>('USD')
  const [sort, setSort] = useState('recommended')
  const [promoCode, setPromoCode] = useState('')

  const [hotels, setHotels] = useState<SearchHotel[]>([])
  const [loadingSearch, setLoadingSearch] = useState(true)
  const [searchOpen, setSearchOpen] = useState(false)

  const [selectedHotel, setSelectedHotel] = useState<SearchHotel | null>(null)
  const [hotelRooms, setHotelRooms] = useState<RoomDetail[]>([])
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null)

  const [activeHold, setActiveHold] = useState<{
    id: string
    reference_code: string
    hotel_name: string
    quote: ServerQuote
    hold_expires_at: string
    server_now: string
  } | null>(null)
  const [khqrView, setKhqrView] = useState<{ provider_intent_id: string; khqr_payload: string } | null>(null)
  const [clockOffsetMs, setClockOffsetMs] = useState(0)
  const [nowTick, setNowTick] = useState(Date.now())
  const [busyAction, setBusyAction] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  const [bookings, setBookings] = useState<GuestBooking[]>([])
  const [voucherBooking, setVoucherBooking] = useState<GuestBooking | null>(null)
  const [modifyTarget, setModifyTarget] = useState<GuestBooking | null>(null)
  const [modCheckIn, setModCheckIn] = useState('')
  const [modCheckOut, setModCheckOut] = useState('')
  const [reviewTarget, setReviewTarget] = useState<GuestBooking | null>(null)
  const [reviewRating, setReviewRating] = useState(5)
  const [reviewComment, setReviewComment] = useState('')

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 4000)
  }

  const fetchHotels = useCallback(async () => {
    setLoadingSearch(true)
    try {
      const params = new URLSearchParams({
        destination,
        check_in: checkIn,
        check_out: checkOut,
        guests: String(guests),
        currency,
        sort,
      })
      if (promoCode.trim()) params.set('promo_code', promoCode.trim())
      const res = await fetch(`/v1/hotels/search?${params.toString()}`)
      if (res.ok) {
        const data = (await res.json()) as { hotels: SearchHotel[] }
        setHotels(data.hotels)
      }
    } finally {
      setLoadingSearch(false)
    }
  }, [checkIn, checkOut, currency, destination, guests, promoCode, sort])

  const fetchBookings = useCallback(async (authToken: string) => {
    const res = await fetch('/v1/bookings', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
    if (res.ok) {
      const data = (await res.json()) as { bookings: GuestBooking[]; server_now: string }
      setBookings(data.bookings)
    }
  }, [])

  useEffect(() => {
    initTelegramMiniApp()
    ensureApiSession('Guest').then((t) => {
      setToken(t)
      fetchBookings(t)
    })
  }, [fetchBookings])

  useEffect(() => {
    fetchHotels()
  }, [fetchHotels])

  useEffect(() => {
    if (!activeHold) return
    const timer = setInterval(() => setNowTick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [activeHold])

  const openHotelDetail = async (hotel: SearchHotel) => {
    setSelectedHotel(hotel)
    setSelectedRoomId(hotel.best_room.room_type_id)
    const params = new URLSearchParams({
      check_in: checkIn,
      check_out: checkOut,
      currency,
    })
    if (promoCode.trim()) params.set('promo_code', promoCode.trim())
    const res = await fetch(`/v1/hotels/${hotel.slug}?${params.toString()}`)
    if (res.ok) {
      const data = (await res.json()) as { rooms: RoomDetail[] }
      setHotelRooms(data.rooms)
    }
  }

  const activeRoom = useMemo(
    () => hotelRooms.find((r) => r.id === selectedRoomId) || hotelRooms[0] || null,
    [hotelRooms, selectedRoomId]
  )

  const handleCreateHold = async () => {
    if (!token || !selectedHotel || !activeRoom) return
    setBusyAction(true)
    try {
      const idemKey = `hold_${selectedHotel.id}_${activeRoom.id}_${Date.now()}`
      const res = await fetch('/v1/holds', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': idemKey,
        },
        body: JSON.stringify({
          room_type_id: activeRoom.id,
          rate_plan_id: activeRoom.rate_plans[0]?.id,
          check_in: checkIn,
          check_out: checkOut,
          guests,
          rooms_count: 1,
          promo_code: promoCode.trim() || null,
          currency,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        showToast(data.error || 'Unable to hold room')
        return
      }
      const b = data.booking
      const serverNowMs = Date.parse(b.server_now)
      setClockOffsetMs(serverNowMs - Date.now())
      setActiveHold({
        id: b.id,
        reference_code: b.reference_code,
        hotel_name: b.hotel_name,
        quote: b.quote,
        hold_expires_at: b.hold_expires_at,
        server_now: b.server_now,
      })
      setSelectedHotel(null)
      fetchBookings(token)
      fetchHotels()
    } finally {
      setBusyAction(false)
    }
  }

  const handlePayHold = async (provider: 'telegram_payments' | 'stripe' | 'bakong_khqr') => {
    if (!token || !activeHold) return
    setBusyAction(true)
    try {
      const piRes = await fetch(`/v1/bookings/${activeHold.id}/payment-intent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `pi_${activeHold.id}_${provider}`,
        },
        body: JSON.stringify({ provider }),
      })
      const piData = await piRes.json()
      if (!piRes.ok) {
        showToast(piData.error || 'Payment initiation failed')
        return
      }

      if (provider === 'bakong_khqr' && !khqrView) {
        setKhqrView({
          provider_intent_id: piData.payment_intent.provider_intent_id,
          khqr_payload: piData.payment_intent.khqr_payload,
        })
        return
      }

      const settleRes = await fetch('/v1/checkout/simulate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          provider: provider === 'bakong_khqr' ? 'local_rails' : provider,
          provider_intent_id: piData.payment_intent.provider_intent_id,
          event_type: 'payment.succeeded',
        }),
      })
      const settleData = await settleRes.json()
      if (!settleRes.ok) {
        showToast(settleData.error || 'Settlement failed')
        return
      }

      showToast(`Confirmed! Voucher ${activeHold.reference_code} is ready in Trips.`)
      setKhqrView(null)
      setActiveHold(null)
      setTab('Trips')
      fetchBookings(token)
    } finally {
      setBusyAction(false)
    }
  }

  const handleCancelBooking = async (booking: GuestBooking) => {
    if (!token) return
    setBusyAction(true)
    try {
      const res = await fetch(`/v1/bookings/${booking.id}/cancel`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `cancel_${booking.id}_${Date.now()}`,
        },
      })
      const data = await res.json()
      if (!res.ok) {
        showToast(data.error || 'Cancellation failed')
        return
      }
      showToast(
        `Cancelled ${booking.reference_code}. Refund: ${formatCents(data.refunded_cents || 0, booking.currency)}`
      )
      setVoucherBooking(null)
      fetchBookings(token)
      fetchHotels()
    } finally {
      setBusyAction(false)
    }
  }

  const handleModifyBooking = async () => {
    if (!token || !modifyTarget || !modCheckIn || !modCheckOut) return
    setBusyAction(true)
    try {
      const res = await fetch(`/v1/bookings/${modifyTarget.id}/modify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `mod_${modifyTarget.id}_${modCheckIn}_${modCheckOut}`,
        },
        body: JSON.stringify({ check_in: modCheckIn, check_out: modCheckOut }),
      })
      const data = await res.json()
      if (!res.ok) {
        showToast(data.error || 'Modification failed')
        return
      }
      showToast(`Dates updated for ${modifyTarget.reference_code}!`)
      setModifyTarget(null)
      fetchBookings(token)
      fetchHotels()
    } finally {
      setBusyAction(false)
    }
  }

  const handleSubmitReview = async () => {
    if (!token || !reviewTarget || !reviewComment.trim()) return
    setBusyAction(true)
    try {
      const res = await fetch('/v1/reviews', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          booking_id: reviewTarget.id,
          rating: reviewRating,
          comment: reviewComment.trim(),
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        showToast(data.error || 'Unable to post review')
        return
      }
      showToast('Thank you! Your verified review has been published.')
      setReviewTarget(null)
      setReviewComment('')
      fetchBookings(token)
    } finally {
      setBusyAction(false)
    }
  }

  const toggleFavorite = (name: string) =>
    setFavorite((current) => (current.includes(name) ? current.filter((i) => i !== name) : [...current, name]))

  const holdMsRemaining = activeHold
    ? Date.parse(activeHold.hold_expires_at) - (nowTick + clockOffsetMs)
    : 0

  return (
    <main className="guest-site-shell">
      <div className="guest-site-intro">
        <div className="guest-site-brand">
          <span><Sparkles size={16} /></span>staywise.
        </div>
        <p>Thoughtful stays,<br /><em>made simple.</em></p>
        <small>SRS-THB-2.0-GA · Telegram Mini App &amp; Atomic Booking Engine.</small>
        <div style={{ marginTop: 18, display: 'grid', gap: 8, fontSize: 13, color: '#5c645e' }}>
          <span>✓ Server-anchored 15-min room holds</span>
          <span>✓ Promo codes: <code>WELCOME10</code>, <code>WINTER15</code></span>
          <span>✓ Double-entry ledger &amp; QR vouchers</span>
        </div>
      </div>

      <section className="guest-app-shell" aria-label="Staywise guest booking app">
        <header className="guest-app-header">
          <div>
            <span>TELEGRAM MINI APP</span>
            <strong>Where to next, Avery?</strong>
          </div>
          <nav style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <button
              onClick={() => setCurrency((c) => (c === 'USD' ? 'KHR' : 'USD'))}
              style={{
                width: 'auto',
                height: 32,
                padding: '0 11px',
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 700,
                border: '1px solid #eee6dc',
                background: '#fff',
                color: '#243a33',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
              }}
              aria-label="Toggle currency"
            >
              {currency === 'USD' ? '$ USD' : '៛ KHR'}
            </button>
            <button aria-label="Notifications" onClick={() => setTab('Trips')}>
              <Bell size={19} />
              {bookings.some((b) => b.status === 'CONFIRMED') && <i />}
            </button>
          </nav>
        </header>

        {toast && (
          <div
            style={{
              margin: '0 16px 12px',
              padding: '10px 14px',
              borderRadius: 12,
              background: '#1f2b24',
              color: '#f5f2eb',
              fontSize: 13,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <CheckCircle2 size={15} />
            <span>{toast}</span>
          </div>
        )}

        {tab === 'Explore' && (
          <>
            <section className="guest-destination">
              <div>
                <span><MapPin size={15} /></span>
                <p>
                  <small>DESTINATION</small>
                  <strong>{destination || 'All destinations'}</strong>
                </p>
                <ChevronDown size={16} />
              </div>
              <button className="guest-search-trigger" onClick={() => setSearchOpen(true)}>
                <Search size={17} />
                <span>Search destination, dates &amp; promo</span>
                <SlidersHorizontal size={16} />
              </button>
              <div className="guest-date-strip" style={{ justifyContent: 'space-between' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                  <CalendarDays size={14} />
                  <b>{checkIn.slice(5)} — {checkOut.slice(5)}</b>
                  <small>· {guests} guests · {currency}</small>
                </span>
                <button onClick={() => setSearchOpen(true)}>Edit</button>
              </div>
            </section>

            <section className="guest-hero">
              <span><Sparkles size={13} /> CURATED FOR SLOW TRAVEL</span>
              <h1>Find a stay<br />with a story.</h1>
              <p>Live inventory, atomic holds, and transparent server-verified pricing.</p>
              <button onClick={() => document.getElementById('guest-stays')?.scrollIntoView({ behavior: 'smooth' })}>
                Explore stays <span>↓</span>
              </button>
            </section>

            <section className="guest-content" id="guest-stays">
              <div className="guest-section-heading">
                <div>
                  <span>LIVE AVAILABILITY</span>
                  <h2>{loadingSearch ? 'Searching...' : `${hotels.length} stays available`}</h2>
                </div>
                <select
                  aria-label="Sort stays"
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                  style={{ fontSize: 12, border: 'none', background: 'transparent', fontWeight: 600 }}
                >
                  <option value="recommended">Recommended</option>
                  <option value="price_asc">Price: Low to High</option>
                  <option value="rating">Top Rated</option>
                </select>
              </div>

              <div className="guest-hotel-scroll">
                {hotels.map((hotel) => (
                  <article className="guest-hotel-card" key={hotel.id}>
                    <button
                      className={`guest-hotel-heart ${favorite.includes(hotel.name) ? 'saved' : ''}`}
                      onClick={() => toggleFavorite(hotel.name)}
                      aria-label={`Save ${hotel.name}`}
                    >
                      <Heart size={15} fill={favorite.includes(hotel.name) ? 'currentColor' : 'none'} />
                    </button>
                    <button
                      className={`guest-hotel-image ${hotel.image_key}`}
                      onClick={() => openHotelDetail(hotel)}
                      aria-label={`View ${hotel.name}`}
                    >
                      <span>{hotel.best_room.available_units} rooms left</span>
                    </button>
                    <button className="guest-hotel-copy" onClick={() => openHotelDetail(hotel)}>
                      <div>
                        <small>
                          <Star size={11} fill="currentColor" /> {hotel.rating.toFixed(2)} <i>·</i> {hotel.city}
                        </small>
                        <strong>{hotel.name}</strong>
                      </div>
                      <b>
                        {formatCents(hotel.starting_nightly_cents, currency)}
                        <small> / night</small>
                      </b>
                    </button>
                  </article>
                ))}
              </div>
            </section>
          </>
        )}

        {tab === 'Trips' && (
          <section className="guest-content" style={{ paddingTop: 12 }}>
            <div className="guest-section-heading">
              <div>
                <span>YOUR RESERVATIONS</span>
                <h2>Trips &amp; Vouchers</h2>
              </div>
            </div>
            {bookings.length === 0 ? (
              <div className="guest-empty">
                <span><TicketCheck size={26} /></span>
                <h1>Your next escape awaits.</h1>
                <p>When you book a stay, your voucher and QR pass will live right here.</p>
                <button onClick={() => setTab('Explore')}>Find a stay</button>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 12, paddingBottom: 24 }}>
                {bookings.map((b) => (
                  <article
                    key={b.id}
                    style={{
                      background: '#fff',
                      borderRadius: 16,
                      padding: 14,
                      border: '1px solid rgba(25,35,28,0.08)',
                      display: 'grid',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 15 }}>{b.hotel_name}</strong>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          padding: '3px 8px',
                          borderRadius: 999,
                          background: b.status === 'CONFIRMED' || b.status === 'COMPLETED' ? '#e6f4ea' : '#f4efe6',
                          color: '#1e3a2f',
                        }}
                      >
                        {b.status}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: '#5d665f' }}>
                      {b.reference_code} · {b.room_name} · {b.check_in} → {b.check_out} ({b.nights} nights)
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                      <strong style={{ fontSize: 14 }}>{formatCents(b.total_cents, b.currency)}</strong>
                      <div style={{ display: 'flex', gap: 8 }}>
                        {b.voucher_qr_payload && (
                          <button
                            onClick={() => setVoucherBooking(b)}
                            style={{
                              fontSize: 12,
                              fontWeight: 600,
                              padding: '6px 10px',
                              borderRadius: 10,
                              background: '#1f2b24',
                              color: '#fff',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 4,
                            }}
                          >
                            <QrCode size={13} /> Voucher
                          </button>
                        )}
                        {b.status === 'COMPLETED' && !b.has_review && (
                          <button
                            onClick={() => setReviewTarget(b)}
                            style={{
                              fontSize: 12,
                              fontWeight: 600,
                              padding: '6px 10px',
                              borderRadius: 10,
                              background: '#efe7d8',
                              color: '#1f2b24',
                            }}
                          >
                            Write review
                          </button>
                        )}
                        {b.status === 'CONFIRMED' && (
                          <button
                            onClick={() => {
                              setModifyTarget(b)
                              setModCheckIn(b.check_in)
                              setModCheckOut(b.check_out)
                            }}
                            style={{
                              fontSize: 12,
                              padding: '6px 10px',
                              borderRadius: 10,
                              border: '1px solid rgba(25,35,28,0.15)',
                            }}
                          >
                            Modify
                          </button>
                        )}
                        {['HELD', 'CONFIRMED'].includes(b.status) && (
                          <button
                            disabled={busyAction}
                            onClick={() => handleCancelBooking(b)}
                            style={{
                              fontSize: 12,
                              padding: '6px 10px',
                              borderRadius: 10,
                              border: '1px solid rgba(25,35,28,0.15)',
                            }}
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {tab === 'Profile' && (
          <section className="guest-profile">
            <span className="guest-profile-avatar">AM</span>
            <h1>Avery Morgan</h1>
            <p>avery@staywise.travel · Telegram Verified</p>
            <div>
              <button><span>Saved stays</span><b>{favorite.length}</b></button>
              <button onClick={() => setTab('Trips')}><span>Total trips</span><b>{bookings.length}</b></button>
            </div>
            <section>
              <strong>Security &amp; Preferences</strong>
              <p>HMAC-SHA256 initData verified · Server-anchored holds</p>
            </section>
          </section>
        )}

        <nav className="guest-bottom-nav">
          <button className={tab === 'Explore' ? 'active' : ''} onClick={() => setTab('Explore')}>
            <Search size={18} />Explore
          </button>
          <button className={tab === 'Trips' ? 'active' : ''} onClick={() => setTab('Trips')}>
            <TicketCheck size={18} />Trips
          </button>
          <button className={tab === 'Profile' ? 'active' : ''} onClick={() => setTab('Profile')}>
            <UserRound size={18} />Profile
          </button>
        </nav>

        {searchOpen && (
          <div className="guest-sheet-backdrop" onClick={() => setSearchOpen(false)}>
            <section className="guest-search-sheet" onClick={(e) => e.stopPropagation()}>
              <button className="guest-sheet-close" onClick={() => setSearchOpen(false)} aria-label="Close search">
                <X size={18} />
              </button>
              <span>PLAN A STAY</span>
              <h2>Where would you like to go?</h2>
              <label>
                <MapPin size={17} />
                <input
                  autoFocus
                  placeholder="Kyoto, Copenhagen, or leave blank"
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                />
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 10 }}>
                <label style={{ fontSize: 12 }}>
                  <span>Check-in</span>
                  <input type="date" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
                </label>
                <label style={{ fontSize: 12 }}>
                  <span>Check-out</span>
                  <input type="date" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
                </label>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 }}>
                <label style={{ fontSize: 12 }}>
                  <span>Guests</span>
                  <input
                    type="number"
                    min={1}
                    max={6}
                    value={guests}
                    onChange={(e) => setGuests(Number(e.target.value) || 1)}
                  />
                </label>
                <label style={{ fontSize: 12 }}>
                  <span>Promo code</span>
                  <input
                    placeholder="WELCOME10"
                    value={promoCode}
                    onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                  />
                </label>
              </div>
              <button
                className="guest-sheet-submit"
                onClick={() => {
                  setSearchOpen(false)
                  fetchHotels()
                }}
              >
                <Search size={17} /> Find stays
              </button>
            </section>
          </div>
        )}

        {selectedHotel && (
          <div className="guest-sheet-backdrop" onClick={() => setSelectedHotel(null)}>
            <section className="guest-detail-sheet" onClick={(e) => e.stopPropagation()}>
              <button className="guest-sheet-close" onClick={() => setSelectedHotel(null)} aria-label="Close hotel details">
                <X size={18} />
              </button>
              <div className={`guest-detail-image ${selectedHotel.image_key}`}>
                <span>{selectedHotel.cancellation_policy.replace('_', ' ')}</span>
              </div>
              <div className="guest-detail-content">
                <small>
                  <Star size={12} fill="currentColor" /> {selectedHotel.rating.toFixed(2)} <i>·</i> {selectedHotel.city}, {selectedHotel.country}
                </small>
                <h2>{selectedHotel.name}</h2>
                <p>{selectedHotel.description}</p>
                <div className="guest-amenities">
                  <span><Wifi size={16} />Fast Wi-Fi</span>
                  <span><Waves size={16} />Soaking bath</span>
                  <span><Sparkles size={16} />Curated stay</span>
                </div>

                {hotelRooms.length > 0 && (
                  <div style={{ display: 'grid', gap: 6, margin: '10px 0' }}>
                    <strong style={{ fontSize: 12 }}>Select room</strong>
                    {hotelRooms.map((r) => (
                      <button
                        key={r.id}
                        onClick={() => setSelectedRoomId(r.id)}
                        disabled={!r.bookable}
                        style={{
                          textAlign: 'left',
                          padding: '8px 10px',
                          borderRadius: 10,
                          border: r.id === activeRoom?.id ? '2px solid #1f2b24' : '1px solid rgba(25,35,28,0.12)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: 12,
                          opacity: r.bookable ? 1 : 0.5,
                        }}
                      >
                        <span>
                          <strong>{r.name}</strong> · {r.available_units} left
                        </span>
                        <span>{r.quote ? formatCents(r.quote.totalCents, currency) : 'Sold out'}</span>
                      </button>
                    ))}
                  </div>
                )}

                {activeRoom?.quote && (
                  <div style={{ fontSize: 12, background: '#f7f5f0', padding: 10, borderRadius: 10, marginBottom: 10, display: 'grid', gap: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>{activeRoom.quote.nights} nights subtotal</span>
                      <span>{formatCents(activeRoom.quote.subtotalCents, currency)}</span>
                    </div>
                    {activeRoom.quote.discountCents > 0 && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', color: '#2b6b46' }}>
                        <span>{activeRoom.quote.discountReason || 'Discount'}</span>
                        <span>-{formatCents(activeRoom.quote.discountCents, currency)}</span>
                      </div>
                    )}
                    {activeRoom.quote.accommodationTaxCents ? (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>VAT (10%) + Accom. Tax (2%)</span>
                          <span>{formatCents(activeRoom.quote.taxCents, currency)}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>Platform fee</span>
                          <span>{formatCents(activeRoom.quote.feeCents, currency)}</span>
                        </div>
                      </>
                    ) : (
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>Taxes &amp; platform fee</span>
                        <span>{formatCents(activeRoom.quote.taxCents + activeRoom.quote.feeCents, currency)}</span>
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, borderTop: '1px solid rgba(0,0,0,0.08)', paddingTop: 4 }}>
                      <span>Server-verified total</span>
                      <span>{formatCents(activeRoom.quote.totalCents, currency)}</span>
                    </div>
                  </div>
                )}

                <button
                  className="guest-book-button"
                  disabled={busyAction || !activeRoom?.bookable}
                  onClick={handleCreateHold}
                >
                  {busyAction
                    ? 'Locking inventory...'
                    : `Hold room · ${activeRoom?.quote ? formatCents(activeRoom.quote.totalCents) : ''}`}
                </button>
              </div>
            </section>
          </div>
        )}

        {activeHold && (
          <div className="guest-sheet-backdrop">
            <section className="guest-search-sheet" onClick={(e) => e.stopPropagation()}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#2b6b46', display: 'flex', alignItems: 'center', gap: 5 }}>
                  <Clock3 size={14} /> HOLD {activeHold.reference_code} · {formatCountdown(holdMsRemaining)}
                </span>
                <button onClick={() => setActiveHold(null)} aria-label="Close checkout"><X size={16} /></button>
              </div>
              <h2 style={{ marginTop: 6 }}>{activeHold.hotel_name}</h2>
              <p style={{ fontSize: 12, color: '#5c645e' }}>
                Inventory is atomically locked. Complete payment before the server timer expires.
              </p>
              <div style={{ fontSize: 13, background: '#f7f5f0', padding: 12, borderRadius: 12, margin: '12px 0', display: 'grid', gap: 4 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Total due ({currency})</span>
                  <strong>{formatCents(activeHold.quote.totalCents, currency)}</strong>
                </div>
              </div>
              {khqrView ? (
                <div style={{ padding: 14, borderRadius: 12, border: '1px solid rgba(25,35,28,0.14)', textAlign: 'center', display: 'grid', gap: 10 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', color: '#9e1c20' }}>BAKONG KHQR · DYNAMIC</div>
                  <QrCode size={72} style={{ margin: '0 auto' }} />
                  <div style={{ fontSize: 11, fontFamily: 'monospace', color: '#5c645e', wordBreak: 'break-all' }}>
                    {khqrView.khqr_payload.slice(0, 44)}…
                  </div>
                  <button
                    className="guest-book-button"
                    disabled={busyAction || holdMsRemaining <= 0}
                    onClick={() => handlePayHold('bakong_khqr')}
                  >
                    Confirm KHQR Settlement
                  </button>
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 8 }}>
                  <button
                    className="guest-book-button"
                    disabled={busyAction || holdMsRemaining <= 0}
                    onClick={() => handlePayHold('bakong_khqr')}
                  >
                    <QrCode size={16} /> Pay with Bakong KHQR
                  </button>
                  <button
                    disabled={busyAction || holdMsRemaining <= 0}
                    onClick={() => handlePayHold('telegram_payments')}
                    style={{
                      padding: '11px 14px',
                      borderRadius: 12,
                      border: '1px solid rgba(25,35,28,0.2)',
                      fontWeight: 600,
                      fontSize: 13,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                    }}
                  >
                    <CreditCard size={15} /> Telegram Payments / Card
                  </button>
                </div>
              )}
            </section>
          </div>
        )}

        {voucherBooking && (
          <div className="guest-sheet-backdrop" onClick={() => setVoucherBooking(null)}>
            <section className="guest-search-sheet" onClick={(e) => e.stopPropagation()}>
              <button className="guest-sheet-close" onClick={() => setVoucherBooking(null)}><X size={18} /></button>
              <span>DIGITAL VOUCHER &amp; QR PASS</span>
              <h2>{voucherBooking.hotel_name}</h2>
              <p style={{ fontSize: 12, color: '#5c645e' }}>
                {voucherBooking.room_name} · {voucherBooking.check_in} → {voucherBooking.check_out}
              </p>
              <div style={{ margin: '14px 0', padding: 16, borderRadius: 14, background: '#f7f5f0', textAlign: 'center' }}>
                <QrCode size={64} style={{ margin: '0 auto 8px' }} />
                <div style={{ fontFamily: 'monospace', fontSize: 11, wordBreak: 'break-all' }}>
                  {voucherBooking.voucher_qr_payload}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, color: '#2b6b46' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <ShieldCheck size={15} /> Settled ({formatCents(voucherBooking.total_cents, currency)})
                </span>
                <span>FPCS: {voucherBooking.fpcs_status || 'PENDING'}</span>
              </div>
            </section>
          </div>
        )}

        {modifyTarget && (
          <div className="guest-sheet-backdrop" onClick={() => setModifyTarget(null)}>
            <section className="guest-search-sheet" onClick={(e) => e.stopPropagation()}>
              <button className="guest-sheet-close" onClick={() => setModifyTarget(null)}><X size={18} /></button>
              <span>ATOMIC DATE MODIFICATION</span>
              <h2>{modifyTarget.hotel_name}</h2>
              <p style={{ fontSize: 12, color: '#5c645e' }}>
                {modifyTarget.reference_code} · Quote → Hold → Swap → Release
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 12 }}>
                <label style={{ fontSize: 12 }}>
                  <span>New Check-in</span>
                  <input type="date" value={modCheckIn} onChange={(e) => setModCheckIn(e.target.value)} />
                </label>
                <label style={{ fontSize: 12 }}>
                  <span>New Check-out</span>
                  <input type="date" value={modCheckOut} onChange={(e) => setModCheckOut(e.target.value)} />
                </label>
              </div>
              <button className="guest-sheet-submit" disabled={busyAction} onClick={handleModifyBooking}>
                {busyAction ? 'Swapping dates...' : 'Confirm date change'}
              </button>
            </section>
          </div>
        )}

        {reviewTarget && (
          <div className="guest-sheet-backdrop" onClick={() => setReviewTarget(null)}>
            <section className="guest-search-sheet" onClick={(e) => e.stopPropagation()}>
              <button className="guest-sheet-close" onClick={() => setReviewTarget(null)}><X size={18} /></button>
              <span>VERIFIED STAY REVIEW</span>
              <h2>{reviewTarget.hotel_name}</h2>
              <div style={{ display: 'flex', gap: 6, margin: '8px 0' }}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    onClick={() => setReviewRating(n)}
                    style={{
                      padding: '6px 10px',
                      borderRadius: 8,
                      background: reviewRating >= n ? '#1f2b24' : '#eee',
                      color: reviewRating >= n ? '#fff' : '#333',
                      fontSize: 12,
                    }}
                  >
                    {n} ★
                  </button>
                ))}
              </div>
              <textarea
                rows={3}
                placeholder="Share your experience..."
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                style={{ width: '100%', padding: 10, borderRadius: 10, border: '1px solid #ddd', fontSize: 13 }}
              />
              <button className="guest-sheet-submit" disabled={busyAction} onClick={handleSubmitReview}>
                Publish verified review
              </button>
            </section>
          </div>
        )}
      </section>
    </main>
  )
}
