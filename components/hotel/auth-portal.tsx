'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, Eye, EyeOff, Headset, Hotel, LockKeyhole, Mail, MessageCircle, ShieldCheck, UserRound, X } from 'lucide-react'
import { workspaceRoleList, type WorkspaceRole } from '@/lib/workspace/roles'
import { getTelegramWebApp } from '@/lib/telegram/webapp'
import type { RbacRole } from '@/lib/engine/auth'

export type AuthMode = 'sign-in' | 'sign-up' | 'forgot-password'
export type { WorkspaceRole } from '@/lib/workspace/roles'

function rbacToWorkspaceRole(rbac: RbacRole): WorkspaceRole {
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

function workspaceToRbacRole(role: WorkspaceRole): RbacRole {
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

export default function AuthPortal({ onAuthenticated }: { onAuthenticated: (role: WorkspaceRole) => void }) {
  const [mode, setMode] = useState<AuthMode>('sign-in')
  const [showPassword, setShowPassword] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [role, setRole] = useState<WorkspaceRole>('Hotel operator')

  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [mfaRequired, setMfaRequired] = useState(false)
  const [mfaCode, setMfaCode] = useState('')
  const [tgModalOpen, setTgModalOpen] = useState(false)
  const [tgUsername, setTgUsername] = useState('avery_travel')
  const [tgFirstName, setTgFirstName] = useState('Avery')
  const [tgId, setTgId] = useState('1001001')
  const widgetRef = useRef<HTMLDivElement | null>(null)
  const botUsername = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || ''

  const changeMode = (next: AuthMode) => {
    setMode(next)
    setNotice('')
    setError('')
    setMfaRequired(false)
    setMfaCode('')
  }

  const persistSession = (token: string, rbacRole: RbacRole) => {
    const wsRole = rbacToWorkspaceRole(rbacRole)
    window.localStorage.setItem('staywise-api-token', token)
    window.localStorage.setItem('staywise-api-role', rbacRole)
    window.localStorage.setItem('staywise-demo-session', 'active')
    window.localStorage.setItem('staywise-demo-role', wsRole)
    onAuthenticated(wsRole)
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setNotice('')

    if (mode === 'forgot-password') {
      setNotice('If an account exists for that email, a password reset link is on its way.')
      return
    }

    setBusy(true)
    try {
      if (mode === 'sign-up') {
        const res = await fetch('/v1/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            full_name: fullName,
            email,
            password,
            role: workspaceToRbacRole(role),
          }),
        })
        const data = await res.json()
        if (!res.ok) {
          setError(data.error || 'Unable to create account')
          return
        }
        persistSession(data.token, data.user.role)
        return
      }

      const res = await fetch('/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          password,
          mfa_code: mfaRequired ? mfaCode : undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || 'Invalid email or password')
        return
      }
      if (data.mfa_required) {
        setMfaRequired(true)
        setNotice(data.message || 'MFA code required')
        return
      }
      persistSession(data.token, data.user.role)
    } finally {
      setBusy(false)
    }
  }

  const telegramSignIn = async () => {
    setError('')
    const tg = getTelegramWebApp()
    if (tg?.initData) {
      setBusy(true)
      try {
        const res = await fetch('/v1/auth/telegram', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ initData: tg.initData }),
        })
        const data = await res.json()
        if (!res.ok) {
          setError(data.error || 'Telegram verification failed')
          return
        }
        persistSession(data.token, data.user.role)
        return
      } finally {
        setBusy(false)
      }
    }
    setTgModalOpen(true)
  }

  useEffect(() => {
    if (!tgModalOpen || !botUsername || !widgetRef.current) return
    const win = window as unknown as { onTelegramAuth?: (u: Record<string, unknown>) => void }
    win.onTelegramAuth = async (tgUser: Record<string, unknown>) => {
      setBusy(true)
      try {
        const res = await fetch('/v1/auth/telegram-widget', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(tgUser),
        })
        const data = await res.json()
        if (!res.ok) {
          setError(data.error || 'Telegram widget authentication failed')
          setTgModalOpen(false)
          return
        }
        setTgModalOpen(false)
        persistSession(data.token, data.user.role)
      } finally {
        setBusy(false)
      }
    }

    const container = widgetRef.current
    container.innerHTML = ''
    const script = document.createElement('script')
    script.src = 'https://telegram.org/js/telegram-widget.js?22'
    script.async = true
    script.setAttribute('data-telegram-login', botUsername)
    script.setAttribute('data-size', 'large')
    script.setAttribute('data-radius', '10')
    script.setAttribute('data-onauth', 'onTelegramAuth(user)')
    script.setAttribute('data-request-access', 'write')
    container.appendChild(script)
  }, [botUsername, tgModalOpen])

  const submitDevTelegram = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/v1/auth/telegram-dev', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          telegram_id: Number(tgId) || 1001001,
          first_name: tgFirstName,
          username: tgUsername,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || 'Telegram connection failed')
        return
      }
      setTgModalOpen(false)
      persistSession(data.token, data.user.role)
    } finally {
      setBusy(false)
    }
  }

  const content = {
    'sign-in': { eyebrow: 'WELCOME BACK', title: 'Sign in to your workspace', description: 'Manage every room, arrival, and guest conversation in one calm place.', submit: mfaRequired ? 'Verify MFA & Sign in' : 'Sign in' },
    'sign-up': { eyebrow: 'GET STARTED', title: 'Bring your stays together', description: 'Create your account and start managing or booking stays.', submit: 'Create workspace' },
    'forgot-password': { eyebrow: 'PASSWORD RESET', title: 'Get back into your workspace', description: 'Enter your work email and we’ll send a secure reset link.', submit: 'Send reset link' },
  }[mode]

  return (
    <main className="auth-shell">
      <section className="auth-aside" aria-label="Romdoul Hotel introduction">
        <div className="auth-aside-photo" aria-hidden="true" />
        <div className="auth-aside-inner">
          <div className="auth-brand auth-brand-hero">
            <img src="/images/romdoul-logo-light.png" alt="Romdoul Hotel — Siem Reap · Cambodia" />
          </div>
          <div className="auth-aside-copy">
            <span className="auth-kicker"><i /> HOSPITALITY WORKSPACE</span>
            <h1>A better stay<br />starts behind<br />the scenes.</h1>
            <p>A calm workspace for rooms, arrivals, direct bookings, and the details guests remember most.</p>
          </div>
          <div className="auth-quote">
            <div className="quote-stars" aria-label="5 out of 5 stars">★★★★★</div>
            <p>“Everything our team needs for rooms, arrivals, and guest care — in one calm place.”</p>
            <div>
              <span className="quote-avatar">RH</span>
              <span><strong>Romdoul Hospitality</strong><small>Siem Reap · Cambodia</small></span>
            </div>
          </div>
        </div>
        <div className="auth-orb auth-orb-one" aria-hidden="true" />
      </section>
      <section className="auth-content">
        <div className="auth-mobile-brand">
          <span className="auth-brand-mark romdoul-logo-tile">
            <img src="/images/romdoul-emblem.png" alt="Romdoul Hotel emblem" />
          </span>
          <strong>Romdoul<span>.</span></strong>
        </div>
        <div className="auth-card">
          {mode === 'forgot-password' && <button className="auth-back" onClick={() => changeMode('sign-in')}><ArrowLeft size={15} /> Back to sign in</button>}
          <span className="auth-eyebrow">{content.eyebrow}</span><h2>{content.title}</h2><p className="auth-description">{content.description}</p>
          {notice && <div className="auth-notice"><CheckCircle2 size={16} /><span>{notice}</span></div>}
          {error && <div className="auth-notice auth-error"><span>{error}</span></div>}

          <form onSubmit={submit} className="auth-form">
            {mode === 'sign-up' && (
              <fieldset className="role-picker">
                <legend>Account type</legend>
                <div>
                  {workspaceRoleList
                    .filter((r) => r.name === 'Guest' || r.name === 'Hotel operator')
                    .map((item) => {
                      const Icon = item.icon
                      return (
                        <button type="button" key={item.name} className={`role-choice ${item.tone} ${role === item.name ? 'selected' : ''}`} onClick={() => setRole(item.name)}>
                          <span><Icon size={15} /></span>
                          <span><strong>{item.name}</strong><small>{item.description}</small></span>
                          <i>{role === item.name && <CheckCircle2 size={14} />}</i>
                        </button>
                      )
                    })}
                </div>
              </fieldset>
            )}
            {mode === 'sign-up' && (
              <label>
                <span>Your name</span>
                <div className="auth-input"><UserRound size={17} /><input required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Jamie Lee" autoComplete="name" /></div>
              </label>
            )}
            <label>
              <span>Email address</span>
              <div className="auth-input"><Mail size={17} /><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@hotel.com" autoComplete="email" /></div>
            </label>
            {mode !== 'forgot-password' && (
              <label>
                <div className="auth-label-row">
                  <span>Password</span>
                  {mode === 'sign-in' && <button type="button" className="forgot-link" onClick={() => changeMode('forgot-password')}>Forgot password?</button>}
                </div>
                <div className="auth-input">
                  <LockKeyhole size={17} />
                  <input required type={showPassword ? 'text' : 'password'} minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'} />
                  <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword((v) => !v)}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button>
                </div>
              </label>
            )}
            {mfaRequired && mode === 'sign-in' && (
              <label>
                <span>6-digit MFA code</span>
                <div className="auth-input"><ShieldCheck size={17} /><input required value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} placeholder="246810" maxLength={6} /></div>
              </label>
            )}
            {mode === 'sign-up' && <label className="auth-checkbox"><input required type="checkbox" /><span>I agree to the <button type="button">Terms</button> and <button type="button">Privacy Policy</button>.</span></label>}
            <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'Please wait...' : content.submit} <ArrowRight size={17} /></button>
          </form>

          {mode !== 'forgot-password' && (
            <>
              <div className="auth-divider"><span>or continue with</span></div>
              <button type="button" className="telegram-button" onClick={telegramSignIn} disabled={busy}>
                <span><MessageCircle size={18} fill="currentColor" /></span>
                Continue with Telegram
              </button>
            </>
          )}

          {mode === 'sign-in' && process.env.NODE_ENV !== 'production' && (
            <div className="auth-quick-fill">
              <span className="auth-quick-label"><Headset size={13} /> Demo accounts</span>
              <div className="auth-quick-pills">
                <button type="button" onClick={() => { setEmail('jamie@morihospitality.jp'); setPassword('Staywise2026!') }}>Operator</button>
                <button type="button" onClick={() => { setEmail('avery@staywise.travel'); setPassword('Staywise2026!') }}>Guest</button>
                <button type="button" onClick={() => { setEmail('riley@staywise.travel'); setPassword('Staywise2026!') }}>Finance</button>
                <button type="button" onClick={() => { setEmail('alex@staywise.travel'); setPassword('Staywise2026!') }}>Admin</button>
              </div>
            </div>
          )}

          {mode === 'sign-in' && <p className="auth-switch">New to Romdoul Hotel? <button onClick={() => changeMode('sign-up')}>Create an account</button></p>}
          {mode === 'sign-up' && <p className="auth-switch">Already have an account? <button onClick={() => changeMode('sign-in')}>Sign in</button></p>}
          {mode === 'sign-in' && <div className="auth-security"><ShieldCheck size={14} /><span>Encrypted sessions · Role-based access</span></div>}
        </div>
        <footer className="auth-footer"><span>© 2026 Romdoul Hotel · Siem Reap</span><span><button>Privacy</button><button>Help center</button></span></footer>
      </section>

      {tgModalOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setTgModalOpen(false)}>
          <section className="booking-modal auth-tg-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close icon-button" onClick={() => setTgModalOpen(false)} aria-label="Close Telegram modal"><X size={18} /></button>
            <span className="eyebrow">TELEGRAM AUTHENTICATION</span>
            <h2 className="auth-tg-title">Connect with Telegram</h2>
            <p className="auth-tg-desc">
              {botUsername
                ? `Sign in securely with @${botUsername} via Telegram.`
                : 'Test the live HMAC-SHA256 initData verification & PostgreSQL user binding locally, or set NEXT_PUBLIC_TELEGRAM_BOT_USERNAME in .env.local for the live widget.'}
            </p>
            {botUsername && <div ref={widgetRef} className="auth-tg-widget" />}
            <form onSubmit={submitDevTelegram} className="auth-form">
              <label>
                <span>Telegram ID</span>
                <div className="auth-input"><MessageCircle size={16} /><input required value={tgId} onChange={(e) => setTgId(e.target.value)} placeholder="1001001" /></div>
              </label>
              <label>
                <span>First name</span>
                <div className="auth-input"><UserRound size={16} /><input required value={tgFirstName} onChange={(e) => setTgFirstName(e.target.value)} placeholder="Avery" /></div>
              </label>
              <label>
                <span>Telegram @username</span>
                <div className="auth-input"><UserRound size={16} /><input value={tgUsername} onChange={(e) => setTgUsername(e.target.value)} placeholder="avery_travel" /></div>
              </label>
              <button type="submit" className="telegram-button" disabled={busy}>
                <MessageCircle size={17} fill="currentColor" />
                {busy ? 'Verifying HMAC-SHA256...' : 'Connect Telegram Account'}
              </button>
            </form>
          </section>
        </div>
      )}
    </main>
  )
}
