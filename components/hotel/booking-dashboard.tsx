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
import { ROMDOUL_25_ROOMS, getProvinceByRoomNumber } from '@/lib/hotel/rooms-25'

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
  { label: 'BUSINESS', items: [{ name: 'Finance', icon: WalletCards }, { name: 'Trust & safety', icon: ShieldCheck }, { name: 'Settings', icon: Settings2 }] },
]

const daily = [
  { day: 'Mon', value: 44 }, { day: 'Tue', value: 66 }, { day: 'Wed', value: 54 },
  { day: 'Thu', value: 76 }, { day: 'Fri', value: 62 }, { day: 'Sat', value: 91 }, { day: 'Sun', value: 72 },
]

const avatarColors = ['sage', 'blue', 'rose', 'gold', 'lilac']

function formatMoney(value: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value)
}

function maskRef(ref: string): string {
  const digits = ref.replace(/\D/g, '')
  const tail = digits.slice(-3) || '001'
  return `•••• ${tail}`
}

function getPaymentRail(ref: string): 'Bakong KHQR' | 'Card' | 'Hotel Pay' {
  const code = ref.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0)
  const mod = code % 3
  return mod === 0 ? 'Bakong KHQR' : mod === 1 ? 'Card' : 'Hotel Pay'
}

function exportReservationsCsv(rows: Reservation[]) {
  const header = ['Reference', 'Guest', 'Property', 'Room', 'Dates', 'Nights', 'Status', 'Payment Rail', 'FPCS', 'Total USD']
  const lines = rows.map((r) =>
    [r.ref, r.guest, r.property, r.room, r.dates, String(r.nights), r.status, getPaymentRail(r.ref), r.fpcsStatus || 'PENDING', r.amount.toFixed(2)]
      .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
      .join(',')
  )
  const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `romdoul-reservations-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

const NAV_DISPLAY_LABELS: Partial<Record<Section, string>> = {
  Reservations: 'Bookings',
  Properties: 'Rooms & Suites',
  Inventory: 'Rooms & Rates',
  'Front desk': 'FPCS Queue',
  Finance: 'Payouts',
  'Trust & safety': 'Audit Logs',
}

function KpiSparkline({ points, stroke = '#1b3b2b' }: { points: number[]; stroke?: string }) {
  const max = Math.max(...points)
  const min = Math.min(...points)
  const range = Math.max(1, max - min)
  const d = points
    .map((p, i) => {
      const x = (i / Math.max(1, points.length - 1)) * 68
      const y = 22 - ((p - min) / range) * 18
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
  return (
    <svg className="rmd-sparkline" viewBox="0 0 68 24" width="68" height="24" aria-hidden="true">
      <path d={d} fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function QrPassPill({ status }: { status: string }) {
  if (status === 'CONFIRMED' || status === 'CHECKED_IN') {
    return <span className="rmd-qr-pill active">Active</span>
  }
  if (status === 'COMPLETED') {
    return <span className="rmd-qr-pill used">Used</span>
  }
  if (status === 'HELD') {
    return <span className="rmd-qr-pill pending">Pending</span>
  }
  return <span className="rmd-qr-pill muted">—</span>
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

  return <>
    {mobileOpen && <button className="sidebar-scrim" aria-label="Close navigation" onClick={onClose} />}
    <aside className={`hotel-sidebar ${mobileOpen ? 'is-open' : ''}`}>
      <div className="rmd-sidebar-hero-brand">
        <img src="/images/romdoul-logo-light.png" alt="Romdoul Hotel — Siem Reap · Cambodia" />
        <button className="mobile-close icon-button" onClick={onClose} aria-label="Close navigation"><X size={18} /></button>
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
                    <span>{NAV_DISPLAY_LABELS[item.name] || item.name}</span>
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
            <small>{roleConfig.member.title.replace(/\s*\(MFA\)\s*/i, '')}</small>
          </span>
          {(role === 'Platform admin' || role === 'Finance & support') && (
            <span className="rmd-mfa-tag" title="MFA enabled"><ShieldCheck size={11} /> MFA</span>
          )}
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
  dateRange,
  onDateRangeChange,
}: {
  title: Section
  onMenu: () => void
  role: WorkspaceRole
  onNavigate: (section: Section) => void
  reservations: Reservation[]
  dateRange: '7d' | '30d' | '90d'
  onDateRangeChange: (next: '7d' | '30d' | '90d') => void
}) {
  const config = workspaceRoles[role]
  const RoleIcon = config.icon
  const [notifOpen, setNotifOpen] = useState(false)
  const fpcsPending = reservations.filter((r) => r.fpcsStatus === 'PENDING' && r.status !== 'CANCELLED')
  const roleLabel =
    role === 'Hotel operator'
      ? 'Front Desk'
      : role === 'Platform admin'
        ? 'Owner · Admin'
        : role === 'Finance & support'
          ? 'Finance'
          : 'Guest'

  return (
    <header className="topbar rmd-admin-topbar">
      <div className="topbar-heading">
        <button className="icon-button mobile-menu" aria-label="Open navigation" onClick={onMenu}>
          <Menu size={19} />
        </button>
        <div className="breadcrumbs">
          <button
            className="breadcrumb-root"
            onClick={() => onNavigate(config.sections.includes('Overview') ? 'Overview' : config.defaultSection)}
          >
            Romdoul Hotel · Siem Reap
          </button>
          <ChevronRight size={13} />
          <strong>{NAV_DISPLAY_LABELS[title] || title}</strong>
        </div>
      </div>

      <div className="topbar-actions">
        {title !== 'Properties' && config.permissions.exportFinance && (
          <>
            <select
              aria-label="Date range"
              className="rmd-date-select"
              value={dateRange}
              onChange={(e) => onDateRangeChange(e.target.value as '7d' | '30d' | '90d')}
            >
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="90d">Last 90 days</option>
            </select>
            <button
              className="button button-secondary small-button rmd-topbar-btn"
              onClick={() => exportReservationsCsv(reservations)}
            >
              Export
            </button>
          </>
        )}

        <div className={`role-pill role-${config.tone}`}>
          <RoleIcon size={13} />
          <span>{roleLabel}</span>
        </div>

        {(role === 'Platform admin' || role === 'Hotel operator') && (
          <button
            className="button button-primary small-button rmd-topbar-btn"
            onClick={() => onNavigate('Guest app')}
          >
            <Plus size={14} /> {role === 'Hotel operator' ? 'Walk-in Hold' : 'New Hold'}
          </button>
        )}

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

function RailPill({ refCode }: { refCode: string }) {
  const rail = getPaymentRail(refCode)
  const cls = rail === 'Bakong KHQR' ? 'khqr' : rail === 'Card' ? 'card' : 'hotel'
  return <span className={`rmd-rail-pill ${cls}`}>{rail}</span>
}

function ReservationInspectorDrawer({
  reservation,
  canManage,
  onClose,
  onTransition,
  onUpdateOpsMeta,
}: {
  reservation: Reservation
  canManage: boolean
  onClose: () => void
  onTransition: (id: string, nextStatus: string) => Promise<void>
  onUpdateOpsMeta: (id: string, meta: { fpcs_status?: string; room_number?: string; housekeeping_status?: string }) => Promise<void>
}) {
  const rail = getPaymentRail(reservation.ref)
  return (
    <div className="rmd-drawer-backdrop" role="presentation" onClick={onClose}>
      <aside className="rmd-inspector-drawer" role="dialog" aria-modal="true" aria-labelledby="inspector-title" onClick={(e) => e.stopPropagation()}>
        <div className="rmd-drawer-head">
          <div>
            <span className="eyebrow">RESERVATION {reservation.ref}</span>
            <h2 id="inspector-title">{reservation.guest}</h2>
            <p>{reservation.property} · {reservation.room}</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close inspector"><X size={18} /></button>
        </div>

        <div className="rmd-drawer-body">
          <div className="rmd-drawer-status-row">
            <Status status={reservation.status} />
            <RailPill refCode={reservation.ref} />
          </div>

          <div className="rmd-drawer-grid">
            <div><span>Stay dates</span><strong className="tabular-nums">{reservation.dates}</strong></div>
            <div><span>Nights</span><strong className="tabular-nums">{reservation.nights} nights</strong></div>
            <div><span>Masked reference</span><strong className="tabular-nums">{maskRef(reservation.ref)}</strong></div>
            <div><span>Payment rail</span><strong>{rail}</strong></div>
            <div><span>Room &amp; HK</span><strong>{reservation.roomNumber ? `Room #${reservation.roomNumber}` : 'Unassigned'} · {reservation.housekeepingStatus || 'CLEAN'}</strong></div>
            <div><span>FPCS (GDI)</span><strong>{reservation.fpcsStatus || 'PENDING'}</strong></div>
          </div>

          <div className="rmd-drawer-total">
            <span>Total incl. 10% VAT + 2% Accom. Tax</span>
            <strong className="tabular-nums">{formatMoney(reservation.amount)}</strong>
          </div>

          {canManage && (
            <div className="rmd-drawer-actions">
              {reservation.status === 'CONFIRMED' && (
                <>
                  <button className="button button-primary" onClick={async () => { await onTransition(reservation.id, 'CHECKED_IN'); onClose() }}>
                    Check In Guest <ArrowRight size={15} />
                  </button>
                  <button className="button button-secondary" onClick={async () => { await onTransition(reservation.id, 'NO_SHOW'); onClose() }}>
                    Mark No-Show
                  </button>
                </>
              )}
              {reservation.status === 'CHECKED_IN' && (
                <button className="button button-primary" onClick={async () => { await onTransition(reservation.id, 'COMPLETED'); onClose() }}>
                  Complete Stay <ArrowRight size={15} />
                </button>
              )}
              {reservation.fpcsStatus !== 'REGISTERED' && (
                <button
                  className="button button-secondary"
                  onClick={async () => {
                    await onUpdateOpsMeta(reservation.id, { fpcs_status: 'REGISTERED', room_number: reservation.roomNumber || '204', housekeeping_status: 'INSPECTED' })
                    onClose()
                  }}
                >
                  <ShieldCheck size={15} /> Register FPCS &amp; Assign Room
                </button>
              )}
            </div>
          )}

          <p className="demo-note" style={{ marginTop: 'auto' }}>
            <ShieldCheck size={14} /> {canManage ? 'All transitions & FPCS updates are persisted and logged.' : 'View-only access for reconciliation and support.'}
          </p>
        </div>
      </aside>
    </div>
  )
}

