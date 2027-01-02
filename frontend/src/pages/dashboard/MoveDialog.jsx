import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { get, patch } from '../../lib/api'
import SearchSelect from '../../components/ui/SearchSelect'
import useOverlayLock from '../../hooks/useOverlayLock'

function toLocalInput(iso) {
  const d = new Date(iso)
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export default function MoveDialog({ row, onClose, onSaved }) {
  const [when, setWhen] = useState(toLocalInput(row.startsAt))
  const [staffUserId, setStaffUserId] = useState(row.staffUserId || '')
  const [staff, setStaff] = useState([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useOverlayLock(true)

  useEffect(() => {
    get(`/staff?salonId=${row.salonId}`).then(setStaff).catch(err => setError(err.message))
  }, [row.salonId])

  const save = async (e) => {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      await patch(`/appointments/${row.id}`, {
        startsAt: new Date(when).toISOString(),
        staffUserId,
        ...(row.status === 'no_show' ? { status: 'confirmed' } : {}),
      })
      onSaved()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[env(safe-area-inset-top,0px)]" onClick={onClose}>
      <form onSubmit={save} onClick={e => e.stopPropagation()} className="glass-card rounded-t-2xl sm:rounded-2xl w-full max-w-md max-h-[100dvh] sm:max-h-[min(90dvh,100%)] flex flex-col overflow-hidden">
        <div className="flex-none flex items-center justify-between px-5 pt-5 pb-3">
          <p className="text-fg font-semibold">Move booking</p>
          <button type="button" onClick={onClose} aria-label="Close" className="btn-icon-close"><X size={17} strokeWidth={2.25} /></button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 pb-4 space-y-3">
        <p className="text-[13px] text-fg-2">{row.customerName} · {row.serviceName}</p>
        {error && <p className="text-[13px]" style={{ color: 'var(--danger)' }}>{error}</p>}
        <label className="block text-[12px] text-fg-muted">New time
          <input required type="datetime-local" className="input-field text-sm mt-1" value={when} onChange={e => setWhen(e.target.value)} />
        </label>
        <label className="block text-[12px] text-fg-muted">Stylist
          <SearchSelect
            className="mt-1"
            value={staffUserId}
            placeholder="Choose a stylist"
            onChange={setStaffUserId}
            options={staff.filter(person => (person.serviceIds || []).some(id => String(id) === String(row.serviceId))).map(person => ({
              value: person.userId,
              label: `${person.fullName}${person.jobTitle ? ` · ${person.jobTitle}` : ''}`,
            }))}
          />
        </label>
        </div>
        <div className="flex-none px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]" style={{ borderTop: '1px solid var(--border)' }}>
          <button disabled={saving} className="btn-primary w-full py-2.5 rounded-xl text-sm">{saving ? 'Saving…' : 'Save new time'}</button>
        </div>
      </form>
    </div>
  )
}
