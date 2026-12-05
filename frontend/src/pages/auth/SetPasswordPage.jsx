import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Loader2 } from 'lucide-react'
import logoWhite from '../../assets/logo-whites.png'
import { post } from '../../lib/api'
import { useAuth } from '../../store/auth'
import { passwordError } from '../../lib/password'

const field = {
  width: '100%',
  appearance: 'none',
  background: '#FFFFFF',
  border: '1px solid rgba(10,10,10,0.18)',
  borderRadius: '10px',
  padding: '12px 14px',
  minHeight: '46px',
  color: '#0A0A0A',
  fontSize: '15px',
  fontWeight: 450,
  outline: 'none',
  boxShadow: 'none',
}

const fieldFocus = {
  borderColor: '#0A0A0A',
  boxShadow: '0 0 0 1px #0A0A0A',
}

export default function SetPasswordPage({ mode }) {
  const [params] = useSearchParams()
  const token = params.get('token') || ''
  const [form, setForm] = useState({ password: '', confirm: '' })
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)
  const [focused, setFocused] = useState('')
  const acceptInvite = useAuth(s => s.acceptInvite)
  const navigate = useNavigate()
  const invite = mode === 'invite'

  const submit = async (e) => {
    e.preventDefault()
    if (passwordError(form.password)) { setError(passwordError(form.password)); return }
    if (form.password !== form.confirm) { setError('Passwords do not match'); return }
    setBusy(true); setError('')
    try {
      if (invite) {
        await acceptInvite(token, form.password)
        navigate('/dashboard', { replace: true })
      } else {
        await post('/auth/reset-password', { token, password: form.password }, { auth: false })
        setDone(true)
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="min-h-screen flex items-center justify-center px-5 py-12 relative"
      style={{ background: '#000000' }}
    >
      <div className="absolute top-5 left-5 sm:top-6 sm:left-6 z-20">
        <img src={logoWhite} alt="Keeng" className="logo-img h-16" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 w-full max-w-[420px]"
      >
        <div
          className="rounded-[20px] overflow-hidden"
          style={{
            background: '#FFFFFF',
            boxShadow: '0 16px 48px rgba(0,0,0,0.45)',
          }}
        >
          <div className="px-7 pt-8 pb-7">
            <div className="mb-7">
              <h1 className="type-h1 mb-1" style={{ color: '#0A0A0A' }}>
                {invite ? 'Welcome to Keeng' : 'Set a new password'}
              </h1>
              <p className="type-body" style={{ color: '#5C5C5A' }}>
                {invite ? 'Set your password to activate your account.' : 'Enter a new password for your account.'}
              </p>
            </div>

            {!token && (
              <p className="text-[13px]" style={{ color: '#B42318' }}>
                This link is missing its token. Ask for a new email.
              </p>
            )}

            {done && (
              <div className="space-y-4">
                <p className="type-body" style={{ color: '#0A0A0A' }}>
                  Password updated. Sign in with the new one.
                </p>
                <Link
                  to="/login"
                  className="type-label inline-flex items-center justify-center w-full"
                  style={{
                    background: '#1A1A1A',
                    color: '#FFFFFF',
                    borderRadius: '10px',
                    minHeight: '46px',
                  }}
                >
                  Sign in
                </Link>
              </div>
            )}

            {token && !done && (
              <form onSubmit={submit} className="space-y-4" noValidate>
                {error && (
                  <p className="text-[13px] rounded-xl px-3 py-2.5" style={{ color: '#B42318', background: 'rgba(180,35,24,0.08)' }}>
                    {error}
                  </p>
                )}
                <div>
                  <label className="type-label block mb-1.5" style={{ color: '#0A0A0A' }}>
                    New password
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={form.password}
                    placeholder="New password"
                    onChange={e => setForm({ ...form, password: e.target.value })}
                    onFocus={() => setFocused('password')}
                    onBlur={() => setFocused('')}
                    style={{
                      ...field,
                      ...(focused === 'password' ? fieldFocus : {}),
                    }}
                  />
                </div>
                <div>
                  <label className="type-label block mb-1.5" style={{ color: '#0A0A0A' }}>
                    Confirm password
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={form.confirm}
                    placeholder="Confirm password"
                    onChange={e => setForm({ ...form, confirm: e.target.value })}
                    onFocus={() => setFocused('confirm')}
                    onBlur={() => setFocused('')}
                    style={{
                      ...field,
                      ...(focused === 'confirm' ? fieldFocus : {}),
                    }}
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="type-label w-full flex items-center justify-center gap-2"
                  style={{
                    background: '#1A1A1A',
                    color: '#FFFFFF',
                    borderRadius: '10px',
                    minHeight: '46px',
                    opacity: busy ? 0.7 : 1,
                    border: 'none',
                    cursor: busy ? 'wait' : 'pointer',
                  }}
                >
                  {busy && <Loader2 size={15} className="animate-spin" />}
                  {invite ? 'Activate account' : 'Save password'}
                </button>
              </form>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  )
}
