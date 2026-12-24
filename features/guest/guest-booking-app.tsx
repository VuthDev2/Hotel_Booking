'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft, Bell, CalendarDays, CheckCircle2, Clock3, Coffee, CreditCard,
  Heart, MapPin, QrCode, Search, ShieldCheck, SlidersHorizontal,
  Sparkles, Star, TicketCheck, UserRound, Wifi, X,
} from 'lucide-react'
import { ensureApiSession, getTelegramWebApp, initTelegramMiniApp } from '@/lib/telegram/webapp'
import { QrPass } from '@/components/hotel/qr-pass'

type Tab = 'Explore' | 'Search' | 'Trips' | 'Profile'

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
    maximumFractionDigits: 0,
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
  const [guestFirstName, setGuestFirstName] = useState('Avery')
  const [favorite, setFavorite] = useState<string[]>([])
  const [destination, setDestination] = useState('')
  const [checkIn, setCheckIn] = useState('2026-12-24')
  const [checkOut, setCheckOut] = useState('2026-12-28')
  const [guests, setGuests] = useState(2)
  const [currency, setCurrency] = useState<'USD' | 'KHR'>('USD')
  const [lang, setLang] = useState<'en' | 'km'>('en')
  const [sort, setSort] = useState('recommended')
  const [promoCode, setPromoCode] = useState('')
  const [mealFilter, setMealFilter] = useState('')

  const [hotels, setHotels] = useState<SearchHotel[]>([])
  const [flagshipRooms, setFlagshipRooms] = useState<RoomDetail[]>([])
  const [loadingSearch, setLoadingSearch] = useState(true)
  const [searchOpen, setSearchOpen] = useState(false)

  const [selectedHotel, setSelectedHotel] = useState<SearchHotel | null>(null)
  const [hotelRooms, setHotelRooms] = useState<RoomDetail[]>([])
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null)
  const [galleryIdx, setGalleryIdx] = useState(0)
  const [specialRequest, setSpecialRequest] = useState('Standard arrival')
  const [cancelTarget, setCancelTarget] = useState<GuestBooking | null>(null)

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
  const [bookingFilter, setBookingFilter] = useState<'ALL' | 'ACTIVE' | 'PAST'>('ALL')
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
      if (mealFilter) params.set('meal_plan', mealFilter)
      const res = await fetch(`/v1/hotels/search?${params.toString()}`)
      if (res.ok) {
        const data = (await res.json()) as { hotels: SearchHotel[] }
        setHotels(data.hotels)
      }
    } finally {
      setLoadingSearch(false)
    }
  }, [checkIn, checkOut, currency, destination, guests, mealFilter, promoCode, sort])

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
    const tgUser = getTelegramWebApp()?.initDataUnsafe?.user
    if (tgUser?.first_name) {
      setGuestFirstName(tgUser.first_name)
    }
    ensureApiSession('Guest').then((t) => {
      setToken(t)
      fetchBookings(t)
    })
  }, [fetchBookings])

  const flagshipHotel = hotels[0] || null

  const fetchFlagshipRooms = useCallback(async (slug: string) => {
    const params = new URLSearchParams({
      check_in: checkIn,
      check_out: checkOut,
      currency,
    })
    if (promoCode.trim()) params.set('promo_code', promoCode.trim())
    const res = await fetch(`/v1/hotels/${slug}?${params.toString()}`)
    if (res.ok) {
      const data = (await res.json()) as { rooms: RoomDetail[] }
      setFlagshipRooms(data.rooms)
    }
  }, [checkIn, checkOut, currency, promoCode])

  useEffect(() => {
    fetchHotels()
  }, [fetchHotels])

  useEffect(() => {
    if (flagshipHotel?.slug) {
      fetchFlagshipRooms(flagshipHotel.slug)
    }
  }, [flagshipHotel?.slug, fetchFlagshipRooms])

  useEffect(() => {
    if (!activeHold) return
    const timer = setInterval(() => setNowTick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [activeHold])

  const openHotelDetail = async (hotel: SearchHotel, roomId?: string) => {
    setSelectedHotel(hotel)
    setGalleryIdx(0)
    setSelectedRoomId(roomId || hotel.best_room.room_type_id)
    if (flagshipRooms.length > 0 && hotel.id === flagshipHotel?.id) {
      setHotelRooms(flagshipRooms)
    }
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

  const handleCreateHold = async (roomOverride?: RoomDetail, hotelOverride?: SearchHotel) => {
    const targetHotel = hotelOverride || selectedHotel || flagshipHotel
    const targetRoom = roomOverride || activeRoom
    if (!targetHotel || !targetRoom) {
      showToast('Please select a room first')
      return
    }
    setBusyAction(true)
    try {
      let authToken = token
      if (!authToken) {
        authToken = await ensureApiSession('Guest')
        setToken(authToken)
      }
      if (!authToken) {
        showToast('Please sign in to book a room')
        return
      }

      const sendHold = async (bearer: string) => {
        const idemKey = `hold_${targetHotel.id}_${targetRoom.id}_${Date.now()}`
        return fetch('/v1/holds', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bearer}`,
            'Idempotency-Key': idemKey,
          },
          body: JSON.stringify({
            room_type_id: targetRoom.id,
            rate_plan_id: targetRoom.rate_plans[0]?.id,
            check_in: checkIn,
            check_out: checkOut,
            guests,
            rooms_count: 1,
            promo_code: promoCode.trim() || null,
            currency,
          }),
        })
      }

      let res = await sendHold(authToken)
      if (res.status === 401) {
        authToken = await ensureApiSession('Guest', true)
        setToken(authToken)
        if (authToken) {
          res = await sendHold(authToken)
        }
      }

      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        showToast(data.error || `Unable to hold room (${res.status})`)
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
      fetchBookings(authToken)
      fetchHotels()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Network error while holding room')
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
      setCancelTarget(null)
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

  const t = useMemo(
    () =>
      lang === 'km'
        ? {
            hi: 'សួស្តី',
            searchPrompt: 'តើអ្នកចង់ស្នាក់នៅទីណា?',
            heroTitle: 'ស្វែងរកការស្នាក់នៅដ៏ប្រណីត',
            heroSub: 'សណ្ឋាគារនៅសៀមរាប ភ្នំពេញ កំពត និងក្រៅប្រទេស',
            exploreNow: 'ពិនិត្យបន្ទប់ទំនេរ',
            featured: 'បន្ទប់ និងស៊្វីតរបស់យើង',
            viewAll: 'បន្ទប់ទាំងអស់',
            viewRooms: 'ព័ត៌មានលម្អិត',
            bookRoom: 'កក់បន្ទប់',
            bookingsTitle: 'ការកក់របស់ខ្ញុំ',
            home: 'ទំព័រដើម',
            search: 'ស្វែងរក',
            bookings: 'ការកក់',
            account: 'គណនី',
          }
        : {
            hi: 'Welcome',
            searchPrompt: 'Check dates & guests',
            heroTitle: 'Romdoul Angkor Resort',
            heroSub: 'Private heritage suites & saltwater pool · Siem Reap, Cambodia',
            exploreNow: 'Check Availability',
            featured: 'Rooms & Suites',
            viewAll: 'All rooms',
            viewRooms: 'Details',
            bookRoom: 'Book Room',
            bookingsTitle: 'Your Bookings',
            home: 'Home',
            search: 'Search',
            bookings: 'Bookings',
            account: 'Profile',
          },
    [lang]
  )

  return (
    <main className="mint-guest-shell">
      <div className="guest-site-intro">
        <div className="guest-site-brand">
          <span><Sparkles size={16} /></span>staywise.
        </div>
        <p>Thoughtful stays,<br /><em>made simple.</em></p>
        <small>Telegram Mini App · Live PostgreSQL 19 inventory, atomic room holds, and Bakong KHQR.</small>
      </div>

      <section className="mint-phone-frame" aria-label="Staywise guest booking app">
        {toast && (
          <div className="mint-toast">
            <CheckCircle2 size={15} />
            <span>{toast}</span>
          </div>
        )}

        {tab === 'Explore' && (
          <div className="mint-scroll">
            <div className="mint-top-wash">
              <header className="mint-header">
                <div className="mint-brand-lockup">
                  <span className="mint-brand-eyebrow">SIEM REAP · CAMBODIA</span>
                  <strong>{flagshipHotel?.name || t.heroTitle}</strong>
                </div>
                <div className="mint-header-actions">
                  <button
                    className="mint-currency-pill"
                    onClick={() => setLang((l) => (l === 'en' ? 'km' : 'en'))}
                    aria-label="Toggle language"
                  >
                    {lang === 'en' ? 'EN' : 'ខ្មែរ'}
                  </button>
                  <button
                    className="mint-currency-pill"
                    onClick={() => setCurrency((c) => (c === 'USD' ? 'KHR' : 'USD'))}
                    aria-label="Toggle currency"
                  >
                    {currency === 'USD' ? '$ USD' : '៛ KHR'}
                  </button>
                  <button className="mint-circle-btn" onClick={() => setTab('Trips')} aria-label="Bookings">
                    <Bell size={17} />
                    {bookings.some((b) => b.status === 'CONFIRMED') && <i />}
                  </button>
                </div>
              </header>

              <div className="mint-hero-card mint-hero-editorial">
                <div className="mint-hero-top-row">
                  <span className="mint-resort-badge">
                    <Star size={11} fill="#fbbf24" color="#fbbf24" />
                    <span>{flagshipHotel ? `${flagshipHotel.rating.toFixed(1)} (${flagshipHotel.review_count})` : '4.9'}</span>
                  </span>
                  <span className="mint-resort-badge">
                    <MapPin size={11} />
                    <span>{flagshipHotel ? `${flagshipHotel.city}, ${flagshipHotel.country}` : 'Siem Reap'}</span>
                  </span>
                </div>
                <div className="mint-hero-copy" style={{ textAlign: 'left', padding: '8px 4px 2px' }}>
                  <h1>{t.hi}, {guestFirstName}</h1>
                  <p style={{ margin: '0 0 10px' }}>{t.heroSub}</p>
                </div>
              </div>

              <button className="mint-stay-selector-card" onClick={() => setSearchOpen(true)}>
                <div>
                  <small>STAY DATES</small>
                  <strong>{checkIn.slice(5)} → {checkOut.slice(5)}</strong>
                </div>
                <div className="mint-stay-divider" />
                <div>
                  <small>GUESTS</small>
                  <strong>{guests} {guests === 1 ? 'Guest' : 'Guests'}</strong>
                </div>
                <span className="mint-stay-cta">{t.exploreNow}</span>
              </button>
            </div>

            <div className="mint-signatures-grid">
              {[
                { icon: <Sparkles size={15} />, label: 'Saltwater Pool' },
                { icon: <Coffee size={15} />, label: 'Khmer Breakfast' },
                { icon: <Wifi size={15} />, label: 'Fiber Wi-Fi' },
                { icon: <ShieldCheck size={15} />, label: 'Free 48h Cancel' },
              ].map((item) => (
                <div key={item.label} className="mint-signature-tile">
                  {item.icon}
                  <span>{item.label}</span>
                </div>
              ))}
            </div>

            <div className="mint-section">
              <div className="mint-section-head">
                <h2>{t.featured}</h2>
                <button onClick={() => setTab('Search')}>{t.viewAll}</button>
              </div>
              <div style={{ display: 'grid', gap: 14 }}>
                {loadingSearch && flagshipRooms.length === 0 ? (
                  [1, 2].map((n) => (
                    <div className="mint-rate-card" key={n} style={{ height: 180, background: '#f1f5f9' }} />
                  ))
                ) : !flagshipHotel || flagshipRooms.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: '#64748b', padding: '12px 0' }}>
                    Loading resort suites…{' '}
                    <button onClick={fetchHotels} style={{ border: 0, background: 'none', color: '#059669', fontWeight: 600, cursor: 'pointer' }}>
                      Retry
                    </button>
                  </div>
                ) : (
                  flagshipRooms.map((room, idx) => {
                    const roomPhoto =
                      idx % 3 === 0
                        ? '/images/real-siem-reap-suite.jpg'
                        : idx % 3 === 1
                          ? '/images/real-siem-reap-hotel.jpg'
                          : '/images/real-grand-angkor.jpg'
                    return (
                      <article className="mint-room-home-card" key={room.id}>
                        <div
                          className="mint-room-home-img"
                          style={{ backgroundImage: `linear-gradient(180deg, rgb(15 23 42 / 5%) 40%, rgb(15 23 42 / 55%) 100%), url('${roomPhoto}')` }}
                          onClick={() => openHotelDetail(flagshipHotel, room.id)}
                        >
                          <button
                            className="mint-heart-btn"
                            onClick={(e) => {
                              e.stopPropagation()
                              toggleFavorite(room.name)
                            }}
                            aria-label={`Save ${room.name}`}
                          >
                            <Heart size={15} fill={favorite.includes(room.name) ? '#ef4444' : 'none'} color={favorite.includes(room.name) ? '#ef4444' : '#fff'} />
                          </button>
                          <span className="mint-price-pill">
                            {room.available_units > 0 ? `${room.available_units} left` : 'Sold out'}
                          </span>
                        </div>
                        <div className="mint-room-home-body">
                          <div className="mint-room-home-top">
                            <strong>{room.name}</strong>
                            <small>
                              Up to {room.max_occupancy} guests · {room.meal_plan === 'BREAKFAST_INCLUDED' ? 'Breakfast included' : 'Room only'} · {flagshipHotel.cancellation_policy === 'FREE_48H' ? 'Free 48h cancel' : 'Flexible'}
                            </small>
                          </div>
                          {room.quote?.discountReason && (
                            <span className="mint-promo-tag">{room.quote.discountReason}</span>
                          )}
                          <div className="mint-room-home-foot">
                            <div>
                              <b>{room.quote ? formatCents(room.quote.totalCents, currency) : 'Unavailable'}</b>
                              <span> / {room.quote?.nights ?? 1} nights · incl. tax</span>
                            </div>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button
                                className="mint-outline-btn"
                                onClick={() => openHotelDetail(flagshipHotel, room.id)}
                              >
                                {t.viewRooms}
                              </button>
                              <button
                                className="mint-black-btn"
                                disabled={busyAction || !room.bookable}
                                onClick={() => handleCreateHold(room, flagshipHotel)}
                              >
                                {busyAction ? 'Holding...' : t.bookRoom}
                              </button>
                            </div>
                          </div>
                        </div>
                      </article>
                    )
                  })
                )}
              </div>
            </div>

            <div className="mint-direct-trust">
              <ShieldCheck size={15} />
              <span>Direct Resort Rate · Bakong KHQR &amp; Cards · Instant QR Check-in Pass</span>
            </div>
          </div>
        )}

        {tab === 'Search' && (
          <div className="mint-scroll">
            <header className="mint-search-header">
              <button className="mint-circle-btn" onClick={() => setTab('Explore')} aria-label="Back">
                <ArrowLeft size={17} />
              </button>
              <div>
                <strong>Check Availability</strong>
                <small>{flagshipHotel?.name || t.heroTitle}</small>
              </div>
              <button className="mint-circle-btn" onClick={() => setSearchOpen(true)} aria-label="Promo code">
                <SlidersHorizontal size={16} />
              </button>
            </header>

            <div className="mint-inline-search-card">
              <div className="mint-inline-dates">
                <label>
                  <span>CHECK-IN</span>
                  <input type="date" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
                </label>
                <label>
                  <span>CHECK-OUT</span>
                  <input type="date" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
                </label>
              </div>
              <div className="mint-inline-meta">
                <label>
                  <span>GUESTS</span>
                  <input type="number" min={1} max={6} value={guests} onChange={(e) => setGuests(Number(e.target.value) || 1)} />
                </label>
                <label>
                  <span>PROMO</span>
                  <input placeholder="WELCOME10" value={promoCode} onChange={(e) => setPromoCode(e.target.value.toUpperCase())} />
                </label>
              </div>
            </div>

            <div className="mint-filter-row">
              <button
                className={!mealFilter && sort === 'recommended' ? 'active' : ''}
                onClick={() => {
                  setMealFilter('')
                  setSort('recommended')
                }}
              >
                All ({flagshipRooms.length})
              </button>
              <button
                className={sort === 'price_asc' ? 'active' : ''}
                onClick={() => setSort((s) => (s === 'price_asc' ? 'recommended' : 'price_asc'))}
              >
                Price ↑
              </button>
              <button
                className={mealFilter === 'BREAKFAST_INCLUDED' ? 'active' : ''}
                onClick={() => setMealFilter((m) => (m === 'BREAKFAST_INCLUDED' ? '' : 'BREAKFAST_INCLUDED'))}
              >
                Breakfast Included
              </button>
            </div>

            <div className="mint-results-list">
              {loadingSearch && flagshipRooms.length === 0 && (
                <p style={{ fontSize: 13, color: '#6b7280', textAlign: 'center' }}>Checking room availability...</p>
              )}
              {flagshipRooms
                .filter((r) => (!mealFilter ? true : r.meal_plan === mealFilter))
                .slice()
                .sort((a, b) =>
                  sort === 'price_asc'
                    ? (a.quote?.totalCents ?? Number.MAX_SAFE_INTEGER) - (b.quote?.totalCents ?? Number.MAX_SAFE_INTEGER)
                    : 0
                )
                .map((room, idx) => {
                  const roomPhoto =
                    idx % 3 === 0
                      ? '/images/real-siem-reap-suite.jpg'
                      : idx % 3 === 1
                        ? '/images/real-siem-reap-hotel.jpg'
                        : '/images/real-grand-angkor.jpg'
                  return (
                    <article className="mint-result-card" key={room.id}>
                      <div
                        className="mint-result-img"
                        style={{ backgroundImage: `linear-gradient(180deg, rgb(15 23 42 / 5%) 40%, rgb(15 23 42 / 55%) 100%), url('${roomPhoto}')`, backgroundSize: 'cover', backgroundPosition: 'center' }}
                        onClick={() => flagshipHotel && openHotelDetail(flagshipHotel, room.id)}
                      >
                        <button
                          className="mint-heart-btn"
                          onClick={(e) => {
                            e.stopPropagation()
                            toggleFavorite(room.name)
                          }}
                          aria-label={`Save ${room.name}`}
                        >
                          <Heart size={15} fill={favorite.includes(room.name) ? '#ef4444' : 'none'} color={favorite.includes(room.name) ? '#ef4444' : '#fff'} />
                        </button>
                        <span className="mint-price-pill">
                          {room.quote ? `${formatCents(room.quote.totalCents, currency)} total` : 'Sold out'}
                        </span>
                      </div>
                      <div className="mint-result-body">
                        <div className="mint-result-title">
                          <strong>{room.name}</strong>
                          <span>
                            {room.available_units} left
                          </span>
                        </div>
                        <div className="mint-result-loc">
                          <UserRound size={12} /> Up to {room.max_occupancy} guests · {room.meal_plan === 'BREAKFAST_INCLUDED' ? 'Breakfast included' : 'Room only'}
                        </div>
                        <div className="mint-result-foot">
                          <div>
                            <span><CalendarDays size={12} /> {flagshipHotel?.cancellation_policy === 'FREE_48H' ? 'Free 48h cancellation' : 'Flexible policy'}</span>
                            <span><ShieldCheck size={12} /> 10% VAT + 2% Accom. Tax incl.</span>
                          </div>
                          <button
                            className="mint-black-btn"
                            disabled={busyAction || !room.bookable || !flagshipHotel}
                            onClick={() => flagshipHotel && handleCreateHold(room, flagshipHotel)}
                          >
                            {busyAction ? 'Holding...' : t.bookRoom}
                          </button>
                        </div>
                      </div>
                    </article>
                  )
                })}
            </div>
          </div>
        )}

        {tab === 'Trips' && (() => {
          const filteredBookings = bookings.filter((b) => {
            if (bookingFilter === 'ACTIVE') return ['HELD', 'CONFIRMED', 'CHECKED_IN'].includes(b.status)
            if (bookingFilter === 'PAST') return ['COMPLETED', 'CANCELLED', 'EXPIRED', 'REFUNDED'].includes(b.status)
            return true
          })
          return (
            <div className="mint-scroll" style={{ padding: '18px 16px 90px' }}>
              <div className="mint-section-head" style={{ marginBottom: 12 }}>
                <h2>{t.bookingsTitle}</h2>
                <button onClick={() => setTab('Search')}>Book a room</button>
              </div>
              <div className="mint-segmented">
                {(['ALL', 'ACTIVE', 'PAST'] as const).map((f) => (
                  <button
                    key={f}
                    className={bookingFilter === f ? 'active' : ''}
                    onClick={() => setBookingFilter(f)}
                  >
                    {f === 'ALL' ? `All (${bookings.length})` : f === 'ACTIVE' ? 'Upcoming' : 'Past'}
                  </button>
                ))}
              </div>
              {filteredBookings.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '52px 20px', color: '#6b7280' }}>
                  <TicketCheck size={32} style={{ margin: '0 auto 10px', color: '#10b981' }} />
                  <strong style={{ display: 'block', color: '#111827', marginBottom: 6 }}>No bookings here</strong>
                  <p style={{ fontSize: 13 }}>Reserve a suite to receive your instant QR check-in pass.</p>
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 12 }}>
                  {filteredBookings.map((b) => (
                    <article className="mint-trip-card" key={b.id}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong>{b.room_name}</strong>
                        <span className={`mint-status ${b.status === 'CONFIRMED' || b.status === 'COMPLETED' ? 'ok' : ''}`}>
                          {b.status}
                        </span>
                      </div>
                      <small>
                        {b.reference_code} · {b.check_in} → {b.check_out} ({b.nights} nights)
                      </small>
                      <small style={{ color: b.fpcs_status === 'REGISTERED' ? '#059669' : '#b45309', fontWeight: 600 }}>
                        {b.fpcs_status === 'REGISTERED'
                          ? '✓ FPCS Registered (GDI)'
                          : '• FPCS Pending — Passport check-in at desk'}
                      </small>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, paddingTop: 8, borderTop: '1px solid #f1f5f9' }}>
                        <strong>{formatCents(b.total_cents, currency)}</strong>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {b.voucher_qr_payload && (
                            <button className="mint-black-btn small" onClick={() => setVoucherBooking(b)}>
                              <QrCode size={12} /> Pass
                            </button>
                          )}
                          {b.status === 'CONFIRMED' && (
                            <button
                              className="mint-outline-btn"
                              onClick={() => {
                                setModifyTarget(b)
                                setModCheckIn(b.check_in)
                                setModCheckOut(b.check_out)
                              }}
                            >
                              Modify
                            </button>
                          )}
                          {b.status === 'COMPLETED' && !b.has_review && (
                            <button className="mint-outline-btn" onClick={() => setReviewTarget(b)}>
                              Review
                            </button>
                          )}
                          {['HELD', 'CONFIRMED'].includes(b.status) && (
                            <button className="mint-outline-btn" disabled={busyAction} onClick={() => setCancelTarget(b)}>
                              Cancel
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )
        })()}

        {tab === 'Profile' && (
          <div className="mint-scroll" style={{ padding: '24px 16px 90px' }}>
            <div style={{ textAlign: 'center', marginBottom: 18 }}>
              <div className="guest-profile-avatar">{guestFirstName.slice(0, 2).toUpperCase()}</div>
              <h2 style={{ marginTop: 12, fontSize: 20, fontWeight: 700, color: '#0f172a' }}>{guestFirstName}</h2>
              <p style={{ fontSize: 12.5, color: '#64748b', marginTop: 3 }}>
                Telegram Verified Guest · {flagshipHotel?.name || 'Romdoul Resort'}
              </p>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="mint-stat-box"><span>Saved rooms</span><strong>{favorite.length}</strong></div>
              <div className="mint-stat-box"><span>Bookings</span><strong>{bookings.length}</strong></div>
            </div>
            <div className="mint-pref-card">
              <div className="mint-pref-row">
                <span>Language</span>
                <button className="mint-currency-pill" onClick={() => setLang((l) => (l === 'en' ? 'km' : 'en'))}>
                  {lang === 'en' ? 'English (EN)' : 'ភាសាខ្មែរ (KM)'}
                </button>
              </div>
              <div className="mint-pref-row">
                <span>Display currency</span>
                <button className="mint-currency-pill" onClick={() => setCurrency((c) => (c === 'USD' ? 'KHR' : 'USD'))}>
                  {currency === 'USD' ? '$ USD' : '៛ KHR'}
                </button>
              </div>
            </div>
            <div className="mint-trip-card" style={{ marginTop: 12 }}>
              <strong style={{ fontSize: 13 }}>Resort Concierge &amp; Stay Info</strong>
              <small>Check-in: From 2:00 PM · Check-out: Before 12:00 PM</small>
              <small>✓ Bakong KHQR (USD &amp; KHR), Cards &amp; Telegram Pay</small>
              <small>✓ Express FPCS (GDI) registration on arrival</small>
              <small>✓ 10% VAT + 2% Accommodation Tax itemized</small>
            </div>
          </div>
        )}

        <nav className="mint-bottom-nav">
          <button className={tab === 'Explore' ? 'active' : ''} onClick={() => setTab('Explore')}>
            <Sparkles size={18} /><span>{t.home}</span>
          </button>
          <button className={tab === 'Search' ? 'active' : ''} onClick={() => setTab('Search')}>
            <Search size={18} /><span>{t.search}</span>
          </button>
          <button className={tab === 'Trips' ? 'active' : ''} onClick={() => setTab('Trips')}>
            <TicketCheck size={18} /><span>{t.bookings}</span>
          </button>
          <button className={tab === 'Profile' ? 'active' : ''} onClick={() => setTab('Profile')}>
            <UserRound size={18} /><span>{t.account}</span>
          </button>
        </nav>

        {searchOpen && (
          <div className="guest-sheet-backdrop" onClick={() => setSearchOpen(false)}>
            <section className="guest-search-sheet" onClick={(e) => e.stopPropagation()}>
              <button className="guest-sheet-close" onClick={() => setSearchOpen(false)} aria-label="Close availability"><X size={18} /></button>
              <span>CHECK AVAILABILITY</span>
              <h2>{flagshipHotel?.name || 'Select dates & guests'}</h2>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 12 }}>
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
                  <input type="number" min={1} max={6} value={guests} onChange={(e) => setGuests(Number(e.target.value) || 1)} />
                </label>
                <label style={{ fontSize: 12 }}>
                  <span>Promo</span>
                  <input placeholder="WELCOME10" value={promoCode} onChange={(e) => setPromoCode(e.target.value.toUpperCase())} />
                </label>
              </div>
              <button
                className="mint-black-btn"
                style={{ width: '100%', height: 46, marginTop: 16 }}
                onClick={() => {
                  setSearchOpen(false)
                  if (flagshipHotel?.slug) fetchFlagshipRooms(flagshipHotel.slug)
                }}
              >
                Update Availability
              </button>
            </section>
          </div>
        )}

        {selectedHotel && (() => {
          const heroPhotos = [
            selectedHotel.image_key === 'angkor'
              ? '/images/real-siem-reap-hotel.jpg'
              : selectedHotel.image_key === 'grand'
                ? '/images/real-grand-angkor.jpg'
                : selectedHotel.image_key === 'mekong'
                  ? '/images/real-phnom-penh-hotel.jpg'
                  : '/images/kampot-lodge.jpg',
            '/images/real-siem-reap-suite.jpg',
            '/images/real-grand-angkor.jpg',
          ]
          return (
            <div className="guest-sheet-backdrop" onClick={() => setSelectedHotel(null)}>
              <section className="mint-room-sheet" onClick={(e) => e.stopPropagation()}>
                <div
                  className="mint-room-hero"
                  style={{
                    backgroundImage: `url('${heroPhotos[galleryIdx] || heroPhotos[0]}')`,
                    backgroundSize: 'cover',
                    backgroundPosition: 'center',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                  }}
                >
                  <button className="mint-circle-btn" onClick={() => setSelectedHotel(null)} aria-label="Back">
                    <ArrowLeft size={17} />
                  </button>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {heroPhotos.map((src, i) => (
                      <button
                        key={i}
                        onClick={() => setGalleryIdx(i)}
                        aria-label={`Photo ${i + 1}`}
                        style={{
                          width: 44,
                          height: 32,
                          borderRadius: 8,
                          border: galleryIdx === i ? '2px solid #10b981' : '1.5px solid rgba(255,255,255,0.7)',
                          background: `url('${src}') center/cover`,
                          cursor: 'pointer',
                        }}
                      />
                    ))}
                  </div>
                </div>
                <div className="mint-room-mint-band">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <h2>{selectedHotel.name}</h2>
                    <small>{guests} Guests · {selectedHotel.city}</small>
                  </div>
                  <p style={{ margin: '6px 0 0', fontSize: 12, color: '#475569', lineHeight: 1.45 }}>
                    {selectedHotel.description}
                  </p>
                  {selectedHotel.country === 'Cambodia' && (
                    <div className="mint-cambodia-badge">
                      <ShieldCheck size={13} /> 10% VAT + 2% Accom. Tax · Bakong KHQR &amp; FPCS
                    </div>
                  )}
                  <div className="mint-amenity-cards">
                    <div><Wifi size={17} /><span>Wi-Fi</span></div>
                    <div><Coffee size={17} /><span>Breakfast</span></div>
                    <div><QrCode size={17} /><span>KHQR Pay</span></div>
                  </div>
                </div>
                <div className="mint-rate-list">
                  <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
                    {['Standard arrival', 'Airport Tuk-Tuk Pickup', 'Quiet High-Floor Room', 'Early Check-in'].map((req) => (
                      <button
                        key={req}
                        onClick={() => setSpecialRequest(req)}
                        style={{
                          whiteSpace: 'nowrap',
                          padding: '5px 10px',
                          borderRadius: 999,
                          border: specialRequest === req ? '1px solid #059669' : '1px solid #e2e8f0',
                          background: specialRequest === req ? '#ecfdf5' : '#fff',
                          color: specialRequest === req ? '#047857' : '#475569',
                          fontSize: 11,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        {req}
                      </button>
                    ))}
                  </div>
                  {hotelRooms.map((r, idx) => (
                    <div className="mint-rate-card" key={r.id}>
                      <div className="mint-rate-card-top">
                        <div className="mint-rate-thumb" />
                        <div style={{ display: 'grid', gap: 3 }}>
                          <span className={`mint-rate-tag ${idx === 0 ? 'blue' : 'purple'}`}>
                            {idx === 0 ? 'Member Exclusive' : 'Best Value'}
                          </span>
                          <strong>{r.name}</strong>
                          <small>
                            {r.available_units} rooms left · {selectedHotel.cancellation_policy === 'FREE_48H' ? 'Free cancellation' : 'Flexible'}
                          </small>
                        </div>
                      </div>
                      <div className="mint-rate-foot">
                        <div>
                          <b>{r.quote ? formatCents(r.quote.totalCents, currency) : 'Sold out'}</b>
                          <span> / {r.quote?.nights ?? 1} nights{r.quote?.accommodationTaxCents ? ' (incl. tax)' : ''}</span>
                        </div>
                        <button
                          className="mint-black-btn"
                          disabled={busyAction || !r.bookable}
                          onClick={() => handleCreateHold(r)}
                        >
                          {busyAction ? 'Holding...' : t.bookRoom}
                        </button>
                      </div>
                    </div>
                  ))}
                  <p className="mint-checkin-note">
                    Check-in: From 2:00 PM · Check-out: Before 12:00 PM · {specialRequest}
                  </p>
                </div>
              </section>
            </div>
          )
        })()}

        {activeHold && (
          <div className="guest-sheet-backdrop">
            <section className="guest-search-sheet" onClick={(e) => e.stopPropagation()} style={{ maxHeight: '90%', overflowY: 'auto' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#059669', display: 'flex', alignItems: 'center', gap: 5 }}>
                  <Clock3 size={14} /> HOLD {activeHold.reference_code} · {formatCountdown(holdMsRemaining)}
                </span>
                <button onClick={() => setActiveHold(null)} aria-label="Close checkout"><X size={16} /></button>
              </div>
              <h2 style={{ marginTop: 6, marginBottom: 4 }}>{activeHold.hotel_name}</h2>
              <p style={{ fontSize: 12, color: '#5c645e', margin: '0 0 10px' }}>
                Room atomically locked for {activeHold.quote.nights} nights · {specialRequest}
              </p>
              <div style={{ fontSize: 12.5, background: '#f8fafc', border: '1px solid #e2e8f0', padding: 12, borderRadius: 12, margin: '10px 0 14px', display: 'grid', gap: 5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Room subtotal ({activeHold.quote.nights} nights)</span>
                  <span>{formatCents(activeHold.quote.subtotalCents, currency)}</span>
                </div>
                {activeHold.quote.discountCents > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#059669' }}>
                    <span>{activeHold.quote.discountReason || 'Discount'}</span>
                    <span>-{formatCents(activeHold.quote.discountCents, currency)}</span>
                  </div>
                )}
                {activeHold.quote.accommodationTaxCents ? (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#475569' }}>
                      <span>Cambodia VAT (10%)</span>
                      <span>{formatCents(activeHold.quote.vatCents || 0, currency)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#475569' }}>
                      <span>Accommodation Tax (2%)</span>
                      <span>{formatCents(activeHold.quote.accommodationTaxCents, currency)}</span>
                    </div>
                  </>
                ) : (
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#475569' }}>
                    <span>Taxes</span>
                    <span>{formatCents(activeHold.quote.taxCents, currency)}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', color: '#475569' }}>
                  <span>Platform service fee</span>
                  <span>{formatCents(activeHold.quote.feeCents, currency)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: 14, borderTop: '1px solid #e2e8f0', paddingTop: 6, marginTop: 2 }}>
                  <span>Total due ({currency})</span>
                  <span>{formatCents(activeHold.quote.totalCents, currency)}</span>
                </div>
              </div>
              {khqrView ? (
                <div style={{ padding: 14, borderRadius: 14, border: '1px solid #fecaca', background: '#fff', textAlign: 'center', display: 'grid', gap: 10 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', color: '#9e1c20' }}>BAKONG KHQR · DYNAMIC</div>
                  <QrPass value={khqrView.khqr_payload} size={142} accent="#9e1c20" />
                  <div style={{ fontSize: 11, fontFamily: 'monospace', color: '#5c645e', wordBreak: 'break-all' }}>
                    {khqrView.khqr_payload.slice(0, 44)}…
                  </div>
                  <button
                    className="mint-black-btn"
                    style={{ width: '100%', height: 44 }}
                    disabled={busyAction || holdMsRemaining <= 0}
                    onClick={() => handlePayHold('bakong_khqr')}
                  >
                    Confirm KHQR Settlement
                  </button>
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 8 }}>
                  <button
                    className="mint-black-btn"
                    style={{ width: '100%', height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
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
                      borderRadius: 999,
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
            <section className="guest-search-sheet" onClick={(e) => e.stopPropagation()} style={{ maxHeight: '90%', overflowY: 'auto' }}>
              <button className="guest-sheet-close" onClick={() => setVoucherBooking(null)}><X size={18} /></button>
              <span>DIGITAL CHECK-IN PASS · {voucherBooking.reference_code}</span>
              <h2 style={{ marginBottom: 4 }}>{voucherBooking.hotel_name}</h2>
              <p style={{ fontSize: 12, color: '#5c645e', margin: 0 }}>
                {voucherBooking.room_name} · {voucherBooking.check_in} (2:00 PM) → {voucherBooking.check_out} (12:00 PM)
              </p>
              <div style={{ margin: '14px 0', padding: 14, borderRadius: 14, background: '#f8fafc', border: '1px solid #e2e8f0', textAlign: 'center' }}>
                <QrPass value={voucherBooking.voucher_qr_payload || voucherBooking.reference_code} size={144} accent="#0f172a" />
                <div style={{ fontFamily: 'monospace', fontSize: 11, color: '#475569', marginTop: 8, wordBreak: 'break-all' }}>
                  {voucherBooking.voucher_qr_payload}
                </div>
              </div>
              <div style={{ display: 'grid', gap: 4, fontSize: 12, padding: '10px 12px', borderRadius: 12, background: '#f0fdf4', color: '#065f46' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                  <span>Total Settled</span>
                  <span>{formatCents(voucherBooking.total_cents, currency)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>FPCS (GDI) Status</span>
                  <span>{voucherBooking.fpcs_status || 'PENDING'}</span>
                </div>
              </div>
            </section>
          </div>
        )}

        {cancelTarget && (
          <div className="guest-sheet-backdrop" onClick={() => setCancelTarget(null)}>
            <section className="guest-search-sheet" onClick={(e) => e.stopPropagation()}>
              <button className="guest-sheet-close" onClick={() => setCancelTarget(null)}><X size={18} /></button>
              <span>CANCELLATION POLICY PREVIEW</span>
              <h2>Cancel {cancelTarget.reference_code}?</h2>
              <p style={{ fontSize: 12.5, color: '#475569', lineHeight: 1.5 }}>
                Cancelling <strong>{cancelTarget.hotel_name}</strong> ({cancelTarget.check_in} → {cancelTarget.check_out}) will immediately restore room inventory and compute your server-side refund based on the property&apos;s cutoff policy.
              </p>
              <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
                <button className="mint-outline-btn" style={{ flex: 1, height: 42 }} onClick={() => setCancelTarget(null)}>
                  Keep booking
                </button>
                <button
                  className="mint-black-btn"
                  style={{ flex: 1, height: 42, background: '#991b1b' }}
                  disabled={busyAction}
                  onClick={() => handleCancelBooking(cancelTarget)}
                >
                  {busyAction ? 'Cancelling...' : 'Confirm Cancel'}
                </button>
              </div>
            </section>
          </div>
        )}

        {modifyTarget && (
          <div className="guest-sheet-backdrop" onClick={() => setModifyTarget(null)}>
            <section className="guest-search-sheet" onClick={(e) => e.stopPropagation()}>
              <button className="guest-sheet-close" onClick={() => setModifyTarget(null)}><X size={18} /></button>
              <span>DATE MODIFICATION</span>
              <h2>{modifyTarget.hotel_name}</h2>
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
              <button className="mint-black-btn" style={{ width: '100%', height: 44, marginTop: 14 }} disabled={busyAction} onClick={handleModifyBooking}>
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
                      background: reviewRating >= n ? '#0f172a' : '#eee',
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
              <button className="mint-black-btn" style={{ width: '100%', height: 44, marginTop: 12 }} disabled={busyAction} onClick={handleSubmitReview}>
                Publish verified review
              </button>
            </section>
          </div>
        )}
      </section>
    </main>
  )
}