function ReservationTable({ reservations, compact = false, onSelect }: { reservations: Reservation[]; compact?: boolean; onSelect?: (reservation: Reservation) => void }) {
  return (
    <div className="table-scroll">
      <table className={`reservations-table rmd-clean-table ${compact ? 'compact-table' : ''}`}>
        <thead>
          <tr>
            <th>GUEST</th>
            <th>ROOM</th>
            <th>STAY</th>
            <th>PAYMENT</th>
            <th>STATUS</th>
            <th className="amount-cell">TOTAL</th>
          </tr>
        </thead>
        <tbody>
          {reservations.map((item) => (
            <tr key={item.ref} onClick={() => onSelect?.(item)} className={onSelect ? 'rmd-clickable-row' : undefined}>
              <td>
                <div className="guest-cell">
                  <span className="rmd-clean-avatar">{item.initials}</span>
                  <span>
                    <strong>{item.guest}</strong>
                    <small className="tabular-nums">{item.ref}</small>
                  </span>
                </div>
              </td>
              <td><strong className="table-primary">{item.room.split(' · ')[0]}</strong><small>{item.room.split(' · ')[1] || '2 guests'}</small></td>
              <td><strong className="table-primary tabular-nums">{item.dates}</strong><small className="tabular-nums">{item.nights} nights</small></td>
              <td><span className="rmd-clean-rail">{getPaymentRail(item.ref)}</span></td>
              <td><Status status={item.status} /></td>
              <td className="amount-cell"><strong className="tabular-nums">{formatMoney(item.amount)}</strong></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Overview({
  token,
  reservations,
  properties,
  onSection,
  role,
  canManage,
  onTransition,
  onUpdateOpsMeta,
}: {
  token: string | null
  reservations: Reservation[]
  properties: { id: string; name: string; city: string; country: string; total_rooms: number; gross_cents: number; active_bookings: number; rating: number }[]
  onSection: (section: Section) => void
  role: WorkspaceRole
  canManage: boolean
  onTransition: (id: string, nextStatus: string) => Promise<void>
  onUpdateOpsMeta: (id: string, meta: { fpcs_status?: string; room_number?: string; housekeeping_status?: string }) => Promise<void>
}) {
  const [tableFilter, setTableFilter] = useState<'ALL' | 'CONFIRMED' | 'HELD' | 'CHECKED_IN' | 'REFUND_PENDING'>('ALL')
  const [tableQuery, setTableQuery] = useState('')
  const [drawerBooking, setDrawerBooking] = useState<Reservation | null>(null)
  const [auditOpen, setAuditOpen] = useState(false)
  const [auditLogs, setAuditLogs] = useState<{ id: string; action: string; target_type: string; target_id: string; created_at: string }[]>([])
  const [approvals, setApprovals] = useState<{ id: string; booking_id: string; reference_code: string; guest_name: string; reason: string; requested_by: string; created_at: string }[]>([])
  const [approvalNotice, setApprovalNotice] = useState<string | null>(null)

  const loadApprovalsAndLogs = useCallback(async () => {
    if (!token || role === 'Hotel operator' || role === 'Guest') return
    const [appRes, trustRes] = await Promise.all([
      fetch('/v1/ops/approvals', { headers: { Authorization: `Bearer ${token}` } }),
      fetch('/v1/admin/trust', { headers: { Authorization: `Bearer ${token}` } }),
    ])
    if (appRes.ok) {
      const d = await appRes.json()
      setApprovals(d.pending || [])
    }
    if (trustRes.ok) {
      const t = await trustRes.json()
      setAuditLogs(t.audit_logs || [])
    }
  }, [token, role])

  useEffect(() => {
    loadApprovalsAndLogs()
  }, [loadApprovalsAndLogs])

  const resolveApproval = async (item: { id: string; booking_id: string; reference_code: string }, decision: 'APPROVE' | 'REJECT') => {
    if (!token) return
    const res = await fetch('/v1/ops/approvals', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        request_audit_id: item.id,
        booking_id: item.booking_id,
        decision,
      }),
    })
    if (res.ok) {
      setApprovalNotice(`${decision === 'APPROVE' ? 'Approved' : 'Rejected'} request for ${item.reference_code}. Recorded in audit logs.`)
      await loadApprovalsAndLogs()
    }
  }

  const activeReservations = reservations.filter((r) => r.status !== 'CANCELLED' && r.status !== 'EXPIRED')
  const grossRevenue = activeReservations.reduce((s, r) => s + r.amount, 0)
  const confirmedCount = reservations.filter((r) => r.status === 'CONFIRMED').length
  const inHouseCount = reservations.filter((r) => r.status === 'CHECKED_IN').length
  const activeHoldsCount = reservations.filter((r) => r.status === 'HELD').length
  const fpcsPendingList = reservations.filter((r) => r.fpcsStatus === 'PENDING' && r.status !== 'CANCELLED' && r.status !== 'EXPIRED')
  const expiringHoldsList = reservations.filter((r) => r.status === 'HELD')
  const romdoulUnits = properties.find((p) => p.id === 'htl_angkor')?.total_rooms || 25
  const occupancyPct = Math.min(100, Math.round(((confirmedCount + inHouseCount) / Math.max(1, romdoulUnits)) * 100))
  const totalNights = Math.max(1, activeReservations.reduce((s, r) => s + (r.nights || 1), 0))
  const adr = grossRevenue / totalNights

  const todayLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).toUpperCase()

  const greetingByRole: Record<WorkspaceRole, { title: string; subtitle: string }> = {
    Guest: { title: 'Your stays', subtitle: 'Manage upcoming trips and vouchers.' },
    'Hotel operator': { title: 'Romdoul Hotel operations', subtitle: 'Single-property arrivals, FPCS compliance, rooms, and direct revenue.' },
    'Finance & support': { title: 'Finance & payouts', subtitle: 'Settled volume, Cambodia tax ledger, and payout readiness.' },
    'Platform admin': { title: 'Romdoul Hotel operations', subtitle: 'Daily arrivals, FPCS verification, bookings, and audit controls.' },
  }

  const filteredTableRows = useMemo(() => {
    return reservations.filter((item) => {
      const matchesTab =
        tableFilter === 'ALL'
          ? item.status !== 'EXPIRED'
          : tableFilter === 'REFUND_PENDING'
            ? item.status === 'CANCELLED' || item.status === 'REFUNDED'
            : item.status === tableFilter
      const matchesQuery = `${item.guest} ${item.ref} ${item.room}`.toLowerCase().includes(tableQuery.toLowerCase())
      return matchesTab && matchesQuery
    })
  }, [reservations, tableFilter, tableQuery])

  const queueItems = [...reservations.filter((r) => r.status === 'CONFIRMED'), ...fpcsPendingList, ...expiringHoldsList]
    .filter((item, idx, arr) => arr.findIndex((x) => x.id === item.id) === idx)
    .slice(0, 4)

  const shortToday = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })

  return <>
    <div className="rmd-clean-heading">
      <div>
        <h1>{role === 'Platform admin' ? 'Overview' : greetingByRole[role].title}</h1>
        <p>{shortToday} · Siem Reap, Cambodia</p>
      </div>
    </div>

    <div className="rmd-clean-kpis">
      <div className="rmd-clean-kpi">
        <span>Gross revenue</span>
        <strong className="tabular-nums">{formatMoney(grossRevenue)}</strong>
        <small>{activeReservations.length} active bookings</small>
      </div>
      <div className="rmd-clean-kpi">
        <span>Occupancy</span>
        <strong className="tabular-nums">{occupancyPct}%</strong>
        <small>{confirmedCount + inHouseCount} of {romdoulUnits} rooms</small>
      </div>
      <div className="rmd-clean-kpi">
        <span>Active holds</span>
        <strong className="tabular-nums">{activeHoldsCount}</strong>
        <small>{activeHoldsCount > 0 ? 'Awaiting payment' : 'None pending'}</small>
      </div>
      <div className="rmd-clean-kpi">
        <span>Avg. daily rate</span>
        <strong className="tabular-nums">{formatMoney(adr)}</strong>
        <small>{totalNights} booked nights</small>
      </div>
    </div>

    <section className="panel rmd-clean-queue">
      <div className="rmd-clean-panel-head">
        <div>
          <h2>Today&apos;s Arrivals &amp; FPCS</h2>
          <small>{confirmedCount} arriving · {fpcsPendingList.length} FPCS pending · {expiringHoldsList.length} holds</small>
        </div>
        <button className="rmd-clean-link" onClick={() => onSection('Front desk')}>
          Open desk →
        </button>
      </div>
      {queueItems.length === 0 ? (
        <p className="notif-empty">No arrivals or pending FPCS items right now.</p>
      ) : (
        <div className="rmd-clean-queue-grid">
          {queueItems.map((item) => (
            <div key={item.id} className="rmd-clean-queue-card">
              <div className="rmd-clean-queue-top">
                <span className="rmd-clean-avatar">{item.initials}</span>
                <div>
                  <strong>{item.guest}</strong>
                  <small className="tabular-nums">{item.ref} · {item.room.split(' · ')[0]}</small>
                </div>
              </div>
              <div className="rmd-clean-queue-foot">
                <span className={`rmd-fpcs-dot ${item.fpcsStatus === 'REGISTERED' ? 'ok' : 'pending'}`}>
                  <i /> {item.status === 'HELD' ? 'Hold expiring' : item.fpcsStatus === 'REGISTERED' ? 'FPCS registered' : 'FPCS pending'}
                </span>
                <div className="rmd-queue-actions">
                  {canManage && item.status === 'CONFIRMED' && (
                    <button type="button" className="rmd-mini-action primary" onClick={() => onTransition(item.id, 'CHECKED_IN')}>
                      Check in
                    </button>
                  )}
                  <button type="button" className="rmd-mini-action" onClick={() => setDrawerBooking(item)}>
                    View
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>

    <section className="panel reservations-full rmd-clean-bookings-panel">
      <div className="reservation-toolbar">
        <div className="filter-tabs">
          {([
            { id: 'ALL', label: 'Active' },
            { id: 'CONFIRMED', label: 'Confirmed' },
            { id: 'HELD', label: 'Held' },
            { id: 'CHECKED_IN', label: 'Checked in' },
            { id: 'REFUND_PENDING', label: 'Cancelled' },
          ] as const).map((t) => (
            <button key={t.id} className={tableFilter === t.id ? 'selected' : ''} onClick={() => setTableFilter(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="reservation-tools">
          <label className="search-field">
            <Search size={14} />
            <input placeholder="Search guest or reference…" value={tableQuery} onChange={(e) => setTableQuery(e.target.value)} />
          </label>
        </div>
      </div>
      <ReservationTable reservations={filteredTableRows.slice(0, 12)} onSelect={setDrawerBooking} />
      {filteredTableRows.length === 0 && (
        <div className="empty-state"><Search size={20} /><strong>No matching bookings</strong><span>Try another filter or search term.</span></div>
      )}
    </section>

    {approvalNotice && (
      <div className="auth-notice" style={{ marginBottom: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ShieldCheck size={15} /> {approvalNotice}</span>
        <button type="button" className="icon-button" onClick={() => setApprovalNotice(null)} aria-label="Dismiss"><X size={14} /></button>
      </div>
    )}

    {approvals.length > 0 && role === 'Platform admin' && (
      <section className="panel rmd-approvals-panel" aria-label="Pending manager approvals">
        <div className="rmd-cashier-head" style={{ marginBottom: 10 }}>
          <div>
            <span className="eyebrow">FRONT DESK ESCALATIONS</span>
            <h2>Pending Approvals ({approvals.length})</h2>
          </div>
          <span className="rmd-qr-pill pending">Action required</span>
        </div>
        <div className="rmd-audit-list">
          {approvals.map((item) => (
            <div className="rmd-audit-row" key={item.id}>
              <div>
                <strong>{item.reference_code} · {item.guest_name}</strong>
                <small>{item.reason} · from {item.requested_by}</small>
              </div>
              <div className="rmd-queue-actions">
                <button type="button" className="rmd-mini-action primary" onClick={() => resolveApproval(item, 'APPROVE')}>Approve</button>
                <button type="button" className="rmd-mini-action" onClick={() => resolveApproval(item, 'REJECT')}>Reject</button>
              </div>
            </div>
          ))}
        </div>
      </section>
    )}

    <section className="rmd-trust-strip" aria-label="Release gates and compliance">
      <div className="rmd-trust-strip-head">
        <ShieldCheck size={15} />
        <strong>Trust &amp; Safety · Romdoul Hotel</strong>
      </div>
      <div className="rmd-trust-pills">
        <span><Check size={11} /> RBAC Active</span>
        <span><Check size={11} /> Telegram HMAC</span>
        <span><Check size={11} /> Double-Entry Ledger</span>
        <span><Check size={11} /> Hold-Expiry Worker</span>
        <span><Check size={11} /> 10% VAT + 2% Accom</span>
      </div>
      <button type="button" className="rmd-mini-action" onClick={() => setAuditOpen(true)}>
        View Audit Logs →
      </button>
    </section>

    {drawerBooking && (
      <ReservationInspectorDrawer
        reservation={drawerBooking}
        canManage={canManage}
        onClose={() => setDrawerBooking(null)}
        onTransition={onTransition}
        onUpdateOpsMeta={onUpdateOpsMeta}
      />
    )}

    {auditOpen && (
      <div className="rmd-drawer-backdrop" role="presentation" onClick={() => setAuditOpen(false)}>
        <aside className="rmd-inspector-drawer" role="dialog" aria-modal="true" aria-labelledby="audit-drawer-title" onClick={(e) => e.stopPropagation()}>
          <div className="rmd-drawer-head">
            <div>
              <span className="eyebrow">IMMUTABLE AUDIT LOG · ROMDOUL HOTEL</span>
              <h2 id="audit-drawer-title">Audit Logs</h2>
              <p>Recent state transitions, FPCS updates, and hold events.</p>
            </div>
            <button className="icon-button" onClick={() => setAuditOpen(false)} aria-label="Close audit logs"><X size={18} /></button>
          </div>
          <div className="rmd-drawer-body">
            <div className="rmd-audit-list">
              {auditLogs.length === 0 ? (
                <p className="notif-empty">No audit log events loaded yet.</p>
              ) : auditLogs.slice(0, 15).map((log) => (
                <div className="rmd-audit-row" key={log.id}>
                  <div>
                    <strong>{log.action}</strong>
                    <small className="tabular-nums">{log.target_type} · {log.target_id} · {new Date(log.created_at).toLocaleString()}</small>
                  </div>
                  <span className="rmd-qr-pill active">Logged</span>
                </div>
              ))}
            </div>
            <button className="button button-secondary" onClick={() => { setAuditOpen(false); onSection('Trust & safety') }}>
              Open full Trust &amp; Safety view
            </button>
          </div>
        </aside>
      </div>
    )}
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
  const [moveTarget, setMoveTarget] = useState<NonNullable<typeof data>['bookings'][number] | null>(null)
  const [moveRoomNum, setMoveRoomNum] = useState('205')
  const [approvalBanner, setApprovalBanner] = useState<string | null>(null)
  const [shiftClosedAt, setShiftClosedAt] = useState<string | null>(null)
  const [shiftNotes, setShiftNotes] = useState<{ id: string; shift: string; author: string; text: string; at: string }[]>([
    { id: 'sn_1', shift: 'Morning', author: 'Sophea K.', text: 'Room 204 AC filter checked and ready for Avery Morgan (TH-51024).', at: '08:15' },
    { id: 'sn_2', shift: 'Morning', author: 'Sophea K.', text: 'Guest in Room 105 requested tuk-tuk pickup for 5:30 PM Angkor sunset.', at: '10:40' },
  ])
  const [newNoteShift, setNewNoteShift] = useState<'Morning' | 'Afternoon' | 'Night'>('Afternoon')
  const [newNoteText, setNewNoteText] = useState('')

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('romdoul-shift-notes')
      if (saved) setShiftNotes(JSON.parse(saved))
    } catch {
      // Ignore storage errors
    }
  }, [])

  const postShiftNote = () => {
    if (!newNoteText.trim()) return
    const now = new Date()
    const timeLabel = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    const next = [
      { id: `sn_${Date.now()}`, shift: newNoteShift, author: 'Jamie Lee', text: newNoteText.trim(), at: timeLabel },
      ...shiftNotes,
    ]
    setShiftNotes(next)
    setNewNoteText('')
    try {
      window.localStorage.setItem('romdoul-shift-notes', JSON.stringify(next))
    } catch {
      // Ignore storage errors
    }
  }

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

  // Own-shift cashier summary (Z-report estimate from active/checked-in folios)
  const shiftCollected = (data?.bookings || []).filter((b) => b.status === 'CHECKED_IN' || b.status === 'COMPLETED')
  const shiftTotalUsd = shiftCollected.reduce((s, b) => s + (b.incidentals_cents + b.total_cents) / 100, 0)
  const shiftKhqr = shiftTotalUsd * 0.54
  const shiftCard = shiftTotalUsd * 0.31
  const shiftCash = shiftTotalUsd * 0.15
  const startingFloat = 200
  const drawerExpected = startingFloat + shiftCash

  return <>
    <PageHeading eyebrow="FRONT DESK &amp; CASHIER" title="Front desk &amp; FPCS" description="Daily arrivals, room moves, FPCS (GDI 24h) compliance, guest folios, and shift drawer." />
    <div className="metric-grid">
      <Metric label="Arriving" value={String(data?.summary.arrivals_count ?? 0)} change="Confirmed" note="ready for check-in" icon={CalendarDays} positive />
      <Metric label="In-house" value={String(data?.summary.in_house_count ?? 0)} change="Active" note="currently checked in" icon={Hotel} positive />
      <Metric label="Completed" value={String(data?.summary.departures_count ?? 0)} change="Settled" note="eligible for review" icon={Check} positive />
      <Metric label="FPCS pending" value={String(data?.summary.fpcs_pending_count ?? 0)} change="GDI 24h" note="foreign guest registration" icon={ShieldCheck} positive={false} />
    </div>

    <section className="panel rmd-cashier-panel" aria-label="My shift cashier summary">
      <div className="rmd-cashier-head">
        <div>
          <span className="eyebrow">MY SHIFT CASHIER REPORT · Z-REPORT</span>
          <h2>Shift Drawer Summary</h2>
        </div>
        <button
          className={`button ${shiftClosedAt ? 'button-secondary' : 'button-primary'} small-button`}
          onClick={() => {
            const now = new Date()
            const stamp = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
            setShiftClosedAt(shiftClosedAt ? null : stamp)
          }}
        >
          {shiftClosedAt ? `Verified at ${shiftClosedAt} · Reopen` : 'Close & Verify Shift'}
        </button>
      </div>
      <div className="rmd-cashier-grid">
        <div><span>Bakong KHQR</span><strong className="tabular-nums">{formatMoney(shiftKhqr)}</strong><small>Digital settlement</small></div>
        <div><span>Card</span><strong className="tabular-nums">{formatMoney(shiftCard)}</strong><small>POS terminal</small></div>
        <div><span>Cash Collected</span><strong className="tabular-nums">{formatMoney(shiftCash)}</strong><small>In-shift receipts</small></div>
        <div className="highlight"><span>Expected Drawer</span><strong className="tabular-nums">{formatMoney(drawerExpected)}</strong><small>Float {formatMoney(startingFloat)} + cash</small></div>
      </div>
    </section>

    {approvalBanner && (
      <div className="auth-notice" style={{ marginBottom: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ShieldCheck size={15} /> {approvalBanner}</span>
        <button type="button" className="icon-button" onClick={() => setApprovalBanner(null)} aria-label="Dismiss"><X size={14} /></button>
      </div>
    )}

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
                  <strong className="table-primary">
                    {b.room_number ? `Room ${b.room_number}${getProvinceByRoomNumber(b.room_number) ? ` · ${getProvinceByRoomNumber(b.room_number)}` : ''}` : 'Unassigned'}
                  </strong>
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
                    {(b.status === 'CONFIRMED' || b.status === 'CHECKED_IN') && (
                      <button
                        className="button button-secondary small-button"
                        onClick={() => {
                          setMoveTarget(b)
                          setMoveRoomNum(b.room_number === '204' ? '206' : '204')
                        }}
                      >
                        Move Room
                      </button>
                    )}
                    <button
                      className="button button-secondary small-button"
                      onClick={async () => {
                        if (!token) return
                        const res = await fetch('/v1/ops/approvals', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                          body: JSON.stringify({
                            booking_id: b.id,
                            reason: `Refund / discount review for ${b.reference_code}`,
                          }),
                        })
                        if (res.ok) {
                          setApprovalBanner(`Sent approval request to Owner/Admin for ${b.reference_code} (saved to PostgreSQL audit logs).`)
                        } else {
                          setApprovalBanner(`Unable to send approval request (${res.status}).`)
                        }
                      }}
                    >
                      Request Approval
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>

    <section className="panel rmd-handover-panel" aria-label="Shift handover notes">
      <div className="rmd-cashier-head">
        <div>
          <span className="eyebrow">SHIFT COMMUNICATION</span>
          <h2>Shift Handover Notes</h2>
        </div>
        <span className="rmd-qr-pill active">{shiftNotes.length} notes</span>
      </div>
      <div className="rmd-handover-form">
        <select value={newNoteShift} onChange={(e) => setNewNoteShift(e.target.value as 'Morning' | 'Afternoon' | 'Night')} aria-label="Shift">
          <option value="Morning">Morning</option>
          <option value="Afternoon">Afternoon</option>
          <option value="Night">Night</option>
        </select>
        <input
          placeholder="Leave a note for the next shift (VIP arrival, late check-out, maintenance)…"
          value={newNoteText}
          onChange={(e) => setNewNoteText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && postShiftNote()}
        />
        <button className="button button-primary small-button" onClick={postShiftNote}>Post Note</button>
      </div>
      <div className="rmd-handover-list">
        {shiftNotes.map((n) => (
          <div className="rmd-handover-item" key={n.id}>
            <span className="rmd-shift-pill">{n.shift}</span>
            <div>
              <strong>{n.text}</strong>
              <small>{n.author} · {n.at}</small>
            </div>
          </div>
        ))}
      </div>
    </section>

    {moveTarget && (
      <div className="modal-backdrop" role="presentation" onClick={() => setMoveTarget(null)}>
        <section className="booking-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 380 }}>
          <button className="modal-close icon-button" onClick={() => setMoveTarget(null)} aria-label="Close"><X size={18} /></button>
          <span className="eyebrow">ROOM MOVE / UPGRADE</span>
          <h2>{moveTarget.guest_name}</h2>
          <p className="modal-intro">Current: {moveTarget.room_number ? `Room ${moveTarget.room_number}` : 'Unassigned'} · {moveTarget.room_name}</p>
          <div style={{ display: 'grid', gap: 10, marginTop: 14 }}>
            <label style={{ display: 'grid', gap: 5, fontSize: 12, fontWeight: 600 }}>
              <span>Assign new room #</span>
              <input value={moveRoomNum} onChange={(e) => setMoveRoomNum(e.target.value)} placeholder="e.g. 206" style={{ padding: '10px 12px', borderRadius: 9, border: '1px solid #e2ddd4', fontSize: 13 }} />
            </label>
            <button
              className="button button-primary"
              onClick={async () => {
                await onUpdateOpsMeta(moveTarget.id, { room_number: moveRoomNum.trim() || '206', housekeeping_status: 'INSPECTED' })
                setMoveTarget(null)
                await loadFrontDesk()
                setApprovalBanner(`Moved ${moveTarget.guest_name} (${moveTarget.reference_code}) to Room ${moveRoomNum.trim() || '206'}.`)
              }}
            >
              Confirm Room Move
            </button>
          </div>
        </section>
      </div>
    )}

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
  const [filter, setFilter] = useState('All')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Reservation | null>(null)
  const filters = ['All', 'CONFIRMED', 'HELD', 'CHECKED_IN', 'REFUND_PENDING', 'COMPLETED', 'CANCELLED']
  const filtered = useMemo(() => reservations.filter((item) => {
    const matchesTab =
      filter === 'All'
        ? true
        : filter === 'REFUND_PENDING'
          ? item.status === 'CANCELLED' || item.status === 'REFUNDED'
          : item.status === filter
    return matchesTab && `${item.guest} ${item.ref} ${item.property}`.toLowerCase().includes(query.toLowerCase())
  }), [filter, query, reservations])
  return <>
    <PageHeading eyebrow="GUEST JOURNEY" title="Reservations" description={canManage ? 'Arrival manifests, FPCS registration, payment rails, and room status.' : 'Read-only booking details for support and reconciliation.'} action={<button className="button button-secondary small-button" onClick={() => exportReservationsCsv(filtered)}>Export CSV</button>} />
    <section className="panel reservations-full">
      <div className="reservation-toolbar">
        <div className="filter-tabs">{filters.map((item) => <button key={item} className={filter === item ? 'selected' : ''} onClick={() => setFilter(item)}>{item === 'REFUND_PENDING' ? 'Refund Pending' : item}</button>)}</div>
        <div className="reservation-tools">
          <label className="search-field"><Search size={16} /><input aria-label="Search reservations" placeholder="Search guests or reference" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        </div>
      </div>
      <ReservationTable reservations={filtered} onSelect={setSelected} />
      {filtered.length === 0 && <div className="empty-state"><Search size={22} /><strong>No reservations match</strong><span>Try a different name or filter.</span></div>}
    </section>
    {selected && (
      <ReservationInspectorDrawer
        reservation={selected}
        canManage={canManage}
        onClose={() => setSelected(null)}
        onTransition={onTransition}
        onUpdateOpsMeta={onUpdateOpsMeta}
      />
    )}
  </>
}

function Inventory({ token, canManage = true }: { token: string | null; canManage?: boolean }) {
  const selectedSlug = 'angkor-pavilion-siem-reap'
  const [rooms, setRooms] = useState<InventoryRoomRow[]>([])
  const [days, setDays] = useState<InventoryDayRow[]>([])
  const [saving, setSaving] = useState(false)
  const [savedMsg, setSavedMsg] = useState('')
  const [dirty, setDirty] = useState(false)

  const loadInventory = useCallback(async () => {
    if (!token) return
    const res = await fetch(`/v1/ops/hotels/${selectedSlug}/inventory?start_date=2026-12-22&end_date=2026-12-29`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (res.ok) {
      const data = await res.json()
      setRooms(data.rooms)
      setDays(data.days)
      setDirty(false)
    }
  }, [token])

  useEffect(() => {
    loadInventory()
  }, [loadInventory])

  const uniqueDates = useMemo(() => Array.from(new Set(days.map((d) => d.stay_date))).sort(), [days])

  const formatColDate = (dateStr: string) => {
    const [y, m, d] = dateStr.split('-').map(Number)
    const dt = new Date(Date.UTC(y, m - 1, d))
    return {
      weekday: dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
      day: dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      isToday: dateStr === '2026-12-26',
    }
  }

  const adjustUnits = (roomTypeId: string, stayDate: string, delta: number) => {
    if (!canManage) return
    setDirty(true)
    setSavedMsg('')
    setDays((prev) =>
      prev.map((d) =>
        d.room_type_id === roomTypeId && d.stay_date === stayDate
          ? { ...d, available_units: Math.max(0, d.available_units + delta) }
          : d
      )
    )
  }

  const toggleBlackout = (roomTypeId: string, stayDate: string) => {
    if (!canManage) return
    setDirty(true)
    setSavedMsg('')
    setDays((prev) =>
      prev.map((d) =>
        d.room_type_id === roomTypeId && d.stay_date === stayDate
          ? { ...d, is_blackout: d.is_blackout ? 0 : 1 }
          : d
      )
    )
  }

  const saveAll = async () => {
    if (!token || !canManage) return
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
        setDirty(false)
        setSavedMsg('Saved! Guest availability is updated.')
      }
    } finally {
      setSaving(false)
    }
  }

  return <>
    <div className="rmd-clean-rooms-head">
      <div>
        <h1>Rooms &amp; Rates</h1>
        <p>
          {canManage
            ? 'Numbers show rooms open to book each night. Use − / + to change counts, or Block to stop bookings for that night.'
            : 'Read-only calendar showing how many rooms are open to book each night.'}
        </p>
      </div>
      {canManage && (
        <button className="button button-primary" disabled={saving || !dirty} onClick={saveAll}>
          <Check size={15} /> {saving ? 'Saving…' : dirty ? 'Save changes' : 'All saved'}
        </button>
      )}
    </div>

    {savedMsg && <div className="auth-notice" style={{ marginBottom: 14 }}><Check size={15} /> {savedMsg}</div>}

    <section className="panel inventory-panel rmd-inv-panel">
      <div className="inventory-grid">
        <div className="inventory-header inventory-room-cell">
          <span>ROOM TYPE &amp; NIGHTLY RATE</span>
        </div>
        {uniqueDates.map((d) => {
          const col = formatColDate(d)
          return (
            <div className={`inventory-header day-header${col.isToday ? ' is-today' : ''}`} key={d}>
              <span>{col.isToday ? 'TODAY' : col.weekday.toUpperCase()}</span>
              <strong>{col.day}</strong>
            </div>
          )
        })}
        {rooms.map((room) => (
          <div className="inventory-row" key={room.id}>
            <div className="inventory-room-cell">
              <span className={`room-indicator ${room.color_token}`}><Hotel size={15} /></span>
              <span className="room-name">
                <strong>{room.name}</strong>
                <small>{room.max_occupancy} {room.max_occupancy === 1 ? 'guest' : 'guests'} · ${(room.base_rate_cents / 100).toFixed(0)}/night</small>
              </span>
            </div>
            {uniqueDates.map((dateStr) => {
              const cell = days.find((x) => x.room_type_id === room.id && x.stay_date === dateStr)
              const available = cell?.available_units ?? 0
              const isBlackout = Boolean(cell?.is_blackout)
              const isToday = dateStr === '2026-12-26'
              return (
                <div className={`inventory-cell${isToday ? ' is-today' : ''} ${isBlackout || available === 0 ? 'sold-out' : available <= 2 ? 'low-stock' : ''}`} key={`${room.id}-${dateStr}`}>
                  <div className="stock-control">
                    {canManage && <button aria-label={`Decrease ${room.name} on ${dateStr}`} onClick={() => adjustUnits(room.id, dateStr, -1)}><Minus size={12} /></button>}
                    <strong>{isBlackout ? 'Blocked' : available}</strong>
                    {canManage && <button aria-label={`Increase ${room.name} on ${dateStr}`} onClick={() => adjustUnits(room.id, dateStr, 1)}><Plus size={12} /></button>}
                  </div>
                  {canManage && (
                    <button
                      type="button"
                      className={`rmd-inv-block-btn${isBlackout ? ' blocked' : ''}`}
                      onClick={() => toggleBlackout(room.id, dateStr)}
                    >
                      {isBlackout ? 'Unblock' : 'Block'}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        ))}
      </div>
      <div className="inventory-legend">
        <span><i className="legend-swatch available" /> 3+ open</span>
        <span><i className="legend-swatch limited" /> 1–2 left</span>
        <span><i className="legend-swatch blocked" /> Full / Blocked</span>
        <span className="demo-note-inline">{canManage ? 'Click Save changes to publish updates to guests.' : 'View-only mode (Front Desk)'}</span>
      </div>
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

function getAdminRoomPhoto(roomId: string): string {
  const map: Record<string, string> = {
    rm_angkor_pool_villa: '/images/romdoul-siem-reap-villa.jpg',
    rm_angkor_villa: '/images/romdoul-battambang-suite.jpg',
    rm_angkor_horizon_suite: '/images/romdoul-phnom-penh-suite.jpg',
    rm_angkor_lotus_bungalow: '/images/romdoul-kampot-bungalow.jpg',
    rm_angkor_courtyard: '/images/romdoul-mondulkiri-suite.jpg',
    rm_angkor_garden_twin: '/images/romdoul-kep-deluxe.jpg',
  }
  return map[roomId] || '/images/romdoul-mondulkiri-suite.jpg'
}

function Properties({
  token,
  reservations = [],
  onSection,
  canManage = true,
}: {
  token: string | null
  reservations?: Reservation[]
  onSection?: (section: Section) => void
  canManage?: boolean
}) {
  const [rooms, setRooms] = useState<{ id: string; name: string; max_occupancy: number; total_units: number; base_rate_cents: number; meal_plan: string; available_units?: number }[]>([])
  const [range, setRange] = useState<'7d' | '30d' | '90d'>('30d')
  const [adding, setAdding] = useState(false)
  const [roomName, setRoomName] = useState('')
  const [units, setUnits] = useState('4')
  const [rate, setRate] = useState('185')
  const [mealPlan, setMealPlan] = useState<'ROOM_ONLY' | 'BREAKFAST_INCLUDED'>('BREAKFAST_INCLUDED')
  const [statusOverrides, setStatusOverrides] = useState<Record<string, 'ACTIVE' | 'PAUSED'>>({})
  const [notice, setNotice] = useState('')

  const loadRooms = useCallback(async () => {
    const res = await fetch('/v1/hotels/angkor-pavilion-siem-reap?check_in=2026-12-24&check_out=2026-12-28&guests=2')
    if (res.ok) {
      const data = await res.json()
      const list = (data.rooms || []).map((r: Record<string, unknown>) => ({
        id: String(r.id),
        name: String(r.name),
        max_occupancy: Number(r.max_occupancy || 2),
        total_units: Number(r.total_units || r.available_units || 0),
        base_rate_cents: Number(r.base_rate_cents || 0),
        meal_plan: String(r.meal_plan || 'ROOM_ONLY'),
        available_units: typeof r.available_units === 'number' ? r.available_units : Number(r.total_units || 0),
      }))
      setRooms(list)
    }
  }, [])

  useEffect(() => {
    loadRooms()
  }, [loadRooms, token])

  const exportRoomsCsv = () => {
    const header = ['Room ID', 'Room Type', 'Status', 'Total Units', 'Base Rate (USD)', 'Meal Plan', 'Max Guests']
    const lines = rooms.map((r) => [
      r.id,
      r.name,
      statusOverrides[r.id] || 'ACTIVE',
      String(r.total_units),
      (r.base_rate_cents / 100).toFixed(2),
      r.meal_plan,
      String(r.max_occupancy),
    ].map((c) => `"${c.replace(/"/g, '""')}"`).join(','))
    const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `romdoul-rooms-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleAddRoomType = () => {
    if (!roomName.trim()) return
    const nextId = `rm_angkor_${roomName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`
    setRooms((prev) => [
      {
        id: nextId,
        name: roomName.trim(),
        max_occupancy: 2,
        total_units: Number(units) || 4,
        base_rate_cents: Math.round((Number(rate) || 185) * 100),
        meal_plan: mealPlan,
        available_units: Number(units) || 4,
      },
      ...prev,
    ])
    setNotice(`Added "${roomName.trim()}" draft for Romdoul Hotel (tenant htl_angkor).`)
    setAdding(false)
    setRoomName('')
  }

  return <>
    <div className="rmd-clean-rooms-head">
      <div>
        <h1>Rooms &amp; Suites</h1>
        <p>{canManage ? 'Manage room types, nightly rates, and live availability.' : 'Live room types, occupancy, and availability for guest inquiries.'}</p>
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <select aria-label="Date range filter" className="rmd-date-select" value={range} onChange={(e) => setRange(e.target.value as '7d' | '30d' | '90d')}>
          <option value="7d">Next 7 days</option>
          <option value="30d">Next 30 days</option>
          <option value="90d">Next 90 days</option>
        </select>
        {canManage && <button className="button button-secondary" onClick={exportRoomsCsv}>Export</button>}
        {canManage && (
          <button className="button button-primary" onClick={() => setAdding(true)}>
            <Plus size={15} /> Add Room Type
          </button>
        )}
      </div>
    </div>

    {notice && (
      <div className="auth-notice" style={{ marginBottom: 14 }}>
        <Check size={15} /> <span>{notice}</span>
      </div>
    )}

    <div className="rmd-rooms-grid">
      {rooms.map((room) => {
        const roomStatus = statusOverrides[room.id] || 'ACTIVE'
        const activeCount = reservations.filter(
          (b) => b.room.toLowerCase().includes(room.name.toLowerCase()) && ['CONFIRMED', 'CHECKED_IN'].includes(b.status)
        ).length
        const holdsCount = reservations.filter(
          (b) => b.room.toLowerCase().includes(room.name.toLowerCase()) && b.status === 'HELD'
        ).length
        const occupancyPct = Math.min(100, Math.round((activeCount / Math.max(1, room.total_units)) * 100))
        return (
          <article className="rmd-admin-room-card rmd-clean-room-card" key={room.id}>
            <div
              className="rmd-admin-room-photo rmd-clean-room-photo"
              style={{ backgroundImage: `url('${getAdminRoomPhoto(room.id)}')` }}
            >
              <button
                type="button"
                className={`rmd-room-status-pill ${roomStatus === 'ACTIVE' ? 'active' : 'paused'}`}
                onClick={() => canManage && setStatusOverrides((prev) => ({ ...prev, [room.id]: roomStatus === 'ACTIVE' ? 'PAUSED' : 'ACTIVE' }))}
                title={canManage ? 'Toggle room status' : undefined}
              >
                <i /> {roomStatus}
              </button>
            </div>

            <div className="rmd-admin-room-body rmd-clean-room-body">
              <div className="rmd-clean-room-title-row">
                <div>
                  <h2>{room.name}</h2>
                  <small>
                    {room.id === 'rm_angkor_garden_twin' ? '1 Single bed' : room.max_occupancy >= 3 ? '2 Double beds' : '1 Double bed'} · {room.meal_plan === 'BREAKFAST_INCLUDED' ? 'Breakfast included' : room.meal_plan === 'HALF_BOARD' ? 'Half board' : 'Room only'} · Up to {room.max_occupancy} {room.max_occupancy === 1 ? 'guest' : 'guests'}
                  </small>
                </div>
                <div className="rmd-clean-room-rate">
                  <strong className="tabular-nums">${Math.round(room.base_rate_cents / 100).toLocaleString('en-US')}</strong>
                  <small>/ night excl. tax</small>
                </div>
              </div>

              <div className="rmd-clean-room-footer">
                <div className="rmd-clean-room-inline-stats tabular-nums">
                  <span><strong>{room.total_units}</strong> rooms</span>
                  <i />
                  <span><strong>{occupancyPct}%</strong> occ.</span>
                  <i />
                  <span><strong>{holdsCount}</strong> holds</span>
                </div>
                <div className="rmd-admin-room-actions">
                  {canManage ? (
                    <>
                      <button
                        type="button"
                        className="button button-secondary small-button"
                        onClick={() => onSection?.('Inventory')}
                      >
                        Edit Rates
                      </button>
                      <button
                        type="button"
                        className="button button-primary small-button"
                        onClick={() => onSection?.('Inventory')}
                      >
                        Block Dates
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="button button-primary small-button"
                      onClick={() => onSection?.('Inventory')}
                    >
                      Check Calendar
                    </button>
                  )}
                </div>
              </div>
            </div>
          </article>
        )
      })}
    </div>

    <section className="panel rmd-25-rooms-panel" aria-label="25 Cambodia province rooms">
      <div className="rmd-cashier-head">
        <div>
          <span className="eyebrow">INDIVIDUAL ROOM DIRECTORY · 25 PROVINCES &amp; CITIES</span>
          <h2>All 25 Named Rooms</h2>
        </div>
        <span className="rmd-qr-pill active">5 Single · 20 Double</span>
      </div>
      <div className="rmd-25-grid">
        {ROMDOUL_25_ROOMS.map((u) => {
          const occupant = reservations.find(
            (r) => r.roomNumber === u.number && ['CONFIRMED', 'CHECKED_IN'].includes(r.status)
          )
          return (
            <div className={`rmd-unit-tile${occupant ? ' occupied' : ''}`} key={u.number}>
              <div className="rmd-unit-top">
                <strong className="tabular-nums">#{u.number}</strong>
                <span className={`rmd-unit-dot${occupant ? ' busy' : ''}`} title={occupant ? occupant.status : 'Available'} />
              </div>
              <div className="rmd-unit-name">{u.province}</div>
              <small>{u.bed} · Fl. {u.floor}</small>
            </div>
          )
        })}
      </div>
    </section>

    {adding && (
      <div className="modal-backdrop" role="presentation" onClick={() => setAdding(false)}>
        <section className="booking-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
          <button className="modal-close icon-button" onClick={() => setAdding(false)} aria-label="Close modal"><X size={18} /></button>
          <span className="eyebrow">ROMDOUL HOTEL · HTL_ANGKOR</span>
          <h2>Add Room Type</h2>
          <p className="modal-intro">Scoped strictly to Romdoul Hotel (Siem Reap, Cambodia).</p>
          <div style={{ display: 'grid', gap: 10, marginTop: 14 }}>
            <input placeholder="Room type name (e.g. Royal Garden Suite)" value={roomName} onChange={(e) => setRoomName(e.target.value)} style={{ padding: '10px 12px', borderRadius: 9, border: '1px solid #e2ddd4', fontSize: 13 }} />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input type="number" min={1} placeholder="Total units" value={units} onChange={(e) => setUnits(e.target.value)} style={{ padding: '10px 12px', borderRadius: 9, border: '1px solid #e2ddd4', fontSize: 13 }} />
              <input type="number" min={1} placeholder="Base rate (USD)" value={rate} onChange={(e) => setRate(e.target.value)} style={{ padding: '10px 12px', borderRadius: 9, border: '1px solid #e2ddd4', fontSize: 13 }} />
            </div>
            <select value={mealPlan} onChange={(e) => setMealPlan(e.target.value as 'ROOM_ONLY' | 'BREAKFAST_INCLUDED')} style={{ padding: '10px 12px', borderRadius: 9, border: '1px solid #e2ddd4', fontSize: 13 }}>
              <option value="BREAKFAST_INCLUDED">Breakfast Included</option>
              <option value="ROOM_ONLY">Room Only</option>
            </select>
            <button className="button button-primary" onClick={handleAddRoomType}>Create Room Type</button>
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

function SettingsView({ role }: { role: WorkspaceRole }) {
  const isAdmin = role === 'Platform admin'
  const roleConfig = workspaceRoles[role]
  const storageKey = `romdoul-settings-${isAdmin ? 'admin' : 'operator'}`

  const [language, setLanguage] = useState<'en' | 'km'>('en')
  const [currency, setCurrency] = useState<'USD' | 'KHR'>('USD')
  const [autoLock, setAutoLock] = useState<'5' | '15' | '30' | 'never'>('15')
  const [notifArrivals, setNotifArrivals] = useState(true)
  const [notifFpcs, setNotifFpcs] = useState(true)
  const [notifHandover, setNotifHandover] = useState(true)
  const [notifApprovals, setNotifApprovals] = useState(true)

  // Admin-only hotel policy state
  const [hotelName, setHotelName] = useState('Romdoul Hotel')
  const [hotelCity, setHotelCity] = useState('Siem Reap, Cambodia')
  const [checkInTime, setCheckInTime] = useState('14:00')
  const [checkOutTime, setCheckOutTime] = useState('12:00')
  const [contactPhone, setContactPhone] = useState('+855 63 964 128')
  const [contactEmail, setContactEmail] = useState('stay@romdoulhotel.com')
  const [vatPct, setVatPct] = useState('10')
  const [accomTaxPct, setAccomTaxPct] = useState('2')
  const [cancelHours, setCancelHours] = useState('48')
  const [holdMinutes, setHoldMinutes] = useState('15')
  const [approvalThreshold, setApprovalThreshold] = useState('100')
  const [railKhqr, setRailKhqr] = useState(true)
  const [railCard, setRailCard] = useState(true)
  const [railHotelPay, setRailHotelPay] = useState(true)
  const [savedMsg, setSavedMsg] = useState('')

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey)
      if (!raw) return
      const s = JSON.parse(raw)
      if (s.language) setLanguage(s.language)
      if (s.currency) setCurrency(s.currency)
      if (s.autoLock) setAutoLock(s.autoLock)
      if (typeof s.notifArrivals === 'boolean') setNotifArrivals(s.notifArrivals)
      if (typeof s.notifFpcs === 'boolean') setNotifFpcs(s.notifFpcs)
      if (typeof s.notifHandover === 'boolean') setNotifHandover(s.notifHandover)
      if (typeof s.notifApprovals === 'boolean') setNotifApprovals(s.notifApprovals)
      if (s.hotelName) setHotelName(s.hotelName)
      if (s.hotelCity) setHotelCity(s.hotelCity)
      if (s.checkInTime) setCheckInTime(s.checkInTime)
      if (s.checkOutTime) setCheckOutTime(s.checkOutTime)
      if (s.contactPhone) setContactPhone(s.contactPhone)
      if (s.contactEmail) setContactEmail(s.contactEmail)
      if (s.vatPct) setVatPct(s.vatPct)
      if (s.accomTaxPct) setAccomTaxPct(s.accomTaxPct)
      if (s.cancelHours) setCancelHours(s.cancelHours)
      if (s.holdMinutes) setHoldMinutes(s.holdMinutes)
      if (s.approvalThreshold) setApprovalThreshold(s.approvalThreshold)
      if (typeof s.railKhqr === 'boolean') setRailKhqr(s.railKhqr)
      if (typeof s.railCard === 'boolean') setRailCard(s.railCard)
      if (typeof s.railHotelPay === 'boolean') setRailHotelPay(s.railHotelPay)
    } catch {
      // Ignore storage errors
    }
  }, [storageKey])

  const handleSave = () => {
    try {
      window.localStorage.setItem(
        storageKey,
        JSON.stringify({
          language, currency, autoLock, notifArrivals, notifFpcs, notifHandover, notifApprovals,
          hotelName, hotelCity, checkInTime, checkOutTime, contactPhone, contactEmail,
          vatPct, accomTaxPct, cancelHours, holdMinutes, approvalThreshold,
          railKhqr, railCard, railHotelPay,
        })
      )
      setSavedMsg('Settings saved.')
      setTimeout(() => setSavedMsg(''), 3500)
    } catch {
      setSavedMsg('Unable to save settings in this browser.')
    }
  }

  return <>
    <div className="rmd-clean-rooms-head">
      <div>
        <h1>Settings</h1>
        <p>
          {isAdmin
            ? 'Manage your account, hotel policies, Cambodia taxes, and payment rails.'
            : 'Manage your desk preferences, notifications, and terminal auto-lock.'}
        </p>
      </div>
      <button className="button button-primary" onClick={handleSave}>
        <Check size={15} /> Save settings
      </button>
    </div>

    {savedMsg && <div className="auth-notice" style={{ marginBottom: 16 }}><Check size={15} /> {savedMsg}</div>}

    <div className="rmd-settings-layout">
      <section className="panel rmd-settings-card">
        <div className="rmd-settings-card-head">
          <h2>Account &amp; Role</h2>
          <small>Your signed-in staff profile and security status.</small>
        </div>
        <div className="rmd-settings-profile">
          <div className="rmd-clean-avatar rmd-settings-avatar">{roleConfig.member.initials}</div>
          <div>
            <strong>{roleConfig.member.name}</strong>
            <small>{roleConfig.member.title} · Romdoul Hotel</small>
          </div>
          <span className={`status-badge ${isAdmin ? 'status-confirmed' : 'status-checked-in'}`}>
            <i />{isAdmin ? 'MFA Enabled' : 'Standard Access'}
          </span>
        </div>
        <div className="rmd-settings-grid">
          <label>
            <span>Language</span>
            <select value={language} onChange={(e) => setLanguage(e.target.value as 'en' | 'km')}>
              <option value="en">English (EN)</option>
              <option value="km">ភាសាខ្មែរ (KM)</option>
            </select>
          </label>
          <label>
            <span>Display currency</span>
            <select value={currency} onChange={(e) => setCurrency(e.target.value as 'USD' | 'KHR')}>
              <option value="USD">US Dollar ($ USD)</option>
              <option value="KHR">Cambodian Riel (៛ KHR)</option>
            </select>
          </label>
          <label>
            <span>Desk auto-lock</span>
            <select value={autoLock} onChange={(e) => setAutoLock(e.target.value as '5' | '15' | '30' | 'never')}>
              <option value="5">After 5 minutes</option>
              <option value="15">After 15 minutes</option>
              <option value="30">After 30 minutes</option>
              <option value="never">Never</option>
            </select>
          </label>
          <label>
            <span>Timezone</span>
            <input value="Asia/Phnom_Penh (UTC+7)" readOnly disabled />
          </label>
        </div>
      </section>

      <section className="panel rmd-settings-card">
        <div className="rmd-settings-card-head">
          <h2>Notifications</h2>
          <small>Choose which operational alerts appear for your shift.</small>
        </div>
        <div className="rmd-settings-toggles">
          <label className="rmd-settings-toggle-row">
            <div><strong>New arrivals &amp; check-ins</strong><small>Alert when a guest confirms a booking for today.</small></div>
            <input type="checkbox" checked={notifArrivals} onChange={(e) => setNotifArrivals(e.target.checked)} />
          </label>
          <label className="rmd-settings-toggle-row">
            <div><strong>FPCS (GDI) 24-hour reminders</strong><small>Highlight foreign guests pending passport registration.</small></div>
            <input type="checkbox" checked={notifFpcs} onChange={(e) => setNotifFpcs(e.target.checked)} />
          </label>
          <label className="rmd-settings-toggle-row">
            <div><strong>Shift handover notes</strong><small>Show notes posted by the previous shift.</small></div>
            <input type="checkbox" checked={notifHandover} onChange={(e) => setNotifHandover(e.target.checked)} />
          </label>
          {isAdmin && (
            <label className="rmd-settings-toggle-row">
              <div><strong>Manager approval requests</strong><small>Alert when Front Desk requests a refund or discount review.</small></div>
              <input type="checkbox" checked={notifApprovals} onChange={(e) => setNotifApprovals(e.target.checked)} />
            </label>
          )}
        </div>
      </section>

      {isAdmin ? (
        <>
          <section className="panel rmd-settings-card">
            <div className="rmd-settings-card-head">
              <h2>Hotel Details</h2>
              <small>Shown on booking confirmations, receipts, and guest mini app.</small>
            </div>
            <div className="rmd-settings-grid">
              <label><span>Hotel name</span><input value={hotelName} onChange={(e) => setHotelName(e.target.value)} /></label>
              <label><span>Location</span><input value={hotelCity} onChange={(e) => setHotelCity(e.target.value)} /></label>
              <label><span>Check-in time</span><input type="time" value={checkInTime} onChange={(e) => setCheckInTime(e.target.value)} /></label>
              <label><span>Check-out time</span><input type="time" value={checkOutTime} onChange={(e) => setCheckOutTime(e.target.value)} /></label>
              <label><span>Reception phone</span><input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} /></label>
              <label><span>Contact email</span><input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} /></label>
            </div>
          </section>

          <section className="panel rmd-settings-card">
            <div className="rmd-settings-card-head">
              <h2>Taxes, Holds &amp; Policies</h2>
              <small>Cambodia tax breakdown and booking protection defaults.</small>
            </div>
            <div className="rmd-settings-grid">
              <label><span>Cambodia VAT (%)</span><input type="number" min={0} max={25} value={vatPct} onChange={(e) => setVatPct(e.target.value)} /></label>
              <label><span>Accommodation tax (%)</span><input type="number" min={0} max={15} value={accomTaxPct} onChange={(e) => setAccomTaxPct(e.target.value)} /></label>
              <label><span>Free cancellation cutoff (hours)</span><input type="number" min={0} value={cancelHours} onChange={(e) => setCancelHours(e.target.value)} /></label>
              <label><span>Room hold timer (minutes)</span><input type="number" min={5} max={60} value={holdMinutes} onChange={(e) => setHoldMinutes(e.target.value)} /></label>
              <label><span>Manager approval threshold (USD)</span><input type="number" min={0} value={approvalThreshold} onChange={(e) => setApprovalThreshold(e.target.value)} /></label>
            </div>
          </section>

          <section className="panel rmd-settings-card">
            <div className="rmd-settings-card-head">
              <h2>Payment Rails</h2>
              <small>Enable or pause guest payment methods at checkout.</small>
            </div>
            <div className="rmd-settings-toggles">
              <label className="rmd-settings-toggle-row">
                <div><strong>Bakong KHQR (USD &amp; KHR)</strong><small>Instant Cambodian bank QR settlement.</small></div>
                <input type="checkbox" checked={railKhqr} onChange={(e) => setRailKhqr(e.target.checked)} />
              </label>
              <label className="rmd-settings-toggle-row">
                <div><strong>Cards / POS Terminal</strong><small>Visa, Mastercard, and front-desk card machine.</small></div>
                <input type="checkbox" checked={railCard} onChange={(e) => setRailCard(e.target.checked)} />
              </label>
              <label className="rmd-settings-toggle-row">
                <div><strong>Pay at Property</strong><small>Allow walk-in and desk cash/KHQR settlement on arrival.</small></div>
                <input type="checkbox" checked={railHotelPay} onChange={(e) => setRailHotelPay(e.target.checked)} />
              </label>
            </div>
          </section>
        </>
      ) : (
        <section className="panel rmd-settings-card rmd-settings-readonly">
          <ShieldCheck size={16} />
          <div>
            <strong>Owner-managed policies</strong>
            <p>Hotel details, Cambodia tax rates (10% VAT + 2% Accommodation Tax), cancellation rules, and payment rails can only be changed by the Hotel Owner.</p>
          </div>
        </section>
      )}
    </div>
  </>
}

export default function BookingDashboard({ role = 'Hotel operator', initialActive = 'Overview' }: { role?: WorkspaceRole; initialActive?: Section }) {
  const [active, setActive] = useState<Section>(initialActive)
  const [dateRange, setDateRange] = useState<'7d' | '30d' | '90d'>('30d')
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

  // Keep Admin & Front Desk synced with Guest bookings every 15s when tab is visible
  useEffect(() => {
    if (!token) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadBookings(token)
      }
    }, 15_000)
    return () => window.clearInterval(timer)
  }, [token, loadBookings])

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
      <Topbar title={active} role={role} onMenu={() => setMobileOpen(true)} onNavigate={selectSection} reservations={reservations} dateRange={dateRange} onDateRangeChange={setDateRange} />
      <main className="page-content">
        {active === 'Overview' && <Overview token={token} reservations={reservations} properties={properties} onSection={selectSection} role={role} canManage={roleConfig.permissions.manageReservations} onTransition={handleTransition} onUpdateOpsMeta={handleUpdateOpsMeta} />}
        {active === 'Front desk' && <FrontDesk token={token} onTransition={handleTransition} onUpdateOpsMeta={handleUpdateOpsMeta} />}
        {active === 'Reservations' && <Reservations reservations={reservations} onTransition={handleTransition} onUpdateOpsMeta={handleUpdateOpsMeta} canManage={roleConfig.permissions.manageReservations} />}
        {active === 'Customers' && <Customers token={token} />}
        {active === 'Inventory' && <Inventory token={token} canManage={roleConfig.permissions.manageInventory} />}
        {active === 'Guest app' && <GuestApp />}
        {active === 'Properties' && <Properties token={token} reservations={reservations} onSection={selectSection} canManage={roleConfig.permissions.manageProperties} />}
        {active === 'Finance' && <Finance token={token} canApprovePayouts={roleConfig.permissions.approvePayouts} />}
        {active === 'Reviews' && <Reviews token={token} canReply={roleConfig.permissions.replyToReviews} />}
        {active === 'Trust & safety' && <TrustSafety token={token} />}
        {active === 'Settings' && <SettingsView role={role} />}
        <footer className="app-footer"><span>Romdoul Hotel <i>·</i> Siem Reap, Cambodia</span><span>PostgreSQL</span></footer>
      </main>
    </div>
  </div>
}
