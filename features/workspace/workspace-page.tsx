import BookingDashboard from '@/components/hotel/booking-dashboard'
import { workspaceRoles, type WorkspaceRole } from '@/lib/workspace/roles'

export default function WorkspacePage({ role }: { role: WorkspaceRole }) {
  const workspace = workspaceRoles[role]
  return <BookingDashboard role={workspace.name} initialActive={workspace.defaultSection} />
}
