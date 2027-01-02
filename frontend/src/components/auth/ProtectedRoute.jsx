import { Link, Navigate, Outlet, useLocation } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { needsSalonOnboarding } from '../../lib/onboarding'
import { deskPath } from '../../lib/paths'
import { ELITE_MODULES, isElitePlan } from '../../lib/plan'
import { useAuth } from '../../store/auth'

export function FullPageSpinner() {
  return (
    <div className="min-h-screen flex items-center justify-center" style={{ background: 'var(--bg)' }}>
      <div className="w-8 h-8 rounded-full border-2 animate-spin" style={{ borderColor: 'var(--border)', borderTopColor: 'var(--gold)' }} />
    </div>
  )
}

export function RequireAuth() {
  const status = useAuth(s => s.status)
  const user = useAuth(s => s.user)
  const location = useLocation()
  if (status === 'loading') return <FullPageSpinner />
  if (status !== 'authed') return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  if (needsSalonOnboarding(user) && location.pathname !== '/onboarding') {
    return <Navigate to="/onboarding" replace />
  }
  return <Outlet />
}

export function GuestOnly({ children }) {
  const status = useAuth(s => s.status)
  const user = useAuth(s => s.user)
  if (status === 'loading') return <FullPageSpinner />
  if (status === 'authed') {
    return <Navigate to={needsSalonOnboarding(user) ? '/onboarding' : deskPath(user)} replace />
  }
  return children
}

function lockMessage(message) {
  const text = (message || 'Ask the Platform Admin if you need it.')
    .replace(/\s*Prepay ₹[\d,.]+ to unlock it\.?/gi, '')
    .replace(/\s*Prepay ₹[\d,.]+ to activate the Pro Plan\.?/gi, '')
    .trim()
  return text || 'Ask the Platform Admin if you need it.'
}

export function RequireModule({ module, children }) {
  const roleCan = useAuth(s => s.roleCan)
  const featureState = useAuth(s => s.featureState)
  const user = useAuth(s => s.user)
  if (!roleCan(module)) {
    return (
      <div className="glass-card rounded-2xl p-10 text-center max-w-md mx-auto mt-10">
        <Lock size={28} className="mx-auto mb-3 text-fg-muted" />
        <p className="text-fg font-semibold mb-1">You don't have access to this page</p>
        <p className="text-fg-muted text-sm">Ask your salon owner if you need it.</p>
      </div>
    )
  }
  if (ELITE_MODULES.has(module) && !isElitePlan(user)) {
    return (
      <div className="glass-card rounded-2xl p-10 text-center max-w-md mx-auto mt-10">
        <Lock size={28} className="mx-auto mb-3 text-fg-muted" />
        <p className="text-fg font-semibold mb-1">This feature is locked</p>
        <p className="text-fg-muted text-sm">Available on the Growth Plan.</p>
      </div>
    )
  }
  const state = featureState(module)
  const paid = user?.subscription?.status === 'active' || Boolean(user?.subscription?.prepaid)
  // Super Admins still open Settings so Home Services can be changed without the Pro Plan.
  const homeSettingsOpen = module === 'settings' && user?.role === 'super_admin' && state?.reason !== 'flag_off'
  if (state && state.allowed === false && !(paid && state.reason !== 'flag_off') && !homeSettingsOpen) {
    const paywall = ['trial_expired', 'pro_required'].includes(state.reason)
    const canUpgrade = paywall
      && ['super_admin', 'platform_admin'].includes(user?.role)
      && !user?.isMasterAdmin
      && user?.subscription?.status !== 'suspended'
    return (
      <div className="glass-card rounded-2xl p-10 text-center max-w-md mx-auto mt-10">
        <Lock size={28} className="mx-auto mb-3 text-fg-muted" />
        <p className="text-fg font-semibold mb-1">{paywall ? 'This feature is locked' : 'This feature is turned off'}</p>
        <p className="text-fg-muted text-sm">{lockMessage(state.message)}</p>
        {canUpgrade && (
          <Link to="/pricing" className="btn-primary mt-5 inline-flex px-4 py-2.5 rounded-xl text-sm">
            Upgrade to Pro
          </Link>
        )}
      </div>
    )
  }
  return children
}
