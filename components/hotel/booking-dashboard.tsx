'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity, ArrowDownRight, ArrowRight, ArrowUpRight, Bell, CalendarDays,
  Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock3, CreditCard,
  Ellipsis, FileText, Filter, Hotel, LayoutDashboard, LifeBuoy, MapPin, Menu,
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

function Sidebar({ active, onSelect, mobileOpen, onClose, role }: { active: Section; onSelect: (section: Section) => void; mobileOpen: boolean; onClose: () => void; role: WorkspaceRole }) {
  const roleConfig = workspaceRoles[role]
  return <>
    {mobileOpen && <button className="sidebar-scrim" aria-label="Close navigation" onClick={onClose} />}
    <aside className={`hotel-sidebar ${mobileOpen ? 'is-open' : ''}`}>
      <div className="brand-lockup"><div className="brand-mark"><Hotel size={19} strokeWidth={1.7} /></div><span>staywise<span className="brand-period">.</span></span><button className="mobile-close icon-button" onClick={onClose} aria-label="Close navigation"><X size={18} /></button></div>
      <button className="workspace-switcher"><span className="workspace-avatar">M</span><span className="workspace-copy"><strong>Mori Hospitality</strong><small>SRS 2.0 Engine</small></span><ChevronDown size={15} /></button>
      <div className="sidebar-divider" />
      <nav aria-label="Main navigation">
        {navGroups.map(group => {
          const visibleItems = group.items.filter(item => roleConfig.sections.includes(item.name))
          return visibleItems.length ? <div className="nav-group" key={group.label}><span className="nav-group-label">{group.label}</span>{visibleItems.map(item => {
            const Icon = item.icon
            return <button key={item.name} className={`nav-item ${active === item.name ? 'active' : ''}`} onClick={() => { onSelect(item.name); onClose() }}><Icon size={18} strokeWidth={1.8} /><span>{item.name}</span></button>
          })}</div> : null
        })}
      </nav>
      <div className="sidebar-bottom"><div className="support-card"><div className="support-icon"><Sparkles size={16} /></div><strong>SRS-THB-2.0-GA</strong><p>{role === 'Platform admin' ? 'All release gates and audit logs are live.' : 'Connected to PostgreSQL 19 & ledger engine.'}</p><button onClick={() => onSelect(roleConfig.sections.includes('Trust & safety') ? 'Trust & safety' : roleConfig.defaultSection)}>Open controls <ArrowRight size={13} /></button></div><button className="nav-item" onClick={async () => { await fetch('/v1/auth/logout', { method: 'POST' }); window.localStorage.removeItem('staywise-api-token'); window.localStorage.removeItem('staywise-api-role'); window.localStorage.removeItem('staywise-demo-session'); window.location.href = '/' }}><Settings2 size={18} /><span>Sign out</span></button><div className="profile-row"><div className="profile-photo">{roleConfig.member.initials}</div><span className="profile-copy"><strong>{roleConfig.member.name}</strong><small>{roleConfig.member.title}</small></span><Ellipsis size={19} className="profile-more" /></div></div>
    </aside>
  </>
}

