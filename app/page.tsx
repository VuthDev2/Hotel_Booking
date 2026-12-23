'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import AuthPortal from '@/components/hotel/auth-portal'
import { workspaceRoles, type WorkspaceRole } from '@/lib/workspace/roles'
import type { RbacRole } from '@/lib/engine/auth'

function mapRbacToWorkspace(rbac: RbacRole): WorkspaceRole {
  switch (rbac) {
    case 'GUEST':
      return 'Guest'
    case 'HOTEL_OPERATOR':
      return 'Hotel operator'
    case 'FINANCE_SUPPORT':
      return 'Finance & support'
    case 'PLATFORM_ADMIN':
      return 'Platform admin'
  }
}

export default function HomePage() {
  const [authenticated, setAuthenticated] = useState(false)
  const [ready, setReady] = useState(false)
  const [role, setRole] = useState<WorkspaceRole>('Hotel operator')
  const router = useRouter()

  useEffect(() => {
    const token = window.localStorage.getItem('staywise-api-token')
    fetch('/v1/auth/me', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.user?.role) {
          const wsRole = mapRbacToWorkspace(data.user.role)
          setRole(wsRole)
          setAuthenticated(true)
        }
      })
      .finally(() => setReady(true))
  }, [])

  useEffect(() => {
    if (ready && authenticated) {
      router.replace(workspaceRoles[role].path)
    }
  }, [authenticated, ready, role, router])

  if (!ready || authenticated) return null
  return <AuthPortal onAuthenticated={(selectedRole) => { setRole(selectedRole); setAuthenticated(true) }} />
}
