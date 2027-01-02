import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { Plus, X } from 'lucide-react'
import { get, patch, post } from '../../lib/api'
import { useAuth } from '../../store/auth'
import DataTable from '../../components/ui/DataTable'
import { SalonPicker, inr, useDeskSalon } from './useDeskSalon.jsx'
import { displayName, sourceLabel } from '../../lib/sources'
import { GuestPerkIcons, activePacks } from '../../components/dashboard/GuestPerks'
import useOverlayLock from '../../hooks/useOverlayLock'

const empty = { fullName: '', phone: '', email: '', gender: '', notes: '', dateOfBirth: '', anniversaryOn: '', specialOn: '', specialLabel: '', allergies: '', preferences: '' }
const when = value => {
  if (!value) return '—'
  const at = new Date(value)
  const date = at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
  const time = at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
  return `${date}, ${time}`
}
const day = value => value ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'
const monthDay = value => {
  if (!value) return ''
  const iso = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return `${iso[2]}/${iso[3]}`
  return String(value)
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const VISIT_NOTE = /^__visit:([0-9a-f-]{36})__(?:\n)?/i
const visitKey = notes => String(notes || '').match(VISIT_NOTE)?.[1] || null

/** One table row per visit. Services from the same trip stay together. */
function groupCustomerVisits(list) {
  const sorted = [...(list || [])].sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt))
  const used = new Set()
  const out = []
  for (const row of sorted) {
    if (used.has(String(row.id))) continue
    const key = visitKey(row.notes)
    const parts = [row]
    used.add(String(row.id))
    if (key) {
      for (const other of sorted) {
        if (used.has(String(other.id))) continue
        if (visitKey(other.notes) === key) {
          parts.push(other)
          used.add(String(other.id))
        }
      }
    }
    parts.sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt))
    const first = parts[0]
    const statuses = parts.map(p => p.status)
    const status = statuses.every(s => s === statuses[0])
      ? statuses[0]
      : (statuses.find(s => s === 'billed' || s === 'completed')
        || statuses.find(s => s === 'in_service')
        || statuses.find(s => s === 'checked_in')
        || statuses.find(s => s === 'confirmed')
        || statuses[0])
    const staff = [...new Set(parts.map(p => p.staffName).filter(Boolean))]
    out.push({
      ...first,
      serviceName: parts.map(p => p.serviceName).filter(Boolean).join(', '),
      staffName: staff.join(', ') || null,
      price: parts.reduce((sum, p) => sum + (Number(p.price) || 0), 0),
      startsAt: first.startsAt,
      status,
    })
  }
  return out
}
const daysInMonth = month => [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Number(month) - 1] || 31
const splitMonthDay = value => {
  const text = String(value || '')
  const full = text.match(/^(\d{1,2})\/(\d{1,2})$/)
  if (full) return [full[1].padStart(2, '0'), full[2].padStart(2, '0')]
  const monthOnly = text.match(/^(\d{1,2})\/$/)
  if (monthOnly) return [monthOnly[1].padStart(2, '0'), '']
  const dayOnly = text.match(/^\/(\d{1,2})$/)
  if (dayOnly) return ['', dayOnly[1].padStart(2, '0')]
  return ['', '']
}
const completeMonthDay = value => {
  const [month, day] = splitMonthDay(value)
  return month && day ? `${month}/${day}` : null
}

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between gap-2 mb-1.5">
        <span className="text-[12px] font-medium text-fg">{label}</span>
        {hint && <span className="text-[11px] text-fg-muted">{hint}</span>}
      </span>
      {children}
    </label>
  )
}