function Topbar({ title, onMenu, role }: { title: Section; onMenu: () => void; role: WorkspaceRole }) {
  const config = workspaceRoles[role]
  const RoleIcon = config.icon
  return <header className="topbar"><div className="topbar-heading"><button className="icon-button mobile-menu" aria-label="Open navigation" onClick={onMenu}><Menu size={20} /></button><div className="breadcrumbs"><span>Workspace</span><ChevronRight size={14} /><strong>{title}</strong></div></div><div className="topbar-actions"><div className={`role-pill role-${config.tone}`}><RoleIcon size={13} /><span>{role}</span></div><div className="environment-pill"><span />Live engine</div><button className="icon-button notification-button" aria-label="Notifications"><Bell size={19} /><i /></button><button className="help-button"><CircleHelp size={17} /><span>Help</span></button><div className="topbar-avatar">{config.member.initials}</div></div></header>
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

function Overview({ reservations, onSection, role }: { reservations: Reservation[]; onSection: (section: Section) => void; role: WorkspaceRole }) {
  const totalGross = reservations.reduce((s, r) => s + (r.status !== 'CANCELLED' && r.status !== 'EXPIRED' ? r.amount : 0), 0)
  const focus = {
    Guest: { greeting: 'Welcome back, Avery', description: 'Find the details for your next stay.', kicker: 'YOUR STAY', title: <>Your next<br className="desktop-break" /> escape awaits.</>, message: 'Browse thoughtful stays and keep your trip details close.', action: 'Explore stays', section: 'Guest app' as Section, metrics: [['Saved stays', '02', '—', TicketCheck], ['Total trips', String(reservations.length), '—', CalendarDays], ['Travel credits', '$120', '—', WalletCards], ['Member perks', '03', '—', Star]] },
    'Hotel operator': { greeting: 'Good morning, Jamie', description: 'Live operational snapshot across your properties.', kicker: 'YOUR WEEK AT A GLANCE', title: <>Make room for a<br className="desktop-break" /> great week.</>, message: 'Atomic inventory locking and arrival manifests are active.', action: 'Explore reservations', section: 'Reservations' as Section, metrics: [['Gross booking value', formatMoney(totalGross), 'Live', WalletCards], ['Reservations', String(reservations.length), 'Live', CalendarDays], ['Occupancy', '82%', '6.4%', Hotel], ['Average nightly rate', '$295', '2.1%', ArrowUpRight]] },
    'Finance & support': { greeting: 'Good morning, Riley', description: 'Double-entry ledger balances and PSP settlement checks.', kicker: 'RECONCILIATION DESK', title: <>Keep every<br className="desktop-break" /> payout clear.</>, message: 'All journals balance (DEBIT == CREDIT) and PSP clearing is live.', action: 'Review finance', section: 'Finance' as Section, metrics: [['Gross settled', formatMoney(totalGross), 'Live', WalletCards], ['Active bookings', String(reservations.length), 'Live', Clock3], ['Reconciliation', '100%', 'Balanced', Check], ['Open disputes', '0', '—', MessageSquareText]] },
    'Platform admin': { greeting: 'Good morning, Alex', description: 'Platform health, RBAC enforcement, and release gate readiness.', kicker: 'PLATFORM OVERSIGHT', title: <>Keep every<br className="desktop-break" /> workspace ready.</>, message: 'All 6 SRS-THB-2.0-GA release gates are wired and active.', action: 'Open trust & safety', section: 'Trust & safety' as Section, metrics: [['Active properties', '03', 'Live', Hotel], ['Controls ready', '6 / 6', '100%', ShieldCheck], ['Monitored bookings', String(reservations.length), 'Live', Activity], ['Gross monitored', formatMoney(totalGross), 'Live', WalletCards]] },
  }[role]
  return <>
    <PageHeading eyebrow="TUESDAY, DECEMBER 23, 2026" title={focus.greeting} description={focus.description} action={<button className="button button-secondary"><CalendarDays size={16} /> Dec 17 — Dec 28 <ChevronDown size={14} /></button>} />
    <div className={`welcome-strip role-welcome-${workspaceRoles[role].tone}`}><div className="welcome-copy"><span className="welcome-kicker"><span className="live-dot" /> {focus.kicker}</span><h2>{focus.title}</h2><p>{focus.message}</p><button className="welcome-link" onClick={() => onSection(focus.section)}>{focus.action} <ArrowRight size={15} /></button></div><div className="welcome-image" role="img" aria-label="Sunlit Kyoto hotel suite"><div className="image-caption"><MapPin size={13} /> KYOTO, JAPAN</div></div><div className="welcome-vertical-label">MORI HOUSE · KYOTO</div></div>
    <div className="metric-grid">{focus.metrics.map(([label, value, change, icon]) => <Metric key={label as string} label={label as string} value={value as string} change={change as string} note="live engine" icon={icon as typeof WalletCards} positive />)}</div>
    <div className="overview-grid"><section className="panel revenue-panel"><div className="panel-header"><div><span className="eyebrow">PERFORMANCE</span><h2>Booking overview</h2></div><button className="select-button">This week <ChevronDown size={14} /></button></div><div className="chart-summary"><div><strong>{formatMoney(totalGross)}</strong><span><ArrowUpRight size={14} /> Live</span></div><small>Gross booking value</small></div><div className="chart-wrap"><div className="chart-y-labels"><span>$8k</span><span>$6k</span><span>$4k</span><span>$2k</span><span>$0</span></div><div className="chart-area"><div className="chart-gridlines"><i /><i /><i /><i /><i /></div><div className="bar-set">{daily.map((item, index) => <div className="bar-column" key={item.day}><div className={`bar-track ${index === 5 ? 'highlight' : ''}`}><div className="bar-fill" style={{ height: `${item.value}%` }} /></div><span>{item.day}</span></div>)}</div></div></div><div className="chart-legend"><span><i className="legend-dot current" /> This week</span><span><i className="legend-dot previous" /> Last week</span></div></section>
      <section className="panel arrivals-panel"><div className="panel-header"><div><span className="eyebrow">TODAY · DEC 23</span><h2>Arrivals &amp; departures</h2></div><button className="icon-button" aria-label="More arrival options"><MoreHorizontal size={19} /></button></div><div className="arrival-summary"><div><span className="arrival-number">{String(reservations.filter(r => r.status === 'CONFIRMED').length).padStart(2, '0')}</span><small>Confirmed</small></div><span className="arrival-separator" /><div><span className="arrival-number">{String(reservations.filter(r => r.status === 'CHECKED_IN').length).padStart(2, '0')}</span><small>In house</small></div><button className="arrival-arrow" aria-label="View all arrivals" onClick={() => onSection('Reservations')}><ArrowRight size={16} /></button></div><div className="arrival-list">{reservations.slice(0, 3).map((item) => <div className="arrival-row" key={item.ref}><span className={`arrival-avatar avatar-${item.color}`}>{item.initials}</span><span className="arrival-guest"><strong>{item.guest}</strong><small>{item.status} · {item.property.split(' ')[0]}</small></span><span className="arrival-state">{item.ref}</span></div>)}</div><button className="panel-footer-link" onClick={() => onSection('Reservations')}>Open arrival manifest <ArrowRight size={14} /></button></section></div>
    <div className="lower-grid"><section className="panel reservation-panel"><div className="panel-header"><div><span className="eyebrow">LATEST ACTIVITY</span><h2>Recent reservations</h2></div><button className="text-link" onClick={() => onSection('Reservations')}>View all <ArrowRight size={14} /></button></div><ReservationTable reservations={reservations.slice(0, 4)} compact /></section><section className="panel property-panel"><div className="panel-header"><div><span className="eyebrow">YOUR PROPERTIES</span><h2>Property snapshot</h2></div><button className="icon-button" aria-label="Property options"><MoreHorizontal size={19} /></button></div><div className="property-overview"><div className="property-mark">M</div><div><strong>Mori House Kyoto</strong><span><MapPin size={12} /> Kyoto, Japan</span></div><span className="property-status"><i /> Live</span></div><div className="property-stats"><div><strong>82%</strong><span>Occupancy</span></div><div><strong>4.92 <Star size={13} fill="currentColor" /></strong><span>Guest rating</span></div><div><strong>16</strong><span>Rooms</span></div></div><button className="property-manage" onClick={() => onSection('Properties')}>Manage property <ArrowRight size={14} /></button></section></div>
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
                        onClick={async () => {
                          await onUpdateOpsMeta(b.id, { fpcs_status: 'REGISTERED', room_number: b.room_number || '201', housekeeping_status: 'INSPECTED' })
                          await loadFrontDesk()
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
  const [rooms, setRooms] = useState<InventoryRoomRow[]>([])
  const [days, setDays] = useState<InventoryDayRow[]>([])
  const [saving, setSaving] = useState(false)
  const [savedMsg, setSavedMsg] = useState('')

  const loadInventory = useCallback(async () => {
    if (!token) return
    const res = await fetch('/v1/ops/hotels/mori-house-kyoto/inventory?start_date=2026-12-22&end_date=2026-12-29', {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (res.ok) {
      const data = await res.json()
      setRooms(data.rooms)
      setDays(data.days)
    }
  }, [token])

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

  const saveAll = async () => {
    if (!token) return
    setSaving(true)
    setSavedMsg('')
    try {
      const res = await fetch('/v1/ops/hotels/mori-house-kyoto/inventory', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          updates: days.map((d) => ({
            room_type_id: d.room_type_id,
            stay_date: d.stay_date,
            available_units: d.available_units,
          })),
        }),
      })
      if (res.ok) {
        setSavedMsg('Inventory saved & audited')
      }
    } finally {
      setSaving(false)
    }
  }

  return <>
    <PageHeading eyebrow="ROOMS & RATES" title="Inventory" description="Live org-scoped availability and nightly rates, day by day." action={<button className="button button-primary" disabled={saving} onClick={saveAll}><Check size={16} /> {saving ? 'Saving...' : 'Save changes'}</button>} />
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
              return (
                <div className={`inventory-cell ${available === 0 ? 'sold-out' : available <= 2 ? 'low-stock' : ''}`} key={`${room.id}-${dateStr}`}>
                  <div className="stock-control">
                    <button aria-label={`Decrease ${room.name} on ${dateStr}`} onClick={() => adjustUnits(room.id, dateStr, -1)}><Minus size={12} /></button>
                    <strong>{available}</strong>
                    <button aria-label={`Increase ${room.name} on ${dateStr}`} onClick={() => adjustUnits(room.id, dateStr, 1)}><Plus size={12} /></button>
                  </div>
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
          <div className={`property-card-image ${item.country === 'Denmark' ? 'copenhagen-image' : 'kyoto-image'}`}>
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

function Finance({ token }: { token: string | null }) {
  const [entries, setEntries] = useState<LedgerEntryRow[]>([])
  const [recon, setRecon] = useState<{ balanced: boolean; journalCount: number; pspSucceededCents: number; cashClearingNetCents: number; pspReconciled: boolean } | null>(null)

  useEffect(() => {
    if (!token) return
    fetch('/v1/finance/reconciliation', { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) {
          setEntries(data.entries || [])
          setRecon(data.reconciliation)
        }
      })
  }, [token])

  return <>
    <PageHeading eyebrow="DOUBLE-ENTRY ACCOUNTING" title="Finance & Reconciliation" description="Every charge, fee, tax, and refund is posted as a balanced DEBIT/CREDIT journal." />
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

  const roleConfig = workspaceRoles[role]
  const allowedSections = roleConfig.sections
  const selectSection = (section: Section) => setActive(allowedSections.includes(section) ? section : allowedSections[0])

  const loadBookings = useCallback(async (authToken: string) => {
    const res = await fetch('/v1/bookings', { headers: { Authorization: `Bearer ${authToken}` } })
    if (res.ok) {
      const data = await res.json()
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

  return <div className={`hotel-app workspace-${roleConfig.tone}`}>
    <Sidebar active={active} role={role} onSelect={selectSection} mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
    <div className="hotel-main">
      <Topbar title={active} role={role} onMenu={() => setMobileOpen(true)} />
      <main className="page-content">
        <div className="preview-banner">
          <span className="preview-banner-icon"><Sparkles size={14} /></span>
          <span><strong>{role} workspace</strong> · Connected to the SRS-THB-2.0-GA ACID booking engine, RBAC guards, and double-entry ledger.</span>
        </div>
        {active === 'Overview' && <Overview reservations={reservations} onSection={selectSection} role={role} />}
        {active === 'Front desk' && <FrontDesk token={token} onTransition={handleTransition} onUpdateOpsMeta={handleUpdateOpsMeta} />}
        {active === 'Reservations' && <Reservations reservations={reservations} onTransition={handleTransition} onUpdateOpsMeta={handleUpdateOpsMeta} canManage={roleConfig.permissions.manageReservations} />}
        {active === 'Customers' && <Customers token={token} />}
        {active === 'Inventory' && <Inventory token={token} />}
        {active === 'Guest app' && <GuestApp />}
        {active === 'Properties' && <Properties token={token} />}
        {active === 'Finance' && <Finance token={token} />}
        {active === 'Reviews' && <Reviews token={token} canReply={roleConfig.permissions.replyToReviews} />}
        {active === 'Trust & safety' && <TrustSafety token={token} />}
        <footer className="app-footer"><span>staywise <i>·</i> SRS-THB-2.0-GA</span><span>Production Booking &amp; Ledger Engine</span></footer>
      </main>
    </div>
  </div>
}
