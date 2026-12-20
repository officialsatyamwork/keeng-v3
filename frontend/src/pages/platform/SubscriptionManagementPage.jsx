import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowDown, ArrowUp, Ban, Loader2, Pause, Play, RefreshCw } from 'lucide-react'
import { get, post, put } from '../../lib/api'
import DataTable from '../../components/ui/DataTable'
import RowMenu from '../../components/ui/RowMenu'
import Tabs from '../../components/ui/Tabs'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

const TABS = [
  { id: 'subscriptions', label: 'Subscriptions' },
  { id: 'payments', label: 'Payments' },
  { id: 'settings', label: 'Settings' },
  { id: 'audit', label: 'Audit' },
]

function fmt(value) {
  if (!value) return '—'
  return new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

function fmtWhen(value) {
  if (!value) return '—'
  return new Date(value).toLocaleString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  })
}

function auditLabel(action) {
  return String(action || '')
    .replace(/^platform\./, '')
    .replaceAll('.', ' ')
    .replaceAll('_', ' ')
}

function SalonCell({ row }) {
  return (
    <div className="min-w-0">
      <p className="font-medium text-fg">{row.businessName || row.salonName}</p>
    </div>
  )
}

function AdminCell({ row }) {
  return (
    <div className="min-w-0">
      <p className="text-fg leading-snug">{row.superAdminName || '—'}</p>
      <p className="text-[11px] text-fg-muted leading-snug">{row.superAdminEmail || '—'}</p>
    </div>
  )
}

const ACTION_ITEMS = [
  { action: 'activate', label: 'Activate', icon: Play },
  { action: 'renew', label: 'Renew', icon: RefreshCw },
  { action: 'upgrade', label: 'Upgrade', icon: ArrowUp },
  { action: 'downgrade', label: 'Downgrade', icon: ArrowDown },
  { action: 'suspend', label: 'Suspend', icon: Pause },
  { action: 'cancel', label: 'Cancel', icon: Ban, danger: true },
]

function ActionMenu({ row, busyId, act }) {
  const busy = Boolean(busyId && String(busyId).startsWith(`${row.tenantId}-`))
  return (
    <div className="flex justify-end items-center gap-1.5" onClick={e => e.stopPropagation()}>
      {busy && <Loader2 size={16} className="animate-spin text-fg-2" />}
      <RowMenu
        label={`Actions for ${row.businessName || row.salonName || 'salon'}`}
        items={ACTION_ITEMS.map(item => ({
          label: item.label,
          icon: item.icon,
          danger: item.danger,
          onClick: () => act(row.tenantId, item.action),
        }))}
      />
    </div>
  )
}