function MonthDayInput({ value, onChange, className = 'input-field text-sm' }) {
  const [month, day] = splitMonthDay(value)
  const pick = (nextMonth, nextDay) => {
    if (!nextMonth && !nextDay) {
      onChange('')
      return
    }
    const max = daysInMonth(nextMonth)
    const safeDay = nextDay && Number(nextDay) > max ? String(max).padStart(2, '0') : nextDay
    onChange(nextMonth && safeDay ? `${nextMonth}/${safeDay}` : nextMonth ? `${nextMonth}/` : `/${safeDay}`)
  }
  return (
    <div className="grid grid-cols-2 gap-2">
      <select className={className} value={month} onChange={e => pick(e.target.value, day)} aria-label="Month">
        <option value="">Month</option>
        {MONTHS.map((label, index) => {
          const id = String(index + 1).padStart(2, '0')
          return <option key={id} value={id}>{label}</option>
        })}
      </select>
      <select className={className} value={day} onChange={e => pick(month, e.target.value)} aria-label="Day">
        <option value="">Day</option>
        {Array.from({ length: daysInMonth(month) }, (_, index) => {
          const id = String(index + 1).padStart(2, '0')
          return <option key={id} value={id}>{index + 1}</option>
        })}
      </select>
    </div>
  )
}

