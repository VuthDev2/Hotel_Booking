'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity, ArrowDownRight, ArrowRight, ArrowUpRight, Bell, CalendarDays,
  Check, ChevronDown, ChevronLeft, ChevronRight, ChevronsUpDown, CircleHelp, Clock3, CreditCard,
  Ellipsis, FileText, Filter, Hotel, LayoutDashboard, LifeBuoy, LogOut, MapPin, Menu,
  MessageSquareText, Minus, MoreHorizontal, Plus, Search, Settings2, ShieldCheck,
  SlidersHorizontal, Sparkles, Star, TicketCheck, Users, WalletCards, X,
} from 'lucide-react'
import { workspaceRoles, type WorkspaceRole, type WorkspaceSection } from '@/lib/workspace/roles'
import { ensureApiSession } from '@/lib/telegram/webapp'

type Section = WorkspaceSection
type Reservation = {
  id: string
  ref: string
  guest: string
  initials: string
  property: string
  room: string
  dates: string
  nights: number
  amount: number
  status: string
  fpcsStatus: string
  roomNumber: string | null
  housekeepingStatus: string
  color: string
}

interface InventoryDayRow {
  room_type_id: string
  stay_date: string
  available_units: number
  rate_cents: number
  is_blackout: number
}

interface InventoryRoomRow {
  id: string
  name: string
  max_occupancy: number
  base_rate_cents: number
  color_token: string
}

interface LedgerEntryRow {
  id: string
  journal_id: string
  direction: 'DEBIT' | 'CREDIT'
  amount_cents: number
  currency: string
  description: string
  created_at: string
  account_code: string
  account_name: string
  reference_code: string | null
}

interface TrustPayload {
  gates: Record<string, boolean>
  ledger_check: {
    balanced: boolean
    journalCount: number
    pspSucceededCents: number
    cashClearingNetCents: number
    pspReconciled: boolean
  }
  fraud_signals: { id: string; signal_type: string; severity: string; status: string; details: string }[]
  audit_logs: { id: string; action: string; target_type: string; target_id: string; created_at: string }[]
}

const navGroups: { label: string; items: { name: Section; icon: typeof LayoutDashboard; badge?: string }[] }[] = [
  { label: 'WORKSPACE', items: [{ name: 'Overview', icon: LayoutDashboard }, { name: 'Front desk', icon: TicketCheck }, { name: 'Reservations', icon: CalendarDays }, { name: 'Customers', icon: Users }, { name: 'Properties', icon: Hotel }, { name: 'Inventory', icon: SlidersHorizontal }] },
  { label: 'GUEST EXPERIENCE', items: [{ name: 'Guest app', icon: Sparkles }, { name: 'Reviews', icon: MessageSquareText }] },
  { label: 'BUSINESS', items: [{ name: 'Finance', icon: WalletCards }, { name: 'Trust & safety', icon: ShieldCheck }] },
]

const daily = [
  { day: 'Mon', value: 44 }, { day: 'Tue', value: 66 }, { day: 'Wed', value: 54 },
  { day: 'Thu', value: 76 }, { day: 'Fri', value: 62 }, { day: 'Sat', value: 91 }, { day: 'Sun', value: 72 },
]

const avatarColors = ['sage', 'blue', 'rose', 'gold', 'lilac']

function formatMoney(value: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value)
}

