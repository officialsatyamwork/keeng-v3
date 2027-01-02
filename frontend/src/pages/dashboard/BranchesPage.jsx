import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Plus, X, Loader2, Power, LayoutDashboard, Lock } from 'lucide-react'
import { del, get, patch, post } from '../../lib/api'
import { deskPath } from '../../lib/paths'
import CitySelect from '../../components/ui/CitySelect'
import DataTable from '../../components/ui/DataTable'
import { useAuth } from '../../store/auth'
import StoresArchive from './StoresArchive'
import useOverlayLock from '../../hooks/useOverlayLock'

const emptyForm = { name: '', city: '', address: '', phone: '', opensAt: '', closesAt: '', closedWeekdays: [] }
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

export default function BranchesPage() {
  const user = useAuth(s => s.user)
  const featureState = useAuth(s => s.featureState)
  const bootstrap = useAuth(s => s.bootstrap)
  const setSalon = useAuth(s => s.setSalon)
  const navigate = useNavigate()
  const isOwner = user?.role === 'platform_admin'
  const isSuper = user?.role === 'super_admin'
  const branchState = featureState('branches')
  const branchLocked = branchState?.allowed === false
  const canUpgrade = branchLocked
    && ['super_admin', 'platform_admin'].includes(user?.role)
    && !user?.isMasterAdmin
  const [branches, setBranches] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(emptyForm)
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  useOverlayLock(showModal)

  const load = useCallback(() => {
    setLoadError('')
    get('/salons').then(setBranches).catch(e => setLoadError(e.message))
  }, [])
  useEffect(load, [load])

  const validate = () => {
    const e = {}
    if (!form.name.trim()) e.name = 'Required'
    if (!form.city.trim()) e.city = 'Required'
    if (!form.address.trim()) e.address = 'Required'
    if (!form.phone.trim()) e.phone = 'Required'
    else if (!/^\d{10}$/.test(form.phone)) e.phone = 'Enter a 10-digit number'
    return e
  }

  const close = () => { setShowModal(false); setEditing(null); setErrors({}); setFormError(''); setForm(emptyForm) }

  const openEdit = (branch) => {
    setEditing(branch)
    setForm({
      name: branch.name || '',
      city: branch.city || '',
      address: branch.address || '',
      phone: String(branch.phone || '').replace(/\D/g, '').slice(0, 10),
      opensAt: String(branch.opensAt || '').slice(0, 5),
      closesAt: String(branch.closesAt || '').slice(0, 5),
      closedWeekdays: (branch.closedWeekdays || []).map(String),
    })
    setShowModal(true)
  }

  const handleAdd = async (e) => {
    e.preventDefault()
    const errs = validate()
    setErrors(errs)
    if (Object.keys(errs).length) return
    setSaving(true); setFormError('')
    const payload = {
      ...form,
      opensAt: form.opensAt || null,
      closesAt: form.closesAt || null,
      closedWeekdays: (form.closedWeekdays || []).map(Number),
    }
    try {
      if (editing) {
        const updated = await patch(`/salons/${editing.id}`, payload)
        setBranches(list => list.map(item => item.id === editing.id ? { ...item, ...updated } : item))
      } else {
        const created = await post('/salons', payload)
        setBranches(b => [...(b || []), created])
      }
      close()
      bootstrap()
    } catch (err) {
      setFormError(err.message); setErrors(err.fields || {})
    } finally {
      setSaving(false)
    }
  }

  const toggleStatus = async (b) => {
    try {
      const updated = b.status === 'active'
        ? (await del(`/salons/${b.id}`), { ...b, status: 'inactive' })
        : await patch(`/salons/${b.id}`, { status: 'active' })
      setBranches(list => list.map(x => x.id === b.id ? { ...x, ...updated } : x))
    } catch (err) {
      setLoadError(err.message)
    }
  }

  if (isOwner) return <StoresArchive />

  if (branchLocked) {
    return (
      <div className="glass-card rounded-2xl p-10 text-center max-w-md mx-auto mt-10">
        <Lock size={28} className="mx-auto mb-3 text-fg-muted" />
        <p className="text-fg font-semibold mb-1">Branches require the Pro Plan</p>
        <p className="text-fg-muted text-sm mb-1">{branchState?.message || 'Upgrade to manage multiple branches.'}</p>
        <p className="text-fg-muted text-xs mb-4">Your existing branch data is safe and will be restored when you upgrade.</p>
        {canUpgrade && (
          <Link to="/pricing" className="btn-primary inline-flex px-4 py-2.5 rounded-xl text-sm">Upgrade to Pro</Link>
        )}
      </div>
    )
  }

  if (!branches && !loadError) {
    return <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">{[0, 1, 2].map(i => <div key={i} className="glass rounded-2xl h-44 animate-pulse" />)}</div>
  }

  const list = branches || []
  const showRevenue = list.some(b => b.revenue !== null && b.revenue !== undefined)
  const totalRevenue = list.reduce((s, b) => s + (b.revenue || 0), 0)
  const totalStaff = list.reduce((s, b) => s + b.staff, 0)

  return (
    <div className="space-y-6">
      <p className="text-[13px] text-fg-muted">Each branch is one salon. Bookings, bills, staff, and stock belong to that branch and are not shared with the others.</p>
      {loadError && (
        <div role="alert" className="rounded-xl px-4 py-3 text-sm flex items-center justify-between" style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}>
          {loadError} <button onClick={load} className="underline">Retry</button>
        </div>
      )}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div className="flex gap-4 flex-wrap">
          {[
            { label: 'Branches', value: list.length },
            { label: 'Team', value: totalStaff },
            ...(showRevenue ? [{ label: 'Revenue', value: inr.format(totalRevenue) }] : []),
          ].map(s => (
            <div key={s.label} className="glass rounded-xl px-6 py-3.5 min-w-[140px] sm:min-w-[160px]">
              <p className="text-xl font-black text-fg">{s.value}</p>
              <p className="text-fg-muted text-xs">{s.label}</p>
            </div>
          ))}
        </div>
        {isSuper && (user.branchLimit == null || list.length < user.branchLimit) && (
          <button
            type="button"
            onClick={() => setShowModal(true)}
            className="btn-primary px-3.5 py-2 rounded-xl text-[13px] inline-flex items-center gap-1.5"
          >
            <Plus size={15} /> Add branch
          </button>
        )}
      </div>

      <DataTable
        loading={branches === null}
        rows={list}
        keyField="id"
        empty="No branches yet."
        columns={[
          {
            key: 'name',
            label: 'Name',
            render: b => (
              <div className={b.status !== 'active' ? 'opacity-60' : undefined}>
                <p className="font-bold text-fg">{b.name}</p>
                {b.address && <p className="text-[12px] text-fg-muted truncate">{b.address}</p>}
              </div>
            ),
          },
          { key: 'city', label: 'City' },
          { key: 'phone', label: 'Phone', render: b => b.phone || '—' },
          { key: 'staff', label: 'Team', align: 'right' },
          { key: 'appointments', label: 'Appts', align: 'right' },
          ...(showRevenue ? [{
            key: 'revenue',
            label: 'Revenue',
            align: 'right',
            render: b => inr.format(b.revenue || 0),
          }] : []),
          {
            key: 'status',
            label: 'Status',
            render: b => (
              <span className="text-xs px-2 py-1 rounded-full capitalize"
                style={b.status === 'active' ? { background: 'var(--success-soft)', color: 'var(--success)' } : { background: 'var(--surface)', color: 'var(--text-muted)' }}>
                {b.status}
              </span>
            ),
          },
          {
            key: 'actions',
            label: 'Actions',
            render: b => (
              <div className="flex flex-wrap gap-2" onClick={e => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => { setSalon(b.id); navigate(deskPath(user)) }}
                  className="btn-ghost text-[12px] px-2 py-1 rounded-lg inline-flex items-center gap-1"
                >
                  <LayoutDashboard size={12} /> Dashboard
                </button>
                {(isSuper || user?.role === 'admin') && (
                  <button type="button" onClick={() => openEdit(b)} className="btn-ghost text-[12px] px-2 py-1 rounded-lg">
                    Edit
                  </button>
                )}
                {isOwner && (
                  <button type="button" onClick={() => toggleStatus(b)} className="btn-ghost text-[12px] px-2 py-1 rounded-lg inline-flex items-center gap-1">
                    <Power size={12} /> {b.status === 'active' ? 'Deactivate' : 'Reactivate'}
                  </button>
                )}
              </div>
            ),
          },
        ]}
      />

      {showModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[env(safe-area-inset-top,0px)]" role="dialog" aria-modal="true">
          <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }}
            className="rounded-t-2xl sm:rounded-2xl w-full max-w-md max-h-[100dvh] sm:max-h-[min(92dvh,100%)] flex flex-col overflow-hidden" style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}>
            <div className="flex-none flex items-center justify-between px-6 pt-6 pb-3">
              <h2 className="text-lg font-bold text-fg">{editing ? 'Edit branch' : 'Add branch'}</h2>
              <button type="button" onClick={close} className="btn-icon-close" aria-label="Close"><X size={17} strokeWidth={2.25} /></button>
            </div>
            <form onSubmit={handleAdd} className="flex-1 min-h-0 flex flex-col overflow-hidden" noValidate>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-6 pb-4 space-y-4">
              {formError && <p className="text-sm" style={{ color: 'var(--danger)' }}>{formError}</p>}
              {[
                { key: 'name', label: 'Branch name', placeholder: 'e.g. Glow Salon - Juhu' },
                { key: 'address', label: 'Address', placeholder: 'Full address' },
              ].map(f => (
                <div key={f.key}>
                  <label className="text-sm text-fg-2 block mb-1" htmlFor={`b-${f.key}`}>{f.label}</label>
                  <input id={`b-${f.key}`} value={form[f.key]} onChange={e => setForm({ ...form, [f.key]: e.target.value })}
                    placeholder={f.placeholder} className={`input-field text-sm ${errors[f.key] ? 'input-error' : ''}`} />
                  {errors[f.key] && <p className="text-xs mt-1" style={{ color: 'var(--danger)' }}>{errors[f.key]}</p>}
                </div>
              ))}
              <div>
                <label className="text-sm text-fg-2 block mb-1">City</label>
                <CitySelect value={form.city} onChange={city => setForm({ ...form, city })} />
                {errors.city && <p className="text-xs mt-1" style={{ color: 'var(--danger)' }}>{errors.city}</p>}
              </div>
              <div>
                <label className="text-sm text-fg-2 block mb-1" htmlFor="b-phone">Phone</label>
                <input id="b-phone" inputMode="numeric" value={form.phone} placeholder="10-digit number"
                  onChange={e => setForm({ ...form, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                  className={`input-field text-sm ${errors.phone ? 'input-error' : ''}`} />
                {errors.phone && <p className="text-xs mt-1" style={{ color: 'var(--danger)' }}>{errors.phone}</p>}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm text-fg-2 block mb-1" htmlFor="b-opens">Opens</label>
                  <input id="b-opens" type="time" value={form.opensAt} onChange={e => setForm({ ...form, opensAt: e.target.value })} className="input-field text-sm" />
                </div>
                <div>
                  <label className="text-sm text-fg-2 block mb-1" htmlFor="b-closes">Closes</label>
                  <input id="b-closes" type="time" value={form.closesAt} onChange={e => setForm({ ...form, closesAt: e.target.value })} className="input-field text-sm" />
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[['0', 'Mon'], ['1', 'Tue'], ['2', 'Wed'], ['3', 'Thu'], ['4', 'Fri'], ['5', 'Sat'], ['6', 'Sun']].map(([id, label]) => {
                  const closed = (form.closedWeekdays || []).includes(id)
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setForm({ ...form, closedWeekdays: closed ? form.closedWeekdays.filter(day => day !== id) : [...(form.closedWeekdays || []), id] })}
                      className="px-2.5 h-7 rounded-full text-[11px] font-semibold"
                      style={closed
                        ? { background: 'var(--text-primary)', color: '#fff' }
                        : { border: '1px solid var(--border)' }}
                    >
                      {closed ? `${label} closed` : label}
                    </button>
                  )
                })}
              </div>
            </div>
              <div className="flex-none flex gap-3 px-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]" style={{ borderTop: '1px solid var(--border)' }}>
                <button type="button" onClick={close} className="flex-1 btn-ghost py-2.5 rounded-xl text-sm font-medium">Cancel</button>
                <button type="submit" disabled={saving} className="flex-1 btn-primary py-2.5 rounded-xl text-sm font-medium flex items-center justify-center gap-2">
                  {saving && <Loader2 size={15} className="animate-spin" />} {editing ? 'Save branch' : 'Add branch'}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </div>
  )
}
