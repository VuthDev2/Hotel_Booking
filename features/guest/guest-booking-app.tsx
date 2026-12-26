'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft, Bell, CalendarDays, CheckCircle2, ChevronDown, ChevronUp, Clock3, Coffee, CreditCard,
  FileText, Heart, MapPin, Minus, Plus, QrCode, Search, Share2, ShieldCheck, SlidersHorizontal,
  Sparkles, Star, Tag, TicketCheck, UserRound, Wifi, X,
} from 'lucide-react'
import { ensureApiSession, getTelegramWebApp, initTelegramMiniApp } from '@/lib/telegram/webapp'
import { QrPass } from '@/components/hotel/qr-pass'
import { ROMDOUL_25_ROOMS } from '@/lib/hotel/rooms-25'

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

function formatShortDate(dateStr: string): string {
  const parts = dateStr.split('-').map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

function getNightCount(checkInStr: string, checkOutStr: string): number {
  const d1 = Date.parse(`${checkInStr}T00:00:00Z`)
  const d2 = Date.parse(`${checkOutStr}T00:00:00Z`)
  if (Number.isNaN(d1) || Number.isNaN(d2) || d2 <= d1) return 1
  return Math.max(1, Math.round((d2 - d1) / 86_400_000))
}

function availabilityLabel(units: number): { label: string; tone: 'ok' | 'low' | 'out' } {
  if (units <= 0) return { label: 'Sold out', tone: 'out' }
  if (units === 1) return { label: 'Last room', tone: 'low' }
  if (units === 2) return { label: 'Last 2 rooms', tone: 'low' }
  return { label: 'Available', tone: 'ok' }
}

function getRoomPhoto(roomId: string, idx: number): string {
  const map: Record<string, string> = {
    rm_angkor_pool_villa: '/images/romdoul-siem-reap-villa.jpg',
    rm_angkor_villa: '/images/romdoul-battambang-suite.jpg',
    rm_angkor_horizon_suite: '/images/romdoul-phnom-penh-suite.jpg',
    rm_angkor_lotus_bungalow: '/images/romdoul-kampot-bungalow.jpg',
    rm_angkor_courtyard: '/images/romdoul-mondulkiri-suite.jpg',
    rm_angkor_garden_twin: '/images/romdoul-kep-deluxe.jpg',
  }
  if (map[roomId]) return map[roomId]
  const fallback = [
    '/images/romdoul-siem-reap-villa.jpg',
    '/images/romdoul-battambang-suite.jpg',
    '/images/romdoul-phnom-penh-suite.jpg',
    '/images/romdoul-kampot-bungalow.jpg',
    '/images/romdoul-mondulkiri-suite.jpg',
    '/images/romdoul-kep-deluxe.jpg',
  ]
  return fallback[idx % fallback.length]
}

function getRoomCooling(roomId: string): 'AIRCON' | 'FAN' {
  return roomId === 'rm_angkor_garden_twin' || roomId === 'rm_angkor_lotus_bungalow'
    ? 'FAN'
    : 'AIRCON'
}

function getRoomCoolingLabel(roomId: string): string {
  return getRoomCooling(roomId) === 'FAN' ? 'Fan' : 'Aircon'
}

function getRoomBedCategory(roomId: string, maxOcc: number): 'SINGLE' | 'DOUBLE' {
  return roomId === 'rm_angkor_garden_twin' || maxOcc <= 1 ? 'SINGLE' : 'DOUBLE'
}

function getRoomBedLabel(roomId: string, maxOcc: number): string {
  const map: Record<string, string> = {
    rm_angkor_garden_twin: '1 Single bed',
    rm_angkor_courtyard: '1 Double bed',
    rm_angkor_lotus_bungalow: '1 Double bed',
    rm_angkor_pool_villa: '1 Double bed',
    rm_angkor_villa: '2 Double beds',
    rm_angkor_horizon_suite: '2 Double beds',
  }
  return map[roomId] || (maxOcc <= 1 ? '1 Single bed' : maxOcc >= 3 ? '2 Double beds' : '1 Double bed')
}

function getRoomViewBadge(roomId: string, idx: number): string {
  const map: Record<string, string> = {
    rm_angkor_courtyard: 'Garden view',
    rm_angkor_villa: 'Heritage balcony',
    rm_angkor_pool_villa: 'Private pool',
    rm_angkor_lotus_bungalow: 'Lotus pond',
    rm_angkor_horizon_suite: 'Panoramic view',
    rm_angkor_garden_twin: 'Courtyard',
  }
  if (map[roomId]) return map[roomId]
  return idx % 3 === 0 ? 'Pool view' : idx % 3 === 1 ? 'Garden view' : 'Courtyard'
}

const PROPERTY_HIGHLIGHTS = [
  {
    id: 'suites',
    eyebrow: 'SANCTUARY',
    title: 'Suites & Villas',
    subtitle: 'Private terraces & teak interiors',
    photo: '/images/romdoul-mondulkiri-suite.jpg',
    action: 'SUITES' as const,
  },
  {
    id: 'garden',
    eyebrow: 'POOL & GARDEN',
    title: 'Private Pool Villas',
    subtitle: 'Emerald plunge pools & frangipani',
    photo: '/images/romdoul-siem-reap-villa.jpg',
    action: 'GALLERY' as const,
  },
  {
    id: 'lotus',
    eyebrow: 'WATERFRONT',
    title: 'Lotus Bungalows',
    subtitle: 'Tranquil decks above the lily pond',
    photo: '/images/romdoul-kampot-bungalow.jpg',
    action: 'GALLERY' as const,
  },
  {
    id: 'horizon',
    eyebrow: 'MORNING VIEW',
    title: 'Horizon Suites',
    subtitle: 'Warm timber & golden-hour light',
    photo: '/images/romdoul-phnom-penh-suite.jpg',
    action: 'BREAKFAST' as const,
  },
]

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
  const [freeCancelFilter, setFreeCancelFilter] = useState(false)
  const [bedFilter, setBedFilter] = useState<'ALL' | 'SINGLE' | 'DOUBLE'>('ALL')
  const [coolingFilter, setCoolingFilter] = useState<'ALL' | 'AIRCON' | 'FAN'>('ALL')
  const [maxPriceFilter, setMaxPriceFilter] = useState<number>(0) // 0 = any price
  const [searchViewMode, setSearchViewMode] = useState<'ALL_25' | 'CATEGORIES'>('ALL_25')
  const [conflictError, setConflictError] = useState<{ roomId: string; roomName: string; message: string } | null>(null)

  const [hotels, setHotels] = useState<SearchHotel[]>([])
  const [flagshipRooms, setFlagshipRooms] = useState<RoomDetail[]>([])
  const [loadingSearch, setLoadingSearch] = useState(true)
  const [searchOpen, setSearchOpen] = useState(false)

  const [selectedHotel, setSelectedHotel] = useState<SearchHotel | null>(null)
  const [hotelRooms, setHotelRooms] = useState<RoomDetail[]>([])
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null)
  const [detailRatePlan, setDetailRatePlan] = useState<'ROOM_ONLY' | 'BREAKFAST_INCLUDED'>('ROOM_ONLY')
  const [galleryIdx, setGalleryIdx] = useState(0)
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [homeCategory, setHomeCategory] = useState<'ALL' | 'BREAKFAST' | 'SUITES'>('ALL')
  const [specialRequest, setSpecialRequest] = useState('Standard arrival')
  const [guestPhone, setGuestPhone] = useState('')
  const [arrivalWindow, setArrivalWindow] = useState('2:00 PM – 4:00 PM')
  const [needTaxInvoice, setNeedTaxInvoice] = useState(false)
  const [acceptedPolicy, setAcceptedPolicy] = useState(true)
  const [promoOptIn, setPromoOptIn] = useState(true)
  const [lastHoldTarget, setLastHoldTarget] = useState<{ room: RoomDetail; hotel: SearchHotel } | null>(null)
  const [pendingStartParam, setPendingStartParam] = useState<string | null>(null)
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
  const [bookingFilter, setBookingFilter] = useState<'ALL' | 'ACTIVE' | 'PAST'>('ACTIVE')
  const [showExpired, setShowExpired] = useState(false)
  const [expandedPriceIds, setExpandedPriceIds] = useState<Record<string, boolean>>({})
  const [promoExpanded, setPromoExpanded] = useState(false)
  const [savedSheetOpen, setSavedSheetOpen] = useState(false)
  const [receiptBooking, setReceiptBooking] = useState<GuestBooking | null>(null)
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
    const mini = initTelegramMiniApp()
    if (mini.startParam) {
      if (mini.startParam.startsWith('promo_')) {
        setPromoCode(mini.startParam.slice(6).toUpperCase())
      } else {
        setPendingStartParam(mini.startParam)
      }
    }
    const tgUser = getTelegramWebApp()?.initDataUnsafe?.user
    if (tgUser?.first_name) {
      setGuestFirstName(tgUser.first_name)
    }
    ensureApiSession('Guest').then((t) => {
      setToken(t)
      fetchBookings(t)
    })
  }, [fetchBookings])

  useEffect(() => {
    if (!pendingStartParam) return
    if (pendingStartParam.startsWith('booking_') && bookings.length > 0) {
      const ref = pendingStartParam.slice(8).toUpperCase()
      const match = bookings.find((b) => b.reference_code.toUpperCase() === ref)
      if (match) {
        setTab('Trips')
        setVoucherBooking(match)
        setPendingStartParam(null)
      }
    } else if (pendingStartParam.startsWith('hotel_') && hotels.length > 0) {
      const slug = pendingStartParam.slice(6)
      const match = hotels.find((h) => h.slug === slug) || hotels[0]
      if (match) {
        setPendingStartParam(null)
        void openHotelDetail(match)
      }
    }
  }, [pendingStartParam, bookings, hotels])

  useEffect(() => {
    const tg = getTelegramWebApp()
    if (!tg?.BackButton) return
    const hasOverlay = Boolean(galleryOpen || activeHold || selectedHotel || voucherBooking || searchOpen || cancelTarget || modifyTarget || reviewTarget)
    if (!hasOverlay) {
      tg.BackButton.hide()
      return
    }
    const onBack = () => {
      if (galleryOpen) setGalleryOpen(false)
      else if (activeHold) setActiveHold(null)
      else if (selectedHotel) setSelectedHotel(null)
      else if (voucherBooking) setVoucherBooking(null)
      else if (searchOpen) setSearchOpen(false)
      else if (cancelTarget) setCancelTarget(null)
      else if (modifyTarget) setModifyTarget(null)
      else if (reviewTarget) setReviewTarget(null)
    }
    tg.BackButton.show()
    tg.BackButton.onClick(onBack)
    return () => {
      tg.BackButton?.offClick(onBack)
    }
  }, [galleryOpen, activeHold, selectedHotel, voucherBooking, searchOpen, cancelTarget, modifyTarget, reviewTarget])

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
        if (res.status === 409) {
          setConflictError({
            roomId: targetRoom.id,
            roomName: targetRoom.name,
            message: data.error || 'Another guest just placed a hold on this room.',
          })
          if (targetHotel.slug) fetchFlagshipRooms(targetHotel.slug)
          return
        }
        showToast(data.error || `Unable to hold room (${res.status})`)
        return
      }
      setConflictError(null)
      const b = data.booking
      const serverNowMs = Date.parse(b.server_now)
      setClockOffsetMs(serverNowMs - Date.now())
      setLastHoldTarget({ room: targetRoom, hotel: targetHotel })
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
          <span className="romdoul-logo-tile"><img src="/images/romdoul-emblem.png" alt="Romdoul Hotel emblem" /></span>
          Romdoul Hotel
        </div>
        <p>Thoughtful stays,<br /><em>made simple.</em></p>
        <small>Siem Reap · Cambodia · Direct booking, instant confirmation, and Bakong KHQR.</small>
      </div>

      <section className="mint-phone-frame" aria-label="Romdoul Hotel guest booking app">
        {toast && (
          <div className="mint-toast">
            <CheckCircle2 size={15} />
            <span>{toast}</span>
          </div>
        )}

        {tab === 'Explore' && (
          <div className="mint-scroll">
            <div className="ref-header-band">
              <header className="ref-top-bar">
                <div className="ref-user-meta">
                  <div className="ref-brand-badge" aria-label="Romdoul Hotel">
                    <img src="/images/romdoul-emblem.png" alt="Romdoul Hotel" />
                  </div>
                  <div className="ref-brand-copy">
                    <span className="ref-brand-wordmark">ROMDOUL HOTEL</span>
                    <small><MapPin size={10} /> {flagshipHotel ? `${flagshipHotel.city}, ${flagshipHotel.country}` : 'Siem Reap, Cambodia'}</small>
                  </div>
                </div>
                <div className="mint-header-actions">
                  <button
                    className="ref-ghost-pill"
                    onClick={() => setLang((l) => (l === 'en' ? 'km' : 'en'))}
                    aria-label="Toggle language"
                  >
                    {lang === 'en' ? 'EN' : 'ខ្មែរ'}
                  </button>
                  <button
                    className="ref-ghost-pill"
                    onClick={() => setCurrency((c) => (c === 'USD' ? 'KHR' : 'USD'))}
                    aria-label="Toggle currency"
                  >
                    {currency === 'USD' ? '$ USD' : '៛ KHR'}
                  </button>
                  <button className="ref-bell-btn" onClick={() => setTab('Trips')} aria-label="Bookings">
                    <Bell size={15} />
                    {bookings.some((b) => b.status === 'CONFIRMED') && <i />}
                  </button>
                </div>
              </header>

              <div className="ref-greeting">
                <div>
                  <strong>{t.hi}, {guestFirstName}</strong>
                  <small>Direct boutique stay · Best rate guaranteed</small>
                </div>
                {promoCode.trim() && (
                  <small className="ref-promo-active-pill"><Tag size={10} /> {promoCode.trim()}</small>
                )}
              </div>

              <div className="ref-search-row">
                <button className="ref-search-pill" onClick={() => setSearchOpen(true)}>
                  <CalendarDays size={15} />
                  <span className="tabular-nums">{formatShortDate(checkIn)} – {formatShortDate(checkOut)} · {guests} {guests === 1 ? 'guest' : 'guests'}</span>
                </button>
                <button className="ref-filter-square" onClick={() => setSearchOpen(true)} aria-label="Edit dates and guests">
                  <SlidersHorizontal size={16} />
                </button>
              </div>
            </div>

            <div className="mint-section" style={{ paddingTop: 18 }}>
              <div className="mint-section-head">
                <h2>The Sanctuary</h2>
                <button onClick={() => setGalleryOpen(true)}>Gallery</button>
              </div>

              <div className="ref-popular-scroll">
                {PROPERTY_HIGHLIGHTS.map((item) => (
                  <article
                    className="ref-highlight-card"
                    key={item.id}
                    style={{ backgroundImage: `linear-gradient(180deg, rgb(14 32 26 / 8%) 34%, rgb(14 32 26 / 88%) 100%), url('${item.photo}')` }}
                    onClick={() => {
                      if (item.action === 'SUITES') {
                        setHomeCategory('SUITES')
                        document.getElementById('rooms-and-suites')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                      } else if (item.action === 'BREAKFAST') {
                        setHomeCategory('BREAKFAST')
                        document.getElementById('rooms-and-suites')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                      } else {
                        setGalleryOpen(true)
                      }
                    }}
                  >
                    <div className="ref-popular-bottom">
                      <span className="rmd-highlight-eyebrow">{item.eyebrow}</span>
                      <strong>{item.title}</strong>
                      <small>{item.subtitle}</small>
                    </div>
                  </article>
                ))}
              </div>
            </div>

            <div className="mint-section" id="rooms-and-suites" style={{ paddingTop: 20 }}>
              <div className="mint-section-head">
                <h2>{t.featured}</h2>
                <button onClick={() => setTab('Search')}>Availability</button>
              </div>
              <div className="ref-cat-row">
                {[
                  { id: 'ALL' as const, label: 'All Rooms' },
                  { id: 'BREAKFAST' as const, label: 'Breakfast Included' },
                  { id: 'SUITES' as const, label: 'Suites & Villas' },
                ].map((cat) => (
                  <button
                    key={cat.id}
                    className={homeCategory === cat.id ? 'active' : ''}
                    onClick={() => setHomeCategory(cat.id)}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              <div className="ref-compact-list">
                {loadingSearch && flagshipRooms.length === 0 ? (
                  [1, 2].map((n) => (
                    <div className="ref-compact-card ref-skeleton-card" key={n} />
                  ))
                ) : (
                  flagshipRooms
                    .filter((r) => {
                      if (homeCategory === 'BREAKFAST') return r.meal_plan === 'BREAKFAST_INCLUDED'
                      if (homeCategory === 'SUITES') return r.max_occupancy >= 2
                      return true
                    })
                    .map((room, idx) => {
                      const roomPhoto = getRoomPhoto(room.id, idx)
                      const nightlyBase = room.quote
                        ? Math.round(room.quote.subtotalCents / Math.max(1, room.quote.nights))
                        : flagshipHotel?.starting_nightly_cents ?? 16500
                      const avail = availabilityLabel(room.available_units)
                      return (
                        <article className="ref-compact-card" key={room.id} onClick={() => flagshipHotel && openHotelDetail(flagshipHotel, room.id)}>
                          <div className="ref-compact-thumb" style={{ backgroundImage: `url('${roomPhoto}')` }} />
                          <div className="ref-compact-info">
                            <strong>{room.name}</strong>
                            <small>
                              Up to {room.max_occupancy} · {room.meal_plan === 'BREAKFAST_INCLUDED' ? 'Breakfast incl.' : 'Room only'}
                            </small>
                            <div className="ref-compact-meta-row">
                              <span className={`rmd-avail-chip ${avail.tone}`}>{avail.label}</span>
                              <span className="ref-compact-rating">
                                <Star size={11} fill="#c9a646" color="#c9a646" />
                                <span>{flagshipHotel ? flagshipHotel.rating.toFixed(1) : '4.9'}</span>
                              </span>
                            </div>
                          </div>
                          <div className="ref-compact-right">
                            <button
                              className="ref-mini-heart"
                              onClick={(e) => {
                                e.stopPropagation()
                                toggleFavorite(room.name)
                              }}
                              aria-label={`Save ${room.name}`}
                            >
                              <Heart size={14} fill={favorite.includes(room.name) ? '#b5493a' : 'none'} color={favorite.includes(room.name) ? '#b5493a' : '#8c857b'} />
                            </button>
                            <div className="ref-compact-price">
                              <b className="tabular-nums">{formatCents(nightlyBase, currency)}<small> / night</small></b>
                              <small className="tabular-nums">
                                {room.quote ? `${formatCents(room.quote.totalCents, currency)} incl. taxes` : 'excl. taxes'}
                              </small>
                            </div>
                          </div>
                        </article>
                      )
                    })
                )}
              </div>
            </div>

            <div className="rmd-home-trust-bar">
              <span><CreditCard size={13} /> Bakong KHQR · USD &amp; KHR</span>
              <i aria-hidden="true" />
              <span><QrCode size={13} /> Instant QR Pass</span>
            </div>
          </div>
        )}

        {tab === 'Search' && (
          <div className="mint-scroll">
            <header className="rmd-search-header">
              <div className="rmd-search-brand">
                <button className="rmd-header-emblem" onClick={() => setTab('Explore')} aria-label="Back to Home">
                  <img src="/images/romdoul-emblem.png" alt="Romdoul Hotel" />
                </button>
                <div className="rmd-search-brand-copy">
                  <strong>Romdoul Hotel</strong>
                  <small>Siem Reap · Availability</small>
                </div>
              </div>
              <div className="rmd-header-pills">
                <button
                  className="rmd-compact-toggle"
                  onClick={() => setLang((l) => (l === 'en' ? 'km' : 'en'))}
                  aria-label="Toggle language"
                >
                  {lang === 'en' ? 'EN' : 'ខ្មែរ'}
                </button>
                <button
                  className="rmd-compact-toggle"
                  onClick={() => setCurrency((c) => (c === 'USD' ? 'KHR' : 'USD'))}
                  aria-label="Toggle currency"
                >
                  {currency === 'USD' ? '$ USD' : '៛ KHR'}
                </button>
              </div>
            </header>

            <div className="rmd-search-controls">
              <div className="rmd-chip-row">
                <button className="rmd-date-chip" onClick={() => setSearchOpen(true)}>
                  <CalendarDays size={14} />
                  <span className="tabular-nums">{formatShortDate(checkIn)} – {formatShortDate(checkOut)}</span>
                  <small className="tabular-nums">{getNightCount(checkIn, checkOut)}n</small>
                </button>
                <div className="rmd-guest-stepper" aria-label="Number of guests">
                  <button
                    type="button"
                    onClick={() => setGuests((g) => Math.max(1, g - 1))}
                    aria-label="Decrease guests"
                    disabled={guests <= 1}
                  >
                    <Minus size={14} />
                  </button>
                  <span className="tabular-nums">{guests} {guests === 1 ? 'guest' : 'guests'}</span>
                  <button
                    type="button"
                    onClick={() => setGuests((g) => Math.min(6, g + 1))}
                    aria-label="Increase guests"
                    disabled={guests >= 6}
                  >
                    <Plus size={14} />
                  </button>
                </div>
              </div>

              <div className="rmd-promo-row">
                {promoExpanded ? (
                  <div className="rmd-promo-inline">
                    <Tag size={14} />
                    <input
                      autoFocus
                      placeholder="Enter promo code (e.g. WELCOME10)"
                      value={promoCode}
                      onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                    />
                    {promoCode && (
                      <button type="button" onClick={() => setPromoCode('')} aria-label="Clear promo"><X size={14} /></button>
                    )}
                    <button type="button" className="rmd-promo-done" onClick={() => setPromoExpanded(false)}>Apply</button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className={`rmd-promo-pill${promoCode ? ' has-code' : ''}`}
                    onClick={() => setPromoExpanded(true)}
                  >
                    <Tag size={13} />
                    <span>{promoCode ? `Promo applied: ${promoCode}` : 'Add promo code'}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="rmd-filter-stack">
              <div className="rmd-view-toggle-wrap">
                <button
                  type="button"
                  className={searchViewMode === 'ALL_25' ? 'active' : ''}
                  onClick={() => setSearchViewMode('ALL_25')}
                >
                  All 25 Rooms
                </button>
                <button
                  type="button"
                  className={searchViewMode === 'CATEGORIES' ? 'active' : ''}
                  onClick={() => setSearchViewMode('CATEGORIES')}
                >
                  By Category ({flagshipRooms.length})
                </button>
              </div>
              <div className="mint-filter-row rmd-filter-bar">
                <button
                  className={!mealFilter && !freeCancelFilter && bedFilter === 'ALL' && coolingFilter === 'ALL' && maxPriceFilter === 0 && sort === 'recommended' ? 'active' : ''}
                  onClick={() => {
                    setMealFilter('')
                    setFreeCancelFilter(false)
                    setBedFilter('ALL')
                    setCoolingFilter('ALL')
                    setMaxPriceFilter(0)
                    setSort('recommended')
                  }}
                >
                  All ({searchViewMode === 'ALL_25' ? ROMDOUL_25_ROOMS.length : flagshipRooms.length})
                </button>
                <button
                  className={sort === 'price_asc' ? 'active' : ''}
                  onClick={() => setSort((s) => (s === 'price_asc' ? 'recommended' : 'price_asc'))}
                >
                  Price ↑
                </button>
                <button
                  className={sort === 'price_desc' ? 'active' : ''}
                  onClick={() => setSort((s) => (s === 'price_desc' ? 'recommended' : 'price_desc'))}
                >
                  Price ↓
                </button>
                <button
                  className={mealFilter === 'BREAKFAST_INCLUDED' ? 'active' : ''}
                  onClick={() => setMealFilter((m) => (m === 'BREAKFAST_INCLUDED' ? '' : 'BREAKFAST_INCLUDED'))}
                >
                  Breakfast
                </button>
                <button
                  className={freeCancelFilter ? 'active' : ''}
                  onClick={() => setFreeCancelFilter((v) => !v)}
                >
                  Free Cancel
                </button>
              </div>

              <div className="mint-filter-row rmd-filter-subrow" aria-label="Bed, cooling, and price filters">
                <button className={bedFilter === 'SINGLE' ? 'active' : ''} onClick={() => setBedFilter((b) => (b === 'SINGLE' ? 'ALL' : 'SINGLE'))}>
                  Single bed
                </button>
                <button className={bedFilter === 'DOUBLE' ? 'active' : ''} onClick={() => setBedFilter((b) => (b === 'DOUBLE' ? 'ALL' : 'DOUBLE'))}>
                  Double bed
                </button>
                <button className={coolingFilter === 'AIRCON' ? 'active' : ''} onClick={() => setCoolingFilter((c) => (c === 'AIRCON' ? 'ALL' : 'AIRCON'))}>
                  Aircon
                </button>
                <button className={coolingFilter === 'FAN' ? 'active' : ''} onClick={() => setCoolingFilter((c) => (c === 'FAN' ? 'ALL' : 'FAN'))}>
                  Fan
                </button>
                <button className={maxPriceFilter === 17500 ? 'active' : ''} onClick={() => setMaxPriceFilter((p) => (p === 17500 ? 0 : 17500))}>
                  ≤ $175/n
                </button>
                <button className={maxPriceFilter === 22000 ? 'active' : ''} onClick={() => setMaxPriceFilter((p) => (p === 22000 ? 0 : 22000))}>
                  ≤ $220/n
                </button>
                <button className={maxPriceFilter === 30000 ? 'active' : ''} onClick={() => setMaxPriceFilter((p) => (p === 30000 ? 0 : 30000))}>
                  ≤ $300/n
                </button>
              </div>
            </div>

            {conflictError && (
              <div className="rmd-conflict-banner" role="alert">
                <div>
                  <strong>409 · Room just held</strong>
                  <p>{conflictError.roomName}: {conflictError.message}</p>
                </div>
                <div className="rmd-conflict-actions">
                  <button
                    type="button"
                    className="rmd-conflict-retry"
                    onClick={() => {
                      const room = flagshipRooms.find((r) => r.id === conflictError.roomId)
                      setConflictError(null)
                      if (room && flagshipHotel) handleCreateHold(room, flagshipHotel)
                      else if (flagshipHotel?.slug) fetchFlagshipRooms(flagshipHotel.slug)
                    }}
                  >
                    Retry
                  </button>
                  <button type="button" className="rmd-conflict-dismiss" onClick={() => setConflictError(null)} aria-label="Dismiss alert">
                    <X size={14} />
                  </button>
                </div>
              </div>
            )}

            <div className="mint-results-list">
              {loadingSearch && flagshipRooms.length === 0 ? (
                [1, 2].map((n) => (
                  <article className="rmd-skeleton-result" key={n} aria-hidden="true">
                    <div className="rmd-skel-photo" />
                    <div className="rmd-skel-line wide" />
                    <div className="rmd-skel-line mid" />
                    <div className="rmd-skel-foot">
                      <div className="rmd-skel-line short" />
                      <div className="rmd-skel-btn" />
                    </div>
                  </article>
                ))
              ) : (
                (() => {
                  const filteredRooms = flagshipRooms
                    .filter((r) => (!mealFilter ? true : r.meal_plan === mealFilter))
                    .filter(() => (!freeCancelFilter ? true : flagshipHotel?.cancellation_policy === 'FREE_48H'))
                    .filter((r) => (bedFilter === 'ALL' ? true : getRoomBedCategory(r.id, r.max_occupancy) === bedFilter))
                    .filter((r) => (coolingFilter === 'ALL' ? true : getRoomCooling(r.id) === coolingFilter))
                    .filter((r) => {
                      if (maxPriceFilter === 0) return true
                      const nightly = r.quote
                        ? Math.round(r.quote.subtotalCents / Math.max(1, r.quote.nights))
                        : 0
                      return nightly <= maxPriceFilter
                    })
                    .slice()
                    .sort((a, b) => {
                      if (sort === 'price_asc') {
                        return (a.quote?.totalCents ?? Number.MAX_SAFE_INTEGER) - (b.quote?.totalCents ?? Number.MAX_SAFE_INTEGER)
                      }
                      if (sort === 'price_desc') {
                        return (b.quote?.totalCents ?? 0) - (a.quote?.totalCents ?? 0)
                      }
                      return 0
                    })

                  if (filteredRooms.length === 0) {
                    return (
                      <div className="rmd-empty-state compact">
                        <Search size={28} />
                        <strong>No rooms match these filters</strong>
                        <p>Try widening your price range, bed type, or cooling preference.</p>
                        <button
                          className="mint-black-btn small"
                          onClick={() => {
                            setMealFilter('')
                            setFreeCancelFilter(false)
                            setBedFilter('ALL')
                            setCoolingFilter('ALL')
                            setMaxPriceFilter(0)
                            setSort('recommended')
                          }}
                        >
                          Reset filters
                        </button>
                      </div>
                    )
                  }

                  if (searchViewMode === 'ALL_25') {
                    const filteredUnits = ROMDOUL_25_ROOMS
                      .map((unit) => ({
                        unit,
                        room: flagshipRooms.find((r) => r.id === unit.roomTypeId) || null,
                      }))
                      .filter(({ room }) => (!mealFilter ? true : room?.meal_plan === mealFilter))
                      .filter(() => (!freeCancelFilter ? true : flagshipHotel?.cancellation_policy === 'FREE_48H'))
                      .filter(({ unit }) => (bedFilter === 'ALL' ? true : (unit.bed === '1 Single bed' ? 'SINGLE' : 'DOUBLE') === bedFilter))
                      .filter(({ unit }) => (coolingFilter === 'ALL' ? true : getRoomCooling(unit.roomTypeId) === coolingFilter))
                      .filter(({ room }) => {
                        if (maxPriceFilter === 0 || !room?.quote) return true
                        const nightly = Math.round(room.quote.subtotalCents / Math.max(1, room.quote.nights))
                        return nightly <= maxPriceFilter
                      })
                      .sort((a, b) => {
                        const pa = a.room?.quote?.totalCents ?? Number.MAX_SAFE_INTEGER
                        const pb = b.room?.quote?.totalCents ?? Number.MAX_SAFE_INTEGER
                        if (sort === 'price_asc') return pa - pb
                        if (sort === 'price_desc') return pb - pa
                        return 0
                      })

                    if (filteredUnits.length === 0) {
                      return (
                        <div className="rmd-empty-state compact">
                          <Search size={28} />
                          <strong>No rooms match these filters</strong>
                          <p>Try widening your price range, bed type, or cooling preference.</p>
                          <button
                            className="mint-black-btn small"
                            onClick={() => {
                              setMealFilter('')
                              setFreeCancelFilter(false)
                              setBedFilter('ALL')
                              setCoolingFilter('ALL')
                              setMaxPriceFilter(0)
                              setSort('recommended')
                            }}
                          >
                            Reset filters
                          </button>
                        </div>
                      )
                    }

                    return filteredUnits.map(({ unit, room }, idx) => {
                      const roomPhoto = getRoomPhoto(unit.roomTypeId, idx)
                      const coolingLabel = getRoomCoolingLabel(unit.roomTypeId)
                      const quote = room?.quote
                      const avail = availabilityLabel(room?.available_units ?? 0)
                      const mealLabel = room?.meal_plan === 'BREAKFAST_INCLUDED' ? 'Breakfast incl.' : room?.meal_plan === 'HALF_BOARD' ? 'Half board' : 'Room only'
                      return (
                        <article className="mint-result-card rmd-room-card" key={unit.number}>
                          <div className="rmd-photo-frame">
                            <div
                              className="rmd-photo-16-10"
                              style={{ backgroundImage: `linear-gradient(180deg, rgb(14 32 26 / 4%) 45%, rgb(14 32 26 / 70%) 100%), url('${roomPhoto}')` }}
                              onClick={() => flagshipHotel && room && openHotelDetail(flagshipHotel, room.id)}
                            >
                              <button
                                className="rmd-save-fab"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  toggleFavorite(`${unit.province} (#${unit.number})`)
                                }}
                                aria-label={`Save ${unit.province}`}
                              >
                                <Heart size={15} fill={favorite.includes(`${unit.province} (#${unit.number})`) ? '#b5493a' : 'none'} color={favorite.includes(`${unit.province} (#${unit.number})`) ? '#b5493a' : '#1c1a17'} />
                              </button>
                              <div className="rmd-photo-badges">
                                <span>Room #{unit.number}</span>
                                <span>Floor {unit.floor}</span>
                                <span>{coolingLabel}</span>
                              </div>
                            </div>
                          </div>
                          <div className="mint-result-body rmd-card-body">
                            <div className="mint-result-title">
                              <strong>{unit.province}</strong>
                              <span className={`rmd-avail-chip ${avail.tone}`}>{avail.label}</span>
                            </div>
                            <div className="rmd-card-meta">
                              {unit.roomTypeName} · {unit.bed} · {coolingLabel} · {mealLabel}
                            </div>
                            <div className="rmd-result-footer">
                              <div className="rmd-result-price">
                                {quote ? (
                                  <>
                                    <strong className="tabular-nums">{formatCents(quote.totalCents, currency)}</strong>
                                    <small className="tabular-nums">{quote.nights} {quote.nights === 1 ? 'night' : 'nights'} · incl. taxes</small>
                                  </>
                                ) : (
                                  <small>Select dates to view rate</small>
                                )}
                              </div>
                              <button
                                className="mint-black-btn rmd-book-btn"
                                disabled={busyAction || !room?.bookable || !flagshipHotel}
                                onClick={() => {
                                  setSpecialRequest(`Preferred room: #${unit.number} ${unit.province}`)
                                  if (flagshipHotel && room) handleCreateHold(room, flagshipHotel)
                                }}
                              >
                                {busyAction ? 'Holding...' : 'Book Room'}
                              </button>
                            </div>
                          </div>
                        </article>
                      )
                    })
                  }

                  return filteredRooms.map((room, idx) => {
                    const roomPhoto = getRoomPhoto(room.id, idx)
                    const viewBadge = getRoomViewBadge(room.id, idx)
                    const coolingLabel = getRoomCoolingLabel(room.id)
                    const avail = availabilityLabel(room.available_units)
                    const quote = room.quote
                    const isExpanded = !!expandedPriceIds[room.id]
                    const vatCents = quote?.vatCents ?? Math.round((quote?.taxCents ?? 0) * (10 / 12))
                    const accomTaxCents = quote?.accommodationTaxCents ?? Math.max(0, (quote?.taxCents ?? 0) - vatCents)
                    const nightlyBase = quote ? Math.round(quote.subtotalCents / Math.max(1, quote.nights)) : 0
                    const bedHint = getRoomBedLabel(room.id, room.max_occupancy)
                    const cancelHint = flagshipHotel?.cancellation_policy === 'FREE_48H' ? 'Free 48h cancel' : 'Flexible'
                    return (
                      <article className="mint-result-card rmd-room-card" key={room.id}>
                        <div className="rmd-photo-frame">
                          <div
                            className="rmd-photo-16-10"
                            style={{ backgroundImage: `linear-gradient(180deg, rgb(14 32 26 / 4%) 45%, rgb(14 32 26 / 68%) 100%), url('${roomPhoto}')` }}
                            onClick={() => flagshipHotel && openHotelDetail(flagshipHotel, room.id)}
                          >
                            <button
                              className="rmd-save-fab"
                              onClick={(e) => {
                                e.stopPropagation()
                                toggleFavorite(room.name)
                              }}
                              aria-label={`Save ${room.name}`}
                            >
                              <Heart size={15} fill={favorite.includes(room.name) ? '#b5493a' : 'none'} color={favorite.includes(room.name) ? '#b5493a' : '#1c1a17'} />
                            </button>
                            <div className="rmd-photo-badges">
                              <span>{viewBadge}</span>
                              <span>{coolingLabel}</span>
                              {room.meal_plan === 'BREAKFAST_INCLUDED' && <span>Breakfast incl.</span>}
                            </div>
                          </div>
                        </div>

                        <div className="mint-result-body rmd-card-body">
                          <div className="mint-result-title">
                            <strong>{room.name}</strong>
                            <span className={`rmd-avail-chip ${avail.tone}`}>{avail.label}</span>
                          </div>
                          <div className="rmd-card-meta">
                            Up to {room.max_occupancy} · {bedHint} · {coolingLabel} · {room.meal_plan === 'BREAKFAST_INCLUDED' ? 'Breakfast incl.' : 'Room only'} · {cancelHint}
                          </div>

                          {quote && isExpanded && (
                            <div className="rmd-breakdown-box">
                              <div className="rmd-breakdown-row">
                                <span>{formatCents(nightlyBase, currency)} × {quote.nights} {quote.nights === 1 ? 'night' : 'nights'} (base)</span>
                                <span className="tabular-nums">{formatCents(quote.subtotalCents, currency)}</span>
                              </div>
                              {quote.discountCents > 0 && (
                                <div className="rmd-breakdown-row discount">
                                  <span>{quote.discountReason || 'Promo savings'}</span>
                                  <span className="tabular-nums">−{formatCents(quote.discountCents, currency)}</span>
                                </div>
                              )}
                              <div className="rmd-breakdown-row">
                                <span>10% VAT</span>
                                <span className="tabular-nums">{formatCents(vatCents, currency)}</span>
                              </div>
                              <div className="rmd-breakdown-row">
                                <span>2% Accommodation tax</span>
                                <span className="tabular-nums">{formatCents(accomTaxCents, currency)}</span>
                              </div>
                              {quote.feeCents > 0 && (
                                <div className="rmd-breakdown-row">
                                  <span>Service fee</span>
                                  <span className="tabular-nums">{formatCents(quote.feeCents, currency)}</span>
                                </div>
                              )}
                              <div className="rmd-breakdown-row total">
                                <span>Total incl. taxes</span>
                                <strong className="tabular-nums">{formatCents(quote.totalCents, currency)}</strong>
                              </div>
                            </div>
                          )}

                          <div className="rmd-result-footer">
                            <div className="rmd-result-price">
                              {quote ? (
                                <>
                                  <strong className="tabular-nums">{formatCents(quote.totalCents, currency)}</strong>
                                  <small className="tabular-nums">{quote.nights} {quote.nights === 1 ? 'night' : 'nights'} · incl. taxes</small>
                                  <button
                                    type="button"
                                    className="rmd-breakdown-toggle"
                                    onClick={() => setExpandedPriceIds((prev) => ({ ...prev, [room.id]: !prev[room.id] }))}
                                  >
                                    {isExpanded ? 'Hide breakdown' : 'Price breakdown'}
                                    {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                                  </button>
                                </>
                              ) : (
                                <small>Unavailable for these dates</small>
                              )}
                            </div>
                            <button
                              className="mint-black-btn rmd-book-btn"
                              disabled={busyAction || !room.bookable || !flagshipHotel}
                              onClick={() => flagshipHotel && handleCreateHold(room, flagshipHotel)}
                            >
                              {busyAction ? 'Holding...' : t.bookRoom}
                            </button>
                          </div>
                        </div>
                      </article>
                    )
                  })
                })()
              )}
            </div>

            <div className="rmd-search-trust">
              <ShieldCheck size={13} />
              <span>Bakong KHQR · Cards · Instant QR Pass</span>
            </div>
          </div>
        )}

        {tab === 'Trips' && (() => {
          const activeCount = bookings.filter((b) => ['HELD', 'CONFIRMED', 'CHECKED_IN'].includes(b.status)).length
          const filteredBookings = bookings.filter((b) => {
            if (bookingFilter === 'ACTIVE') return ['HELD', 'CONFIRMED', 'CHECKED_IN'].includes(b.status)
            if (bookingFilter === 'PAST') return ['COMPLETED', 'CANCELLED', 'EXPIRED', 'REFUNDED'].includes(b.status)
            return true
          })
          const mainBookings = bookingFilter === 'ACTIVE'
            ? filteredBookings
            : filteredBookings.filter((b) => b.status !== 'EXPIRED')
          const expiredBookings = bookingFilter === 'ACTIVE'
            ? []
            : filteredBookings.filter((b) => b.status === 'EXPIRED')

          const renderBookingCard = (b: GuestBooking) => {
            const isConfirmedOrInHouse = b.status === 'CONFIRMED' || b.status === 'CHECKED_IN'
            const isCompleted = b.status === 'COMPLETED'
            const isInactive = ['EXPIRED', 'CANCELLED', 'REFUNDED'].includes(b.status)
            const statusTone = isConfirmedOrInHouse
              ? 'ok'
              : isCompleted
                ? 'done'
                : isInactive
                  ? 'muted'
                  : ''
            const rLower = b.room_name.toLowerCase()
            const thumbPhoto =
              rLower.includes('siem reap') || rLower.includes('pool') || rLower.includes('pavilion')
                ? '/images/romdoul-siem-reap-villa.jpg'
                : rLower.includes('kampot') || rLower.includes('lotus') || rLower.includes('bungalow')
                  ? '/images/romdoul-kampot-bungalow.jpg'
                  : rLower.includes('phnom penh') || rLower.includes('horizon') || rLower.includes('terrace')
                    ? '/images/romdoul-phnom-penh-suite.jpg'
                    : rLower.includes('battambang') || rLower.includes('balcony')
                      ? '/images/romdoul-battambang-suite.jpg'
                      : rLower.includes('kep') || rLower.includes('deluxe')
                        ? '/images/romdoul-kep-deluxe.jpg'
                        : '/images/romdoul-mondulkiri-suite.jpg'
            return (
              <article className={`mint-trip-card${isConfirmedOrInHouse ? ' is-featured-stay' : ''}${isInactive ? ' is-inactive' : ''}`} key={b.id}>
                <div className="rmd-trip-top">
                  <div className="rmd-trip-thumb" style={{ backgroundImage: `url('${thumbPhoto}')` }} />
                  <div className="rmd-trip-title-col">
                    <div className="mint-trip-head">
                      <strong>{b.room_name}</strong>
                      <span className={`mint-status ${statusTone}`}>
                        {b.status}
                      </span>
                    </div>
                    <small className="mint-trip-meta tabular-nums">
                      Romdoul Hotel · {b.reference_code}{b.room_number ? ` · Room ${b.room_number}` : ''}
                    </small>
                    {isConfirmedOrInHouse && (
                      <small className={`mint-fpcs ${b.fpcs_status === 'REGISTERED' ? 'registered' : 'pending'}`}>
                        {b.fpcs_status === 'REGISTERED'
                          ? '✓ FPCS Registered (GDI)'
                          : '• FPCS check-in at desk with passport'}
                      </small>
                    )}
                    {isCompleted && (
                      <small className="mint-fpcs done">
                        <CheckCircle2 size={12} /> Stay completed · Thank you for visiting
                      </small>
                    )}
                  </div>
                </div>

                {isConfirmedOrInHouse ? (
                  <div className="rmd-stay-dates-strip">
                    <div>
                      <span>CHECK-IN</span>
                      <strong className="tabular-nums">{formatShortDate(b.check_in)}</strong>
                      <small>From 2:00 PM</small>
                    </div>
                    <div className="rmd-stay-nights">
                      <span className="tabular-nums">{b.nights} {b.nights === 1 ? 'night' : 'nights'}</span>
                    </div>
                    <div className="align-right">
                      <span>CHECK-OUT</span>
                      <strong className="tabular-nums">{formatShortDate(b.check_out)}</strong>
                      <small>Before 12:00 PM</small>
                    </div>
                  </div>
                ) : (
                  <small className="mint-trip-meta tabular-nums" style={{ marginTop: 2 }}>
                    {formatShortDate(b.check_in)} – {formatShortDate(b.check_out)} ({b.nights} {b.nights === 1 ? 'night' : 'nights'})
                  </small>
                )}

                <div className="mint-trip-foot">
                  <div className="mint-trip-price-wrap">
                    <strong className="mint-trip-price tabular-nums">{formatCents(b.total_cents, currency)}</strong>
                    <small>total incl. taxes</small>
                  </div>
                  <div className="mint-trip-actions">
                    {isConfirmedOrInHouse && b.voucher_qr_payload && (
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
                    {isCompleted && (
                      <button className="mint-outline-btn" onClick={() => setReceiptBooking(b)}>
                        <FileText size={12} /> Receipt
                      </button>
                    )}
                    {isCompleted && !b.has_review && (
                      <button className="mint-outline-btn" onClick={() => setReviewTarget(b)}>
                        Review
                      </button>
                    )}
                    {['HELD', 'CONFIRMED'].includes(b.status) && (
                      <button className="mint-outline-btn is-danger" disabled={busyAction} onClick={() => setCancelTarget(b)}>
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              </article>
            )
          }

          return (
            <div className="mint-scroll" style={{ padding: '18px 16px 96px' }}>
              <div className="mint-section-head" style={{ marginBottom: 12 }}>
                <h2>{t.bookingsTitle}</h2>
                <button onClick={() => setTab('Search')}>Book a room</button>
              </div>
              <div className="mint-segmented">
                {(['ACTIVE', 'PAST', 'ALL'] as const).map((f) => (
                  <button
                    key={f}
                    className={bookingFilter === f ? 'active' : ''}
                    onClick={() => setBookingFilter(f)}
                  >
                    {f === 'ACTIVE' ? `Upcoming${activeCount > 0 ? ` (${activeCount})` : ''}` : f === 'PAST' ? 'Past' : `All (${bookings.length})`}
                  </button>
                ))}
              </div>
              {mainBookings.length === 0 && expiredBookings.length === 0 ? (
                <div className="rmd-empty-state">
                  <TicketCheck size={32} />
                  <strong>{bookingFilter === 'ACTIVE' ? 'No upcoming stays' : 'No bookings here'}</strong>
                  <p>Reserve a suite to receive your instant QR check-in pass.</p>
                  <button className="mint-black-btn small" onClick={() => setTab('Search')}>Check Availability</button>
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 12 }}>
                  {mainBookings.map(renderBookingCard)}
                  {expiredBookings.length > 0 && (
                    <div className="rmd-accordion">
                      <button
                        type="button"
                        className="rmd-accordion-trigger"
                        onClick={() => setShowExpired((s) => !s)}
                        aria-expanded={showExpired}
                      >
                        <span>Expired holds ({expiredBookings.length})</span>
                        {showExpired ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      </button>
                      {showExpired && (
                        <div className="rmd-accordion-body">
                          {expiredBookings.map(renderBookingCard)}
                        </div>
                      )}
                    </div>
                  )}
                  {bookingFilter === 'ACTIVE' && mainBookings.length > 0 && (
                    <section className="rmd-arrival-guide" aria-label="Before your arrival">
                      <h3>Before your arrival</h3>
                      <div className="rmd-arrival-guide-row">
                        <QrCode size={14} />
                        <span>Present your <strong>QR Pass</strong> at reception for express check-in.</span>
                      </div>
                      <div className="rmd-arrival-guide-row">
                        <ShieldCheck size={14} />
                        <span>Keep your passport handy for Cambodia <strong>FPCS (GDI)</strong> verification.</span>
                      </div>
                      <div className="rmd-arrival-guide-row">
                        <MapPin size={14} />
                        <span>Romdoul Hotel · Siem Reap · Airport tuk-tuk pickup available on request.</span>
                      </div>
                      <button
                        type="button"
                        className="mint-outline-btn rmd-arrival-guide-btn"
                        onClick={() => showToast(`Concierge opened for ${mainBookings[0].reference_code}`)}
                      >
                        Message Reception Concierge
                      </button>
                    </section>
                  )}
                </div>
              )}
            </div>
          )
        })()}

        {tab === 'Profile' && (
          <div className="mint-scroll" style={{ padding: '24px 16px 96px' }}>
            <div className="rmd-profile-hero">
              <div className="rmd-profile-emblem" aria-label="Romdoul Hotel">
                <img src="/images/romdoul-emblem.png" alt="Romdoul Hotel" />
              </div>
              <h2>{guestFirstName}</h2>
              <p>Romdoul Hotel · Siem Reap · Cambodia</p>
              <span className="rmd-verified-chip"><ShieldCheck size={12} /> Telegram Verified Guest</span>
            </div>

            <div className="rmd-stat-grid">
              <button type="button" className="mint-stat-box rmd-stat-btn" onClick={() => setSavedSheetOpen(true)}>
                <span>Saved rooms</span>
                <strong className="tabular-nums">{favorite.length}</strong>
                <small>{favorite.length === 0 ? 'Browse rooms →' : 'View saved →'}</small>
              </button>
              <button type="button" className="mint-stat-box rmd-stat-btn" onClick={() => { setBookingFilter('ACTIVE'); setTab('Trips') }}>
                <span>Bookings</span>
                <strong className="tabular-nums">{bookings.length}</strong>
                <small>View stays →</small>
              </button>
            </div>

            <div className="rmd-group-label">PREFERENCES</div>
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
              <div className="mint-pref-row">
                <div>
                  <span>Booking receipts</span>
                  <small className="rmd-pref-sub">Always on for confirmations &amp; QR passes</small>
                </div>
                <span className="rmd-always-on">On</span>
              </div>
              <div className="mint-pref-row">
                <div>
                  <span>Seasonal offers</span>
                  <small className="rmd-pref-sub">Optional direct-rate promotions</small>
                </div>
                <button
                  className={`rmd-toggle-pill${promoOptIn ? ' on' : ''}`}
                  onClick={() => setPromoOptIn((p) => !p)}
                  aria-pressed={promoOptIn}
                >
                  {promoOptIn ? 'On' : 'Off'}
                </button>
              </div>
            </div>

            <div className="rmd-group-label">GUEST &amp; TRAVEL DOCS</div>
            <div className="mint-pref-card">
              <div className="mint-pref-row">
                <div>
                  <span>Express FPCS (GDI)</span>
                  <small className="rmd-pref-sub">Passport registration on arrival for Cambodia compliance</small>
                </div>
                <span className={`rmd-doc-chip${bookings.some((b) => b.fpcs_status === 'REGISTERED') ? ' ready' : ''}`}>
                  {bookings.some((b) => b.fpcs_status === 'REGISTERED') ? 'Registered' : 'At desk'}
                </span>
              </div>
            </div>

            <div className="rmd-group-label">CONCIERGE &amp; POLICIES</div>
            <div className="rmd-concierge-card">
              <div className="rmd-info-line">
                <Clock3 size={14} />
                <span>Check-in from 2:00 PM · Check-out before 12:00 PM</span>
              </div>
              <div className="rmd-info-line">
                <CreditCard size={14} />
                <span>Bakong KHQR (USD &amp; KHR), Cards &amp; Telegram Pay</span>
              </div>
              <div className="rmd-info-line">
                <ShieldCheck size={14} />
                <span>10% VAT + 2% Accommodation Tax itemized on receipts</span>
              </div>
              <button
                className="mint-black-btn small rmd-support-btn"
                onClick={() => {
                  const latestRef = bookings[0]?.reference_code || 'NO-ACTIVE-REF'
                  showToast(`Concierge support opened (Ref: ${latestRef})`)
                }}
              >
                Contact 24/7 Support
              </button>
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

        {savedSheetOpen && (
          <div className="guest-sheet-backdrop" onClick={() => setSavedSheetOpen(false)}>
            <section className="guest-search-sheet" onClick={(e) => e.stopPropagation()}>
              <button className="guest-sheet-close" onClick={() => setSavedSheetOpen(false)} aria-label="Close saved rooms"><X size={18} /></button>
              <span>SAVED ROOMS</span>
              <h2>Your Shortlist</h2>
              {favorite.length === 0 ? (
                <div className="rmd-empty-state compact">
                  <Heart size={28} />
                  <strong>No saved rooms yet</strong>
                  <p>Tap the heart on any suite to save it for your Siem Reap stay.</p>
                  <button
                    className="mint-black-btn small"
                    onClick={() => {
                      setSavedSheetOpen(false)
                      setTab('Search')
                    }}
                  >
                    Browse Rooms
                  </button>
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
                  {favorite.map((name) => (
                    <div className="rmd-saved-row" key={name}>
                      <strong>{name}</strong>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          className="mint-outline-btn"
                          onClick={() => {
                            const match = flagshipRooms.find((r) => r.name === name)
                            setSavedSheetOpen(false)
                            if (match && flagshipHotel) openHotelDetail(flagshipHotel, match.id)
                            else setTab('Search')
                          }}
                        >
                          View
                        </button>
                        <button
                          className="mint-outline-btn is-danger"
                          onClick={() => toggleFavorite(name)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {receiptBooking && (
          <div className="guest-sheet-backdrop" onClick={() => setReceiptBooking(null)}>
            <section className="guest-search-sheet" onClick={(e) => e.stopPropagation()}>
              <button className="guest-sheet-close" onClick={() => setReceiptBooking(null)} aria-label="Close receipt"><X size={18} /></button>
              <span>TAX RECEIPT · ROMDOUL HOTEL</span>
              <h2>{receiptBooking.room_name}</h2>
              <p className="rmd-receipt-ref tabular-nums">{receiptBooking.reference_code} · {formatShortDate(receiptBooking.check_in)} – {formatShortDate(receiptBooking.check_out)}</p>
              <div className="rmd-breakdown-box" style={{ marginTop: 14 }}>
                <div className="rmd-breakdown-row">
                  <span>Room subtotal ({receiptBooking.nights} nights)</span>
                  <span className="tabular-nums">{formatCents(receiptBooking.subtotal_cents, currency)}</span>
                </div>
                {receiptBooking.discount_cents > 0 && (
                  <div className="rmd-breakdown-row discount">
                    <span>Discount</span>
                    <span className="tabular-nums">−{formatCents(receiptBooking.discount_cents, currency)}</span>
                  </div>
                )}
                <div className="rmd-breakdown-row">
                  <span>Taxes (10% VAT + 2% Accom. Tax)</span>
                  <span className="tabular-nums">{formatCents(receiptBooking.tax_cents, currency)}</span>
                </div>
                {receiptBooking.fee_cents > 0 && (
                  <div className="rmd-breakdown-row">
                    <span>Service fee</span>
                    <span className="tabular-nums">{formatCents(receiptBooking.fee_cents, currency)}</span>
                  </div>
                )}
                <div className="rmd-breakdown-row total">
                  <span>Total paid</span>
                  <strong className="tabular-nums">{formatCents(receiptBooking.total_cents, currency)}</strong>
                </div>
              </div>
              <button className="mint-black-btn" style={{ width: '100%', height: 44, marginTop: 16 }} onClick={() => setReceiptBooking(null)}>
                Done
              </button>
            </section>
          </div>
        )}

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
          const currentRoom = activeRoom || hotelRooms[0] || null
          const primaryRoomPhoto = currentRoom ? getRoomPhoto(currentRoom.id, 0) : '/images/romdoul-siem-reap-villa.jpg'
          const heroPhotos = [
            primaryRoomPhoto,
            '/images/romdoul-siem-reap-villa.jpg',
            '/images/romdoul-battambang-suite.jpg',
            '/images/romdoul-mondulkiri-suite.jpg',
            '/images/romdoul-kampot-bungalow.jpg',
          ].filter((src, i, arr) => arr.indexOf(src) === i).slice(0, 4)
          const baseIncludesBreakfast = currentRoom?.meal_plan === 'BREAKFAST_INCLUDED'
          const quote = currentRoom?.quote
          const nights = quote?.nights ?? getNightCount(checkIn, checkOut)
          const nightlyBase = quote
            ? Math.round(quote.subtotalCents / Math.max(1, nights))
            : selectedHotel.starting_nightly_cents
          // Optional breakfast upgrade / savings relative to the room's base rate plan
          const breakfastDeltaPerNight = 1800 // $18/night
          const activeBreakfastIncluded = detailRatePlan === 'BREAKFAST_INCLUDED'
          const rateAdjustmentCents =
            activeBreakfastIncluded && !baseIncludesBreakfast
              ? breakfastDeltaPerNight * nights
              : !activeBreakfastIncluded && baseIncludesBreakfast
                ? -Math.min(breakfastDeltaPerNight * nights, Math.round((quote?.subtotalCents ?? 0) * 0.15))
                : 0
          const activeSubtotalCents = Math.max(0, (quote?.subtotalCents ?? nightlyBase * nights) + rateAdjustmentCents)
          const discountCents = quote?.discountCents ?? 0
          const taxableBase = Math.max(0, activeSubtotalCents - discountCents)
          const vatCents = Math.round(taxableBase * 0.10)
          const accomTaxCents = Math.round(taxableBase * 0.02)
          const feeCents = quote?.feeCents ?? 0
          const activeTotalCents =
            rateAdjustmentCents === 0 && quote
              ? quote.totalCents
              : taxableBase + vatCents + accomTaxCents + feeCents
          const activeNightlyAnchor = Math.round(activeSubtotalCents / Math.max(1, nights))
          const avail = availabilityLabel(currentRoom?.available_units ?? 0)
          const savedKey = currentRoom?.name || selectedHotel.name
          const isSaved = favorite.includes(savedKey)

          const handleShare = async () => {
            const shareText = `${currentRoom?.name || selectedHotel.name} at Romdoul Hotel · Siem Reap (${formatCents(activeNightlyAnchor, currency)}/night excl. taxes)`
            try {
              if (navigator.share) {
                await navigator.share({ title: 'Romdoul Hotel', text: shareText, url: window.location.href })
              } else if (navigator.clipboard) {
                await navigator.clipboard.writeText(`${shareText} — ${window.location.href}`)
                showToast('Room link copied to clipboard')
              } else {
                showToast('Link ready to share')
              }
            } catch {
              // User cancelled share sheet
            }
          }

          return (
            <div className="guest-sheet-backdrop" onClick={() => setSelectedHotel(null)}>
              <section className="mint-room-sheet ref-detail-sheet rmd-detail-sheet" onClick={(e) => e.stopPropagation()}>
                <div
                  className="ref-detail-hero rmd-detail-hero"
                  style={{
                    backgroundImage: `linear-gradient(180deg, rgb(14 32 26 / 42%) 0%, transparent 45%, rgb(14 32 26 / 35%) 100%), url('${heroPhotos[galleryIdx] || heroPhotos[0]}')`,
                  }}
                >
                  <button className="rmd-hero-icon-btn" onClick={() => setSelectedHotel(null)} aria-label="Back">
                    <ArrowLeft size={17} />
                  </button>
                  <div className="rmd-hero-actions">
                    <button
                      className="rmd-hero-icon-btn"
                      onClick={() => toggleFavorite(savedKey)}
                      aria-label={`Save ${savedKey}`}
                    >
                      <Heart size={16} fill={isSaved ? '#b5493a' : 'none'} color={isSaved ? '#b5493a' : '#1c1a17'} />
                    </button>
                    <button
                      className="rmd-hero-icon-btn"
                      onClick={handleShare}
                      aria-label="Share room"
                    >
                      <Share2 size={16} />
                    </button>
                  </div>
                </div>

                <div className="ref-detail-body rmd-detail-body">
                  <div className="rmd-detail-strip-wrap">
                    <div className="ref-photo-strip rmd-photo-strip">
                      {heroPhotos.slice(0, 3).map((src, i) => (
                        <button
                          key={i}
                          className={galleryIdx === i ? 'active' : ''}
                          style={{ backgroundImage: `url('${src}')` }}
                          onClick={() => setGalleryIdx(i)}
                          aria-label={`Preview photo ${i + 1}`}
                        />
                      ))}
                      <button
                        className="ref-photo-more"
                        style={{ backgroundImage: `linear-gradient(rgb(14 32 26 / 60%), rgb(14 32 26 / 60%)), url('${heroPhotos[3]}')` }}
                        onClick={() => setGalleryOpen(true)}
                      >
                        <span>+ Gallery</span>
                      </button>
                    </div>
                  </div>

                  <div className="ref-detail-title-row">
                    <div>
                      <h2 className="rmd-detail-title">{currentRoom?.name || selectedHotel.name}</h2>
                      <small className="rmd-detail-sub"><MapPin size={12} /> Romdoul Hotel · {selectedHotel.city}, {selectedHotel.country}</small>
                    </div>
                    <div className="rmd-detail-anchor">
                      <strong className="tabular-nums">From {formatCents(activeNightlyAnchor, currency)}</strong>
                      <span>/night · excl. taxes</span>
                    </div>
                  </div>

                  <div className="rmd-detail-rating-row">
                    <span className="rmd-rating-inline">
                      <Star size={13} fill="#c9a646" color="#c9a646" />
                      <strong className="tabular-nums">{selectedHotel.rating.toFixed(1)}</strong>
                      <span>({selectedHotel.review_count.toLocaleString()} reviews)</span>
                    </span>
                    <span className={`rmd-avail-chip ${avail.tone}`}>{avail.label}</span>
                  </div>

                  <div className="ref-subhead rmd-detail-subhead">
                    <h3>Amenities</h3>
                    <button onClick={() => setGalleryOpen(true)}>See photos</button>
                  </div>
                  <div className="ref-amenities-row rmd-amenities-row">
                    <div><span><Wifi size={16} /></span><small>Free WiFi</small></div>
                    <div><span><Sparkles size={16} /></span><small>Pool</small></div>
                    <div className={activeBreakfastIncluded ? 'is-included' : 'is-optional'}>
                      <span><Coffee size={16} /></span>
                      <small>{activeBreakfastIncluded ? 'Breakfast incl.' : 'No breakfast'}</small>
                    </div>
                    <div><span><QrCode size={16} /></span><small>KHQR Pay</small></div>
                    <div><span><ShieldCheck size={16} /></span><small>48h Cancel</small></div>
                  </div>

                  <div className="ref-subhead rmd-detail-subhead">
                    <h3>Choose Rate Plan</h3>
                    <small className="tabular-nums rmd-dates-chip">{formatShortDate(checkIn)} – {formatShortDate(checkOut)} · {nights}n</small>
                  </div>
                  <div className="rmd-rate-selector">
                    {(['ROOM_ONLY', 'BREAKFAST_INCLUDED'] as const).map((plan) => {
                      const isActive = detailRatePlan === plan
                      const planDelta =
                        plan === 'BREAKFAST_INCLUDED' && !baseIncludesBreakfast
                          ? breakfastDeltaPerNight
                          : plan === 'ROOM_ONLY' && baseIncludesBreakfast
                            ? -Math.min(breakfastDeltaPerNight, Math.round((nightlyBase) * 0.15))
                            : 0
                      const planNightly = Math.max(0, nightlyBase + planDelta)
                      return (
                        <button
                          key={plan}
                          type="button"
                          className={`rmd-rate-option${isActive ? ' active' : ''}`}
                          onClick={() => setDetailRatePlan(plan)}
                        >
                          <div>
                            <div className="rmd-rate-option-top">
                              <strong>{plan === 'ROOM_ONLY' ? 'Room Only' : 'Breakfast Included'}</strong>
                              <span className={`rmd-avail-chip ${avail.tone}`}>{avail.label}</span>
                            </div>
                            <small>
                              {plan === 'ROOM_ONLY'
                                ? 'Flexible 48h cancellation · Pay with Bakong KHQR'
                                : 'Daily Khmer & Western breakfast for guests'}
                            </small>
                          </div>
                          <div className="rmd-rate-option-price">
                            <b className="tabular-nums">{formatCents(planNightly, currency)}</b>
                            <small>/night</small>
                          </div>
                        </button>
                      )
                    })}
                  </div>

                  <button
                    type="button"
                    className="rmd-browse-others"
                    onClick={() => {
                      setSelectedHotel(null)
                      setTab('Search')
                    }}
                  >
                    Browse other suites &amp; rooms →
                  </button>

                  <div className="ref-subhead rmd-detail-subhead">
                    <h3>Price &amp; Tax Breakdown</h3>
                  </div>
                  <div className="rmd-breakdown-box">
                    <div className="rmd-breakdown-row">
                      <span>{formatCents(activeNightlyAnchor, currency)} × {nights} {nights === 1 ? 'night' : 'nights'} (subtotal)</span>
                      <span className="tabular-nums">{formatCents(activeSubtotalCents, currency)}</span>
                    </div>
                    {discountCents > 0 && (
                      <div className="rmd-breakdown-row discount">
                        <span>{quote?.discountReason || 'Promo savings'}</span>
                        <span className="tabular-nums">−{formatCents(discountCents, currency)}</span>
                      </div>
                    )}
                    <div className="rmd-breakdown-row">
                      <span>10% VAT</span>
                      <span className="tabular-nums">{formatCents(vatCents, currency)}</span>
                    </div>
                    <div className="rmd-breakdown-row">
                      <span>2% Accommodation tax</span>
                      <span className="tabular-nums">{formatCents(accomTaxCents, currency)}</span>
                    </div>
                    {feeCents > 0 && (
                      <div className="rmd-breakdown-row">
                        <span>Service fee</span>
                        <span className="tabular-nums">{formatCents(feeCents, currency)}</span>
                      </div>
                    )}
                    <div className="rmd-breakdown-row total">
                      <span>Total incl. taxes</span>
                      <strong className="tabular-nums">{formatCents(activeTotalCents, currency)}</strong>
                    </div>
                  </div>

                  <div className="rmd-fpcs-note">
                    <ShieldCheck size={14} />
                    <span>Express FPCS (GDI) passport check-in on arrival. Free cancellation up to 48 hours before check-in.</span>
                  </div>
                </div>

                <div className="ref-detail-sticky-bar rmd-sticky-bar">
                  <div>
                    <small className="tabular-nums">{nights} {nights === 1 ? 'night' : 'nights'} · incl. taxes</small>
                    <strong className="tabular-nums">{formatCents(activeTotalCents, currency)}</strong>
                  </div>
                  <button
                    className="ref-book-cta rmd-hold-cta"
                    disabled={busyAction || !currentRoom?.bookable}
                    onClick={() => currentRoom && handleCreateHold(currentRoom, selectedHotel)}
                  >
                    {busyAction ? 'Holding...' : 'Hold & Book Room'}
                  </button>
                </div>
              </section>
            </div>
          )
        })()}

        {galleryOpen && (
          <div className="guest-sheet-backdrop" onClick={() => setGalleryOpen(false)}>
            <section className="ref-gallery-sheet" onClick={(e) => e.stopPropagation()}>
              <header className="mint-search-header" style={{ padding: '14px 16px' }}>
                <button className="mint-circle-btn" onClick={() => setGalleryOpen(false)} aria-label="Back">
                  <ArrowLeft size={17} />
                </button>
                <div>
                  <strong>Gallery</strong>
                  <small>{flagshipHotel?.name || t.heroTitle}</small>
                </div>
                <button className="mint-circle-btn" onClick={() => setGalleryOpen(false)} aria-label="Close">
                  <X size={17} />
                </button>
              </header>
              <div className="ref-gallery-grid">
                <div className="ref-gallery-wide" style={{ backgroundImage: `url('/images/romdoul-siem-reap-villa.jpg')` }} />
                <div className="ref-gallery-tile" style={{ backgroundImage: `url('/images/romdoul-battambang-suite.jpg')` }} />
                <div className="ref-gallery-tile" style={{ backgroundImage: `url('/images/romdoul-kampot-bungalow.jpg')` }} />
                <div className="ref-gallery-wide" style={{ backgroundImage: `url('/images/romdoul-phnom-penh-suite.jpg')` }} />
                <div className="ref-gallery-tile" style={{ backgroundImage: `url('/images/romdoul-mondulkiri-suite.jpg')` }} />
                <div className="ref-gallery-tile" style={{ backgroundImage: `url('/images/romdoul-kep-deluxe.jpg')` }} />
                <div className="ref-gallery-tile" style={{ backgroundImage: `url('/images/angkor-pavilion.jpg')` }} />
                <div className="ref-gallery-tile" style={{ backgroundImage: `url('/images/room-courtyard.jpg')` }} />
                <div className="ref-gallery-tile" style={{ backgroundImage: `url('/images/real-grand-angkor.jpg')` }} />
              </div>
            </section>
          </div>
        )}

        {activeHold && (
          <div className="guest-sheet-backdrop">
            <section className="guest-search-sheet" onClick={(e) => e.stopPropagation()} style={{ maxHeight: '90%', overflowY: 'auto' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: holdMsRemaining <= 120_000 ? '#b91c1c' : '#059669', display: 'flex', alignItems: 'center', gap: 5 }}>
                  <Clock3 size={14} /> HOLD {activeHold.reference_code} · {holdMsRemaining <= 0 ? 'EXPIRED' : formatCountdown(holdMsRemaining)}
                </span>
                <button onClick={() => setActiveHold(null)} aria-label="Close checkout"><X size={16} /></button>
              </div>
              {holdMsRemaining > 0 && holdMsRemaining <= 120_000 && (
                <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 10, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: 11.5, fontWeight: 600 }}>
                  Hold expiring soon — complete payment before the server timer ends.
                </div>
              )}
              {holdMsRemaining <= 0 && (
                <div style={{ marginTop: 8, padding: '10px 12px', borderRadius: 10, background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span>This room hold has expired.</span>
                  {lastHoldTarget && (
                    <button
                      className="mint-black-btn small"
                      disabled={busyAction}
                      onClick={() => handleCreateHold(lastHoldTarget.room, lastHoldTarget.hotel)}
                    >
                      Re-hold Room
                    </button>
                  )}
                </div>
              )}
              <h2 style={{ marginTop: 8, marginBottom: 4 }}>{activeHold.hotel_name}</h2>
              <p style={{ fontSize: 12, color: '#6e675d', margin: '0 0 10px' }}>
                Server-synced hold · locked for {activeHold.quote.nights} {activeHold.quote.nights === 1 ? 'night' : 'nights'} while you complete payment · {specialRequest}
              </p>
              <div style={{ display: 'grid', gap: 8, marginBottom: 10 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <input
                    placeholder="Guest full name"
                    value={guestFirstName}
                    onChange={(e) => setGuestFirstName(e.target.value)}
                    style={{ height: 36, padding: '0 10px', borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12 }}
                  />
                  <input
                    placeholder="Phone (+855 ...)"
                    value={guestPhone}
                    onChange={(e) => setGuestPhone(e.target.value)}
                    style={{ height: 36, padding: '0 10px', borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12 }}
                  />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8, alignItems: 'center' }}>
                  <select
                    value={arrivalWindow}
                    onChange={(e) => setArrivalWindow(e.target.value)}
                    style={{ height: 36, padding: '0 10px', borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12, background: '#fff' }}
                  >
                    <option value="2:00 PM – 4:00 PM">Arrival: 2:00 PM – 4:00 PM</option>
                    <option value="4:00 PM – 8:00 PM">Arrival: 4:00 PM – 8:00 PM</option>
                    <option value="After 8:00 PM">Arrival: After 8:00 PM</option>
                  </select>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: '#334155', cursor: 'pointer' }}>
                    <input type="checkbox" checked={needTaxInvoice} onChange={(e) => setNeedTaxInvoice(e.target.checked)} />
                    Tax Invoice
                  </label>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#475569', cursor: 'pointer' }}>
                  <input type="checkbox" checked={acceptedPolicy} onChange={(e) => setAcceptedPolicy(e.target.checked)} />
                  I accept the cancellation policy &amp; resort house rules.
                </label>
              </div>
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
                    disabled={busyAction || holdMsRemaining <= 0 || !acceptedPolicy}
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
                    disabled={busyAction || holdMsRemaining <= 0 || !acceptedPolicy}
                    onClick={() => handlePayHold('bakong_khqr')}
                  >
                    <QrCode size={16} /> Pay with Bakong KHQR
                  </button>
                  <button
                    disabled={busyAction || holdMsRemaining <= 0 || !acceptedPolicy}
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