export default function CustomersPage() {
  const desk = useDeskSalon()
  const [params, setParams] = useSearchParams()
  const role = useAuth(s => s.user?.role)
  const canShare = ['admin', 'manager', 'platform_admin'].includes(role)
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(empty)
  const [saving, setSaving] = useState(false)
  const [filter, setFilter] = useState('all')
  const [file, setFile] = useState(null)
  const [visits, setVisits] = useState(null)
  const [savePop, setSavePop] = useState(null)
  const [heldPacks, setHeldPacks] = useState([])
  useOverlayLock(open || Boolean(file) || Boolean(savePop))

  const load = useCallback(() => {
    if (!desk.salonId) return
    setError('')
    get(`/customers?salonId=${desk.salonId}`).then(setRows).catch(e => setError(e.message))
    get(`/customer-packages?salonId=${desk.salonId}`).then(rows => setHeldPacks(rows || [])).catch(() => setHeldPacks([]))
  }, [desk.salonId])
  useEffect(load, [load])

  const shown = useMemo(() => {
    const list = rows || []
    const filtered = list.filter(row => {
      if (filter === 'birthday') return row.birthdaySoon
      if (filter === 'due') return row.dueBack
      if (filter === 'recent') return row.daysSinceVisit != null && row.daysSinceVisit <= 7
      return true
    })
    return filtered.sort((a, b) => {
      const rank = row => row.birthdaySoon ? 0 : row.dueBack ? 1 : 2
      return rank(a) - rank(b) || (a.daysSinceVisit ?? 999) - (b.daysSinceVisit ?? 999)
    })
  }, [rows, filter])

  const save = async (e) => {
    e.preventDefault()
    setSaving(true)
    setFormError('')
    try {
      await post('/customers', {
        salonId: desk.salonId,
        fullName: form.fullName.trim(),
        phone: form.phone || null,
        email: form.email || null,
        gender: form.gender || null,
        notes: form.notes || null,
        dateOfBirth: completeMonthDay(form.dateOfBirth),
        anniversaryOn: completeMonthDay(form.anniversaryOn),
        specialOn: completeMonthDay(form.specialOn),
        specialLabel: form.specialLabel.trim() || null,
        allergies: form.allergies.trim() || null,
        preferences: form.preferences.trim() || null,
      })
      setOpen(false)
      setForm(empty)
      load()
    } catch (err) {
      setFormError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const openFile = async (row) => {
    setFile({
      ...row,
      dateOfBirth: monthDay(row.dateOfBirth),
      anniversaryOn: monthDay(row.anniversaryOn),
      specialOn: monthDay(row.specialOn),
      specialLabel: row.specialLabel || '',
    })
    setVisits(null)
    try {
      setVisits(await get(`/customers/${row.id}/visits`))
    } catch (err) {
      setError(err.message)
    }
  }

  const closeFile = () => {
    setFile(null)
    if (!params.get('customerId')) return
    const next = new URLSearchParams(params)
    next.delete('customerId')
    setParams(next, { replace: true })
  }

  useEffect(() => {
    const id = params.get('customerId')
    if (!id || !rows) return
    const row = rows.find(item => String(item.id) === String(id))
    if (row) openFile(row)
  }, [rows, params])

  const saveFile = async (e) => {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      const saved = await patch(`/customers/${file.id}`, {
        notes: file.notes || null,
        gender: file.gender || null,
        ...(canShare ? { shareAcrossBranches: file.shareAcrossBranches !== false } : {}),
        dateOfBirth: completeMonthDay(file.dateOfBirth),
        anniversaryOn: completeMonthDay(file.anniversaryOn),
        specialOn: completeMonthDay(file.specialOn),
        specialLabel: file.specialLabel || null,
        allergies: file.allergies || null,
        preferences: file.preferences || null,
      })
      closeFile()
      load()
      setSavePop({ ok: true, title: 'Customer saved', text: 'This customer file is updated.' })
    } catch (err) {
      const offline = !err?.status || /cannot reach the server/i.test(err?.message || '')
      setSavePop({ ok: false, title: 'Customer not saved', text: offline ? 'Check internet and try again.' : (err.message || 'Try again.') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <SalonPicker {...desk} />
        {['all', 'recent', 'due', 'birthday'].map(key => (
          <button key={key} onClick={() => setFilter(key)}
            className={`px-3 py-1.5 rounded-lg text-sm capitalize ${filter === key ? '' : 'glass text-fg-2'}`}
            style={filter === key ? { background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' } : undefined}>
            {key === 'due' ? 'Due back' : key === 'recent' ? 'Seen this week' : key === 'birthday' ? 'Birthday soon' : 'All'}
          </button>
        ))}
        <button onClick={() => {
          setFormError('')
          setForm({ ...empty })
          setOpen(true)
        }} disabled={!desk.salonId} className="btn-primary ml-auto px-3 py-2 rounded-xl text-sm inline-flex items-center gap-1.5">
          <Plus size={15} /> Add customer
        </button>
      </div>
      {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
      <DataTable
        loading={rows === null}
        rows={shown}
        keyField="id"
        onRowClick={openFile}
        empty="No customers in this view."
        columns={[
          {
            key: 'fullName',
            label: 'Name',
            render: row => (
              <div>
                <p className="text-fg font-semibold inline-flex items-center gap-1">
                  {displayName(row.fullName) || row.fullName}
                  <GuestPerkIcons customer={row} packs={activePacks(heldPacks, row.id)} />
                </p>
                {row.isDemo && <p className="text-[11px] font-semibold" style={{ color: '#B45309' }}>Demo customer</p>}
                {row.email && <p className="text-[12px] text-fg-muted">{row.email}</p>}
              </div>
            ),
          },
          { key: 'phone', label: 'Phone', render: row => row.phone || 'No phone' },
          { key: 'visits', label: 'Visits', align: 'right' },
          { key: 'loyaltyPoints', label: 'Points', align: 'right' },
          { key: 'walletBalance', label: 'Wallet', align: 'right', render: row => inr.format(row.walletBalance || 0) },
          {
            key: 'lastVisit',
            label: 'Last visit',
            render: row => row.daysSinceVisit == null
              ? 'No completed visit'
              : `${row.daysSinceVisit} ${row.daysSinceVisit === 1 ? 'day' : 'days'} ago`,
          },
          {
            key: 'flags',
            label: 'Flags',
            render: row => (
              <div className="flex flex-wrap gap-1">
                {row.birthdaySoon && <span className="text-[11px] px-2 py-0.5 rounded-md" style={{ background: 'var(--gold-soft)', color: 'var(--gold-text)' }}>Birthday in {row.daysUntilBirthday}d</span>}
                {row.dueBack && <span className="text-[11px] px-2 py-0.5 rounded-md" style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}>Due back</span>}
                {row.allergies && <span className="text-[11px] px-2 py-0.5 rounded-md" style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}>Allergy</span>}
              </div>
            ),
          },
          { key: 'usualStaff', label: 'Usual stylist', render: row => row.usualStaff || 'Not yet' },
        ]}
      />

      {open && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setOpen(false)}
        >
          <form
            onSubmit={save}
            onClick={e => e.stopPropagation()}
            className="w-full sm:max-w-[480px] rounded-t-2xl sm:rounded-2xl overflow-hidden flex flex-col max-h-[min(92dvh,100%)] pb-[env(safe-area-inset-bottom,0px)]"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)', boxShadow: '0 24px 64px rgba(0,0,0,0.28)' }}
          >
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3" style={{ borderBottom: '1px solid var(--border)' }}>
              <div>
                <p className="text-[16px] font-semibold text-fg leading-tight">New customer</p>
                <p className="text-[12px] text-fg-muted mt-1">Contact details and care notes for the desk</p>
              </div>
              <button type="button" aria-label="Close" className="btn-icon-close mt-0.5" onClick={() => setOpen(false)}>
                <X size={17} strokeWidth={2.25} />
              </button>
            </div>

            <div className="px-5 py-4 space-y-5 overflow-y-auto flex-1 min-h-0">
              <section className="space-y-3">
                <p className="text-[12px] font-semibold text-fg-muted uppercase tracking-wide">Contact</p>
                <Field label="Full name">
                  <input
                    required
                    autoFocus
                    className="input-field text-sm"
                    placeholder="e.g. Priya Sharma"
                    value={form.fullName}
                    onChange={e => setForm(f => ({ ...f, fullName: e.target.value }))}
                  />
                </Field>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label="Phone" hint="10 digits">
                    <input
                      required
                      className="input-field text-sm"
                      inputMode="numeric"
                      placeholder="98765 43210"
                      value={form.phone}
                      onChange={e => setForm(f => ({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))}
                    />
                  </Field>
                  <Field label="Email" hint="optional">
                    <input
                      type="email"
                      className="input-field text-sm"
                      placeholder="name@email.com"
                      value={form.email}
                      onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                    />
                  </Field>
                </div>
                <Field label="Client" hint="optional">
                  <div className="flex flex-wrap gap-2">
                    {[['women', 'Women'], ['men', 'Men']].map(([id, label]) => (
                      <button
                        type="button"
                        key={id}
                        onClick={() => setForm(f => ({ ...f, gender: f.gender === id ? '' : id }))}
                        className="px-3 h-8 rounded-full text-[12px] font-semibold"
                        style={form.gender === id
                          ? { background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }
                          : { background: 'var(--card-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label="Date of birth" hint="optional">
                  <MonthDayInput value={form.dateOfBirth} onChange={dateOfBirth => setForm(f => ({ ...f, dateOfBirth }))} />
                </Field>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label="Anniversary" hint="optional">
                    <MonthDayInput value={form.anniversaryOn} onChange={anniversaryOn => setForm(f => ({ ...f, anniversaryOn }))} />
                  </Field>
                  <Field label="Special date" hint="optional">
                    <MonthDayInput value={form.specialOn} onChange={specialOn => setForm(f => ({ ...f, specialOn }))} />
                  </Field>
                </div>
                <Field label="What is special" hint="optional">
                  <input
                    className="input-field text-sm"
                    placeholder="e.g. Engagement, housewarming"
                    value={form.specialLabel}
                    onChange={e => setForm(f => ({ ...f, specialLabel: e.target.value }))}
                  />
                </Field>
              </section>

              <section className="space-y-3 pt-1" style={{ borderTop: '1px solid var(--border)' }}>
                <p className="text-[12px] font-semibold text-fg-muted uppercase tracking-wide pt-3">Care notes</p>
                <Field label="Allergies" hint="optional">
                  <textarea
                    className="input-field text-sm min-h-[72px] resize-y"
                    placeholder="e.g. Sensitive to ammonia colour"
                    value={form.allergies}
                    onChange={e => setForm(f => ({ ...f, allergies: e.target.value }))}
                  />
                </Field>
                <Field label="Preferences" hint="optional">
                  <textarea
                    className="input-field text-sm min-h-[72px] resize-y"
                    placeholder="How they like their service"
                    value={form.preferences}
                    onChange={e => setForm(f => ({ ...f, preferences: e.target.value }))}
                  />
                </Field>
                <Field label="Notes" hint="optional">
                  <textarea
                    className="input-field text-sm min-h-[72px] resize-y"
                    placeholder="Anything else the team should know"
                    value={form.notes}
                    onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                  />
                </Field>
              </section>

              {formError && <p className="text-[13px]" style={{ color: 'var(--danger)' }}>{formError}</p>}
            </div>

            <div className="px-5 py-4 flex gap-2" style={{ borderTop: '1px solid var(--border)' }}>
              <button type="button" onClick={() => setOpen(false)} className="btn-ghost flex-1 py-2.5 rounded-xl text-sm font-semibold">
                Cancel
              </button>
              <button disabled={saving} className="btn-primary flex-[1.4] py-2.5 rounded-xl text-sm font-semibold">
                {saving ? 'Saving…' : 'Save customer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {file && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[env(safe-area-inset-top,0px)]" onClick={closeFile}>
          <form onSubmit={saveFile} onClick={e => e.stopPropagation()} className="glass-card rounded-t-2xl sm:rounded-2xl w-full max-w-3xl max-h-[100dvh] sm:max-h-[min(90dvh,100%)] flex flex-col overflow-hidden">
            <div className="flex-none flex justify-between gap-3 px-5 pt-5 pb-3">
              <div>
                <p className="font-semibold text-fg inline-flex items-center gap-1">
                  {displayName(file.fullName) || file.fullName}
                  <GuestPerkIcons customer={file} packs={activePacks(heldPacks, file.id)} />
                </p>
                <p className="text-[12.5px] text-fg-muted">{file.phone}{file.email ? ` · ${file.email}` : ''}</p>
              </div>
              <button type="button" aria-label="Close" className="btn-icon-close" onClick={closeFile}><X size={17} strokeWidth={2.25} /></button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 pb-4 space-y-3">
            <div className="grid grid-cols-2 gap-2 text-[12.5px] text-fg-2">
              <p>First visit<br /><span className="text-fg">{day(file.firstVisitAt)}</span></p>
              <p>Last completed<br /><span className="text-fg">{day(file.lastVisitAt)}</span></p>
              <p>Next booking<br /><span className="text-fg">{day(file.nextVisitAt)}</span></p>
              <p>Usual stylist<br /><span className="text-fg">{file.usualStaff || 'Not yet'}</span></p>
            </div>
            {canShare && (
              <label className="flex items-center gap-2 text-sm text-fg-2">
                <input type="checkbox" checked={file.shareAcrossBranches !== false}
                  onChange={e => setFile(current => ({ ...current, shareAcrossBranches: e.target.checked }))} />
                Share this customer with other branches
              </label>
            )}
            <div>
              <p className="text-[12px] text-fg-muted">Client</p>
              <div className="flex flex-wrap gap-2 mt-1">
                {[['women', 'Women'], ['men', 'Men']].map(([id, label]) => (
                  <button
                    type="button"
                    key={id}
                    onClick={() => setFile(f => ({ ...f, gender: f.gender === id ? '' : id }))}
                    className="px-3 h-8 rounded-full text-[12px] font-semibold"
                    style={file.gender === id
                      ? { background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }
                      : { background: 'var(--card-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <label className="block text-[12px] text-fg-muted">Date of birth
              <div className="mt-1">
                <MonthDayInput className="input-field text-sm" value={file.dateOfBirth || ''} onChange={dateOfBirth => setFile(f => ({ ...f, dateOfBirth }))} />
              </div>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-[12px] text-fg-muted">Anniversary
                <div className="mt-1">
                  <MonthDayInput className="input-field text-sm" value={file.anniversaryOn || ''} onChange={anniversaryOn => setFile(f => ({ ...f, anniversaryOn }))} />
                </div>
              </label>
              <label className="block text-[12px] text-fg-muted">Special date
                <div className="mt-1">
                  <MonthDayInput className="input-field text-sm" value={file.specialOn || ''} onChange={specialOn => setFile(f => ({ ...f, specialOn }))} />
                </div>
              </label>
            </div>
            <label className="block text-[12px] text-fg-muted">What is special
              <input
                className="input-field text-sm mt-1"
                placeholder="e.g. Engagement, housewarming"
                value={file.specialLabel || ''}
                onChange={e => setFile(f => ({ ...f, specialLabel: e.target.value }))}
              />
            </label>
            <label className="block text-[12px] text-fg-muted">Allergies
              <textarea className="input-field text-sm mt-1 min-h-[64px]" value={file.allergies || ''} onChange={e => setFile(f => ({ ...f, allergies: e.target.value }))} />
            </label>
            <label className="block text-[12px] text-fg-muted">How they like their service
              <textarea className="input-field text-sm mt-1 min-h-[64px]" value={file.preferences || ''} onChange={e => setFile(f => ({ ...f, preferences: e.target.value }))} />
            </label>
            <label className="block text-[12px] text-fg-muted">Notes (optional)
              <textarea className="input-field text-sm mt-1 min-h-[64px]" value={file.notes || ''} onChange={e => setFile(f => ({ ...f, notes: e.target.value }))} />
            </label>
            {error && <p className="text-[13px]" style={{ color: 'var(--danger)' }}>{error}</p>}
            <p className="text-[13px] font-semibold text-fg pt-2">Every visit, from the first</p>
            <DataTable
              rows={groupCustomerVisits(visits)}
              keyField="id"
              empty="No visits yet."
              loading={visits === null}
              columns={[
                { key: 'serviceName', label: 'Service' },
                {
                  key: 'when',
                  label: 'When',
                  render: visit => <span className="whitespace-nowrap">{when(visit.startsAt)}</span>,
                },
                { key: 'staffName', label: 'Staff', render: visit => visit.staffName || 'Unassigned' },
                { key: 'source', label: 'Source', render: visit => sourceLabel(visit.source) },
                { key: 'status', label: 'Status', render: visit => visit.status.replaceAll('_', ' ') },
                { key: 'price', label: 'Price', align: 'right', render: visit => inr.format(visit.price) },
              ]}
            />
            </div>
            <div className="flex-none px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]" style={{ borderTop: '1px solid var(--border)' }}>
              <button disabled={saving} className="btn-primary w-full px-3 py-2.5 rounded-xl text-sm">Save file</button>
            </div>
          </form>
        </div>
      )}
      {savePop && createPortal(
        <div
          className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4"
          onClick={() => setSavePop(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="customer-save-title"
            onClick={e => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl p-5 space-y-4"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
          >
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center text-[13px] font-semibold"
              style={{
                background: savePop.ok ? 'var(--success-soft)' : 'var(--danger-soft)',
                color: savePop.ok ? 'var(--success)' : 'var(--danger)',
              }}
            >
              {savePop.ok ? '✓' : '!'}
            </div>
            <div>
              <h3 id="customer-save-title" className="text-[15px] font-semibold text-fg">{savePop.title}</h3>
              <p className="text-[13px] text-fg-2 mt-1.5">{savePop.text}</p>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                className="btn-primary px-4 py-2 rounded-lg text-[13px] font-medium"
                onClick={() => setSavePop(null)}
              >
                OK
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
