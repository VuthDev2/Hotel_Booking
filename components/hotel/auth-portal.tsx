'use client'

import { FormEvent, useState } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, Eye, EyeOff, Headset, Hotel, LockKeyhole, Mail, MessageCircle, ShieldCheck, UserRound } from 'lucide-react'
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
    setNotice('Opened outside Telegram: fill your email below or use a test account (e.g. jamie@morihospitality.jp / Staywise2026!).')
  }

  const content = {
    'sign-in': { eyebrow: 'WELCOME BACK', title: 'Sign in to your workspace', description: 'Manage every room, arrival, and guest conversation in one calm place.', submit: mfaRequired ? 'Verify MFA & Sign in' : 'Sign in' },
    'sign-up': { eyebrow: 'GET STARTED', title: 'Bring your stays together', description: 'Create your account and start managing or booking stays.', submit: 'Create workspace' },
    'forgot-password': { eyebrow: 'PASSWORD RESET', title: 'Get back into your workspace', description: 'Enter your work email and we’ll send a secure reset link.', submit: 'Send reset link' },
  }[mode]

  return (
    <main className="auth-shell">
      <section className="auth-aside" aria-label="Staywise introduction">
        <div className="auth-aside-inner">
          <div className="auth-brand"><span className="auth-brand-mark"><Hotel size={19} /></span><strong>staywise<span>.</span></strong></div>
          <div className="auth-aside-copy"><span className="auth-kicker"><i /> HOTEL OPERATIONS, REIMAGINED</span><h1>A better stay<br />starts behind<br />the scenes.</h1><p>Designed for thoughtful independent hotels and the people who make every stay memorable.</p></div>
          <div className="auth-quote"><div className="quote-stars">★★★★★</div><p>“Staywise gives our team more time for the details guests actually remember.”</p><div><span className="quote-avatar">MA</span><span><strong>Mina Arai</strong><small>General Manager, Mori House</small></span></div></div>
        </div>
        <div className="auth-orb auth-orb-one" /><div className="auth-orb auth-orb-two" />
      </section>
      <section className="auth-content">
        <div className="auth-mobile-brand"><span className="auth-brand-mark"><Hotel size={17} /></span><strong>staywise<span>.</span></strong></div>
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

          {mode === 'sign-in' && (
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

          {mode === 'sign-in' && <p className="auth-switch">New to Staywise? <button onClick={() => changeMode('sign-up')}>Create an account</button></p>}
          {mode === 'sign-up' && <p className="auth-switch">Already have an account? <button onClick={() => changeMode('sign-in')}>Sign in</button></p>}
          {mode === 'sign-in' && <div className="auth-security"><ShieldCheck size={14} />Protected by scrypt hashing, HttpOnly sessions &amp; org-scoped RBAC.</div>}
        </div>
        <footer className="auth-footer"><span>© 2026 Staywise</span><span><button>Privacy</button><button>Help center</button></span></footer>
      </section>
    </main>
  )
}
