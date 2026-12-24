'use client'

import type { RbacRole } from '@/lib/engine/auth'
import type { WorkspaceRole } from '@/lib/workspace/roles'

export interface TelegramWebApp {
  initData?: string
  initDataUnsafe?: {
    start_param?: string
    user?: { id: number; first_name: string; last_name?: string; username?: string }
  }
  themeParams?: {
    bg_color?: string
    text_color?: string
    hint_color?: string
    button_color?: string
    button_text_color?: string
  }
  ready?: () => void
  expand?: () => void
  BackButton?: {
    show: () => void
    hide: () => void
    onClick: (cb: () => void) => void
    offClick: (cb: () => void) => void
  }
  HapticFeedback?: {
    impactOccurred: (style: 'light' | 'medium' | 'heavy') => void
    notificationOccurred: (type: 'success' | 'warning' | 'error') => void
  }
}

export function getTelegramWebApp(): TelegramWebApp | null {
  if (typeof window === 'undefined') return null
  const tg = (window as unknown as { Telegram?: { WebApp?: TelegramWebApp } }).Telegram?.WebApp
  return tg ?? null
}

/**
 * FR-AUTH-04: Sync Telegram theme tokens and safe-area readiness.
 */
export function initTelegramMiniApp(): {
  isTelegram: boolean
  startParam?: string
  initData?: string
} {
  const tg = getTelegramWebApp()
  if (!tg) return { isTelegram: false }

  try {
    tg.ready?.()
    tg.expand?.()
    if (tg.themeParams?.bg_color) {
      document.documentElement.style.setProperty('--tg-bg-color', tg.themeParams.bg_color)
    }
    if (tg.themeParams?.button_color) {
      document.documentElement.style.setProperty('--tg-button-color', tg.themeParams.button_color)
    }
  } catch {
    // Ignore outside Telegram client
  }

  return {
    isTelegram: Boolean(tg.initData),
    startParam: tg.initDataUnsafe?.start_param,
    initData: tg.initData,
  }
}

export function workspaceRoleToRbac(role: WorkspaceRole): RbacRole {
  switch (role) {
    case 'Guest':
      return 'GUEST'
    case 'Hotel operator':
      return 'HOTEL_OPERATOR'
    case 'Finance & support':
      return 'FINANCE_SUPPORT'
    case 'Platform admin':
      return 'PLATFORM_ADMIN'
  }
}

function isTokenFresh(token: string): boolean {
  try {
    const parts = token.split('.')
    if (parts.length < 2) return false
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const payload = JSON.parse(atob(base64)) as { exp?: number }
    if (!payload.exp) return true
    return payload.exp * 1000 > Date.now() + 30_000
  } catch {
    return false
  }
}

export async function ensureApiSession(role: WorkspaceRole = 'Guest', forceRefresh = false): Promise<string> {
  const existing = window.localStorage.getItem('staywise-api-token')
  const existingRole = window.localStorage.getItem('staywise-api-role')
  const targetRbac = workspaceRoleToRbac(role)

  if (!forceRefresh && existing && existingRole === targetRbac && isTokenFresh(existing)) {
    return existing
  }

  if (forceRefresh) {
    window.localStorage.removeItem('staywise-api-token')
    window.localStorage.removeItem('staywise-api-role')
  }

  const tg = getTelegramWebApp()
  if (tg?.initData && targetRbac === 'GUEST') {
    const res = await fetch('/v1/auth/telegram', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: tg.initData }),
    })
    if (res.ok) {
      const data = (await res.json()) as { token: string }
      window.localStorage.setItem('staywise-api-token', data.token)
      window.localStorage.setItem('staywise-api-role', targetRbac)
      return data.token
    }
  }

  const res = await fetch('/v1/auth/demo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: targetRbac, mfaCode: '246810' }),
  })
  const data = (await res.json()) as { token: string }
  window.localStorage.setItem('staywise-api-token', data.token)
  window.localStorage.setItem('staywise-api-role', targetRbac)
  return data.token
}
