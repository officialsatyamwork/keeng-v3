import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Clock, X } from 'lucide-react'
import { post } from '../../lib/api'
import { useAuth } from '../../store/auth'

function formatDate(value) {
  if (!value) return null
  return new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

function dayLabel(days) {
  const left = Math.max(Number(days) || 0, 0)
  if (left === 0) return 'Expires Today'
  return `${left} Day${left === 1 ? '' : 's'} Remaining`
}

function elapsedDayProgress(remainingDays, totalDays) {
  const total = Math.max(Number(totalDays) || 14, 1)
  const left = Math.max(Number(remainingDays) || 0, 0)
  if (left <= 1) return 100
  const currentDay = Math.min(total, Math.max(1, total - left + 1))
  return Math.min(100, Math.max(0, (currentDay / total) * 100))
}

function accessEnd(sub) {
  if (sub.status === 'trial' || sub.status === 'pending_trial') return sub.trialExpiresAt || sub.expiresAt
  return sub.expiresAt || sub.trialExpiresAt
}

function periodProgress(sub) {
  const start = sub.startsAt ? new Date(sub.startsAt).getTime() : null
  const endValue = accessEnd(sub)
  const end = endValue ? new Date(endValue).getTime() : null
  if (start && end && end > start) {
    const totalDays = Math.max(1, Math.round((end - start) / 86400000))
    return elapsedDayProgress(sub.remainingDays, totalDays)
  }
  return elapsedDayProgress(sub.remainingDays, sub.trialDays)
}

function bannerCopy(sub, amount) {
  const days = sub.remainingDays
  const expiry = formatDate(accessEnd(sub))
  if (sub.status === 'pending_trial') {
    return {
      tone: 'info',
      title: 'Free Trial Ready',
      subtitle: 'Activate the 14-day trial to unlock appointments, customers, staff, commission, and bills.',
      expiry: 'Catalogue access remains free forever.',
      progress: 0,
    }
  }
  if (sub.status === 'trial') {
    return {
      tone: 'info',
      title: `Free Trial – ${dayLabel(days)}`,
      subtitle: 'Staff, Team, Branches, and all Operations features are included. Payroll and commission are on the Pro Plan. Catalogue stays free forever.',
      expiry: expiry ? `Trial expires on ${expiry}.` : 'Catalogue access remains free forever.',
      progress: elapsedDayProgress(days, sub.trialDays),
    }
  }
  if (sub.status === 'active') {
    return {
      tone: 'info',
      title: `Pro Subscription – ${dayLabel(days)}`,
      subtitle: 'Your paid Operations plan is active. Catalogue access remains free forever.',
      expiry: expiry ? `Subscription expires on ${expiry}.` : 'Renew before the paid period ends.',
      progress: periodProgress(sub),
    }
  }
  if (sub.status === 'suspended') {
    return {
      tone: 'warn',
      title: 'Subscription Suspended',
      subtitle: 'Operations is locked until the Platform Admin restores this plan.',
      expiry: 'Catalogue access remains free forever.',
      progress: 0,
    }
  }
  if (sub.status === 'cancelled') {
    return {
      tone: 'warn',
      title: 'Subscription Cancelled',
      subtitle: 'Operations stays locked until Pro is purchased again.',
      expiry: 'Catalogue access remains free forever.',
      progress: 0,
    }
  }
  return {
    tone: 'warn',
    title: 'Operations Access Ended',
    subtitle: `Ask the Platform Admin to activate Pro for ₹${amount}.`,
    expiry: 'Catalogue access remains free forever.',
    progress: 0,
  }
}

export default function SubscriptionBanner() {
  const user = useAuth(s => s.user)
  const bootstrap = useAuth(s => s.bootstrap)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sub = user?.subscription
  const dismissKey = user?.id && sub
    ? `keeng.subBanner.${user.id}.${sub.status}.${accessEnd(sub) || ''}`
    : ''
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    setDismissed(Boolean(dismissKey && localStorage.getItem(dismissKey)))
  }, [dismissKey])

  const amount = Number(sub?.proPlanAmount || 0).toLocaleString('en-IN')
  const copy = useMemo(() => (sub ? bannerCopy(sub, amount) : null), [sub, amount])

  const daysLeft = Number(sub?.remainingDays)
  const hidePaidNotice = sub?.status === 'active' && Number.isFinite(daysLeft) && daysLeft > 14
  if (!sub || !copy || user?.role === 'customer' || user?.isMasterAdmin || dismissed || hidePaidNotice) return null

  const activate = async () => {
    setBusy(true); setError('')
    try {
      await post('/subscription/trial/activate')
      await bootstrap()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const dismiss = () => {
    if (dismissKey) localStorage.setItem(dismissKey, '1')
    setDismissed(true)
  }

  const canDismiss = ['trial', 'active'].includes(sub.status)
  const canUpgrade = ['super_admin', 'platform_admin'].includes(user.role)
    && !user.isMasterAdmin
    && !sub.prepaid
    && sub.status !== 'suspended'

  return (
    <div className={`subscription-banner subscription-banner-${copy.tone}`} role="status">
      <div className="subscription-banner-icon" aria-hidden="true">
        <Clock size={16} />
      </div>
      <div className="subscription-banner-body">
        <div className="subscription-banner-top">
          <p className="subscription-banner-title">{copy.title}</p>
          {canDismiss && (
            <button type="button" className="subscription-banner-close" onClick={dismiss} aria-label="Dismiss subscription notice">
              <X size={14} />
            </button>
          )}
        </div>
        <p className="subscription-banner-subtitle">{copy.subtitle}</p>
        {(sub.status === 'trial' || sub.status === 'active') && (
          <div className="subscription-banner-track" aria-hidden="true">
            <span style={{ width: `${copy.progress}%` }} />
          </div>
        )}
        <p className="subscription-banner-expiry">{copy.expiry}</p>
        <div className="subscription-banner-actions">
          {sub.status === 'pending_trial' && ['super_admin', 'platform_admin'].includes(user.role) && (
            <button type="button" disabled={busy} onClick={activate} className="btn-primary px-3 py-1.5 rounded-lg text-[13px]">
              {busy ? 'Starting…' : 'Activate 14-day free trial'}
            </button>
          )}
          {canUpgrade && (
            <Link to="/pricing" className="btn-primary px-3 py-1.5 rounded-lg text-[13px]">
              Upgrade to Pro
            </Link>
          )}
        </div>
        {error && <p className="subscription-banner-error">{error}</p>}
      </div>
    </div>
  )
}
