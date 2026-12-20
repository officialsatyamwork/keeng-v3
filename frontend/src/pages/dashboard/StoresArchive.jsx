import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, Plus, Search, Trash2, Users } from 'lucide-react'
import { del, get, post } from '../../lib/api'
import { ROLE_LABELS } from '../../store/auth'

const emptyForm = { tenantId: '', name: '', city: '', address: '', phone: '' }

function fmtRenewal(value) {
  if (!value) return '—'
  return new Date(value).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
}

function planLabel(plan) {
  return plan === 'pro' ? 'Pro' : 'Free'
}

function statusLabel(status) {
  return String(status || '—').replace('_', ' ')
}

function matchesQuery(group, query) {
  if (!query) return true
  const hay = [
    group.superAdminName,
    group.superAdminEmail,
    group.superAdminHex,
    group.businessName,
    ...(group.branches || []).flatMap(branch => [
      branch.name,
      branch.city,
      branch.address,
      ...(branch.employees || []).flatMap(employee => [employee.name, employee.email, employee.role]),
    ]),
  ]
  return hay.some(value => String(value || '').toLowerCase().includes(query))
}

function StatusBadge({ status }) {
  const active = String(status || '').toLowerCase() === 'active'
  return (
    <span
      className="badge capitalize"
      style={active
        ? { background: 'var(--success-soft)', color: 'var(--success)' }
        : { background: 'var(--surface)', color: 'var(--text-muted)' }}
    >
      {statusLabel(status)}
    </span>
  )
}

function PlanBadge({ plan }) {
  const pro = plan === 'pro'
  return (
    <span
      className="badge"
      style={pro
        ? { background: 'rgba(6,118,71,0.12)', color: 'var(--success)' }
        : { background: 'rgba(138,138,135,0.14)', color: 'var(--ink-subtle)' }}
    >
      {planLabel(plan)}
    </span>
  )
}

