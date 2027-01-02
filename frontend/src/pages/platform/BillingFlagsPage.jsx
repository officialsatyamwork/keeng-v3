import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { get, post, put } from '../../lib/api'
import { Toggle } from '../../components/ui/Modal'
import Tabs from '../../components/ui/Tabs'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

const TABS = [
  { id: 'settings', label: 'Plan settings' },
  { id: 'flags', label: 'Feature flags' },
]

export default function BillingFlagsPage() {
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab')
  const [tab, setTab] = useState(TABS.some(item => item.id === requested) ? requested : 'settings')
  const [config, setConfig] = useState({ trialDaysX: 14, proPlanAmountY: 4999, salesWhatsapp: '', salesEmail: 'hello@keeng.in', pricingCtaMode: 'both' })
  const [clients, setClients] = useState([])
  const [clientQuery, setClientQuery] = useState('')
  const [selected, setSelected] = useState(null)
  const selectedClient = clients.find(client => client.id === selected)
  const visibleClients = clients.filter(client => {
    const q = clientQuery.trim().toLowerCase()
    if (!q) return true
    const hay = [client.name, client.email, ...(client.salons || []).map(salon => salon.name)]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return hay.includes(q)
  })
  const selectedTenantId = selectedClient?.tenantId
  const [flags, setFlags] = useState(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')

  const selectTab = next => {
    setTab(next)
    setError('')
    setSaved('')
    const nextParams = new URLSearchParams(params)
    if (next === 'settings') nextParams.delete('tab')
    else nextParams.set('tab', next)
    setParams(nextParams, { replace: true })
  }

  useEffect(() => {
    if (TABS.some(item => item.id === requested)) setTab(requested)
    else if (!requested) setTab('settings')
  }, [requested])

  const load = async () => {
    setError('')
    try {
      const [nextConfig, nextClients] = await Promise.all([
        get('/platform/billing-config'),
        get('/platform/clients'),
      ])
      setConfig(nextConfig)
      setClients(nextClients)
      if (!selected && nextClients[0]) setSelected(nextClients[0].id)
    } catch (err) {
      setError(err.message)
    }
  }

  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selectedTenantId) { setFlags(null); return }
    get(`/platform/clients/${selectedTenantId}/flags`).then(setFlags).catch(err => setError(err.message))
  }, [selectedTenantId])

  const saveConfig = async () => {
    setError(''); setSaved('')
    try {
      setConfig(await put('/platform/billing-config', {
        trialDaysX: Number(config.trialDaysX),
        proPlanAmountY: Number(config.proPlanAmountY),
        salesWhatsapp: config.salesWhatsapp || '',
        salesEmail: config.salesEmail || 'hello@keeng.in',
        pricingCtaMode: config.pricingCtaMode || 'both',
      }))
      setSaved('Plan settings saved.')
    } catch (err) { setError(err.message) }
  }

  const toggleFlag = async (featureKey, next) => {
    setError('')
    try {
      const updated = await put(`/platform/clients/${selectedTenantId}/flags`, {
        flags: [{ featureKey, isEnabled: next }],
      })
      setFlags(updated)
    } catch (err) { setError(err.message) }
  }

  const resetFlag = async (featureKey) => {
    try {
      setFlags(await put(`/platform/clients/${selectedTenantId}/flags`, {
        flags: [{ featureKey, isEnabled: null }],
      }))
    } catch (err) { setError(err.message) }
  }

  const paidPlan = selectedClient?.plan === 'pro' || selectedClient?.plan === 'plus' || flags?.plan === 'pro' || flags?.plan === 'plus'
  const planLabel = (plan) => (plan === 'plus' ? 'Growth' : plan === 'pro' ? 'Pro' : 'Free')

  const planDefault = (flag) => {
    if (flag.groupKey === 'catalogue' || flag.groupKey === 'dashboard') return true
    if (flag.groupKey === 'operations') return paidPlan || selectedClient?.trialActive
    if (flag.groupKey === 'business') return paidPlan
    return true
  }

  const activate = async (tenantId) => {
    try {
      await post(`/platform/clients/${tenantId}/activate-pro`)
      await load()
      if (selectedTenantId === tenantId) setFlags(await get(`/platform/clients/${tenantId}/flags`))
    } catch (err) { setError(err.message) }
  }

  const activateGrowth = async (tenantId) => {
    try {
      await post(`/platform/clients/${tenantId}/activate-growth`)
      await load()
      if (selectedTenantId === tenantId) setFlags(await get(`/platform/clients/${tenantId}/flags`))
    } catch (err) { setError(err.message) }
  }

  const deactivate = async (tenantId) => {
    try {
      await post(`/platform/clients/${tenantId}/deactivate-pro`)
      await load()
      if (selectedTenantId === tenantId) setFlags(await get(`/platform/clients/${tenantId}/flags`))
    } catch (err) { setError(err.message) }
  }

  return (
    <div className="space-y-5 max-w-5xl">
      <div>
        <h2 className="text-[20px] font-bold text-fg">Plans and feature flags</h2>
        <p className="text-[13px] text-fg-muted">Trial length, Pro price, and per-client switches. Changes apply immediately.</p>
      </div>

      <Tabs tabs={TABS} value={tab} onChange={selectTab} label="Plans and feature flag sections" />

      {tab === 'settings' && (
        <div role="tabpanel" id="panel-settings" aria-labelledby="tab-settings" className="glass-card rounded-2xl p-5 space-y-4">
          <h3 className="font-semibold text-fg">Free trial and Pro price</h3>
          <div className="grid sm:grid-cols-2 gap-4">
            <label className="text-sm text-fg-2">
              Trial days (X)
              <input className="input-field mt-1" inputMode="numeric" value={config.trialDaysX}
                onChange={e => setConfig(c => ({ ...c, trialDaysX: e.target.value.replace(/\D/g, '') }))} />
            </label>
            <label className="text-sm text-fg-2">
              Pro Plan amount (Y)
              <input className="input-field mt-1" inputMode="decimal" value={config.proPlanAmountY}
                onChange={e => setConfig(c => ({ ...c, proPlanAmountY: e.target.value.replace(/[^\d.]/g, '') }))} />
            </label>
            <label className="text-sm text-fg-2">
              Sales WhatsApp
              <input className="input-field mt-1" inputMode="tel" value={config.salesWhatsapp || ''}
                onChange={e => setConfig(c => ({ ...c, salesWhatsapp: e.target.value }))} placeholder="9198XXXXXXXX" />
            </label>
            <label className="text-sm text-fg-2">
              Sales email
              <input className="input-field mt-1" type="email" value={config.salesEmail || ''}
                onChange={e => setConfig(c => ({ ...c, salesEmail: e.target.value }))} />
            </label>
            <label className="text-sm text-fg-2 sm:col-span-2">
              Pricing button action
              <select className="input-field mt-1" value={config.pricingCtaMode || 'both'}
                onChange={e => setConfig(c => ({ ...c, pricingCtaMode: e.target.value }))}>
                <option value="both">Form and WhatsApp</option>
                <option value="form">Form only</option>
                <option value="whatsapp">WhatsApp only</option>
              </select>
            </label>
          </div>
          <button type="button" className="btn-primary px-4 py-2 rounded-xl text-sm" onClick={saveConfig}>Save plan settings</button>
          {saved && <p className="text-sm" style={{ color: 'var(--success)' }}>{saved}</p>}
        </div>
      )}

      {tab === 'flags' && (
        <div role="tabpanel" id="panel-flags" aria-labelledby="tab-flags" className="grid lg:grid-cols-[280px_1fr] gap-4">
          <div className="glass-card rounded-2xl p-3 space-y-1">
            <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">Super Admins</p>
            <input
              className="input-field mx-1 mb-1"
              value={clientQuery}
              onChange={e => setClientQuery(e.target.value)}
              placeholder="Search super admins"
              aria-label="Search super admins"
            />
            {visibleClients.map(client => (
              <button key={client.id} type="button" onClick={() => setSelected(client.id)}
                className={`w-full text-left px-3 py-2 rounded-xl text-sm ${selected === client.id ? 'bg-fg/10 text-fg' : 'text-fg-2 hover:bg-fg/5'}`}>
                <span className="block font-medium">{client.name}</span>
                <span className="block text-[11px] text-fg-muted">{client.email}</span>
                <span className="block text-[11px] text-fg-muted">
                  {client.plan === 'plus' || client.plan === 'pro' ? planLabel(client.plan) : client.trialActive ? 'Free trial' : 'Free'}
                  {client.salons?.length ? ` · ${client.salons.length} salon${client.salons.length === 1 ? '' : 's'}` : ''}
                </span>
                {(client.salons || []).map(salon => (
                  <span key={salon.id} className="block text-[11px] text-fg-muted pl-1">{salon.name}</span>
                ))}
              </button>
            ))}
            {!clients.length && <p className="px-3 py-2 text-sm text-fg-muted">No clients yet.</p>}
            {!!clients.length && !visibleClients.length && <p className="px-3 py-2 text-sm text-fg-muted">No matching super admins.</p>}
          </div>

          <div className="glass-card rounded-2xl p-5 space-y-3">
            {flags && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-semibold text-fg">{selectedClient?.name || flags.tenantName}</h3>
                    <p className="text-xs text-fg-muted">
                      {selectedClient?.email ? `${selectedClient.email} · ` : ''}
                      {flags.tenantName} · Current plan: {flags.plan === 'plus' || flags.plan === 'pro' ? planLabel(flags.plan) : 'Free'}. Empty switch follows the plan.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {flags.plan !== 'pro' && flags.plan !== 'plus' && (
                      <button type="button" className="btn-primary px-3 py-2 rounded-xl text-sm" onClick={() => activate(flags.tenantId)}>
                        Mark Pro prepaid ({inr.format(config.proPlanAmountY)})
                      </button>
                    )}
                    {flags.plan !== 'plus' && (
                      <button type="button" className="btn-primary px-3 py-2 rounded-xl text-sm" onClick={() => activateGrowth(flags.tenantId)}>
                        Mark Growth
                      </button>
                    )}
                    {(flags.plan === 'pro' || flags.plan === 'plus') && (
                      <button type="button" className="btn-ghost px-3 py-2 rounded-xl text-sm" onClick={() => deactivate(flags.tenantId)}>
                        {flags.plan === 'plus' ? 'Turn Growth off' : 'Turn Pro off'}
                      </button>
                    )}
                  </div>
                </div>
                {flags.flags.map(flag => {
                  const on = flag.override ? flag.isEnabled : planDefault(flag)
                  return (
                    <div key={flag.featureKey} className="flex items-center justify-between gap-4 py-2 border-b border-line last:border-0">
                      <div>
                        <p className="text-sm font-medium text-fg">{flag.label}</p>
                        <p className="text-xs text-fg-muted">{flag.groupKey} · {flag.description}{flag.override ? ' · override' : ' · plan default'}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {flag.override && (
                          <button type="button" className="text-[11px] text-fg-muted" onClick={() => resetFlag(flag.featureKey)}>Plan default</button>
                        )}
                        <Toggle checked={Boolean(on)} onChange={v => toggleFlag(flag.featureKey, v)} label={flag.label} />
                      </div>
                    </div>
                  )
                })}
              </>
            )}
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
    </div>
  )
}
