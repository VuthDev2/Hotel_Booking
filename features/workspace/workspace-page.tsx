import BookingDashboard from '@/components/hotel/booking-dashboard'
import GuestBookingApp from '@/features/guest/guest-booking-app'
import { workspaceRoles, type WorkspaceRole } from '@/lib/workspace/roles'

export default function WorkspacePage({ role }: { role: WorkspaceRole }) {
  const workspace = workspaceRoles[role]
  if (role === 'Guest') return <GuestBookingApp />
  return <BookingDashboard role={workspace.name} initialActive={workspace.defaultSection} />
}