export default function StoresArchive() {
  const [groups, setGroups] = useState(null)
  const [salons, setSalons] = useState([])
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [showAdd, setShowAdd] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [openIds, setOpenIds] = useState(() => new Set())

  const load = () => {
    Promise.all([
      get('/platform/store-archive'),
      get('/salons?includeInactive=false'),
    ])
      .then(([archive, salonRows]) => {
        setGroups(archive.items || [])
        setSalons(Array.isArray(salonRows) ? salonRows : [])
      })
      .catch(e => setError(e.message))
  }

  useEffect(() => { load() }, [])

  const businesses = useMemo(() => {
    const map = new Map()
    for (const salon of salons) {
      if (salon.tenantId && !map.has(salon.tenantId)) {
        map.set(salon.tenantId, salon.businessName || salon.name)
      }
    }
    for (const group of groups || []) {
      if (group.tenantId && !map.has(group.tenantId)) {
        map.set(group.tenantId, group.businessName)
      }
    }
    return [...map.entries()].map(([id, name]) => ({ id, name }))
  }, [salons, groups])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (groups || []).filter(group => matchesQuery(group, q))
  }, [groups, query])

  useEffect(() => {
    const q = query.trim().toLowerCase()
    if (!q) return
    setOpenIds(prev => {
      const next = new Set(prev)
      for (const group of visible) next.add(group.groupKey)
      return next
    })
  }, [query, visible])

  const toggle = (key) => {
    setOpenIds(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const removeStore = async (branch) => {
    if (!window.confirm(`Remove “${branch.name}” from the archive? It will be deactivated.`)) return
    setError('')
    try {
      await del(`/salons/${branch.id}`)
      load()
    } catch (e) {
      setError(e.message)
    }
  }

  const addStore = async (e) => {
    e.preventDefault()
    setFormError('')
    if (!form.tenantId || !form.name.trim() || !form.city.trim() || !form.address.trim() || !/^\d{10}$/.test(form.phone)) {
      setFormError('Pick a business and enter the store name, city, address, and 10-digit phone.')
      return
    }
    setSaving(true)
    try {
      await post('/salons', {
        tenantId: form.tenantId,
        name: form.name.trim(),
        city: form.city.trim(),
        address: form.address.trim(),
        phone: form.phone,
      })
      setForm(emptyForm)
      setShowAdd(false)
      load()
    } catch (err) {
      setFormError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="type-h2 text-fg">Store archive</h2>
          <p className="type-body text-fg-2 mt-1">Each Super Admin account, with branches and employees underneath.</p>
        </div>
        <button type="button" className="btn-primary px-3 py-2 rounded-xl text-sm inline-flex items-center gap-1.5" onClick={() => setShowAdd(v => !v)}>
          <Plus size={14} /> Add store
        </button>
      </div>

      {showAdd && (
        <form onSubmit={addStore} className="rounded-2xl p-4 space-y-3" style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}>
          <p className="text-sm font-semibold text-fg">Add a store to a client business</p>
          <select className="input-field text-sm" value={form.tenantId} onChange={e => setForm(f => ({ ...f, tenantId: e.target.value }))}>
            <option value="">Pick a business</option>
            {businesses.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <input className="input-field text-sm" placeholder="Store name" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
          <input className="input-field text-sm" placeholder="City" value={form.city} onChange={e => setForm(f => ({ ...f, city: e.target.value }))} />
          <input className="input-field text-sm" placeholder="Address" value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} />
          <input className="input-field text-sm" placeholder="10-digit phone" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))} />
          {formError && <p className="text-sm" style={{ color: 'var(--danger)' }}>{formError}</p>}
          <button disabled={saving} className="btn-primary px-3 py-2 rounded-xl text-sm">{saving ? 'Saving…' : 'Save store'}</button>
        </form>
      )}

      <div className="relative">
        <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Super Admin, store, city, or employee…"
          className="input-field pl-11 text-[15px]"
          style={{ minHeight: 52, borderRadius: 14 }}
        />
      </div>

      {error && (
        <p role="alert" className="text-[13px] rounded-xl px-3 py-2.5" style={{ color: 'var(--danger)', background: 'var(--danger-soft)' }}>
          {error}
        </p>
      )}

      {!groups && !error && <div className="h-40 rounded-2xl animate-pulse" style={{ background: 'var(--surface)' }} />}

      {groups && visible.length === 0 && (
        <div className="px-3 py-8 text-center text-sm text-fg-muted rounded-2xl" style={{ border: '1px solid var(--card-border)', background: 'var(--card-bg)' }}>
          No Super Admin account matches that search.
        </div>
      )}

      {groups && visible.length > 0 && (
        <>
          <div className="hidden md:block rounded-2xl overflow-hidden" style={{ border: '1px solid var(--card-border)', background: 'var(--card-bg)' }}>
            <div className="overflow-x-auto">
              <table className="w-full data-table text-sm">
                <thead>
                  <tr>
                    <th className="text-left">Super Admin</th>
                    <th className="text-left">Branches</th>
                    <th className="text-left">Employees</th>
                    <th className="text-left">Plan</th>
                    <th className="text-left">Status</th>
                    <th className="text-left">Renewal</th>
                    <th className="text-right w-10" />
                  </tr>
                </thead>
                <tbody>
                  {visible.map(group => {
                    const open = openIds.has(group.groupKey)
                    return (
                      <Fragment key={group.groupKey}>
                        <tr
                          className="cursor-pointer"
                          onClick={() => toggle(group.groupKey)}
                          style={{ background: open ? 'var(--surface)' : undefined }}
                        >
                          <td>
                            <p className="font-semibold text-fg">{group.superAdminName}</p>
                            <p className="text-fg-muted text-xs truncate">{[group.superAdminEmail, group.businessName].filter(Boolean).join(' · ')}</p>
                            {group.superAdminHex && <p className="text-fg-muted text-[11px] font-mono">{group.superAdminHex}</p>}
                          </td>
                          <td>{group.branchCount}</td>
                          <td>{group.employeeCount}</td>
                          <td><PlanBadge plan={group.plan} /></td>
                          <td><StatusBadge status={group.subscriptionStatus} /></td>
                          <td className="whitespace-nowrap">{fmtRenewal(group.renewalAt)}</td>
                          <td className="text-right">
                            <button
                              type="button"
                              aria-expanded={open}
                              aria-label={open ? `Collapse ${group.superAdminName}` : `Expand ${group.superAdminName}`}
                              onClick={e => { e.stopPropagation(); toggle(group.groupKey) }}
                              className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-fg hover:bg-fg/5"
                            >
                              <ChevronDown size={16} className={`transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
                            </button>
                          </td>
                        </tr>
                        <AnimatePresence initial={false}>
                          {open && (
                            <tr>
                              <td colSpan={7} className="p-0">
                                <motion.div
                                  initial={{ height: 0, opacity: 0 }}
                                  animate={{ height: 'auto', opacity: 1 }}
                                  exit={{ height: 0, opacity: 0 }}
                                  transition={{ duration: 0.22, ease: 'easeOut' }}
                                  className="overflow-hidden"
                                >
                                  <div className="px-3 py-2" style={{ background: 'var(--bg-2)' }}>
                                    <table className="w-full data-table text-sm">
                                      <thead>
                                        <tr>
                                          <th className="text-left pl-8">Branch</th>
                                          <th className="text-left">Employees</th>
                                          <th className="text-left">Plan</th>
                                          <th className="text-left">Status</th>
                                          <th className="text-left">Renewal</th>
                                          <th className="text-right">Actions</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {group.branches.map(branch => (
                                          <Fragment key={branch.id}>
                                            <tr style={{ background: 'var(--card-bg)' }}>
                                              <td className="pl-8">
                                                <p className="font-semibold text-fg">{branch.name}</p>
                                                <p className="text-fg-muted text-xs">{[branch.address, branch.city, branch.phone].filter(Boolean).join(' · ') || '—'}</p>
                                              </td>
                                              <td>{branch.employeeCount}</td>
                                              <td><PlanBadge plan={branch.plan} /></td>
                                              <td><StatusBadge status={branch.status} /></td>
                                              <td className="whitespace-nowrap">{fmtRenewal(branch.renewalAt)}</td>
                                              <td className="text-right">
                                                <button
                                                  type="button"
                                                  title={`Remove ${branch.name}`}
                                                  onClick={e => { e.stopPropagation(); removeStore(branch) }}
                                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[12px] font-medium"
                                                  style={{ color: 'var(--danger)' }}
                                                >
                                                  <Trash2 size={13} /> Remove
                                                </button>
                                              </td>
                                            </tr>
                                            {(branch.employees || []).length === 0 && (
                                              <tr style={{ background: 'var(--surface)' }}>
                                                <td colSpan={6} className="pl-14 text-xs text-fg-muted">No employees on this branch yet.</td>
                                              </tr>
                                            )}
                                            {(branch.employees || []).map(employee => (
                                              <tr key={employee.id} style={{ background: 'var(--surface)' }}>
                                                <td className="pl-14">
                                                  <p className="text-sm text-fg">{employee.name}</p>
                                                  <p className="text-[11px] text-fg-muted">{employee.email} · {ROLE_LABELS[employee.role] || employee.role}</p>
                                                </td>
                                                <td colSpan={4} />
                                                <td className="text-right">
                                                  <Link
                                                    to={`/dashboard/settings?tab=team&q=${encodeURIComponent(employee.email)}`}
                                                    className="inline-flex items-center gap-1 text-[12px] font-medium"
                                                    style={{ color: 'var(--brand)' }}
                                                    onClick={e => e.stopPropagation()}
                                                  >
                                                    <Users size={13} /> Manage
                                                  </Link>
                                                </td>
                                              </tr>
                                            ))}
                                          </Fragment>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </motion.div>
                              </td>
                            </tr>
                          )}
                        </AnimatePresence>
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="md:hidden space-y-2.5">
            {visible.map(group => {
              const open = openIds.has(group.groupKey)
              return (
                <div key={group.groupKey} className="rounded-2xl overflow-hidden" style={{ border: '1px solid var(--card-border)', background: 'var(--card-bg)' }}>
                  <button type="button" className="w-full text-left p-3.5" onClick={() => toggle(group.groupKey)} aria-expanded={open}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-fg">{group.superAdminName}</p>
                        <p className="text-xs text-fg-muted mt-0.5">{group.superAdminEmail || group.businessName}</p>
                      </div>
                      <ChevronDown size={16} className={`mt-1 flex-shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-[12px]">
                      <p className="text-fg-muted">Branches <span className="text-fg font-medium">{group.branchCount}</span></p>
                      <p className="text-fg-muted">Employees <span className="text-fg font-medium">{group.employeeCount}</span></p>
                      <div><PlanBadge plan={group.plan} /></div>
                      <div><StatusBadge status={group.subscriptionStatus} /></div>
                    </div>
                  </button>
                  <AnimatePresence initial={false}>
                    {open && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.22, ease: 'easeOut' }}
                        className="overflow-hidden"
                      >
                        <div className="px-3 pb-3 space-y-2" style={{ background: 'var(--bg-2)' }}>
                          {group.branches.map(branch => (
                            <div key={branch.id} className="rounded-xl p-3 ml-3" style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}>
                              <p className="font-semibold text-fg">{branch.name}</p>
                              <p className="text-xs text-fg-muted">{[branch.address, branch.city].filter(Boolean).join(' · ') || '—'}</p>
                              <div className="mt-2 flex flex-wrap items-center gap-2">
                                <PlanBadge plan={branch.plan} />
                                <StatusBadge status={branch.status} />
                                <span className="text-xs text-fg-muted">{branch.employeeCount} employees</span>
                              </div>
                              <div className="mt-2 space-y-1.5">
                                {(branch.employees || []).map(employee => (
                                  <Link
                                    key={employee.id}
                                    to={`/dashboard/settings?tab=team&q=${encodeURIComponent(employee.email)}`}
                                    className="block rounded-lg px-2.5 py-2"
                                    style={{ background: 'var(--surface)' }}
                                  >
                                    <p className="text-sm text-fg">{employee.name}</p>
                                    <p className="text-[11px] text-fg-muted">{ROLE_LABELS[employee.role] || employee.role} · Manage</p>
                                  </Link>
                                ))}
                              </div>
                              <button
                                type="button"
                                onClick={() => removeStore(branch)}
                                className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium"
                                style={{ color: 'var(--danger)' }}
                              >
                                <Trash2 size={13} /> Remove branch
                              </button>
                            </div>
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
