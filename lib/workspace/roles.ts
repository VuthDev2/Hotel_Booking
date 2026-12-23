import type { LucideIcon } from 'lucide-react'
import { BadgeDollarSign, Hotel, ShieldCheck, UserRound } from 'lucide-react'

export type WorkspaceRole = 'Guest' | 'Hotel operator' | 'Finance & support' | 'Platform admin'

export type WorkspaceSection =
  | 'Overview'
  | 'Reservations'
  | 'Properties'
  | 'Inventory'
  | 'Guest app'
  | 'Finance'
  | 'Reviews'
  | 'Trust & safety'

export type WorkspaceRoleConfig = {
  name: WorkspaceRole
  path: string
  defaultSection: WorkspaceSection
  sections: WorkspaceSection[]
  description: string
  tone: 'guest' | 'operator' | 'finance' | 'admin'
  icon: LucideIcon
}

export const workspaceRoles: Record<WorkspaceRole, WorkspaceRoleConfig> = {
  Guest: { name: 'Guest', path: '/guest', defaultSection: 'Guest app', sections: ['Guest app'], description: 'Find stays, manage trips and vouchers.', tone: 'guest', icon: UserRound },
  'Hotel operator': { name: 'Hotel operator', path: '/operator', defaultSection: 'Overview', sections: ['Overview', 'Reservations', 'Properties', 'Inventory', 'Reviews'], description: 'Run arrivals, rooms and daily operations.', tone: 'operator', icon: Hotel },
  'Finance & support': { name: 'Finance & support', path: '/finance', defaultSection: 'Finance', sections: ['Overview', 'Reservations', 'Finance', 'Reviews'], description: 'Reconcile payments, payouts and refunds.', tone: 'finance', icon: BadgeDollarSign },
  'Platform admin': { name: 'Platform admin', path: '/admin', defaultSection: 'Trust & safety', sections: ['Overview', 'Properties', 'Finance', 'Trust & safety'], description: 'Oversee access, safety and organization setup.', tone: 'admin', icon: ShieldCheck },
}

export const workspaceRoleList = Object.values(workspaceRoles)

export function isWorkspaceRole(value: string | null): value is WorkspaceRole {
  return Boolean(value && value in workspaceRoles)
}
