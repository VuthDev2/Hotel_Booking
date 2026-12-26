import type { LucideIcon } from 'lucide-react'
import { BadgeDollarSign, Hotel, ShieldCheck, UserRound } from 'lucide-react'

export type WorkspaceRole = 'Guest' | 'Hotel operator' | 'Finance & support' | 'Platform admin'

export type WorkspaceSection =
  | 'Overview'
  | 'Front desk'
  | 'Reservations'
  | 'Customers'
  | 'Properties'
  | 'Inventory'
  | 'Guest app'
  | 'Finance'
  | 'Reviews'
  | 'Trust & safety'
  | 'Settings'

export type WorkspaceRoleConfig = {
  name: WorkspaceRole
  path: string
  defaultSection: WorkspaceSection
  sections: WorkspaceSection[]
  description: string
  tone: 'guest' | 'operator' | 'finance' | 'admin'
  icon: LucideIcon
  member: { name: string; initials: string; title: string }
  permissions: {
    manageReservations: boolean
    manageInventory: boolean
    manageProperties: boolean
    exportFinance: boolean
    executeRefunds: boolean
    approvePayouts: boolean
    replyToReviews: boolean
    moderateReviews: boolean
    overrideHolds: boolean
    maskedPiiOnly: boolean
    manageRbacMfa: boolean
  }
}

export const workspaceRoles: Record<WorkspaceRole, WorkspaceRoleConfig> = {
  Guest: {
    name: 'Guest',
    path: '/guest',
    defaultSection: 'Guest app',
    sections: ['Guest app'],
    description: 'Find stays, manage trips and vouchers.',
    tone: 'guest',
    icon: UserRound,
    member: { name: 'Avery Morgan', initials: 'AM', title: 'Guest' },
    permissions: {
      manageReservations: false,
      manageInventory: false,
      manageProperties: false,
      exportFinance: false,
      executeRefunds: false,
      approvePayouts: false,
      replyToReviews: false,
      moderateReviews: false,
      overrideHolds: false,
      maskedPiiOnly: false,
      manageRbacMfa: false,
    },
  },
  'Hotel operator': {
    name: 'Hotel operator',
    path: '/operator',
    defaultSection: 'Front desk',
    sections: ['Front desk', 'Reservations', 'Properties', 'Inventory', 'Reviews', 'Settings'],
    description: 'Run front desk, check-ins, FPCS registration, room availability, and guest folios.',
    tone: 'operator',
    icon: Hotel,
    member: { name: 'Jamie Lee', initials: 'JL', title: 'Front desk & Cashier' },
    permissions: {
      manageReservations: true,
      manageInventory: false,
      manageProperties: false,
      exportFinance: false,
      executeRefunds: false,
      approvePayouts: false,
      replyToReviews: true,
      moderateReviews: false,
      overrideHolds: false,
      maskedPiiOnly: true,
      manageRbacMfa: false,
    },
  },
  'Finance & support': {
    name: 'Finance & support',
    path: '/finance',
    defaultSection: 'Finance',
    sections: ['Overview', 'Reservations', 'Finance', 'Reviews'],
    description: 'Reconcile payments, execute refunds, and resolve disputes.',
    tone: 'finance',
    icon: BadgeDollarSign,
    member: { name: 'Riley Chen', initials: 'RC', title: 'Finance specialist' },
    permissions: {
      manageReservations: false,
      manageInventory: false,
      manageProperties: false,
      exportFinance: true,
      executeRefunds: true,
      approvePayouts: false,
      replyToReviews: false,
      moderateReviews: false,
      overrideHolds: false,
      maskedPiiOnly: true,
      manageRbacMfa: false,
    },
  },
  'Platform admin': {
    name: 'Platform admin',
    path: '/admin',
    defaultSection: 'Overview',
    sections: ['Overview', 'Front desk', 'Reservations', 'Customers', 'Properties', 'Inventory', 'Finance', 'Reviews', 'Trust & safety', 'Settings'],
    description: 'Full access to revenue, rooms, staff, payouts, RBAC, MFA, and audit logs.',
    tone: 'admin',
    icon: ShieldCheck,
    member: { name: 'Alex Morgan', initials: 'AM', title: 'Hotel Owner' },
    permissions: {
      manageReservations: true,
      manageInventory: true,
      manageProperties: true,
      exportFinance: true,
      executeRefunds: true,
      approvePayouts: true,
      replyToReviews: false,
      moderateReviews: true,
      overrideHolds: true,
      maskedPiiOnly: false,
      manageRbacMfa: true,
    },
  },
}

export const workspaceRoleList = Object.values(workspaceRoles)

export function isWorkspaceRole(value: string | null): value is WorkspaceRole {
  return Boolean(value && value in workspaceRoles)
}