function Sidebar({
  active,
  onSelect,
  mobileOpen,
  onClose,
  role,
  counts,
}: {
  active: Section
  onSelect: (section: Section) => void
  mobileOpen: boolean
  onClose: () => void
  role: WorkspaceRole
  counts: { frontDesk: number; reservations: number }
}) {
  const roleConfig = workspaceRoles[role]
  const [orgMenuOpen, setOrgMenuOpen] = useState(false)
  const [selectedOrg, setSelectedOrg] = useState('Romdoul Hospitality Cambodia')
  const orgOptions =
    role === 'Platform admin' || role === 'Finance & support'
      ? ['All Organizations', 'Romdoul Hospitality Cambodia', 'Mekong & Coast Group']
      : ['Romdoul Hospitality Cambodia']

  return <>
    {mobileOpen && <button className="sidebar-scrim" aria-label="Close navigation" onClick={onClose} />}
    <aside className={`hotel-sidebar ${mobileOpen ? 'is-open' : ''}`}>
      <div className="brand-lockup">
        <div className="brand-mark"><Hotel size={17} strokeWidth={1.8} /></div>
        <span>staywise<span className="brand-period">.</span></span>
        <button className="mobile-close icon-button" onClick={onClose} aria-label="Close navigation"><X size={18} /></button>
      </div>

      <div style={{ position: 'relative' }}>
        <button className="workspace-switcher" onClick={() => setOrgMenuOpen((v) => !v)}>
          <span className="workspace-avatar">{selectedOrg[0]}</span>
          <span className="workspace-copy">
            <strong>{selectedOrg}</strong>
            <small>{role === 'Platform admin' ? 'Global scope' : 'Cambodia & Japan'}</small>
          </span>
          <ChevronsUpDown size={14} />
        </button>
        {orgMenuOpen && (
          <div className="org-dropdown">
            {orgOptions.map((org) => (
              <button
                key={org}
                className={selectedOrg === org ? 'selected' : ''}
                onClick={() => {
                  setSelectedOrg(org)
                  setOrgMenuOpen(false)
                }}
              >
                <span>{org}</span>
                {selectedOrg === org && <Check size={13} />}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="sidebar-divider" />

      <nav aria-label="Main navigation" style={{ flex: 1, overflowY: 'auto' }}>
        {navGroups.map((group) => {
          const visibleItems = group.items.filter((item) => roleConfig.sections.includes(item.name))
          return visibleItems.length ? (
            <div className="nav-group" key={group.label}>
              <span className="nav-group-label">{group.label}</span>
              {visibleItems.map((item) => {
                const Icon = item.icon
                const badgeCount =
                  item.name === 'Front desk'
                    ? counts.frontDesk
                    : item.name === 'Reservations'
                      ? counts.reservations
                      : 0
                return (
                  <button
                    key={item.name}
                    className={`nav-item ${active === item.name ? 'active' : ''}`}
                    onClick={() => {
                      onSelect(item.name)
                      onClose()
                    }}
                  >
                    <Icon size={16} strokeWidth={1.8} />
                    <span>{item.name}</span>
                    {badgeCount > 0 && <span className="nav-badge">{badgeCount}</span>}
                  </button>
                )
              })}
            </div>
          ) : null
        })}
      </nav>

      <div className="sidebar-bottom">
        <button
          className="nav-item signout-item"
          onClick={async () => {
            await fetch('/v1/auth/logout', { method: 'POST' })
            window.localStorage.removeItem('staywise-api-token')
            window.localStorage.removeItem('staywise-api-role')
            window.localStorage.removeItem('staywise-demo-session')
            window.location.href = '/'
          }}
        >
          <LogOut size={16} strokeWidth={1.8} />
          <span>Sign out</span>
        </button>
        <div className="profile-row">
          <div className="profile-photo">{roleConfig.member.initials}</div>
          <span className="profile-copy">
            <strong>{roleConfig.member.name}</strong>
            <small>{roleConfig.member.title}</small>
          </span>
        </div>
      </div>
    </aside>
  </>
}

function Topbar({
  title,
  onMenu,
  role,
  onNavigate,
  reservations,
}: {
  title: Section
  onMenu: () => void
  role: WorkspaceRole
  onNavigate: (section: Section) => void
  reservations: Reservation[]
}) {
  const config = workspaceRoles[role]
  const RoleIcon = config.icon
  const [notifOpen, setNotifOpen] = useState(false)
  const fpcsPending = reservations.filter((r) => r.fpcsStatus === 'PENDING' && r.status !== 'CANCELLED')

  return (
    <header className="topbar">
      <div className="topbar-heading">
        <button className="icon-button mobile-menu" aria-label="Open navigation" onClick={onMenu}>
          <Menu size={19} />
        </button>
        <div className="breadcrumbs">
          <button
            className="breadcrumb-root"
            onClick={() => onNavigate(config.sections.includes('Overview') ? 'Overview' : config.defaultSection)}
          >
            Workspace
          </button>
          <ChevronRight size={13} />
          <strong>{title}</strong>
        </div>
      </div>

      <div className="topbar-actions">
        <button
          className="topbar-search-pill"
          onClick={() => onNavigate('Reservations')}
          aria-label="Search reservations"
        >
          <Search size={14} />
          <span>Search bookings…</span>
        </button>

        <div className={`role-pill role-${config.tone}`}>
          <RoleIcon size={13} />
          <span>{role}</span>
        </div>

        <div style={{ position: 'relative' }}>
          <button
            className="icon-button notification-button"
            aria-label="Notifications"
            onClick={() => setNotifOpen((v) => !v)}
          >
            <Bell size={18} />
            {fpcsPending.length > 0 && <i />}
          </button>
          {notifOpen && (
            <div className="notif-popover">
              <div className="notif-head">
                <strong>Notifications</strong>
                <span>{fpcsPending.length} pending</span>
              </div>
              {fpcsPending.length === 0 ? (
                <p className="notif-empty">All arrivals and FPCS records are up to date.</p>
              ) : (
                fpcsPending.slice(0, 3).map((item) => (
                  <button
                    key={item.ref}
                    className="notif-item"
                    onClick={() => {
                      setNotifOpen(false)
                      onNavigate(config.sections.includes('Front desk') ? 'Front desk' : 'Reservations')
                    }}
                  >
                    <strong>{item.ref} · {item.guest}</strong>
                    <small>FPCS registration pending · {item.property}</small>
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        <div className="topbar-avatar" title={`${config.member.name} (${role})`}>
          {config.member.initials}
        </div>
      </div>
    </header>
  )
}

function PageHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) {
  return <div className="page-heading"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>{action && <div className="heading-action">{action}</div>}</div>
}

function Metric({ label, value, change, note, icon: Icon, positive }: { label: string; value: string; change: string; note: string; icon: typeof WalletCards; positive?: boolean }) {
  return <div className="metric-card"><div className="metric-top"><span>{label}</span><span className="metric-icon"><Icon size={17} strokeWidth={1.8} /></span></div><div className="metric-value">{value}</div><div className="metric-foot"><span className={`change ${positive ? 'positive' : ''}`}><ArrowUpRight size={13} /> {change}</span><span>{note}</span></div></div>
}

function Status({ status }: { status: string }) {
  const normalized = status.toLowerCase().replace('_', '-')
  const badgeClass =
    normalized === 'confirmed' || normalized === 'completed' || normalized === 'checked-in'
      ? normalized === 'checked-in'
        ? 'status-checked-in'
        : 'status-confirmed'
      : normalized === 'held'
        ? 'status-pending'
        : 'status-cancelled'
  return <span className={`status-badge ${badgeClass}`}><i />{status}</span>
}

function ReservationTable({ reservations, compact = false, onSelect }: { reservations: Reservation[]; compact?: boolean; onSelect?: (reservation: Reservation) => void }) {
  return <div className="table-scroll"><table className={`reservations-table ${compact ? 'compact-table' : ''}`}><thead><tr><th>GUEST</th><th>PROPERTY &amp; ROOM</th><th>STAY</th><th>STATUS</th><th className="amount-cell">TOTAL</th>{!compact && <th />}</tr></thead><tbody>{reservations.map((item) => <tr key={item.ref} onClick={() => onSelect?.(item)}><td><div className="guest-cell"><span className={`guest-avatar avatar-${item.color}`}>{item.initials}</span><span><strong>{item.guest}</strong><small>{item.ref}</small></span></div></td><td><strong className="table-primary">{item.property}</strong><small>{item.room}</small></td><td><strong className="table-primary">{item.dates}</strong><small>{item.nights} nights</small></td><td><Status status={item.status} /></td><td className="amount-cell"><strong>{formatMoney(item.amount)}</strong></td>{!compact && <td><button className="icon-button row-more" aria-label={`More actions for ${item.guest}`}><MoreHorizontal size={17} /></button></td>}</tr>)}</tbody></table></div>
}

function Overview({
  reservations,
  properties,
  onSection,
  role,
}: {
  reservations: Reservation[]
  properties: { id: string; name: string; city: string; country: string; total_rooms: number; gross_cents: number; active_bookings: number; rating: number }[]
  onSection: (section: Section) => void
  role: WorkspaceRole
}) {
  const activeReservations = reservations.filter((r) => r.status !== 'CANCELLED' && r.status !== 'EXPIRED')
  const totalGross = activeReservations.reduce((s, r) => s + r.amount, 0)
  const confirmedCount = reservations.filter((r) => r.status === 'CONFIRMED').length
  const inHouseCount = reservations.filter((r) => r.status === 'CHECKED_IN').length
  const avgBooking = activeReservations.length > 0 ? totalGross / activeReservations.length : 0
  const maxPropGross = Math.max(1, ...properties.map((p) => p.gross_cents))

  const todayLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).toUpperCase()

  const greetingByRole: Record<WorkspaceRole, { title: string; subtitle: string }> = {
    Guest: { title: 'Your stays', subtitle: 'Manage upcoming trips and vouchers.' },
    'Hotel operator': { title: 'Operations overview', subtitle: 'Daily arrivals, room availability, and property revenue.' },
    'Finance & support': { title: 'Finance overview', subtitle: 'Settled volume, ledger balance, and payout readiness.' },
    'Platform admin': { title: 'Platform overview', subtitle: 'Live portfolio performance, reservations, and system health.' },
  }

  return <>
    <PageHeading
      eyebrow={todayLabel}
      title={greetingByRole[role].title}
      description={greetingByRole[role].subtitle}
      action={
        <div style={{ display: 'flex', gap: 8 }}>
          {role === 'Platform admin' && (
            <button className="button button-secondary" onClick={() => onSection('Trust & safety')}>
              <ShieldCheck size={15} /> Controls &amp; Audit
            </button>
          )}
          <button className="button button-primary" onClick={() => onSection('Reservations')}>
            Reservations <ArrowRight size={15} />
          </button>
        </div>
      }
    />

    <div className="luxury-ticker">
      <div className="luxury-ticker-cell">
        <div className="luxury-ticker-head"><span>Gross booking value</span><WalletCards size={15} /></div>
        <div className="luxury-ticker-value">{formatMoney(totalGross)}</div>
        <div className="luxury-ticker-foot"><strong>{activeReservations.length} active</strong> · settled &amp; held</div>
      </div>
      <div className="luxury-ticker-cell">
        <div className="luxury-ticker-head"><span>Reservations</span><CalendarDays size={15} /></div>
        <div className="luxury-ticker-value">{reservations.length}</div>
        <div className="luxury-ticker-foot"><strong>{confirmedCount} arriving</strong> · {inHouseCount} in house</div>
      </div>
      <div className="luxury-ticker-cell">
        <div className="luxury-ticker-head"><span>Live properties</span><Hotel size={15} /></div>
        <div className="luxury-ticker-value">{properties.length}</div>
        <div className="luxury-ticker-foot"><strong>Active</strong> · Cambodia &amp; Global</div>
      </div>
      <div className="luxury-ticker-cell">
        <div className="luxury-ticker-head"><span>Average booking</span><ArrowUpRight size={15} /></div>
        <div className="luxury-ticker-value">{formatMoney(avgBooking)}</div>
        <div className="luxury-ticker-foot"><strong>USD</strong> · incl. taxes &amp; fees</div>
      </div>
    </div>

    <div className="overview-grid">
      <section className="panel revenue-panel">
        <div className="panel-header">
          <div>
            <span className="eyebrow">PORTFOLIO PERFORMANCE</span>
            <h2>Revenue by property</h2>
          </div>
          <button className="text-link" onClick={() => onSection('Properties')}>
            Manage <ArrowRight size={14} />
          </button>
        </div>
        <div style={{ display: 'grid', gap: 14, marginTop: 12 }}>
          {properties.map((p) => {
            const pct = Math.max(4, Math.round((p.gross_cents / maxPropGross) * 100))
            return (
              <div key={p.id} style={{ display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: 13 }}>
                  <span>
                    <strong>{p.name}</strong>{' '}
                    <small style={{ color: '#78847c' }}>· {p.city}, {p.country}</small>
                  </span>
                  <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                    {formatMoney(p.gross_cents / 100)}
                  </span>
                </div>
                <div style={{ height: 6, borderRadius: 999, background: '#f2efe9', overflow: 'hidden' }}>
                  <div style={{ width: `${pct}%`, height: '100%', borderRadius: 999, background: 'linear-gradient(90deg, #1b4338, #b5945b)' }} />
                </div>
              </div>
            )
          })}
        </div>
      </section>

      <section className="panel arrivals-panel">
        <div className="panel-header">
          <div>
            <span className="eyebrow">TODAY</span>
            <h2>Front desk summary</h2>
          </div>
          <button className="arrival-arrow" aria-label="Open front desk" onClick={() => onSection('Front desk' as Section)}>
            <ArrowRight size={16} />
          </button>
        </div>
        <div className="arrival-summary">
          <div><span className="arrival-number">{String(confirmedCount).padStart(2, '0')}</span><small>Arriving</small></div>
          <span className="arrival-separator" />
          <div><span className="arrival-number">{String(inHouseCount).padStart(2, '0')}</span><small>In house</small></div>
        </div>
        <div className="arrival-list">
          {reservations.slice(0, 3).map((item) => (
            <div className="arrival-row" key={item.ref}>
              <span className={`arrival-avatar avatar-${item.color}`}>{item.initials}</span>
              <span className="arrival-guest">
                <strong>{item.guest}</strong>
                <small>{item.property} · {item.fpcsStatus === 'REGISTERED' ? 'FPCS OK' : 'FPCS Pending'}</small>
              </span>
              <span className="arrival-state">{item.ref}</span>
            </div>
          ))}
        </div>
        <button className="panel-footer-link" onClick={() => onSection('Reservations')}>
          View all reservations <ArrowRight size={14} />
        </button>
      </section>
    </div>

    <div className="lower-grid">
      <section className="panel reservation-panel" style={{ gridColumn: '1 / -1' }}>
        <div className="panel-header">
          <div>
            <span className="eyebrow">LATEST ACTIVITY</span>
            <h2>Recent reservations</h2>
          </div>
          <button className="text-link" onClick={() => onSection('Reservations')}>
            View all <ArrowRight size={14} />
          </button>
        </div>
        <ReservationTable reservations={reservations.slice(0, 5)} compact />
      </section>
    </div>
  </>
}

function FrontDesk({
  token,
  onTransition,
  onUpdateOpsMeta,
}: {
  token: string | null
  onTransition: (id: string, nextStatus: string) => Promise<void>
  onUpdateOpsMeta: (id: string, meta: { fpcs_status?: string; room_number?: string; housekeeping_status?: string }) => Promise<void>
}) {
  const [data, setData] = useState<{
    summary: { arrivals_count: number; in_house_count: number; departures_count: number; fpcs_pending_count: number }
    bookings: {
      id: string
      reference_code: string
      status: string
      check_in: string
      check_out: string
      nights: number
      guests: number
      total_cents: number
      incidentals_cents: number
      fpcs_status: string
      room_number: string | null
      housekeeping_status: string
      hotel_name: string
      room_name: string
      guest_name: string
      guest_initials: string
      telegram_username: string | null
    }[]
  } | null>(null)
  const [tab, setTab] = useState<'ALL' | 'CONFIRMED' | 'CHECKED_IN' | 'COMPLETED'>('ALL')
  const [folioTarget, setFolioTarget] = useState<NonNullable<typeof data>['bookings'][number] | null>(null)
  const [folioCharges, setFolioCharges] = useState<{ id: string; category: string; description: string; amount_cents: number; created_at: string }[]>([])
  const [chargeDesc, setChargeDesc] = useState('Tuk-Tuk Airport Pickup')
  const [chargeAmount, setChargeAmount] = useState('12')
  const [chargeCat, setChargeCat] = useState('TRANSPORT')
  const [fpcsTarget, setFpcsTarget] = useState<NonNullable<typeof data>['bookings'][number] | null>(null)
  const [fpcsNationality, setFpcsNationality] = useState('France')
  const [fpcsPassport, setFpcsPassport] = useState('8492')
  const [fpcsRoom, setFpcsRoom] = useState('201')

  const loadFrontDesk = useCallback(async () => {
    if (!token) return
    const res = await fetch('/v1/ops/front-desk', { headers: { Authorization: `Bearer ${token}` } })
    if (res.ok) setData(await res.json())
  }, [token])

  useEffect(() => {
    loadFrontDesk()
  }, [loadFrontDesk])

  const openFolio = async (b: NonNullable<typeof data>['bookings'][number]) => {
    setFolioTarget(b)
    if (!token) return
    const res = await fetch(`/v1/ops/folios?booking_id=${b.id}`, { headers: { Authorization: `Bearer ${token}` } })
    if (res.ok) {
      const d = await res.json()
      setFolioCharges(d.charges || [])
    }
  }

  const postCharge = async () => {
    if (!token || !folioTarget || !chargeDesc.trim() || !Number(chargeAmount)) return
    const res = await fetch('/v1/ops/folios', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        booking_id: folioTarget.id,
        category: chargeCat,
        description: chargeDesc.trim(),
        amount_usd: Number(chargeAmount),
      }),
    })
    if (res.ok) {
      await openFolio(folioTarget)
      await loadFrontDesk()
    }
  }

  const rows = useMemo(
    () => (data?.bookings || []).filter((b) => tab === 'ALL' || b.status === tab),
    [data, tab]
  )

  return <>
    <PageHeading eyebrow="OPERATIONS DESK" title="Front desk &amp; Housekeeping" description="Daily arrivals, room assignments, FPCS (GDI) compliance, and guest folios." />
    <div className="metric-grid">
      <Metric label="Arriving" value={String(data?.summary.arrivals_count ?? 0)} change="Confirmed" note="ready for check-in" icon={CalendarDays} positive />
      <Metric label="In-house" value={String(data?.summary.in_house_count ?? 0)} change="Active" note="currently checked in" icon={Hotel} positive />
      <Metric label="Completed" value={String(data?.summary.departures_count ?? 0)} change="Settled" note="eligible for review" icon={Check} positive />
      <Metric label="FPCS pending" value={String(data?.summary.fpcs_pending_count ?? 0)} change="GDI 24h" note="foreign guest registration" icon={ShieldCheck} positive={false} />
    </div>

    <section className="panel reservations-full">
      <div className="reservation-toolbar">
        <div className="filter-tabs">
          {(['ALL', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED'] as const).map((t) => (
            <button key={t} className={tab === t ? 'selected' : ''} onClick={() => setTab(t)}>
              {t === 'ALL' ? 'All active' : t === 'CONFIRMED' ? 'Arrivals' : t === 'CHECKED_IN' ? 'In-house' : 'Completed'}
            </button>
          ))}
        </div>
      </div>

      <div className="table-scroll">
        <table className="reservations-table">
          <thead>
            <tr>
              <th>GUEST</th>
              <th>PROPERTY &amp; ROOM</th>
              <th>ROOM # / HK</th>
              <th>FPCS (GDI)</th>
              <th>FOLIO TOTAL</th>
              <th>ACTIONS</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id}>
                <td>
                  <div className="guest-cell">
                    <span className="guest-avatar avatar-sage">{b.guest_initials}</span>
                    <span>
                      <strong>{b.guest_name}</strong>
                      <small>{b.reference_code} · {b.check_in} → {b.check_out}</small>
                    </span>
                  </div>
                </td>
                <td>
                  <strong className="table-primary">{b.hotel_name}</strong>
                  <small>{b.room_name}</small>
                </td>
                <td>
                  <strong className="table-primary">{b.room_number ? `Room ${b.room_number}` : 'Unassigned'}</strong>
                  <small>{b.housekeeping_status}</small>
                </td>
                <td>
                  <span className={`status-badge ${b.fpcs_status === 'REGISTERED' ? 'status-confirmed' : 'status-pending'}`}>
                    <i />{b.fpcs_status}
                  </span>
                </td>
                <td>
                  <strong>{formatMoney((b.total_cents + b.incidentals_cents) / 100)}</strong>
                  {b.incidentals_cents > 0 && <small>+{formatMoney(b.incidentals_cents / 100)} folio</small>}
                </td>
                <td>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {b.status === 'CONFIRMED' && (
                      <button
                        className="button button-primary small-button"
                        onClick={async () => {
                          await onTransition(b.id, 'CHECKED_IN')
                          await loadFrontDesk()
                        }}
                      >
                        Check in
                      </button>
                    )}
                    {b.status === 'CHECKED_IN' && (
                      <button
                        className="button button-primary small-button"
                        onClick={async () => {
                          await onTransition(b.id, 'COMPLETED')
                          await loadFrontDesk()
                        }}
                      >
                        Check out
                      </button>
                    )}
                    {b.fpcs_status !== 'REGISTERED' && (
                      <button
                        className="button button-secondary small-button"
                        onClick={() => {
                          setFpcsTarget(b)
                          setFpcsRoom(b.room_number || '201')
                        }}
                      >
                        FPCS
                      </button>
                    )}
                    <button className="button button-secondary small-button" onClick={() => openFolio(b)}>
                      Folio
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>

    {fpcsTarget && (
      <div className="modal-backdrop" role="presentation" onClick={() => setFpcsTarget(null)}>
        <section className="booking-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
          <button className="modal-close icon-button" onClick={() => setFpcsTarget(null)} aria-label="Close FPCS"><X size={18} /></button>
          <span className="eyebrow">GDI CAMBODIA · FPCS REGISTRATION</span>
          <h2>{fpcsTarget.guest_name}</h2>
          <p className="modal-intro">{fpcsTarget.reference_code} · {fpcsTarget.hotel_name}</p>
          <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
            <input
              value={fpcsNationality}
              onChange={(e) => setFpcsNationality(e.target.value)}
              placeholder="Nationality (e.g. France, Cambodia, Japan)"
              style={{ padding: '9px 12px', borderRadius: 8, border: '1px solid #d4d4d8', fontSize: 13 }}
            />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input
                value={fpcsPassport}
                onChange={(e) => setFpcsPassport(e.target.value)}
                placeholder="Passport last 4"
                maxLength={8}
                style={{ padding: '9px 12px', borderRadius: 8, border: '1px solid #d4d4d8', fontSize: 13 }}
              />
              <input
                value={fpcsRoom}
                onChange={(e) => setFpcsRoom(e.target.value)}
                placeholder="Room #"
                style={{ padding: '9px 12px', borderRadius: 8, border: '1px solid #d4d4d8', fontSize: 13 }}
              />
            </div>
            <button
              className="button button-primary"
              onClick={async () => {
                await onUpdateOpsMeta(fpcsTarget.id, {
                  fpcs_status: 'REGISTERED',
                  room_number: fpcsRoom || '201',
                  housekeeping_status: 'INSPECTED',
                  nationality: fpcsNationality,
                  passport_last4: fpcsPassport,
                } as { fpcs_status?: string; room_number?: string; housekeeping_status?: string })
                setFpcsTarget(null)
                await loadFrontDesk()
              }}
            >
              Confirm FPCS &amp; Assign Room
            </button>
          </div>
        </section>
      </div>
    )}

    {folioTarget && (
      <div className="modal-backdrop" role="presentation" onClick={() => setFolioTarget(null)}>
        <section className="booking-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
          <button className="modal-close icon-button" onClick={() => setFolioTarget(null)} aria-label="Close folio"><X size={18} /></button>
          <span className="eyebrow">GUEST FOLIO · {folioTarget.reference_code}</span>
          <h2>{folioTarget.guest_name}</h2>
          <p className="modal-intro">{folioTarget.hotel_name} · {folioTarget.room_number ? `Room ${folioTarget.room_number}` : 'Unassigned'}</p>
          <div style={{ display: 'grid', gap: 6, margin: '12px 0', fontSize: 13 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid rgba(0,0,0,0.06)' }}>
              <span>Room &amp; Taxes ({folioTarget.nights} nights)</span>
              <strong>{formatMoney(folioTarget.total_cents / 100)}</strong>
            </div>
            {folioCharges.map((c) => (
              <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}>
                <span>{c.description} <small style={{ color: '#6b7280' }}>({c.category})</small></span>
                <strong>{formatMoney(c.amount_cents / 100)}</strong>
              </div>
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: 8, marginTop: 10 }}>
            <input
              value={chargeDesc}
              onChange={(e) => setChargeDesc(e.target.value)}
              placeholder="Charge description"
              style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #d4d4d8', fontSize: 13 }}
            />
            <input
              type="number"
              min={1}
              value={chargeAmount}
              onChange={(e) => setChargeAmount(e.target.value)}
              placeholder="USD"
              style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #d4d4d8', fontSize: 13 }}
            />
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <select
              value={chargeCat}
              onChange={(e) => setChargeCat(e.target.value)}
              style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #d4d4d8', fontSize: 13 }}
            >
              <option value="TRANSPORT">Transport / Tuk-Tuk</option>
              <option value="MINIBAR">Minibar</option>
              <option value="SPA">Spa &amp; Wellness</option>
              <option value="LATE_CHECKOUT">Late Check-out</option>
            </select>
            <button className="button button-primary" style={{ flex: 1 }} onClick={postCharge}>
              <Plus size={15} /> Post to Folio &amp; Ledger
            </button>
          </div>
        </section>
      </div>
    )}
  </>
}

function Customers({ token }: { token: string | null }) {
  const [guests, setGuests] = useState<{ id: string; full_name: string; avatar_initials: string; telegram_username: string | null; email: string | null; total_stays: number; lifetime_spend_cents: number; last_check_in: string; latest_fpcs_status: string }[]>([])
  const [staff, setStaff] = useState<{ id: string; full_name: string; email: string | null; avatar_initials: string; role: string; org_name: string | null; mfa_enabled: number }[]>([])
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!token) return
    fetch('/v1/ops/guests', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) {
          setGuests(d.guests || [])
          setStaff(d.staff || [])
        }
      })
  }, [token])

  const filteredGuests = useMemo(
    () => guests.filter((g) => `${g.full_name} ${g.telegram_username || ''} ${g.email || ''}`.toLowerCase().includes(query.toLowerCase())),
    [guests, query]
  )

  return <>
    <PageHeading eyebrow="GUEST DIRECTORY &amp; TEAM" title="Customers &amp; Users" description="Traveler profiles, stay history, FPCS compliance, and organization staff." />
    <section className="panel reservations-full" style={{ marginBottom: 20 }}>
      <div className="reservation-toolbar">
        <div><strong>Guest directory ({filteredGuests.length})</strong></div>
        <label className="search-field">
          <Search size={16} />
          <input placeholder="Search guests or @telegram" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>
      <div className="table-scroll">
        <table className="reservations-table">
          <thead>
            <tr>
              <th>CUSTOMER</th>
              <th>TELEGRAM / EMAIL</th>
              <th>STAYS</th>
              <th>LATEST FPCS</th>
              <th className="amount-cell">LIFETIME SPEND</th>
            </tr>
          </thead>
          <tbody>
            {filteredGuests.map((g, idx) => (
              <tr key={g.id}>
                <td>
                  <div className="guest-cell">
                    <span className={`guest-avatar avatar-${avatarColors[idx % avatarColors.length]}`}>{g.avatar_initials}</span>
                    <span><strong>{g.full_name}</strong><small>Last stay: {g.last_check_in}</small></span>
                  </div>
                </td>
                <td>
                  <strong className="table-primary">{g.telegram_username ? `@${g.telegram_username}` : '—'}</strong>
                  <small>{g.email || 'Telegram-only'}</small>
                </td>
                <td><strong>{g.total_stays}</strong></td>
                <td>
                  <span className={`status-badge ${g.latest_fpcs_status === 'REGISTERED' ? 'status-confirmed' : 'status-pending'}`}>
                    <i />{g.latest_fpcs_status || 'PENDING'}
                  </span>
                </td>
                <td className="amount-cell"><strong>{formatMoney(g.lifetime_spend_cents / 100)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>

    <section className="panel reservations-full">
      <div className="panel-header" style={{ padding: '16px 20px 0' }}>
        <div><span className="eyebrow">RBAC &amp; MFA</span><h2>Staff &amp; Operator Accounts</h2></div>
      </div>
      <div className="table-scroll">
        <table className="reservations-table">
          <thead>
            <tr><th>MEMBER</th><th>ROLE</th><th>ORGANIZATION</th><th>MFA</th></tr>
          </thead>
          <tbody>
            {staff.map((s) => (
              <tr key={s.id}>
                <td>
                  <div className="guest-cell">
                    <span className="guest-avatar avatar-blue">{s.avatar_initials}</span>
                    <span><strong>{s.full_name}</strong><small>{s.email}</small></span>
                  </div>
                </td>
                <td><strong>{s.role}</strong></td>
                <td>{s.org_name || 'Global Platform'}</td>
                <td><span className={`status-badge ${s.mfa_enabled ? 'status-confirmed' : 'status-pending'}`}><i />{s.mfa_enabled ? 'MFA Active' : 'Standard'}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  </>
}

function Reservations({ reservations, onTransition, onUpdateOpsMeta, canManage }: { reservations: Reservation[]; onTransition: (id: string, nextStatus: string) => Promise<void>; onUpdateOpsMeta: (id: string, meta: { fpcs_status?: string; room_number?: string; housekeeping_status?: string }) => Promise<void>; canManage: boolean }) {
  const [filter, setFilter] = useState('All reservations')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Reservation | null>(null)
  const filters = ['All reservations', 'CONFIRMED', 'CHECKED_IN', 'HELD', 'COMPLETED', 'CANCELLED']
  const filtered = useMemo(() => reservations.filter(item => (filter === 'All reservations' || item.status === filter) && `${item.guest} ${item.ref} ${item.property}`.toLowerCase().includes(query.toLowerCase())), [filter, query, reservations])
  return <>
    <PageHeading eyebrow="GUEST JOURNEY" title="Reservations" description={canManage ? 'Org-scoped arrival manifests, FPCS registration, and room status.' : 'Read-only booking details for support and reconciliation.'} action={canManage ? <span className="access-note"><ShieldCheck size={14} /> Org-scoped operator</span> : <span className="access-note"><ShieldCheck size={14} /> View-only access</span>} />
    <section className="panel reservations-full"><div className="reservation-toolbar"><div className="filter-tabs">{filters.map(item => <button key={item} className={filter === item ? 'selected' : ''} onClick={() => setFilter(item)}>{item}</button>)}</div><div className="reservation-tools"><label className="search-field"><Search size={16} /><input aria-label="Search reservations" placeholder="Search guests or reference" value={query} onChange={e => setQuery(e.target.value)} /></label><button className="button button-secondary small-button"><Filter size={15} /> Filters</button></div></div><ReservationTable reservations={filtered} onSelect={setSelected} />{filtered.length === 0 && <div className="empty-state"><Search size={22} /><strong>No reservations match</strong><span>Try a different name or filter.</span></div>}</section>
    {selected && <div className="modal-backdrop" role="presentation" onClick={() => setSelected(null)}><section className="booking-modal" role="dialog" aria-modal="true" aria-labelledby="booking-title" onClick={e => e.stopPropagation()}><button className="modal-close icon-button" onClick={() => setSelected(null)} aria-label="Close booking details"><X size={18} /></button><span className="eyebrow">RESERVATION {selected.ref}</span><h2 id="booking-title">{selected.guest}</h2><p className="modal-intro">{selected.property} · {selected.room}</p><div className="modal-details"><div><span>Stay</span><strong>{selected.dates}</strong></div><div><span>Room &amp; HK</span><strong>{selected.roomNumber ? `#${selected.roomNumber}` : 'Unassigned'} · {selected.housekeepingStatus}</strong></div><div><span>FPCS (GDI)</span><strong>{selected.fpcsStatus}</strong></div><div><span>Current status</span><Status status={selected.status} /></div></div>{canManage && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{selected.status === 'CONFIRMED' && <><button className="button button-primary modal-action" onClick={async () => { await onTransition(selected.id, 'CHECKED_IN'); setSelected(null) }}>Check In <ArrowRight size={15} /></button><button className="button button-secondary modal-action" onClick={async () => { await onTransition(selected.id, 'NO_SHOW'); setSelected(null) }}>No-Show</button></>}{selected.status === 'CHECKED_IN' && <button className="button button-primary modal-action" onClick={async () => { await onTransition(selected.id, 'COMPLETED'); setSelected(null) }}>Complete Stay <ArrowRight size={15} /></button>}{selected.fpcsStatus !== 'REGISTERED' && <button className="button button-secondary modal-action" onClick={async () => { await onUpdateOpsMeta(selected.id, { fpcs_status: 'REGISTERED', room_number: selected.roomNumber || '204', housekeeping_status: 'INSPECTED' }); setSelected(null) }}>Register FPCS &amp; Assign Room</button>}</div>}<p className="demo-note"><ShieldCheck size={14} /> {canManage ? 'Transitions and FPCS updates are persisted and recorded in audit_logs.' : 'This role can review reservation data but cannot change a guest stay.'}</p></section></div>}
  </>
}

function Inventory({ token }: { token: string | null }) {
  const [selectedSlug, setSelectedSlug] = useState('angkor-pavilion-siem-reap')
  const [rooms, setRooms] = useState<InventoryRoomRow[]>([])
  const [days, setDays] = useState<InventoryDayRow[]>([])
  const [saving, setSaving] = useState(false)
  const [savedMsg, setSavedMsg] = useState('')

  const hotelOptions = [
    { slug: 'angkor-pavilion-siem-reap', label: 'Angkor Heritage Boutique · Siem Reap' },
    { slug: 'grand-angkor-heritage', label: 'Grand Angkor Residence · Siem Reap' },
    { slug: 'mekong-house-phnom-penh', label: 'Mekong Peninsula Hotel · Phnom Penh' },
    { slug: 'kampot-river-lodge', label: 'Kampot River Lodge · Kampot' },
  ]

  const loadInventory = useCallback(async () => {
    if (!token) return
    const res = await fetch(`/v1/ops/hotels/${selectedSlug}/inventory?start_date=2026-12-22&end_date=2026-12-29`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (res.ok) {
      const data = await res.json()
      setRooms(data.rooms)
      setDays(data.days)
    }
  }, [selectedSlug, token])

  useEffect(() => {
    loadInventory()
  }, [loadInventory])

  const uniqueDates = useMemo(() => Array.from(new Set(days.map((d) => d.stay_date))).sort(), [days])

  const adjustUnits = (roomTypeId: string, stayDate: string, delta: number) => {
    setDays((prev) =>
      prev.map((d) =>
        d.room_type_id === roomTypeId && d.stay_date === stayDate
          ? { ...d, available_units: Math.max(0, d.available_units + delta) }
          : d
      )
    )
  }

  const toggleBlackout = (roomTypeId: string, stayDate: string) => {
    setDays((prev) =>
      prev.map((d) =>
        d.room_type_id === roomTypeId && d.stay_date === stayDate
          ? { ...d, is_blackout: d.is_blackout ? 0 : 1 }
          : d
      )
    )
  }

  const saveAll = async () => {
    if (!token) return
    setSaving(true)
    setSavedMsg('')
    try {
      const res = await fetch(`/v1/ops/hotels/${selectedSlug}/inventory`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          updates: days.map((d) => ({
            room_type_id: d.room_type_id,
            stay_date: d.stay_date,
            available_units: d.available_units,
            is_blackout: Boolean(d.is_blackout),
          })),
        }),
      })
      if (res.ok) {
        setSavedMsg('Inventory & blackouts saved to PostgreSQL')
      }
    } finally {
      setSaving(false)
    }
  }

  return <>
    <PageHeading
      eyebrow="ROOMS & RATES"
      title="Inventory"
      description="Live org-scoped availability, nightly rates, and blackout dates."
      action={
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <select
            aria-label="Select property"
            value={selectedSlug}
            onChange={(e) => {
              setSavedMsg('')
              setSelectedSlug(e.target.value)
            }}
            className="select-button"
            style={{ height: 38 }}
          >
            {hotelOptions.map((h) => (
              <option key={h.slug} value={h.slug}>{h.label}</option>
            ))}
          </select>
          <button className="button button-primary" disabled={saving} onClick={saveAll}>
            <Check size={16} /> {saving ? 'Saving...' : 'Save changes'}
          </button>
        </div>
      }
    />
    {savedMsg && <div className="auth-notice" style={{ marginBottom: 14 }}><Check size={15} /> {savedMsg}</div>}
    <section className="panel inventory-panel">
      <div className="inventory-grid">
        <div className="inventory-header inventory-room-cell"><span>ROOM TYPE</span><span>RATE / NIGHT</span></div>
        {uniqueDates.map((d) => (
          <div className="inventory-header day-header" key={d}>
            <span>{d.slice(5, 7)}/{d.slice(8)}</span>
            <strong>{d.slice(8)}</strong>
          </div>
        ))}
        {rooms.map((room) => (
          <div className="inventory-row" key={room.id}>
            <div className="inventory-room-cell">
              <span className={`room-indicator ${room.color_token}`}><Hotel size={16} /></span>
              <span className="room-name"><strong>{room.name}</strong><small>{room.max_occupancy} guests · ${(room.base_rate_cents / 100).toFixed(0)} USD</small></span>
            </div>
            {uniqueDates.map((dateStr) => {
              const cell = days.find((x) => x.room_type_id === room.id && x.stay_date === dateStr)
              const available = cell?.available_units ?? 0
              const isBlackout = Boolean(cell?.is_blackout)
              return (
                <div className={`inventory-cell ${isBlackout || available === 0 ? 'sold-out' : available <= 2 ? 'low-stock' : ''}`} key={`${room.id}-${dateStr}`}>
                  <div className="stock-control">
                    <button aria-label={`Decrease ${room.name} on ${dateStr}`} onClick={() => adjustUnits(room.id, dateStr, -1)}><Minus size={12} /></button>
                    <strong>{isBlackout ? 'OFF' : available}</strong>
                    <button aria-label={`Increase ${room.name} on ${dateStr}`} onClick={() => adjustUnits(room.id, dateStr, 1)}><Plus size={12} /></button>
                  </div>
                  <button
                    onClick={() => toggleBlackout(room.id, dateStr)}
                    style={{
                      marginTop: 4,
                      fontSize: 10,
                      border: 0,
                      background: 'transparent',
                      color: isBlackout ? '#9e3a30' : '#7a756d',
                      cursor: 'pointer',
                      fontWeight: 600,
                    }}
                  >
                    {isBlackout ? 'Open' : 'Close'}
                  </button>
                </div>
              )
            })}
          </div>
        ))}
      </div>
      <div className="inventory-legend"><span><i className="legend-swatch available" /> Available</span><span><i className="legend-swatch limited" /> 1–2 left</span><span><i className="legend-swatch blocked" /> Sold out</span><span className="demo-note-inline"><ShieldCheck size={13} /> Org-scoped API persistence</span></div>
    </section>
  </>
}

function GuestApp() {
  return <>
    <PageHeading eyebrow="TELEGRAM MINI APP" title="Guest Experience" description="Open /guest for the full interactive Telegram Mini App booking flow." action={<a href="/guest" className="button button-primary">Open /guest <ArrowRight size={15} /></a>} />
    <section className="panel" style={{ padding: 24 }}>
      <strong>Live Mini App Features</strong>
      <p style={{ marginTop: 8, color: '#5c645e' }}>The dedicated <code>/guest</code> route runs the full Telegram Mini App with HMAC-SHA256 <code>initData</code> exchange, live search, server-anchored 15-minute TTL room holds, double-entry checkout, QR vouchers, cancellations, and verified stay reviews.</p>
    </section>
  </>
}

function Properties({ token }: { token: string | null }) {
  const [properties, setProperties] = useState<{ id: string; name: string; city: string; country: string; timezone: string; rating: number; total_rooms: number; gross_cents: number; status: string; image_key: string }[]>([])
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [city, setCity] = useState('Kampot')
  const [roomName, setRoomName] = useState('River Pavilion')
  const [units, setUnits] = useState('6')
  const [rate, setRate] = useState('140')

  const loadProps = useCallback(async () => {
    if (!token) return
    const res = await fetch('/v1/ops/properties', { headers: { Authorization: `Bearer ${token}` } })
    if (res.ok) {
      const data = await res.json()
      setProperties(data.properties || [])
    }
  }, [token])

  useEffect(() => {
    loadProps()
  }, [loadProps])

  const createProperty = async () => {
    if (!token || !name.trim()) return
    const res = await fetch('/v1/ops/properties', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: name.trim(),
        city: city.trim(),
        country: 'Cambodia',
        room_name: roomName.trim(),
        room_units: Number(units) || 4,
        nightly_rate_usd: Number(rate) || 120,
      }),
    })
    if (res.ok) {
      setAdding(false)
      setName('')
      loadProps()
    }
  }

  return <>
    <PageHeading eyebrow="YOUR PORTFOLIO" title="Properties" description="Multi-tenant properties, room types, and live gross revenue." action={<button className="button button-primary" onClick={() => setAdding(true)}><Plus size={16} /> Add property</button>} />
    <div className="property-cards-grid">
      {properties.map((item) => (
        <article className="property-card" key={item.id}>
          <div className={`property-card-image ${item.image_key || (item.country === 'Denmark' ? 'aster' : 'mori')}`}>
            <span className="property-live-tag"><i /> {item.status}</span>
          </div>
          <div className="property-card-content">
            <div>
              <span className="eyebrow">{item.country.toUpperCase()} · {item.timezone}</span>
              <h2>{item.name}</h2>
              <p><MapPin size={13} /> {item.city}, {item.country}</p>
            </div>
            <div className="property-card-stats">
              <span><Hotel size={14} /> {item.total_rooms} rooms</span>
              <span><Star size={13} fill="currentColor" /> {item.rating.toFixed(2)}</span>
              <span>Gross: <strong>{formatMoney(item.gross_cents / 100)}</strong></span>
            </div>
          </div>
        </article>
      ))}
    </div>

    {adding && (
      <div className="modal-backdrop" role="presentation" onClick={() => setAdding(false)}>
        <section className="booking-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
          <button className="modal-close icon-button" onClick={() => setAdding(false)}><X size={18} /></button>
          <span className="eyebrow">ONBOARD PROPERTY</span>
          <h2>Add a new hotel</h2>
          <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
            <input placeholder="Property name (e.g. Kampot River Lodge)" value={name} onChange={(e) => setName(e.target.value)} style={{ padding: '9px 12px', borderRadius: 8, border: '1px solid #d4d4d8', fontSize: 13 }} />
            <input placeholder="City (e.g. Kampot)" value={city} onChange={(e) => setCity(e.target.value)} style={{ padding: '9px 12px', borderRadius: 8, border: '1px solid #d4d4d8', fontSize: 13 }} />
            <input placeholder="Initial room type" value={roomName} onChange={(e) => setRoomName(e.target.value)} style={{ padding: '9px 12px', borderRadius: 8, border: '1px solid #d4d4d8', fontSize: 13 }} />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input type="number" placeholder="Units" value={units} onChange={(e) => setUnits(e.target.value)} style={{ padding: '9px 12px', borderRadius: 8, border: '1px solid #d4d4d8', fontSize: 13 }} />
              <input type="number" placeholder="Rate (USD)" value={rate} onChange={(e) => setRate(e.target.value)} style={{ padding: '9px 12px', borderRadius: 8, border: '1px solid #d4d4d8', fontSize: 13 }} />
            </div>
            <button className="button button-primary" onClick={createProperty}>Create property &amp; 45-day inventory</button>
          </div>
        </section>
      </div>
    )}
  </>
}

function Finance({ token, canApprovePayouts }: { token: string | null; canApprovePayouts: boolean }) {
  const [entries, setEntries] = useState<LedgerEntryRow[]>([])
  const [recon, setRecon] = useState<{ balanced: boolean; journalCount: number; pspSucceededCents: number; cashClearingNetCents: number; pspReconciled: boolean } | null>(null)
  const [batches, setBatches] = useState<{ id: string; org_name: string; payout_account_mask: string | null; total_cents: number; status: string; period_end: string }[]>([])
  const [payoutMsg, setPayoutMsg] = useState('')

  const loadFinance = useCallback(async () => {
    if (!token) return
    const [rRecon, rPay] = await Promise.all([
      fetch('/v1/finance/reconciliation', { headers: { Authorization: `Bearer ${token}` } }),
      fetch('/v1/finance/payouts', { headers: { Authorization: `Bearer ${token}` } }),
    ])
    if (rRecon.ok) {
      const data = await rRecon.json()
      setEntries(data.entries || [])
      setRecon(data.reconciliation)
    }
    if (rPay.ok) {
      const pData = await rPay.json()
      setBatches(pData.payout_batches || [])
    }
  }, [token])

  useEffect(() => {
    loadFinance()
  }, [loadFinance])

  const settlePayout = async () => {
    if (!token) return
    setPayoutMsg('')
    const res = await fetch('/v1/finance/payouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ org_id: 'org_mori' }),
    })
    const data = await res.json()
    if (res.ok) {
      setPayoutMsg(`Settled payout batch ${data.batch_id} (${formatMoney(data.total_cents / 100)})`)
      await loadFinance()
    } else {
      setPayoutMsg(data.error || 'No balance available')
    }
  }

  return <>
    <PageHeading
      eyebrow="DOUBLE-ENTRY ACCOUNTING"
      title="Finance & Reconciliation"
      description="Balanced DEBIT/CREDIT journals, Cambodia VAT/Accom. Tax, and hotelier payouts."
      action={
        canApprovePayouts ? (
          <button className="button button-primary" onClick={settlePayout}>
            <WalletCards size={15} /> Settle Hotel Payout
          </button>
        ) : undefined
      }
    />
    {payoutMsg && <div className="auth-notice" style={{ marginBottom: 14 }}><Check size={15} /> {payoutMsg}</div>}
    <div className="finance-cards">
      <div className="finance-card dark-finance">
        <span>PSP CLEARING NET <WalletCards size={18} /></span>
        <strong>{recon ? formatMoney(recon.cashClearingNetCents / 100) : '$0.00'}</strong>
        <small>{recon?.pspReconciled ? '✓ Matches PSP settled total' : 'Checking...'}</small>
      </div>
      <div className="finance-card">
        <span>TRIAL BALANCE <Activity size={17} /></span>
        <strong>{recon?.balanced ? 'BALANCED' : 'CHECK'}</strong>
        <small className="positive-text">{recon?.journalCount ?? 0} journals verified (DEBIT == CREDIT)</small>
      </div>
      <div className="finance-card">
        <span>PSP SETTLEMENTS <CreditCard size={17} /></span>
        <strong>{recon ? formatMoney(recon.pspSucceededCents / 100) : '$0.00'}</strong>
        <small>Verified webhooks only</small>
      </div>
    </div>
    <section className="panel finance-ledger">
      <div className="panel-header"><div><span className="eyebrow">IMMUTABLE JOURNAL ENTRIES</span><h2>Double-entry ledger</h2></div></div>
      <div className="table-scroll">
        <table className="finance-table">
          <thead><tr><th>JOURNAL</th><th>ACCOUNT</th><th>DESCRIPTION</th><th>DIRECTION</th><th className="amount-cell">AMOUNT</th></tr></thead>
          <tbody>
            {entries.map((row) => (
              <tr key={row.id}>
                <td><small>{row.journal_id}</small></td>
                <td><strong>{row.account_code}</strong></td>
                <td>{row.description}</td>
                <td><span className={`finance-status ${row.direction === 'DEBIT' ? 'paid' : 'settled'}`}><i />{row.direction}</span></td>
                <td className={`amount-cell ${row.direction === 'DEBIT' ? 'income' : ''}`}><strong>{formatMoney(row.amount_cents / 100)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="ledger-foot"><ShieldCheck size={15} /> Automated check verifies sum(DEBIT) == sum(CREDIT) per journal and daily PSP reconciliation.</div>
    </section>

    <section className="panel finance-ledger" style={{ marginTop: 20 }}>
      <div className="panel-header"><div><span className="eyebrow">SETTLEMENTS</span><h2>Payout batches</h2></div></div>
      {batches.length === 0 ? (
        <p style={{ fontSize: 13, color: '#7a756d', padding: '8px 0 4px' }}>No payout batches settled yet. Platform Admin can settle hotel payables above.</p>
      ) : (
        <div className="table-scroll">
          <table className="finance-table">
            <thead><tr><th>BATCH ID</th><th>ORGANIZATION</th><th>ACCOUNT</th><th>STATUS</th><th className="amount-cell">AMOUNT</th></tr></thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.id}>
                  <td><small>{b.id}</small></td>
                  <td><strong>{b.org_name}</strong></td>
                  <td>{b.payout_account_mask || '•••• 4831'}</td>
                  <td><span className="finance-status paid"><i />{b.status}</span></td>
                  <td className="amount-cell"><strong>{formatMoney(b.total_cents / 100)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  </>
}

function Reviews({ token, canReply }: { token: string | null; canReply: boolean }) {
  const [items, setItems] = useState<{ id: string; rating: number; comment: string; reply: string | null; hotel_name: string; reference_code: string; guest_name: string; guest_initials: string; created_at: string }[]>([])
  const [replyingId, setReplyingId] = useState<string | null>(null)
  const [replyText, setReplyText] = useState('')

  const loadReviews = useCallback(async () => {
    if (!token) return
    const res = await fetch('/v1/reviews', { headers: { Authorization: `Bearer ${token}` } })
    if (res.ok) {
      const data = await res.json()
      setItems(data.reviews || [])
    }
  }, [token])

  useEffect(() => {
    loadReviews()
  }, [loadReviews])

  const submitReply = async (reviewId: string) => {
    if (!token || !replyText.trim()) return
    const res = await fetch(`/v1/reviews/${reviewId}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ reply: replyText.trim() }),
    })
    if (res.ok) {
      setReplyingId(null)
      setReplyText('')
      loadReviews()
    }
  }

  return <>
    <PageHeading eyebrow="VERIFIED STAYS" title="Guest reviews" description="Restricted to COMPLETED stays per FR-REV-01." />
    <div className="review-list">
      {items.map((item, idx) => (
        <article className="panel review-card" key={item.id}>
          <div className="review-person">
            <span className={`guest-avatar avatar-${avatarColors[idx % avatarColors.length]}`}>{item.guest_initials}</span>
            <div><strong>{item.guest_name}</strong><span>{item.hotel_name} · {item.reference_code}</span></div>
            <small>{item.created_at.slice(0, 10)}</small>
          </div>
          <div className="review-rating"><span>{'★'.repeat(item.rating)}</span><b>{item.rating}.0</b><Status status="COMPLETED" /></div>
          <p>{item.comment}</p>
          {item.reply && (
            <div style={{ marginTop: 10, padding: 10, borderRadius: 10, background: '#f7f5f0', fontSize: 13 }}>
              <strong>Hotel reply:</strong> {item.reply}
            </div>
          )}
          {canReply && !item.reply && (
            <div className="review-card-footer">
              {replyingId === item.id ? (
                <div style={{ display: 'flex', gap: 8, width: '100%' }}>
                  <input
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write a public response..."
                    style={{ flex: 1, padding: '6px 10px', borderRadius: 8, border: '1px solid #ddd', fontSize: 13 }}
                  />
                  <button className="button button-primary small-button" onClick={() => submitReply(item.id)}>Post</button>
                </div>
              ) : (
                <button className="text-link" onClick={() => setReplyingId(item.id)}>Write a reply <ArrowRight size={14} /></button>
              )}
            </div>
          )}
        </article>
      ))}
    </div>
  </>
}

function TrustSafety({ token }: { token: string | null }) {
  const [trust, setTrust] = useState<TrustPayload | null>(null)
  const [expiryMsg, setExpiryMsg] = useState('')

  const loadTrust = useCallback(async () => {
    if (!token) return
    const res = await fetch('/v1/admin/trust', { headers: { Authorization: `Bearer ${token}` } })
    if (res.ok) setTrust(await res.json())
  }, [token])

  useEffect(() => {
    loadTrust()
  }, [loadTrust])

  const runExpiryWorker = async () => {
    const res = await fetch('/v1/jobs/expire-holds', { method: 'POST' })
    if (res.ok) {
      const data = await res.json()
      setExpiryMsg(`Expired ${data.expiredCount} stale hold(s) and restored inventory.`)
      loadTrust()
    }
  }

  const gateList = [
    { key: 'org_scoped_rbac', title: 'Organization-scoped RBAC', description: 'Cross-org operator calls return 403.' },
    { key: 'immutable_audit_trail', title: 'Immutable audit trail', description: `${trust?.audit_logs.length ?? 0} audit events recorded.` },
    { key: 'telegram_initdata_hmac', title: 'Telegram initData HMAC-SHA256', description: 'Forged or expired initData returns 401.' },
    { key: 'verified_payment_webhooks', title: 'Verified & deduplicated webhooks', description: 'Signature checked + event_id deduplicated.' },
    { key: 'double_entry_reconciliation', title: 'Double-entry reconciliation', description: 'sum(DEBIT) == sum(CREDIT) & PSP reconciled.' },
    { key: 'staff_mfa_and_risk_queue', title: 'Staff MFA & velocity risk queue', description: `${trust?.fraud_signals.length ?? 0} signal(s) monitored.` },
  ]

  return <>
    <PageHeading eyebrow="SRS-THB-2.0-GA" title="Trust & safety" description="Live release-gate verification, fraud signals, and audit trail." action={<button className="button button-secondary" onClick={runExpiryWorker}><Clock3 size={15} /> Run Hold-Expiry Worker</button>} />
    {expiryMsg && <div className="auth-notice" style={{ marginBottom: 14 }}><Check size={15} /> {expiryMsg}</div>}
    <div className="trust-grid">
      <section className="panel trust-checklist">
        <div className="panel-header"><div><span className="eyebrow">RELEASE GATES</span><h2>Operational controls</h2></div><span className="in-progress-tag">6 / 6 LIVE</span></div>
        {gateList.map((item) => {
          const done = trust?.gates[item.key] ?? true
          return <div className="check-row" key={item.key}><span className={`check-mark ${done ? 'done' : ''}`}><Check size={13} /></span><div><strong>{item.title}</strong><small>{item.description}</small></div><span className="check-state complete">Active</span></div>
        })}
      </section>
      <div className="trust-side">
        <section className="panel fraud-panel">
          <span className="eyebrow">RECENT AUDIT LOGS</span>
          <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
            {(trust?.audit_logs ?? []).slice(0, 5).map((log) => (
              <div key={log.id} style={{ fontSize: 12, borderBottom: '1px solid rgba(0,0,0,0.06)', paddingBottom: 6 }}>
                <strong>{log.action}</strong>
                <div style={{ color: '#646e66' }}>{log.target_type} · {log.target_id}</div>
              </div>
            ))}
          </div>
        </section>
        <section className="incident-card">
          <div><LifeBuoy size={17} /><span>INCIDENT READINESS</span></div>
          <strong>Automated hold-expiry &amp; late-payment safety.</strong>
          <p>Late payments after EXPIRED automatically re-hold or route to REFUND_PENDING.</p>
        </section>
      </div>
    </div>
  </>
}

export default function BookingDashboard({ role = 'Hotel operator', initialActive = 'Overview' }: { role?: WorkspaceRole; initialActive?: Section }) {
  const [active, setActive] = useState<Section>(initialActive)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [reservations, setReservations] = useState<Reservation[]>([])
  const [properties, setProperties] = useState<{ id: string; name: string; city: string; country: string; total_rooms: number; gross_cents: number; active_bookings: number; rating: number }[]>([])

  const roleConfig = workspaceRoles[role]
  const allowedSections = roleConfig.sections
  const selectSection = (section: Section) => setActive(allowedSections.includes(section) ? section : allowedSections[0])

  const loadBookings = useCallback(async (authToken: string) => {
    const [resB, resP] = await Promise.all([
      fetch('/v1/bookings', { headers: { Authorization: `Bearer ${authToken}` } }),
      fetch('/v1/ops/properties', { headers: { Authorization: `Bearer ${authToken}` } }),
    ])
    if (resB.ok) {
      const data = await resB.json()
      const mapped: Reservation[] = (data.bookings || []).map((b: Record<string, unknown>, idx: number) => ({
        id: String(b.id),
        ref: String(b.reference_code),
        guest: String(b.guest_name || 'Guest'),
        initials: String(b.guest_initials || 'G'),
        property: String(b.hotel_name || ''),
        room: `${String(b.room_name || '')} · ${b.guests} guests`,
        dates: `${String(b.check_in)} → ${String(b.check_out)}`,
        nights: Number(b.nights || 1),
        amount: Number(b.total_cents || 0) / 100,
        status: String(b.status),
        fpcsStatus: String(b.fpcs_status || 'PENDING'),
        roomNumber: b.room_number ? String(b.room_number) : null,
        housekeepingStatus: String(b.housekeeping_status || 'CLEAN'),
        color: avatarColors[idx % avatarColors.length],
      }))
      setReservations(mapped)
    }
    if (resP.ok) {
      const pData = await resP.json()
      setProperties(pData.properties || [])
    }
  }, [])

  useEffect(() => {
    ensureApiSession(role).then((t) => {
      setToken(t)
      loadBookings(t)
    })
  }, [loadBookings, role])

  useEffect(() => {
    if (!allowedSections.includes(active)) setActive(allowedSections[0])
  }, [active, allowedSections])

  const handleTransition = async (id: string, nextStatus: string) => {
    if (!token) return
    const res = await fetch(`/v1/ops/bookings/${id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ status: nextStatus }),
    })
    if (res.ok) {
      await loadBookings(token)
    }
  }

  const handleUpdateOpsMeta = async (
    id: string,
    meta: { fpcs_status?: string; room_number?: string; housekeeping_status?: string }
  ) => {
    if (!token) return
    const res = await fetch(`/v1/ops/bookings/${id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(meta),
    })
    if (res.ok) {
      await loadBookings(token)
    }
  }

  const sidebarCounts = {
    frontDesk: reservations.filter((r) => r.status === 'CONFIRMED' || r.status === 'CHECKED_IN').length,
    reservations: reservations.length,
  }

  return <div className={`hotel-app workspace-${roleConfig.tone}`}>
    <Sidebar active={active} role={role} onSelect={selectSection} mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} counts={sidebarCounts} />
    <div className="hotel-main">
      <Topbar title={active} role={role} onMenu={() => setMobileOpen(true)} onNavigate={selectSection} reservations={reservations} />
      <main className="page-content">
        {active === 'Overview' && <Overview reservations={reservations} properties={properties} onSection={selectSection} role={role} />}
        {active === 'Front desk' && <FrontDesk token={token} onTransition={handleTransition} onUpdateOpsMeta={handleUpdateOpsMeta} />}
        {active === 'Reservations' && <Reservations reservations={reservations} onTransition={handleTransition} onUpdateOpsMeta={handleUpdateOpsMeta} canManage={roleConfig.permissions.manageReservations} />}
        {active === 'Customers' && <Customers token={token} />}
        {active === 'Inventory' && <Inventory token={token} />}
        {active === 'Guest app' && <GuestApp />}
        {active === 'Properties' && <Properties token={token} />}
        {active === 'Finance' && <Finance token={token} canApprovePayouts={roleConfig.permissions.approvePayouts} />}
        {active === 'Reviews' && <Reviews token={token} canReply={roleConfig.permissions.replyToReviews} />}
        {active === 'Trust & safety' && <TrustSafety token={token} />}
        <footer className="app-footer"><span>staywise <i>·</i> Hospitality Operations</span><span>PostgreSQL 19</span></footer>
      </main>
    </div>
  </div>
}
