import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Loader2, Lock, Plus, X } from 'lucide-react'
import { del, download, get, patch, post, put } from '../../lib/api'
import DataTable from '../../components/ui/DataTable'
import SearchSelect from '../../components/ui/SearchSelect'
import { ROLE_LABELS, useAuth } from '../../store/auth'
import { SalonPicker, inr, useDeskSalon } from './useDeskSalon.jsx'

function ProLock({ message }) {
  const [tip, setTip] = useState(false)
  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        aria-label="Pro feature"
        onClick={() => setTip(t => !t)}
        className="inline-flex items-center justify-center w-5 h-5 rounded-full ml-1"
        style={{ background: 'var(--surface-2)', color: 'var(--text-muted)' }}
      >
        <Lock size={10} strokeWidth={2.5} />
      </button>
      {tip && (
        <span
          className="absolute z-50 bottom-full left-1/2 -translate-x-1/2 mb-2 w-52 rounded-xl px-3 py-2 text-[11px] text-center shadow-lg"
          style={{ background: 'var(--card-bg)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
        >
          {message || 'Available on the Pro Plan.'}
          <Link to="/pricing" className="block mt-1 font-semibold" style={{ color: 'var(--brand)' }}>Upgrade to Pro →</Link>
        </span>
      )}
    </span>
  )
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const emptyInvite = { fullName: '', email: '', phone: '', jobTitle: '', role: 'staff' }

// Roles a given actor can assign when inviting from the Staff page.
function staffRoleChoices(actorRole) {
  const map = {
    platform_admin: ['manager', 'staff'],
    super_admin: ['manager', 'staff'],
    admin: ['manager', 'staff'],
    manager: ['staff'],
  }
  return map[actorRole] || ['staff']
}

function monthKey() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

export default function StaffPage() {
  const user = useAuth(s => s.user)
  const role = user?.role
  const homeOn = user?.featureFlags?.homeService !== false
  const canEdit = ['super_admin', 'admin', 'manager', 'employee'].includes(role)
  const canManage = ['platform_admin', 'super_admin', 'admin', 'manager'].includes(role)
  const roleChoices = staffRoleChoices(role)
  // Staff name and role stay on the trial. Payroll columns need a paid Pro plan.
  const paid = user?.subscription?.status === 'active' || Boolean(user?.subscription?.prepaid)
  const payrollLocked = !user?.isMasterAdmin && !paid
  const lockMsg = 'Payroll and commission are available on the Pro Plan.'
  const desk = useDeskSalon()
  const [rows, setRows] = useState(null)
  const [services, setServices] = useState([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [leaveDay, setLeaveDay] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(emptyInvite)
  const [fieldErrors, setFieldErrors] = useState({})
  const [saving, setSaving] = useState(false)
  // When invite hits email_taken for an active user, offer to assign them instead.
  const [assignExisting, setAssignExisting] = useState(null) // { id, fullName, email, role, salonIds }
  const [salaryFor, setSalaryFor] = useState(null)
  const [salaryValue, setSalaryValue] = useState('')
  const [salarySaving, setSalarySaving] = useState(false)

  const load = useCallback(() => {
    if (!desk.salonId) return
    get(`/staff?salonId=${desk.salonId}`).then(setRows).catch(e => setError(e.message))
    get(`/services?salonId=${desk.salonId}`).then(setServices).catch(() => setServices([]))
  }, [desk.salonId])
  useEffect(load, [load])

  const savePlan = async (person, extra) => {
    try {
      await patch(`/staff/${person.userId}?salonId=${desk.salonId}`, extra)
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const saveShift = async (person, weekday, startTime, endTime) => {
    const clip = value => String(value).slice(0, 5)
    const shifts = (person.shifts || []).filter(s => s.weekday !== weekday)
    if (startTime && endTime) shifts.push({ weekday, startTime: clip(startTime), endTime: clip(endTime) })
    try {
      await put(`/staff/${person.userId}/shifts`, { salonId: desk.salonId, shifts })
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const saveBreak = async (person, weekday, startTime, endTime) => {
    const clip = value => String(value).slice(0, 5)
    const breaks = (person.breaks || []).filter(s => s.weekday !== weekday)
    if (startTime && endTime) breaks.push({ weekday, startTime: clip(startTime), endTime: clip(endTime) })
    try {
      await put(`/staff/${person.userId}/breaks`, { salonId: desk.salonId, breaks })
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const saveSkills = async (person, serviceIds) => {
    try {
      await put(`/staff/${person.userId}/skills`, { salonId: desk.salonId, serviceIds })
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const addLeave = async (person) => {
    if (!leaveDay) return
    try {
      await post(`/staff/${person.userId}/leave`, { salonId: desk.salonId, day: leaveDay })
      setLeaveDay('')
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const payMonth = async (person) => {
    try {
      await post(`/staff/${person.userId}/payout`, { salonId: desk.salonId, month: monthKey() })
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const openSalary = (row) => {
    setSalaryFor(row)
    setSalaryValue(row.baseSalary ? String(row.baseSalary) : '')
    setError('')
  }

  const saveSalary = async (e) => {
    e.preventDefault()
    if (!salaryFor) return
    const amount = Number(salaryValue)
    if (!Number.isFinite(amount) || amount < 0) {
      setError('Enter a salary amount')
      return
    }
    setSalarySaving(true)
    try {
      await patch(`/staff/${salaryFor.userId}?salonId=${desk.salonId}`, { baseSalary: amount })
      setSalaryFor(null)
      load()
    } catch (err) {
      setError(err.message)
    } finally {
      setSalarySaving(false)
    }
  }

  const inviteStaff = async (e) => {
    e.preventDefault()
    const errs = {}
    if (!form.fullName.trim()) errs.fullName = 'Required'
    if (!/\S+@\S+\.\S+/.test(form.email)) errs.email = 'Enter a valid email'
    if (form.phone && !/^\d{10}$/.test(form.phone)) errs.phone = 'Enter a 10-digit number'
    if (!desk.salonId) errs.salon = 'Pick a salon first'
    setFieldErrors(errs)
    if (Object.keys(errs).length) return
    setSaving(true)
    setError('')
    try {
      const created = await post('/users', {
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        phone: form.phone || null,
        role: form.role,
        jobTitle: form.jobTitle.trim() || null,
        salonIds: [desk.salonId],
      })
      setOpen(false)
      setForm(emptyInvite)
      setFieldErrors({})
      setNotice(`Invite sent to ${created.email}`)
      setTimeout(() => setNotice(''), 3500)
      load()
    } catch (err) {
      if (err.code === 'email_taken') {
        // Look up the existing user and offer to assign them to this salon.
        try {
          const list = await get('/users?pageSize=100')
          const existing = (list.items || []).find(
            u => (u.email || '').toLowerCase() === form.email.trim().toLowerCase()
          )
          if (existing) {
            setAssignExisting({ ...existing, pendingSalonId: desk.salonId })
            setOpen(false)
            setError('')
            return
          }
        } catch { /* fall through */ }
        setFieldErrors({ email: err.message })
      } else {
        setFieldErrors(err.fields || {})
      }
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const doAssignExisting = async () => {
    if (!assignExisting?.pendingSalonId) return
    setSaving(true); setError('')
    try {
      await post(`/users/${assignExisting.id}/assign-salon`, { salonIds: [assignExisting.pendingSalonId] })
      setAssignExisting(null)
      setNotice(`${assignExisting.fullName} assigned to this salon`)
      setTimeout(() => setNotice(''), 3500)
      load()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const people = rows || []
  const person = people.find(p => p.userId === selectedId) || null
  const monthTotals = people.reduce((sum, row) => ({
    salary: sum.salary + (Number(row.salaryPay) || 0),
    commission: sum.commission + (Number(row.servicePay) || 0) + (Number(row.productPay) || 0),
    incentive: sum.incentive + (Number(row.incentive) || 0),
    advance: sum.advance + (Number(row.advance) || 0),
    total: sum.total + (Number(row.monthPay) || 0),
  }), { salary: 0, commission: 0, incentive: 0, advance: 0, total: 0 })

  return (
    <div className="space-y-5">
      <p className="text-[13px] text-fg-muted">
        {payrollLocked
          ? 'People who do the work. Month pay, commission, payout status, home availability, and staff editing are on the Pro Plan.'
          : 'People who do the work, and how they are paid. Tick Available for home so they appear on a home booking. Commission is counted from paid service and product lines on bills.'}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <SalonPicker {...desk} />
        {canManage && (
          <button
            type="button"
            disabled={!desk.salonId}
            onClick={() => {
              setForm({ ...emptyInvite, role: roleChoices[0] || 'staff' })
              setFieldErrors({})
              setError('')
              setOpen(true)
            }}
            className="btn-primary ml-auto px-3 py-2 rounded-xl text-sm inline-flex items-center gap-1.5"
          >
            <Plus size={15} /> Add staff
          </button>
        )}
      </div>
      {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
      {notice && <p className="text-sm text-fg-2">{notice}</p>}
      <DataTable
        loading={rows === null}
        rows={people}
        keyField="userId"
        empty="No staff assigned to this salon yet."
        onRowClick={undefined}
        columns={[
          {
            key: 'fullName',
            label: 'Name',
            render: row => (
              <div>
                <p className="text-fg font-semibold">{row.fullName}</p>
                <p className="text-[12px] text-fg-muted">{row.jobTitle || 'Team'}</p>
              </div>
            ),
          },
          { key: 'role', label: 'Role', render: row => ROLE_LABELS[row.role] || row.jobTitle || 'Team' },
          {
            key: 'monthPay',
            label: <span className="inline-flex items-center gap-0.5">Month pay{payrollLocked && <ProLock message={lockMsg} />}</span>,
            align: 'right',
            stopRowClick: true,
            render: row => payrollLocked
              ? <span className="text-fg-muted text-[11px]">Pro</span>
              : (
                <div className="inline-flex flex-col items-end gap-1" onClick={e => e.stopPropagation()}>
                  <span className="tabular-nums">{row.monthPay != null ? inr.format(row.monthPay) : '—'}</span>
                  {canEdit && !(Number(row.baseSalary) > 0) && (
                    <button
                      type="button"
                      className="btn-ghost px-2 py-0.5 rounded-lg text-[11px] inline-flex items-center gap-1"
                      onClick={() => openSalary(row)}
                    >
                      <Plus size={12} /> Add
                    </button>
                  )}
                </div>
              ),
          },
          {
            key: 'commission',
            label: <span className="inline-flex items-center gap-0.5">Commission{payrollLocked && <ProLock message={lockMsg} />}</span>,
            align: 'right',
            render: row => {
              if (payrollLocked) return <span className="text-fg-muted text-[11px]">Pro</span>
              const earned = (Number(row.servicePay) || 0) + (Number(row.productPay) || 0)
              if (row.servicePay != null || row.productPay != null) {
                return <span className="tabular-nums">{inr.format(earned)}</span>
              }
              if (row.commissionPercent == null) return '—'
              if (row.commissionKind === 'fixed') {
                return <span className="tabular-nums">{inr.format(row.fixedAmount || 0)} / service</span>
              }
              if (row.commissionKind === 'slab') {
                return (
                  <span className="tabular-nums">
                    {row.slabPercent}% → {row.slabAfterPercent}%
                  </span>
                )
              }
              return (
                <span className="tabular-nums">
                  {row.commissionPercent}% svc
                  {row.productCommissionPercent != null ? ` · ${row.productCommissionPercent}% prod` : ''}
                </span>
              )
            },
          },
          {
            key: 'payoutStatus',
            label: <span className="inline-flex items-center gap-0.5">Status{payrollLocked && <ProLock message={lockMsg} />}</span>,
            render: row => payrollLocked
              ? <span className="text-fg-muted text-[11px]">Pro</span>
              : (row.payoutStatus || '—'),
          },
          ...(homeOn && !payrollLocked ? [{
            key: 'home',
            label: 'Home',
            render: row => row.availableForHome ? 'Available' : '—',
          }] : homeOn ? [{
            key: 'home',
            label: <span className="inline-flex items-center gap-0.5">Home<ProLock message={lockMsg} /></span>,
            render: () => <span className="text-fg-muted text-[11px]">Pro</span>,
          }] : []),
          {
            key: payrollLocked ? 'edit' : 'actions',
            label: payrollLocked
              ? <span className="inline-flex items-center gap-0.5">Edit<ProLock message={lockMsg} /></span>
              : 'Actions',
            render: row => payrollLocked
              ? <span className="text-fg-muted text-[11px]">Pro</span>
              : (
              <div onClick={e => e.stopPropagation()}>
                <button type="button" className="btn-ghost px-2.5 py-1 rounded-lg text-[12px]" onClick={() => setSelectedId(current => current === row.userId ? null : row.userId)}>
                  {selectedId === row.userId ? 'Close' : 'Edit'}
                </button>
              </div>
            ),
          },
        ]}
      />
      {person && !payrollLocked && (
        <div className="glass rounded-2xl p-4">
          <p className="text-fg font-semibold">This month total</p>
          <p className="text-[12px] text-fg-muted mt-0.5">Salary, commission, incentive, and advance for everyone on this salon.</p>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-3">
            <div>
              <p className="text-[11px] text-fg-muted">Salary</p>
              <p className="text-fg font-semibold tabular-nums">{inr.format(monthTotals.salary)}</p>
            </div>
            <div>
              <p className="text-[11px] text-fg-muted">Commission</p>
              <p className="text-fg font-semibold tabular-nums">{inr.format(monthTotals.commission)}</p>
            </div>
            <div>
              <p className="text-[11px] text-fg-muted">Incentive</p>
              <p className="text-fg font-semibold tabular-nums">{inr.format(monthTotals.incentive)}</p>
            </div>
            <div>
              <p className="text-[11px] text-fg-muted">Advance</p>
              <p className="text-fg font-semibold tabular-nums">{inr.format(monthTotals.advance)}</p>
            </div>
            <div>
              <p className="text-[11px] text-fg-muted">Total pay</p>
              <p className="text-fg font-semibold tabular-nums">{inr.format(monthTotals.total)}</p>
            </div>
          </div>
        </div>
      )}
      {person && !payrollLocked && (
          <div className="glass rounded-2xl p-5 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-fg font-semibold">{person.fullName}</p>
                <p className="text-[12.5px] text-fg-muted">{person.jobTitle || 'Team'}</p>
              </div>
              <button type="button" aria-label="Close" className="btn-icon-close" onClick={() => setSelectedId(null)}>
                <X size={17} strokeWidth={2.25} />
              </button>
            </div>
            {person.monthPay != null && (
              <div className="rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3" style={{ background: 'var(--bg-2)' }}>
                <div>
                  <p className="text-fg font-semibold tabular-nums">{inr.format(person.monthPay)}</p>
                  <p className="text-[12px] text-fg-muted mt-0.5">This month · {person.payoutStatus}</p>
                  {person.servicePay != null && (
                    <p className="text-[11px] text-fg-muted mt-1">
                      Salary {inr.format(person.salaryPay)} · Commission {inr.format((Number(person.servicePay) || 0) + (Number(person.productPay) || 0))} · Total {inr.format(person.monthPay)}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {canEdit && person.payoutStatus !== 'paid' && (
                    <button className="btn-ghost px-3 py-1.5 rounded-lg text-[12px]" onClick={() => payMonth(person)}>Mark month paid</button>
                  )}
                  <button className="btn-ghost px-3 py-1.5 rounded-lg text-[12px]" onClick={() => download(`/staff/${person.userId}/payslip?salonId=${desk.salonId}&month=${monthKey()}`, `payslip-${monthKey()}.pdf`).catch(err => setError(err.message))}>Payslip</button>
                </div>
              </div>
            )}
            {homeOn && (
              <label className="text-[12.5px] text-fg-muted flex items-start gap-2.5">
                <input type="checkbox" className="mt-0.5" checked={Boolean(person.availableForHome)} disabled={!canEdit}
                  onChange={e => savePlan(person, { availableForHome: e.target.checked })} />
                <span>
                  Available for home
                  <span className="block text-[11px] mt-0.5">Only ticked stylists can be chosen for a home visit, and only when they are free.</span>
                </span>
              </label>
            )}
            {person.commissionPercent != null && (
              <section className="space-y-3 pt-1" style={{ borderTop: '1px solid var(--border)' }}>
                <div className="pt-4">
                  <p className="text-[12px] font-semibold uppercase tracking-wide text-fg-muted">Pay plan</p>
                  <p className="text-[12px] text-fg-muted mt-1">Commission is a share of paid bill lines. Percent is a flat share. Slab changes the percent after a sales level. Fixed amount is a set rupee amount per service.</p>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                  <label className="block text-[12px] text-fg-muted">Plan
                    <SearchSelect
                      className="mt-1.5"
                      disabled={!canEdit}
                      value={person.commissionKind || 'percent'}
                      onChange={commissionKind => savePlan(person, { commissionKind })}
                      options={[{ value: 'percent', label: 'Percent' }, { value: 'slab', label: 'Slab' }, { value: 'fixed', label: 'Fixed amount' }]}
                    />
                  </label>
                  <label className="block text-[12px] text-fg-muted">Service %
                    <input defaultValue={person.commissionPercent} disabled={!canEdit} key={`${person.userId}-svc-${person.commissionPercent}`}
                      onBlur={e => canEdit && e.target.value !== String(person.commissionPercent) && savePlan(person, { commissionPercent: Number(e.target.value) })}
                      className="input-field text-sm mt-1.5 py-1.5" />
                  </label>
                  <label className="block text-[12px] text-fg-muted">Product %
                    <input defaultValue={person.productCommissionPercent} disabled={!canEdit} key={`${person.userId}-prd-${person.productCommissionPercent}`}
                      onBlur={e => canEdit && e.target.value !== String(person.productCommissionPercent) && savePlan(person, { productCommissionPercent: Number(e.target.value) })}
                      className="input-field text-sm mt-1.5 py-1.5" />
                  </label>
                  {person.commissionKind === 'slab' && (
                    <>
                      <label className="block text-[12px] text-fg-muted">Up to ₹
                        <input defaultValue={person.slabUpto} key={`${person.userId}-upto`} className="input-field text-sm mt-1.5 py-1.5" disabled={!canEdit}
                          onBlur={e => savePlan(person, { slabUpto: Number(e.target.value) })} />
                      </label>
                      <label className="block text-[12px] text-fg-muted">Then %
                        <input defaultValue={person.slabPercent} key={`${person.userId}-low`} className="input-field text-sm mt-1.5 py-1.5" disabled={!canEdit}
                          onBlur={e => savePlan(person, { slabPercent: Number(e.target.value) })} />
                      </label>
                      <label className="block text-[12px] text-fg-muted">After %
                        <input defaultValue={person.slabAfterPercent} key={`${person.userId}-high`} className="input-field text-sm mt-1.5 py-1.5" disabled={!canEdit}
                          onBlur={e => savePlan(person, { slabAfterPercent: Number(e.target.value) })} />
                      </label>
                    </>
                  )}
                  {person.commissionKind === 'fixed' && (
                    <label className="block text-[12px] text-fg-muted">₹ per service
                      <input defaultValue={person.fixedAmount} key={`${person.userId}-fix`} className="input-field text-sm mt-1.5 py-1.5" disabled={!canEdit}
                        onBlur={e => savePlan(person, { fixedAmount: Number(e.target.value) })} />
                    </label>
                  )}
                  <label className="block text-[12px] text-fg-muted">Salary
                    <input defaultValue={person.baseSalary || 0} key={`${person.userId}-sal`} className="input-field text-sm mt-1.5 py-1.5" disabled={!canEdit}
                      onBlur={e => savePlan(person, { baseSalary: Number(e.target.value) })} />
                  </label>
                  <label className="block text-[12px] text-fg-muted">Incentive
                    <input defaultValue={person.incentive || 0} key={`${person.userId}-inc`} className="input-field text-sm mt-1.5 py-1.5" disabled={!canEdit}
                      onBlur={e => savePlan(person, { incentive: Number(e.target.value) })} />
                  </label>
                  <label className="block text-[12px] text-fg-muted">Advance
                    <input defaultValue={person.advance || 0} key={`${person.userId}-adv`} className="input-field text-sm mt-1.5 py-1.5" disabled={!canEdit}
                      onBlur={e => savePlan(person, { advance: Number(e.target.value) })} />
                  </label>
                </div>
              </section>
            )}
            {canEdit && (
              <section className="space-y-3 pt-1" style={{ borderTop: '1px solid var(--border)' }}>
                <p className="text-[12px] font-semibold uppercase tracking-wide text-fg-muted pt-4">Services</p>
                <div className="flex flex-wrap gap-2">
                  {services.filter(row => row.isActive).map(service => {
                    const on = (person.serviceIds || []).includes(service.id)
                    return (
                      <button key={service.id} type="button"
                        onClick={() => saveSkills(person, on ? person.serviceIds.filter(id => id !== service.id) : [...(person.serviceIds || []), service.id])}
                        className="px-2.5 py-1.5 rounded-lg text-[12px] font-medium"
                        style={on
                          ? { background: 'var(--brand)', color: 'var(--invert-text, #fff)' }
                          : { background: 'var(--surface)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
                      >
                        {service.name}
                      </button>
                    )
                  })}
                </div>
              </section>
            )}
            {canEdit && (
              <section className="space-y-3 pt-1" style={{ borderTop: '1px solid var(--border)' }}>
                <p className="text-[12px] font-semibold uppercase tracking-wide text-fg-muted pt-4">Shifts and breaks</p>
                <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
                  {DAYS.map((day, weekday) => {
                    const shift = (person.shifts || []).find(s => s.weekday === weekday)
                    const brk = (person.breaks || []).find(s => s.weekday === weekday)
                    return (
                      <div key={day} className="rounded-xl p-3 text-[12px]" style={{ border: '1px solid var(--border)' }}>
                        <p className="text-fg font-medium mb-2">{day}</p>
                        <p className="text-fg-muted mb-1">Shift</p>
                        <div className="grid grid-cols-2 gap-1.5">
                          <input type="time" defaultValue={shift?.startTime || ''} key={`${person.userId}-ss-${weekday}-${shift?.startTime || ''}`} className="input-field text-xs py-1.5 min-w-0"
                            onBlur={e => {
                              const end = e.target.parentElement.querySelector('[data-end]').value
                              if (e.target.value && end) saveShift(person, weekday, e.target.value, end)
                            }} />
                          <input type="time" data-end defaultValue={shift?.endTime || ''} key={`${person.userId}-se-${weekday}-${shift?.endTime || ''}`} className="input-field text-xs py-1.5 min-w-0"
                            onBlur={e => {
                              const start = e.target.parentElement.querySelector('input').value
                              if (start && e.target.value) saveShift(person, weekday, start, e.target.value)
                            }} />
                        </div>
                        <p className="text-fg-muted mt-2.5 mb-1">Break</p>
                        <div className="grid grid-cols-2 gap-1.5">
                          <input type="time" defaultValue={brk?.startTime || ''} key={`${person.userId}-bs-${weekday}-${brk?.startTime || ''}`} className="input-field text-xs py-1.5 min-w-0"
                            onBlur={e => {
                              const end = e.target.parentElement.querySelector('[data-bend]').value
                              saveBreak(person, weekday, e.target.value, end)
                            }} />
                          <input type="time" data-bend defaultValue={brk?.endTime || ''} key={`${person.userId}-be-${weekday}-${brk?.endTime || ''}`} className="input-field text-xs py-1.5 min-w-0"
                            onBlur={e => {
                              const start = e.target.parentElement.querySelector('input').value
                              saveBreak(person, weekday, start, e.target.value)
                            }} />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            )}
            {!canEdit && person.shifts?.length > 0 && (
              <p className="text-[12.5px] text-fg-muted">
                {person.shifts.map(s => `${DAYS[s.weekday]} ${s.startTime}–${s.endTime}`).join(' · ')}
              </p>
            )}
            {canEdit && (
              <section className="space-y-3 pt-1" style={{ borderTop: '1px solid var(--border)' }}>
                <p className="text-[12px] font-semibold uppercase tracking-wide text-fg-muted pt-4">Leave</p>
                {(person.leave || []).length > 0 && (
                  <div className="flex flex-wrap gap-2 text-[12.5px]">
                    {person.leave.map(item => (
                      <span key={item.id} className="glass rounded-lg px-2.5 py-1.5 text-fg-2">
                        Leave {item.day}
                        <button type="button" className="ml-2 text-fg-muted" onClick={() => del(`/staff/${person.userId}/leave/${item.id}`).then(load).catch(err => setError(err.message))}>Remove</button>
                      </span>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap gap-2 items-center">
                  <input type="date" className="input-field text-sm py-1.5 w-auto" value={leaveDay} onChange={e => setLeaveDay(e.target.value)} />
                  <button type="button" className="btn-ghost px-3 py-1.5 rounded-lg text-sm" onClick={() => addLeave(person)}>Add leave</button>
                </div>
              </section>
            )}
            {!canEdit && (person.leave || []).length > 0 && (
              <div className="flex flex-wrap gap-2 text-[12.5px]">
                {person.leave.map(item => (
                  <span key={item.id} className="glass rounded-lg px-2.5 py-1.5 text-fg-2">
                    Leave {item.day}
                  </span>
                ))}
              </div>
            )}
          </div>
      )}

      {salaryFor && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setSalaryFor(null)}
        >
          <form
            onSubmit={saveSalary}
            onClick={e => e.stopPropagation()}
            className="w-full sm:max-w-[400px] rounded-t-2xl sm:rounded-2xl p-5 space-y-4"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)', boxShadow: '0 24px 64px rgba(0,0,0,0.28)' }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[16px] font-semibold text-fg">Add salary</p>
                <p className="text-[12px] text-fg-muted mt-1">{salaryFor.fullName} · monthly base pay</p>
              </div>
              <button type="button" aria-label="Close" className="btn-icon-close" onClick={() => setSalaryFor(null)}>
                <X size={17} strokeWidth={2.25} />
              </button>
            </div>
            {error && <p className="text-[12px] rounded-lg px-2.5 py-2" style={{ color: 'var(--danger)', background: 'var(--danger-soft)' }}>{error}</p>}
            <label className="block">
              <span className="text-[12px] font-medium text-fg">Monthly salary</span>
              <input
                autoFocus
                inputMode="decimal"
                value={salaryValue}
                onChange={e => setSalaryValue(e.target.value.replace(/[^\d.]/g, ''))}
                className="input-field text-sm mt-1.5"
                placeholder="0"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost px-3 py-2 rounded-xl text-sm" onClick={() => setSalaryFor(null)}>Cancel</button>
              <button type="submit" disabled={salarySaving} className="btn-primary px-3.5 py-2 rounded-xl text-sm inline-flex items-center gap-1.5">
                {salarySaving && <Loader2 size={14} className="animate-spin" />}
                Save salary
              </button>
            </div>
          </form>
        </div>
      )}

      {assignExisting && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => { setAssignExisting(null); setError('') }}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full sm:max-w-[480px] rounded-t-2xl sm:rounded-2xl p-5 space-y-4"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)', boxShadow: '0 24px 64px rgba(0,0,0,0.28)' }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[16px] font-semibold text-fg">User already exists</p>
                <p className="text-[12px] text-fg-muted mt-1">
                  <strong>{assignExisting.fullName}</strong> ({assignExisting.email}) is already on the team
                  as <strong>{ROLE_LABELS[assignExisting.role]}</strong>.
                  {assignExisting.salonIds?.length
                    ? ` Currently in: ${assignExisting.salonIds.length} salon(s).`
                    : ' No salon assigned yet.'}
                </p>
              </div>
              <button type="button" aria-label="Close" className="btn-icon-close" onClick={() => { setAssignExisting(null); setError('') }}>
                <X size={17} strokeWidth={2.25} />
              </button>
            </div>
            {error && <p className="text-[12px] rounded-lg px-2.5 py-2" style={{ color: 'var(--danger)', background: 'var(--danger-soft)' }}>{error}</p>}
            <p className="text-[13px] text-fg-2">Assign them to this salon instead of creating a duplicate account?</p>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost px-3 py-2 rounded-xl text-sm" onClick={() => { setAssignExisting(null); setOpen(true) }}>Back</button>
              <button
                type="button"
                disabled={saving}
                onClick={doAssignExisting}
                className="btn-primary px-3.5 py-2 rounded-xl text-sm inline-flex items-center gap-1.5"
              >
                {saving && <Loader2 size={14} className="animate-spin" />}
                Assign to salon
              </button>
            </div>
          </div>
        </div>
      )}

      {open && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => { setOpen(false); setFieldErrors({}) }}
        >
          <form
            onSubmit={inviteStaff}
            noValidate
            onClick={e => e.stopPropagation()}
            className="w-full sm:max-w-[480px] rounded-t-2xl sm:rounded-2xl overflow-hidden flex flex-col max-h-[92vh]"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)', boxShadow: '0 24px 64px rgba(0,0,0,0.28)' }}
          >
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3" style={{ borderBottom: '1px solid var(--border)' }}>
              <div>
                <p className="text-[16px] font-semibold text-fg leading-tight">Add staff</p>
                <p className="text-[12px] text-fg-muted mt-1">Invite them to this salon. They set a password from the email link.</p>
              </div>
              <button
                type="button"
                aria-label="Close"
                className="btn-icon-close mt-0.5"
                onClick={() => { setOpen(false); setFieldErrors({}) }}
              >
                <X size={17} strokeWidth={2.25} />
              </button>
            </div>

            <div className="px-5 py-4 space-y-3 overflow-y-auto flex-1">
              <label className="block">
                <span className="text-[12px] font-medium text-fg">Full name</span>
                <input
                  autoFocus
                  autoComplete="name"
                  value={form.fullName}
                  onChange={e => setForm(f => ({ ...f, fullName: e.target.value }))}
                  className={`input-field text-sm mt-1.5 ${fieldErrors.fullName ? 'input-error' : ''}`}
                  placeholder="Name"
                />
                {fieldErrors.fullName && <p className="text-[11px] mt-1" style={{ color: 'var(--danger)' }}>{fieldErrors.fullName}</p>}
              </label>
              <label className="block">
                <span className="text-[12px] font-medium text-fg">Email</span>
                <input
                  type="email"
                  autoComplete="email"
                  value={form.email}
                  onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                  className={`input-field text-sm mt-1.5 ${fieldErrors.email ? 'input-error' : ''}`}
                  placeholder="name@email.com"
                />
                {fieldErrors.email && <p className="text-[11px] mt-1" style={{ color: 'var(--danger)' }}>{fieldErrors.email}</p>}
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[12px] font-medium text-fg">Phone</span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel"
                    value={form.phone}
                    onChange={e => setForm(f => ({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))}
                    className={`input-field text-sm mt-1.5 ${fieldErrors.phone ? 'input-error' : ''}`}
                    placeholder="10 digits"
                  />
                  {fieldErrors.phone && <p className="text-[11px] mt-1" style={{ color: 'var(--danger)' }}>{fieldErrors.phone}</p>}
                </label>
                <label className="block">
                  <span className="text-[12px] font-medium text-fg">Job title <span className="text-fg-muted font-normal">(optional)</span></span>
                  <input
                    autoComplete="organization-title"
                    value={form.jobTitle}
                    onChange={e => setForm(f => ({ ...f, jobTitle: e.target.value }))}
                    className="input-field text-sm mt-1.5"
                    placeholder="e.g. Stylist"
                  />
                </label>
              </div>
              <label className="block">
                <span className="text-[12px] font-medium text-fg">Role</span>
                <SearchSelect
                  className="mt-1.5"
                  value={form.role}
                  onChange={next => setForm(f => ({ ...f, role: next }))}
                  options={roleChoices.map(r => ({ value: r, label: ROLE_LABELS[r] }))}
                  placeholder="Role"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 px-5 py-4" style={{ borderTop: '1px solid var(--border)' }}>
              <button
                type="button"
                className="btn-ghost px-3 py-2 rounded-xl text-sm"
                onClick={() => { setOpen(false); setFieldErrors({}) }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !desk.salonId}
                className="btn-primary px-3.5 py-2 rounded-xl text-sm inline-flex items-center gap-1.5"
              >
                {saving && <Loader2 size={14} className="animate-spin" />}
                Send invite
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
