'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import AuthPortal from '@/components/hotel/auth-portal'
import { isWorkspaceRole, workspaceRoles, type WorkspaceRole } from '@/lib/workspace/roles'

export default function HomePage() {
  const [authenticated, setAuthenticated] = useState(false)
  const [ready, setReady] = useState(false)
  const [role, setRole] = useState<WorkspaceRole>('Hotel operator')
  const router = useRouter()

  useEffect(() => {
    setAuthenticated(window.localStorage.getItem('staywise-demo-session') === 'active')
    const savedRole = window.localStorage.getItem('staywise-demo-role')
    if (isWorkspaceRole(savedRole)) setRole(savedRole)
    setReady(true)
  }, [])

  useEffect(() => { if (ready && authenticated) router.replace(workspaceRoles[role].path) }, [authenticated, ready, role, router])

  if (!ready || authenticated) return null
  return <AuthPortal onAuthenticated={(selectedRole) => { setRole(selectedRole); setAuthenticated(true) }} />
}
