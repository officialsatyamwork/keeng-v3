import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { get } from '../../lib/api'
import { useAuth } from '../../store/auth'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

function fmt(value) {
  if (!value) return '—'
  return new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

export default function SalonPlanPage() {
  const user = useAuth(s => s.user)
  const [plan, setPlan] = useState(null)
  const [error, setError] = useState('')

  const load = () => {
    setError('')
    get('/subscription').then(setPlan).catch(err => setError(err.message))
  }

  useEffect(() => { load() }, [])

  const amount = Number(plan?.proPlanAmount || user?.subscription?.proPlanAmount || 0)
  const canUpgrade = plan && !plan.prepaid && plan.status !== 'suspended'
  const statusLabel = {
    trial: 'Operations trial',
    pending_trial: 'Trial not started',
    active: 'Pro subscription',
    expired: 'Expired',
    suspended: 'Suspended',
    cancelled: 'Cancelled',
  }[plan?.status] || plan?.status

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[20px] font-bold text-fg">Plan</h2>
        <p className="text-[13px] text-fg-muted">Upgrade this salon to Pro for Operations, Inventory, and Business. Catalogue stays free forever.</p>
      </div>

      <div className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[12px] text-fg-muted">Current plan</p>
            <p className="text-[22px] font-bold text-fg mt-1">{plan?.prepaid ? 'Pro' : 'Free'}</p>
            <p className="text-[13px] text-fg-2 mt-1">{statusLabel}{plan?.remainingDays != null ? ` · ${plan.remainingDays} day${plan.remainingDays === 1 ? '' : 's'} remaining` : ''}</p>
          </div>
          {canUpgrade && (
            <Link to="/pricing" className="btn-primary px-4 py-2 rounded-xl text-sm">
              Upgrade to Pro
            </Link>
          )}
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          <div className="rounded-xl p-3" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
            <p className="text-[11px] text-fg-muted">Start</p>
            <p className="text-sm font-medium text-fg mt-1">{fmt(plan?.status === 'trial' || plan?.status === 'pending_trial' ? (plan?.trialStartedAt || plan?.startsAt) : (plan?.startsAt || plan?.trialStartedAt))}</p>
          </div>
          <div className="rounded-xl p-3" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
            <p className="text-[11px] text-fg-muted">Expiry</p>
            <p className="text-sm font-medium text-fg mt-1">{fmt(plan?.status === 'trial' || plan?.status === 'pending_trial' ? (plan?.trialExpiresAt || plan?.expiresAt) : (plan?.expiresAt || plan?.trialExpiresAt))}</p>
          </div>
          <div className="rounded-xl p-3" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
            <p className="text-[11px] text-fg-muted">Pro price</p>
            <p className="text-sm font-medium text-fg mt-1">{inr.format(amount)}</p>
          </div>
        </div>
        <p className="text-[13px] text-fg-2">{plan?.message}</p>
      </div>

      {error && <p role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
    </div>
  )
}
