'use client'

import { FormEvent, useState } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, Eye, EyeOff, Headset, Hotel, LockKeyhole, Mail, MessageCircle, ShieldCheck } from 'lucide-react'
import { workspaceRoleList, type WorkspaceRole } from '@/lib/workspace/roles'

export type AuthMode = 'sign-in' | 'sign-up' | 'forgot-password'

export type { WorkspaceRole } from '@/lib/workspace/roles'

export default function AuthPortal({ onAuthenticated }: { onAuthenticated: (role: WorkspaceRole) => void }) {
  const [mode, setMode] = useState<AuthMode>('sign-in')
  const [showPassword, setShowPassword] = useState(false)
  const [notice, setNotice] = useState('')
  const [role, setRole] = useState<WorkspaceRole>('Hotel operator')

  const changeMode = (next: AuthMode) => {
    setMode(next)
    setNotice('')
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (mode === 'forgot-password') {
      setNotice('If an account exists, a password reset link is on its way.')
      return
    }
    window.localStorage.setItem('staywise-demo-session', 'active')
    window.localStorage.setItem('staywise-demo-role', role)
    onAuthenticated(role)
  }

  const telegramSignIn = () => {
    window.localStorage.setItem('staywise-demo-session', 'active')
    window.localStorage.setItem('staywise-demo-role', role)
    onAuthenticated(role)
  }

  const content = {
    'sign-in': { eyebrow: 'WELCOME BACK', title: 'Sign in to your workspace', description: 'Manage every room, arrival, and guest conversation in one calm place.', submit: 'Sign in' },
    'sign-up': { eyebrow: 'GET STARTED', title: 'Bring your stays together', description: 'Create your operator workspace and begin shaping your guest experience.', submit: 'Create workspace' },
    'forgot-password': { eyebrow: 'PASSWORD RESET', title: 'Get back into your workspace', description: 'Enter your work email and we’ll send a secure reset link.', submit: 'Send reset link' },
  }[mode]

  return <main className="auth-shell">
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
        {notice && <div className="auth-notice"><CheckCircle2 size={16} />{notice}</div>}
        {mode !== 'forgot-password' && <button type="button" className="telegram-button" onClick={telegramSignIn}><span><MessageCircle size={18} fill="currentColor" /></span>Continue with Telegram</button>}
        {mode !== 'forgot-password' && <div className="auth-divider"><span>or use your work email</span></div>}
        <form onSubmit={submit} className="auth-form">
          {mode === 'sign-up' && <fieldset className="role-picker"><legend>What brings you to Staywise?</legend><div>{workspaceRoleList.map(item => { const Icon = item.icon; return <button type="button" key={item.name} className={`role-choice ${item.tone} ${role === item.name ? 'selected' : ''}`} onClick={() => setRole(item.name)}><span><Icon size={15} /></span><span><strong>{item.name}</strong><small>{item.description}</small></span><i>{role === item.name && <CheckCircle2 size={14} />}</i></button> })}</div></fieldset>}
          {mode === 'sign-up' && <label><span>Your name</span><div className="auth-input"><Mail size={17} /><input required placeholder="Jamie Lee" autoComplete="name" /></div></label>}
          <label><span>Work email</span><div className="auth-input"><Mail size={17} /><input required type="email" placeholder="you@hotel.com" autoComplete="email" /></div></label>
          {mode !== 'forgot-password' && <label><span>Password</span><div className="auth-input"><LockKeyhole size={17} /><input required type={showPassword ? 'text' : 'password'} minLength={8} placeholder="At least 8 characters" autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'} /><button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>}
          {mode === 'sign-in' && <button type="button" className="forgot-link" onClick={() => changeMode('forgot-password')}>Forgot your password?</button>}
          {mode === 'sign-up' && <label className="auth-checkbox"><input required type="checkbox" /><span>I agree to the <button type="button">Terms</button> and <button type="button">Privacy Policy</button>.</span></label>}
          <button className="auth-submit" type="submit">{content.submit} <ArrowRight size={17} /></button>
        </form>
        {mode === 'sign-in' && <div className="auth-role-note"><Headset size={14} /><span>Signing in to <strong>{role}</strong> workspace</span><button type="button" onClick={() => changeMode('sign-up')}>Change role</button></div>}
        {mode === 'sign-in' && <p className="auth-switch">New to Staywise? <button onClick={() => changeMode('sign-up')}>Create an account</button></p>}
        {mode === 'sign-up' && <p className="auth-switch">Already have an account? <button onClick={() => changeMode('sign-in')}>Sign in</button></p>}
        {mode === 'sign-in' && <div className="auth-security"><ShieldCheck size={15} />Protected by secure, organization-scoped access.</div>}
      </div>
      <footer className="auth-footer"><span>© 2026 Staywise</span><span><button>Privacy</button><button>Help center</button></span></footer>
    </section>
  </main>
}
