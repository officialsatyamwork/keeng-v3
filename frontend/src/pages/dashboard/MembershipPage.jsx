import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Plus, X } from 'lucide-react'
import { get, post, put } from '../../lib/api'
import DataTable from '../../components/ui/DataTable'
import SearchSelect from '../../components/ui/SearchSelect'
import { useAuth } from '../../store/auth'
import { GuestPerkIcons, activePacks } from '../../components/dashboard/GuestPerks'
import { SalonPicker, inr, useDeskSalon } from './useDeskSalon.jsx'

const TABS = [
  { id: 'packages', label: 'Packages' },
  { id: 'membership', label: 'Membership' },
  { id: 'wallet', label: 'Wallet' },
  { id: 'loyalty', label: 'Loyalty points' },
]

const TAB_FLAG = { packages: 'packages', membership: 'membership', wallet: 'wallet', loyalty: 'loyalty' }

function TabMark({ id }) {
  const look = {
    packages: { background: 'var(--perk-pack-badge)', color: '#FFFFFF' },
    membership: { background: 'var(--perk-member-badge)', color: '#FFFFFF' },
    wallet: { background: 'var(--success)', color: '#FFFFFF' },
    loyalty: { background: '#2563EB', color: '#FFFFFF' },
  }[id]
  return (
    <span className="inline-flex items-center justify-center w-[16px] h-[16px] rounded-full flex-shrink-0" style={look} aria-hidden="true">
      {id === 'packages' && (
        <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
          <path d="M2.4 5.2A1.6 1.6 0 0 1 4 3.6h8a1.6 1.6 0 0 1 1.6 1.6v1.1a1.3 1.3 0 0 0 0 2.6v1.1A1.6 1.6 0 0 1 12 12.4H4A1.6 1.6 0 0 1 2.4 10.8V9.7a1.3 1.3 0 0 0 0-2.6V5.2Z" stroke="currentColor" strokeWidth="1.3" />
          <path d="M6.2 5.4v5.2" stroke="currentColor" strokeWidth="1.3" strokeDasharray="1.2 1.2" />
        </svg>
      )}
      {id === 'membership' && (
        <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
          <path d="M2.2 11.6 3.4 5.8 6.2 8.2 8 3.6l1.8 4.6 2.8-2.4 1.2 5.8H2.2Z" fill="currentColor" />
          <path d="M2.4 12.4h11.2v1.2H2.4v-1.2Z" fill="currentColor" />
        </svg>
      )}
      {id === 'wallet' && (
        <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
          <rect x="2.2" y="4.2" width="11.6" height="8.2" rx="1.6" stroke="currentColor" strokeWidth="1.3" />
          <path d="M10.2 8.3h2.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      )}
      {id === 'loyalty' && (
        <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
          <path d="M8 2.6 9.5 6l3.7.3-2.8 2.4.9 3.6L8 10.6 4.7 12.3l.9-3.6L2.8 6.3 6.5 6 8 2.6Z" fill="currentColor" />
        </svg>
      )}
    </span>
  )
}

export default function MembershipPage() {
  const role = useAuth(s => s.user?.role)
  const flags = useAuth(s => s.user?.featureFlags) || {}
  const tabs = TABS.filter(item => flags[TAB_FLAG[item.id]] !== false)
  const canCreate = ['platform_admin', 'super_admin', 'admin', 'manager'].includes(role)
  const desk = useDeskSalon()
  const [tab, setTab] = useState('packages')
  const [packages, setPackages] = useState(null)
  const [held, setHeld] = useState([])
  const [customers, setCustomers] = useState([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ name: '', sessions: 6, price: '', validityDays: 180, serviceIds: [] })
  const [packageCategory, setPackageCategory] = useState(null)
  const [services, setServices] = useState([])
  const [plans, setPlans] = useState([])
  const [memberships, setMemberships] = useState([])
  const [planForm, setPlanForm] = useState({ name: '', annualFee: '', discountPercent: '10' })
  const [memberSale, setMemberSale] = useState({ customerId: '', planId: '', payMethod: 'cash' })
  const [sale, setSale] = useState({ customerId: '', packageId: '' })
  const [topUp, setTopUp] = useState({ customerId: '', amount: '', bonusPercent: '0', payMethod: 'cash' })
  const [loyalty, setLoyalty] = useState(null)
  const tabCount = {
    packages: (packages || []).length,
    membership: memberships.filter(row => row.status === 'active' && new Date(row.expiresAt).getTime() > Date.now()).length,
    wallet: customers.filter(row => Number(row.walletBalance || 0) > 0).length,
    loyalty: customers.filter(row => Number(row.loyaltyPoints || 0) > 0).length,
  }
  const customerOf = (id) => customers.find(row => String(row.id) === String(id))
  const customerCell = (name, customerId) => {
    const person = customerOf(customerId)
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-fg">
        {name}
        <GuestPerkIcons customer={person} packs={activePacks(held, customerId)} />
      </span>
    )
  }

  const load = useCallback(() => {
    if (!desk.salonId) return
    setError('')
    Promise.all([
      get(`/packages?salonId=${desk.salonId}`),
      get(`/customer-packages?salonId=${desk.salonId}`),
      get(`/customers?salonId=${desk.salonId}`),
      get(`/whatsapp/settings?salonId=${desk.salonId}`),
      get(`/membership-plans?salonId=${desk.salonId}`).catch(() => []),
      get(`/customer-memberships?salonId=${desk.salonId}`).catch(() => []),
      get(`/services?salonId=${desk.salonId}`).catch(() => []),
    ]).then(([p, h, c, messaging, planRows, membershipRows, serviceRows]) => {
      setPackages(p)
      setHeld(h)
      setCustomers(c)
      setLoyalty(messaging)
      setPlans(planRows || [])
      setMemberships(membershipRows || [])
      setServices((serviceRows || []).filter(row => row.isActive !== false))
    }).catch(e => setError(e.message))
  }, [desk.salonId])
  useEffect(load, [load])

  const create = async (e) => {
    e.preventDefault()
    if (!form.serviceIds.length) {
      setError('Choose the services this package covers')
      return
    }
    try {
      await post('/packages', {
        salonId: desk.salonId,
        name: form.name.trim() ? form.name.trim().charAt(0).toUpperCase() + form.name.trim().slice(1) : '',
        sessions: Number(form.sessions),
        price: Number(form.price),
        validityDays: Number(form.validityDays),
        serviceIds: form.serviceIds,
      })
      setOpen(false)
      setPackageCategory(null)
      setForm({ name: '', sessions: 6, price: '', validityDays: 180, serviceIds: [] })
      setNotice('Package saved')
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const sell = async (e) => {
    e.preventDefault()
    try {
      await post('/customer-packages', sale)
      setSale({ customerId: '', packageId: '' })
      setNotice('Package sold')
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const creditWallet = async (e) => {
    e.preventDefault()
    setError('')
    setNotice('')
    if (!topUp.customerId) {
      setError('Choose a customer')
      return
    }
    try {
      const paid = Number(topUp.amount)
      const bonusPercent = Math.max(0, Math.min(100, Number(topUp.bonusPercent) || 0))
      const bonus = Math.round(paid * bonusPercent) / 100
      const credited = Math.round((paid + bonus) * 100) / 100
      await post(`/customers/${topUp.customerId}/wallet`, {
        amount: paid,
        bonusPercent,
        payMethod: topUp.payMethod,
      })
      setTopUp({ customerId: '', amount: '', bonusPercent: '0', payMethod: 'cash' })
      setNotice(
        bonusPercent > 0
          ? `Wallet topped up · paid ${inr.format(paid)}, credited ${inr.format(credited)} (+${bonusPercent}%)`
          : `Wallet topped up · ${inr.format(credited)}`,
      )
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const saveLoyalty = async (e) => {
    e.preventDefault()
    try {
      setLoyalty(await put(`/whatsapp/settings?salonId=${desk.salonId}`, {
        pointsPerHundred: Number(loyalty.pointsPerHundred),
        pointValue: Number(loyalty.pointValue),
      }))
      setNotice('Loyalty saved')
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <SalonPicker {...desk} />
        <div className="flex gap-1 p-1 rounded-xl" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
          {tabs.map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => { setTab(item.id); setError(''); setNotice('') }}
              className="px-3 py-1.5 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5"
              style={tab === item.id
                ? { background: 'var(--brand)', color: 'var(--invert-text, #fff)' }
                : { color: 'var(--text-secondary)' }}
            >
              <TabMark id={item.id} />
              {item.label}
              <span
                className="min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-semibold inline-flex items-center justify-center tabular-nums"
                style={tab === item.id
                  ? { background: 'rgba(255,255,255,0.2)', color: 'var(--invert-text, #fff)' }
                  : { background: 'var(--surface)', color: 'var(--text-primary)', border: '1px solid var(--border)' }}
              >
                {tabCount[item.id] || 0}
              </span>
            </button>
          ))}
        </div>
        {canCreate && tab === 'packages' && (
          <button onClick={() => { setPackageCategory(null); setOpen(true) }} className="btn-primary ml-auto px-3 py-2 rounded-xl text-sm inline-flex items-center gap-1.5">
            <Plus size={15} /> New package
          </button>
        )}
      </div>

      {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
      {notice && <p className="text-sm" style={{ color: 'var(--success)' }}>{notice}</p>}

      {tab === 'membership' && (
        <div className="space-y-4">
          <p className="text-[13px] text-fg-muted">A membership is a status, not money. The yearly fee is income. The discount applies to services before wallet and points.</p>
          {canCreate && (
            <form className="glass-card rounded-2xl p-4 flex flex-wrap gap-2 items-end" onSubmit={async (e) => {
              e.preventDefault()
              try {
                await post('/membership-plans', { salonId: desk.salonId, name: planForm.name.trim(), annualFee: Number(planForm.annualFee), discountPercent: Number(planForm.discountPercent) })
                setPlanForm({ name: '', annualFee: '', discountPercent: '10' })
                setNotice('Membership saved')
                load()
              } catch (err) { setError(err.message) }
            }}>
              <label className="block text-[12px] text-fg-muted min-w-[140px]">Plan name
                <input required className="input-field text-sm mt-1" placeholder="Silver" value={planForm.name} onChange={e => setPlanForm(f => ({ ...f, name: e.target.value }))} />
              </label>
              <label className="block text-[12px] text-fg-muted">Yearly fee, ₹
                <span className="block text-[11px]">Paid once for the year. This is income.</span>
                <input required type="number" min="0" className="input-field text-sm mt-1 w-28" value={planForm.annualFee} onChange={e => setPlanForm(f => ({ ...f, annualFee: e.target.value }))} />
              </label>
              <label className="block text-[12px] text-fg-muted">Discount %
                <span className="block text-[11px]">Off services only, before wallet and points.</span>
                <input required type="number" min="0" max="100" className="input-field text-sm mt-1 w-24" value={planForm.discountPercent} onChange={e => setPlanForm(f => ({ ...f, discountPercent: e.target.value }))} />
              </label>
              <button className="btn-primary px-3 py-2 rounded-xl text-sm">Add plan</button>
            </form>
          )}
          <form className="glass-card rounded-2xl p-4 flex flex-wrap gap-2 items-end" onSubmit={async (e) => {
            e.preventDefault()
            try {
              await post('/customer-memberships', memberSale)
              setNotice('Membership sold')
              load()
            } catch (err) { setError(err.message) }
          }}>
            <SearchSelect value={memberSale.customerId} onChange={customerId => setMemberSale(f => ({ ...f, customerId }))} options={customers.map(c => ({ value: c.id, label: c.fullName }))} placeholder="Customer" />
            <SearchSelect value={memberSale.planId} onChange={planId => setMemberSale(f => ({ ...f, planId }))} options={plans.filter(p => p.isActive !== false).map(p => ({ value: p.id, label: `${p.name} · ${p.discountPercent}% off` }))} placeholder="Plan" />
            <button className="btn-primary px-3 py-2 rounded-xl text-sm">Sell for a year</button>
          </form>
          <div>
            <p className="text-[13px] font-semibold text-fg">Membership history</p>
            <p className="text-[12px] text-fg-muted mt-0.5 mb-2">Every year sold at this salon, including memberships that have expired. The fee was income when it was sold.</p>
            <DataTable
              rows={memberships}
              keyField="id"
              empty="No memberships sold yet."
              columns={[
                { key: 'customerName', label: 'Customer', render: row => customerCell(row.customerName, row.customerId) },
                { key: 'planName', label: 'Plan', render: row => `${row.planName} · ${row.discountPercent}% off` },
                { key: 'fee', label: 'Fee paid', align: 'right', render: row => inr.format(row.fee) },
                { key: 'startsAt', label: 'Started', render: row => new Date(row.startsAt).toLocaleDateString('en-IN') },
                { key: 'expiresAt', label: 'Expires', render: row => new Date(row.expiresAt).toLocaleDateString('en-IN') },
                {
                  key: 'status',
                  label: 'Status',
                  render: row => (new Date(row.expiresAt).getTime() > Date.now() && row.status === 'active' ? 'Active' : 'Expired'),
                },
              ]}
            />
          </div>
        </div>
      )}

      {tab === 'packages' && (
        <div className="space-y-4">
          <p className="text-[13px] text-fg-muted">A package is a set of prepaid visits. The customer pays the package price once. That money is not added to their wallet. Each visit covers one service at ₹0 and skips the membership discount. Unused visits expire when the validity ends. The usual validity is 180 days, about 6 months. Loyalty points are earned on the price paid.</p>

          <DataTable
            loading={packages === null}
            rows={packages || []}
            keyField="id"
            empty="No packages yet. Create Silver, Gold, and Diamond first, then sell them."
            columns={[
              { key: 'name', label: 'Package', render: row => <span className="text-fg font-semibold">{row.name}</span> },
              { key: 'services', label: 'Services', render: row => (row.serviceIds || []).map(id => services.find(s => String(s.id) === String(id))?.name).filter(Boolean).join(', ') || '—' },
              { key: 'sessions', label: 'Visits included', align: 'right', render: row => `${row.sessions} visits` },
              { key: 'price', label: 'Price paid', align: 'right', render: row => inr.format(row.price) },
              { key: 'validityDays', label: 'Valid for', align: 'right', render: row => `${row.validityDays} days` },
            ]}
          />

          {(packages || []).some(p => p.isActive) && (
          <form onSubmit={sell} className="glass-card rounded-2xl p-4 flex flex-wrap gap-2 items-end">
            <div className="min-w-[180px] flex-1">
              <p className="text-[12px] text-fg-muted mb-1">Customer</p>
              <SearchSelect
                value={sale.customerId}
                placeholder="Select customer"
                onChange={customerId => setSale(s => ({ ...s, customerId }))}
                options={customers.map(c => ({ value: c.id, label: c.fullName }))}
              />
            </div>
            <div className="min-w-[160px] flex-1">
              <p className="text-[12px] text-fg-muted mb-1">Package</p>
              <SearchSelect
                value={sale.packageId}
                placeholder="Select package"
                onChange={packageId => setSale(s => ({ ...s, packageId }))}
                options={(packages || []).filter(p => p.isActive).map(p => ({
                  value: p.id,
                  label: `${p.name} · ${p.sessions} visits · ${inr.format(p.price)} · valid ${p.validityDays} days`,
                }))}
              />
            </div>
            <button className="btn-primary px-4 py-2 rounded-xl text-sm">Sell package</button>
          </form>
          )}

          <div>
            <p className="text-[13px] font-semibold text-fg mb-2">Sold to customers</p>
            <DataTable
              rows={held}
              keyField="id"
              empty="No packages sold yet."
              columns={[
                { key: 'customerName', label: 'Customer', render: row => customerCell(row.customerName, row.customerId) },
                { key: 'packageName', label: 'Package' },
                {
                  key: 'used',
                  label: 'Visits left',
                  render: row => `${Math.max(0, row.sessionsTotal - row.sessionsUsed)} of ${row.sessionsTotal} visits`,
                },
                { key: 'status', label: 'Status', render: row => row.status },
                {
                  key: 'expiresAt',
                  label: 'Expires',
                  render: row => new Date(row.expiresAt).toLocaleDateString('en-IN'),
                },
              ]}
            />
          </div>
        </div>
      )}

      {tab === 'wallet' && (() => {
        const paid = Math.max(0, Number(topUp.amount) || 0)
        const bonusPercent = Math.max(0, Math.min(100, Number(topUp.bonusPercent) || 0))
        const bonus = Math.round(paid * bonusPercent) / 100
        const credited = Math.round((paid + bonus) * 100) / 100
        return (
        <div className="space-y-4">
          <p className="text-[13px] text-fg-muted">
            Add money the customer can spend later. The amount paid goes into the real wallet. Bonus % adds extra credit on top and is not salon income. A top-up is not a service bill.
          </p>

          <form onSubmit={creditWallet} className="glass-card rounded-2xl p-4 space-y-3 max-w-xl">
            <label className="block text-[12px] text-fg-muted">
              Customer
              <div className="mt-1">
                <SearchSelect
                  value={topUp.customerId}
                  placeholder="Select customer"
                  onChange={customerId => setTopUp(s => ({ ...s, customerId }))}
                  options={customers.map(c => ({
                    value: c.id,
                    label: `${c.fullName} · ${inr.format(c.walletBalance || 0)}`,
                  }))}
                />
              </div>
            </label>
            <div className="grid grid-cols-3 gap-2">
              <label className="block text-[12px] text-fg-muted">
                Amount paid (₹)
                <span className="block text-[11px] mt-0.5">Real money added to the wallet. The customer can spend this later.</span>
                <input
                  required
                  type="number"
                  min="1"
                  step="1"
                  className="input-field text-sm mt-1"
                  value={topUp.amount}
                  onChange={e => setTopUp(s => ({ ...s, amount: e.target.value }))}
                />
              </label>
              <label className="block text-[12px] text-fg-muted">
                Bonus %
                <span className="block text-[11px] mt-0.5">Extra credit on top. This is not salon income.</span>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  className="input-field text-sm mt-1"
                  value={topUp.bonusPercent}
                  onChange={e => setTopUp(s => ({ ...s, bonusPercent: e.target.value }))}
                />
              </label>
              <label className="block text-[12px] text-fg-muted">
                Paid by
                <span className="block text-[11px] mt-0.5">How the customer paid this top-up.</span>
                <select
                  className="input-field text-sm mt-1"
                  value={topUp.payMethod}
                  onChange={e => setTopUp(s => ({ ...s, payMethod: e.target.value }))}
                >
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="card">Card</option>
                </select>
              </label>
            </div>
            {paid > 0 && (
              <div
                className="rounded-xl px-3 py-2.5 text-[13px]"
                style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}
              >
                <p className="text-fg-muted">
                  Pays {inr.format(paid)}
                  <span className="text-fg font-medium"> → wallet gets {inr.format(credited)}</span>
                  {bonusPercent > 0 ? ` (+${inr.format(bonus)} at ${bonusPercent}%)` : ' (no bonus)'}
                </p>
              </div>
            )}
            <button className="btn-primary px-4 py-2.5 rounded-xl text-sm">Add to wallet</button>
          </form>

          <DataTable
            rows={[...customers].sort((a, b) => Number(b.walletBalance || 0) - Number(a.walletBalance || 0)).filter(c => Number(c.walletBalance || 0) > 0)}
            keyField="id"
            empty="No wallet balances yet."
            columns={[
              { key: 'fullName', label: 'Customer', render: row => customerCell(row.fullName, row.id) },
              { key: 'phone', label: 'Phone', render: row => row.phone || '—' },
              { key: 'realWallet', label: 'Actual amount', align: 'right', render: row => inr.format(row.realWallet || 0) },
              { key: 'bonusWallet', label: 'Bonus', align: 'right', render: row => inr.format(row.bonusWallet || 0) },
              { key: 'walletBalance', label: 'Balance', align: 'right', render: row => inr.format(row.walletBalance || 0) },
            ]}
          />
        </div>
        )
      })()}

      {tab === 'loyalty' && loyalty && (() => {
        const earn = Number(loyalty.pointsPerHundred || 0)
        const worth = Number(loyalty.pointValue || 0)
        const sampleBill = 1000
        const samplePoints = Math.floor(sampleBill / 100) * earn
        const sampleOff = samplePoints * worth
        return (
          <div className="space-y-4 max-w-xl">
            <div>
              <p className="text-[15px] font-semibold text-fg">Loyalty points</p>
              <p className="text-[13px] text-fg-muted mt-1">
                Customer gets points after paying a bill. Those points can cut the next bill.
              </p>
            </div>

            <form onSubmit={saveLoyalty} className="glass-card rounded-2xl p-4 space-y-4">
              <label className="block">
                <span className="text-[13px] font-medium text-fg">How many points for every ₹100 spent?</span>
                <span className="block text-[12px] text-fg-muted mt-0.5">Example: 1 means ₹1,000 bill = 10 points</span>
                <input
                  required
                  type="number"
                  min="0"
                  max="100"
                  disabled={!canCreate}
                  className="input-field text-sm mt-2"
                  value={loyalty.pointsPerHundred}
                  onChange={e => setLoyalty(row => ({ ...row, pointsPerHundred: e.target.value }))}
                />
              </label>

              <label className="block">
                <span className="text-[13px] font-medium text-fg">How much ₹ off for 1 point?</span>
                <span className="block text-[12px] text-fg-muted mt-0.5">Example: 1 means 10 points = ₹10 off</span>
                <input
                  required
                  type="number"
                  min="0"
                  step="0.5"
                  disabled={!canCreate}
                  className="input-field text-sm mt-2"
                  value={loyalty.pointValue}
                  onChange={e => setLoyalty(row => ({ ...row, pointValue: e.target.value }))}
                />
              </label>

              <div className="rounded-xl px-3 py-2.5 text-[13px]" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
                <p className="font-medium text-fg">With these settings</p>
                <p className="text-fg-muted mt-1">
                  Pay ₹{sampleBill.toLocaleString('en-IN')} → earn <span className="text-fg font-medium">{samplePoints} points</span>.
                  {' '}Use those points later for <span className="text-fg font-medium">{inr.format(sampleOff)} off</span>.
                </p>
              </div>

              {canCreate && <button className="btn-primary px-4 py-2.5 rounded-xl text-sm">Save loyalty</button>}
            </form>
          </div>
        )
      })()}

      {open && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => { setOpen(false); setPackageCategory(null) }}>
          <form onSubmit={create} onClick={e => e.stopPropagation()} className="glass-card rounded-2xl p-5 w-full max-w-md space-y-3">
            <div className="flex justify-between items-center gap-3">
              <p className="font-semibold text-fg">New package</p>
              <button type="button" aria-label="Close" className="btn-icon-close" onClick={() => { setOpen(false); setPackageCategory(null) }}>
                <X size={17} strokeWidth={2.25} />
              </button>
            </div>
            <label className="block text-[12px] text-fg-muted">
              <span className="block text-[13px] font-semibold text-fg">Package name</span>
              <input required className="input-field text-sm mt-1" placeholder="For example, 6-visit grooming" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value ? e.target.value.charAt(0).toUpperCase() + e.target.value.slice(1) : '' }))} />
            </label>
            <label className="block text-[12px] text-fg-muted">
              <span className="block text-[13px] font-semibold text-fg">Visits</span>
              <span className="block text-[11px] mt-0.5">How many times the customer can use this package.</span>
              <input required type="number" min="1" className="input-field text-sm mt-1" value={form.sessions} onChange={e => setForm(f => ({ ...f, sessions: e.target.value }))} />
            </label>
            <label className="block text-[12px] text-fg-muted">
              <span className="block text-[13px] font-semibold text-fg">Price, ₹</span>
              <span className="block text-[11px] mt-0.5">Paid once for the whole package.</span>
              <input required type="number" min="0" className="input-field text-sm mt-1" value={form.price} onChange={e => setForm(f => ({ ...f, price: e.target.value }))} />
            </label>
            <div className="block text-[12px] text-fg-muted">
              <span className="block text-[13px] font-semibold text-fg">Services this package covers</span>
              <span className="block text-[11px] mt-0.5">A visit can only be used on these services.</span>
              <div className="mt-1 max-h-36 overflow-y-auto rounded-xl p-2 space-y-1" style={{ border: '1px solid var(--border)' }}>
                {!packageCategory ? (
                  [...new Map(services.map(service => {
                    const id = String(service.categoryId || service.category || 'other')
                    return [id, { id, name: service.category || 'Other' }]
                  })).values()].map(category => {
                    const inCategory = services.filter(service => String(service.categoryId || service.category || 'other') === category.id)
                    const selected = inCategory.filter(service => form.serviceIds.some(id => String(id) === String(service.id))).length
                    return (
                      <button
                        key={category.id}
                        type="button"
                        onClick={() => setPackageCategory(category.id)}
                        className="w-full flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-fg"
                      >
                        <span>{category.name}</span>
                        <span className="inline-flex items-center gap-1 text-[11px] text-fg-muted">
                          {selected ? `${selected} selected` : `${inCategory.length}`}
                          <ChevronRight size={14} />
                        </span>
                      </button>
                    )
                  })
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setPackageCategory(null)}
                      className="w-full flex items-center gap-1 rounded-lg px-1 py-1 text-left text-[13px] font-semibold text-fg"
                    >
                      <ChevronLeft size={16} />
                      {services.find(service => String(service.categoryId || service.category || 'other') === packageCategory)?.category || 'Back'}
                    </button>
                    {services.filter(service => String(service.categoryId || service.category || 'other') === packageCategory).map(service => {
                      const on = form.serviceIds.some(id => String(id) === String(service.id))
                      return (
                        <label key={service.id} className="flex items-center gap-2 text-[13px] text-fg px-1">
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() => setForm(f => ({
                              ...f,
                              serviceIds: on ? f.serviceIds.filter(id => String(id) !== String(service.id)) : [...f.serviceIds, service.id],
                            }))}
                          />
                          {service.name}
                        </label>
                      )
                    })}
                  </>
                )}
              </div>
            </div>
            <label className="block text-[12px] text-fg-muted">
              <span className="block text-[13px] font-semibold text-fg">Valid for, days</span>
              <span className="block text-[11px] mt-0.5">Unused visits expire after this many days. 180 days is about 6 months.</span>
              <input required type="number" min="1" className="input-field text-sm mt-1" value={form.validityDays} onChange={e => setForm(f => ({ ...f, validityDays: e.target.value }))} />
            </label>
            <p className="text-[12px] text-fg-2 rounded-xl px-3 py-2" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
              {(form.name || 'This package').trim()} includes {Number(form.sessions) || 0} visits for {inr.format(Number(form.price) || 0)}. Unused visits expire after {Number(form.validityDays) || 0} days.
            </p>
            <button className="btn-primary w-full py-2.5 rounded-xl text-sm">Save package</button>
          </form>
        </div>
      )}
    </div>
  )
}