export default function SubscriptionManagementPage() {
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab')
  const [tab, setTab] = useState(TABS.some(item => item.id === requested) ? requested : 'subscriptions')
  const [config, setConfig] = useState({
    trialDaysX: 14,
    proPlanAmountY: 4999,
    reminderDays: [7, 3, 1, 0],
    reminderAfterExpiryDays: 1,
    paidPeriodDays: 365,
  })
  const [rows, setRows] = useState([])
  const [analytics, setAnalytics] = useState(null)
  const [payments, setPayments] = useState([])
  const [audit, setAudit] = useState([])
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [kind, setKind] = useState('all')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [busyId, setBusyId] = useState(null)

  const selectTab = next => {
    setTab(next)
    setError('')
    setSaved('')
    const nextParams = new URLSearchParams(params)
    if (next === 'subscriptions') nextParams.delete('tab')
    else nextParams.set('tab', next)
    setParams(nextParams, { replace: true })
  }

  useEffect(() => {
    if (TABS.some(item => item.id === requested)) setTab(requested)
    else if (!requested) setTab('subscriptions')
  }, [requested])

  const load = async () => {
    setError('')
    try {
      const paramsQs = new URLSearchParams()
      if (query.trim()) paramsQs.set('q', query.trim())
      if (status !== 'all') paramsQs.set('status', status)
      if (kind !== 'all') paramsQs.set('kind', kind)
      const suffix = paramsQs.toString() ? `?${paramsQs}` : ''
      const [nextConfig, listed, nextPayments, nextAudit] = await Promise.all([
        get('/platform/billing-config'),
        get(`/platform/subscriptions${suffix}`),
        get('/platform/subscriptions/payments'),
        get('/platform/subscriptions/audit'),
      ])
      setConfig({
        trialDaysX: nextConfig.trialDaysX,
        proPlanAmountY: nextConfig.proPlanAmountY,
        reminderDays: nextConfig.reminderDays || [7, 3, 1, 0],
        reminderAfterExpiryDays: nextConfig.reminderAfterExpiryDays || 1,
        paidPeriodDays: nextConfig.paidPeriodDays || 365,
      })
      setRows(listed.items || [])
      setAnalytics(listed.analytics || null)
      setPayments(nextPayments || [])
      setAudit(nextAudit || [])
    } catch (err) {
      setError(err.message)
    }
  }

  useEffect(() => { load() }, [status, kind]) // eslint-disable-line react-hooks/exhaustive-deps

  const saveConfig = async () => {
    setError(''); setSaved('')
    try {
      const reminderDays = String(config.reminderDays)
        .split(',')
        .map(part => Number(part.trim()))
        .filter(day => Number.isInteger(day) && day >= 0)
      setConfig(await put('/platform/billing-config', {
        trialDaysX: Number(config.trialDaysX),
        proPlanAmountY: Number(config.proPlanAmountY),
        reminderDays,
        reminderAfterExpiryDays: Number(config.reminderAfterExpiryDays),
        paidPeriodDays: Number(config.paidPeriodDays),
      }))
      setSaved('Subscription settings saved.')
    } catch (err) {
      setError(err.message)
    }
  }

  const act = async (tenantId, action) => {
    setBusyId(`${tenantId}-${action}`); setError('')
    try {
      await post(`/platform/subscriptions/${tenantId}/${action}`)
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusyId(null)
    }
  }

  const cards = useMemo(() => ([
    ['Accounts', analytics?.total],
    ['Paid active', analytics?.paidActive],
    ['Free trials', analytics?.trials],
    ['Expired', analytics?.expired],
    ['Suspended', analytics?.suspended],
    ['Revenue', analytics ? inr.format(analytics.revenue || 0) : '—'],
  ]), [analytics])

  const columns = [
    {
      key: 'salon',
      label: 'Salon',
      minWidth: 120,
      render: row => <SalonCell row={row} />,
    },
    {
      key: 'admin',
      label: 'Super Admin',
      minWidth: 140,
      render: row => <AdminCell row={row} />,
    },
    { key: 'plan', label: 'Plan', render: row => <span className="whitespace-nowrap">{row.plan === 'pro' ? 'Pro' : 'Free'}</span> },
    { key: 'kind', label: 'Type', render: row => <span className="whitespace-nowrap">{row.kind === 'paid' ? 'Paid' : 'Free trial'}</span> },
    { key: 'paymentStatus', label: 'Payment', render: row => <span className="whitespace-nowrap capitalize">{row.paymentStatus || '—'}</span> },
    { key: 'purchaseDate', label: 'Purchased', render: row => <span className="whitespace-nowrap">{fmt(row.purchaseDate)}</span> },
    { key: 'startDate', label: 'Start', render: row => <span className="whitespace-nowrap">{fmt(row.startDate)}</span> },
    { key: 'expiryDate', label: 'Expiry', render: row => <span className="whitespace-nowrap">{fmt(row.expiryDate)}</span> },
    { key: 'status', label: 'Status', render: row => <span className="whitespace-nowrap capitalize">{String(row.status || '').replace('_', ' ')}</span> },
    {
      key: 'actions',
      label: 'Actions',
      align: 'right',
      width: 64,
      sticky: 'right',
      render: row => <ActionMenu row={row} busyId={busyId} act={act} />,
    },
  ]

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[20px] font-bold text-fg">Subscription Management</h2>
        <p className="text-[13px] text-fg-muted">Every client trial and paid plan, with payment history and reminder settings.</p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        {cards.map(([label, value]) => (
          <div key={label} className="rounded-xl p-3" style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}>
            <p className="text-[11px] text-fg-muted">{label}</p>
            <p className="text-[18px] font-semibold text-fg mt-1">{value ?? '—'}</p>
          </div>
        ))}
      </div>

      <Tabs tabs={TABS} value={tab} onChange={selectTab} label="Subscription sections" />

      {tab === 'subscriptions' && (
        <div role="tabpanel" id="panel-subscriptions" aria-labelledby="tab-subscriptions" className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <input
              className="input-field text-sm max-w-xs"
              placeholder="Search salon, business, or Super Admin"
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') load() }}
            />
            <select className="input-field text-sm w-auto" value={kind} onChange={e => setKind(e.target.value)}>
              <option value="all">All types</option>
              <option value="trial">Free trial</option>
              <option value="paid">Paid</option>
            </select>
            <select className="input-field text-sm w-auto" value={status} onChange={e => setStatus(e.target.value)}>
              <option value="all">All statuses</option>
              {['pending_trial', 'trial', 'active', 'expired', 'suspended', 'cancelled'].map(item => (
                <option key={item} value={item}>{item.replace('_', ' ')}</option>
              ))}
            </select>
            <button type="button" className="btn-ghost px-3 py-2 rounded-xl text-sm" onClick={load}>Search</button>
          </div>

          <div
            className="rounded-2xl overflow-hidden"
            style={{ border: '1px solid var(--card-border)', background: 'var(--card-bg)' }}
          >
            <DataTable
              columns={columns}
              rows={rows}
              keyField="rowKey"
              empty="No subscriptions match these filters."
              cardsBelow="none"
              compact
            />
          </div>
        </div>
      )}

      {tab === 'payments' && (
        <div role="tabpanel" id="panel-payments" aria-labelledby="tab-payments" className="glass-card rounded-2xl p-5 space-y-3">
          <h3 className="font-semibold text-fg">Payment history</h3>
          <DataTable
            columns={[
              { key: 'paidAt', label: 'Date', render: row => fmt(row.paidAt) },
              { key: 'kind', label: 'Action' },
              { key: 'amount', label: 'Amount', render: row => inr.format(row.amount || 0) },
              { key: 'status', label: 'Status' },
              { key: 'tenantId', label: 'Client', render: row => String(row.tenantId).slice(0, 8) },
            ]}
            rows={payments}
            empty="No subscription payments yet."
            compact
          />
        </div>
      )}

      {tab === 'settings' && (
        <div role="tabpanel" id="panel-settings" aria-labelledby="tab-settings" className="glass-card rounded-2xl p-5 space-y-4">
          <h3 className="font-semibold text-fg">Trial, price, and reminders</h3>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <label className="text-sm text-fg-2">Trial days
              <input className="input-field mt-1" inputMode="numeric" value={config.trialDaysX}
                onChange={e => setConfig(c => ({ ...c, trialDaysX: e.target.value.replace(/\D/g, '') }))} />
            </label>
            <label className="text-sm text-fg-2">Pro amount
              <input className="input-field mt-1" inputMode="decimal" value={config.proPlanAmountY}
                onChange={e => setConfig(c => ({ ...c, proPlanAmountY: e.target.value.replace(/[^\d.]/g, '') }))} />
            </label>
            <label className="text-sm text-fg-2">Paid period (days)
              <input className="input-field mt-1" inputMode="numeric" value={config.paidPeriodDays}
                onChange={e => setConfig(c => ({ ...c, paidPeriodDays: e.target.value.replace(/\D/g, '') }))} />
            </label>
            <label className="text-sm text-fg-2">Reminder days before expiry
              <input className="input-field mt-1" value={Array.isArray(config.reminderDays) ? config.reminderDays.join(', ') : config.reminderDays}
                onChange={e => setConfig(c => ({ ...c, reminderDays: e.target.value }))} />
            </label>
            <label className="text-sm text-fg-2">Remind after expiry every (days)
              <input className="input-field mt-1" inputMode="numeric" value={config.reminderAfterExpiryDays}
                onChange={e => setConfig(c => ({ ...c, reminderAfterExpiryDays: e.target.value.replace(/\D/g, '') }))} />
            </label>
          </div>
          <button type="button" className="btn-primary px-4 py-2 rounded-xl text-sm" onClick={saveConfig}>Save settings</button>
          {saved && <p className="text-sm" style={{ color: 'var(--success)' }}>{saved}</p>}
        </div>
      )}

      {tab === 'audit' && (
        <div role="tabpanel" id="panel-audit" aria-labelledby="tab-audit" className="glass-card rounded-2xl p-5 space-y-3">
          <h3 className="font-semibold text-fg">Audit log</h3>
          <DataTable
            columns={[
              { key: 'createdAt', label: 'When', render: row => fmtWhen(row.createdAt) },
              { key: 'action', label: 'Action', render: row => auditLabel(row.action) },
              { key: 'targetId', label: 'Client', render: row => row.targetId ? String(row.targetId).slice(0, 8) : '—' },
            ]}
            rows={audit}
            empty="No subscription changes recorded yet."
            compact
          />
        </div>
      )}

      {error && <p role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
    </div>
  )
}
