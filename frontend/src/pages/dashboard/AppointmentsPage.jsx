import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronDown, Plus, Search, X } from 'lucide-react'
import { del, get, patch, post } from '../../lib/api'
import useDeskPath from '../../hooks/useDeskPath'
import useDismiss from '../../hooks/useDismiss'
import DataTable from '../../components/ui/DataTable'
import SearchSelect from '../../components/ui/SearchSelect'
import ServicePicker from '../../components/ui/ServicePicker'
import RowMenu from '../../components/ui/RowMenu'
import { useAuth } from '../../store/auth'
import MoveDialog from './MoveDialog.jsx'
import ModifyDialog from './ModifyDialog.jsx'
import DemoDataBanner from '../../components/dashboard/DemoDataBanner'
import GuestPerks, { GuestPerkIcons, activePacks, perkSummary } from '../../components/dashboard/GuestPerks'
import { StylistNow, nextSoon, stylistNowFromRows } from '../../components/dashboard/LiveDesk'
import { SalonPicker, inr, linePayable, useDeskSalon, visitAmount } from './useDeskSalon.jsx'
import { hasOpenSlot, nextDayWithHours, slotClosedLabel, slotClosedReason, slotIsClosed } from '../../lib/slots'
import { BOOKING_SOURCES, SOURCE_FILTERS, guestLabel, isGenericWalkIn, sourceCountLabel, sourceLabel, sourceMatches, walkInNumberMap } from '../../lib/sources'
import useOverlayLock from '../../hooks/useOverlayLock'
import { bookingClientGender, staffServesClient } from '../../lib/clientAudience'

const STATUS_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'in_salon', label: 'In salon' },
  { id: 'done', label: 'Finish & bill' },
]
const DEFAULT_FILTER = 'waiting'
const matchesStatus = (status, filter) => {
  if (filter === 'all' || filter === 'new') return true
  if (filter === 'waiting') return status === 'booked' || status === 'confirmed'
  if (filter === 'in_salon') return status === 'checked_in' || status === 'in_service'
  if (filter === 'done') return status === 'billed' || status === 'completed'
  return status === filter
}
const filterForStatus = status => {
  if (status === 'booked' || status === 'confirmed') return 'waiting'
  if (status === 'checked_in' || status === 'in_service') return 'in_salon'
  if (status === 'billed' || status === 'completed') return 'done'
  return 'all'
}
const LOCKED = new Set(['completed', 'billed'])
const STATUS_LABELS = { no_show: "Didn't arrive", checked_in: 'Checked in', in_service: 'In service' }
const label = s => STATUS_LABELS[s] || String(s || '').replaceAll('_', ' ')
const STATUS_PILL = {
  booked: { bg: 'var(--surface)', color: 'var(--text-muted)' },
  confirmed: { bg: 'var(--success-soft)', color: 'var(--success)' },
  checked_in: { bg: 'var(--success-soft)', color: 'var(--success)' },
  in_service: { bg: 'var(--text-primary)', color: 'var(--invert-text, #fff)' },
  completed: { bg: 'var(--surface)', color: 'var(--text-muted)' },
  billed: { bg: 'var(--success-soft)', color: 'var(--success)' },
  no_show: { bg: 'var(--danger-soft)', color: 'var(--danger)' },
  cancelled: { bg: 'var(--danger-soft)', color: 'var(--danger)' },
}
const VISIT_NOTE = /^__visit:([0-9a-f-]{36})__(?:\n)?/i
const visitKey = notes => String(notes || '').match(VISIT_NOTE)?.[1] || null
const guestNote = notes => String(notes || '').replace(VISIT_NOTE, '').trim()
const withVisitNote = (visitId, notes) => {
  const body = String(notes || '').trim()
  if (!visitId) return body || null
  return body ? `__visit:${visitId}__\n${body}` : `__visit:${visitId}__`
}

/** Services booked together (same visit note) are one row. Later visits of the same guest stay separate. */
function groupVisitRows(list) {
  const sorted = [...list].sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt))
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
        if (visitKey(other.notes) === key && String(other.customerId) === String(row.customerId)) {
          parts.push(other)
          used.add(String(other.id))
        }
      }
    }
    parts.sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt))
    const first = parts[0]
    const last = parts[parts.length - 1]
    const homeParts = parts.filter(p => p.place === 'home')
    const statuses = parts.map(p => p.status)
    const status = statuses.every(s => s === statuses[0])
      ? statuses[0]
      : (statuses.find(s => s === 'billed' || s === 'completed')
        || statuses.find(s => s === 'in_service')
        || statuses.find(s => s === 'checked_in')
        || statuses.find(s => s === 'confirmed')
        || statuses[0])
    out.push({
      ...first,
      ids: parts.map(p => p.id),
      serviceName: parts.map(p => p.serviceName).filter(Boolean).join(', '),
      durationMinutes: parts.reduce((sum, p) => sum + (Number(p.durationMinutes) || 0), 0),
      price: parts.reduce((sum, p) => sum + (Number(p.price) || 0), 0),
      payable: parts.reduce((sum, p) => sum + (Number(p.payable ?? p.price) || 0), 0),
      place: homeParts.length ? 'home' : (first.place || 'salon'),
      homeChargeSet: homeParts.every(p => p.homeChargeSet),
      homeChargePending: homeParts.some(p => p.homeChargePending),
      homeCharge: homeParts.some(p => p.homeCharge == null)
        ? null
        : homeParts.reduce((sum, p) => sum + (Number(p.homeCharge) || 0), 0),
      startsAt: first.startsAt,
      endsAt: last.endsAt,
      createdAt: parts.reduce((latest, part) => {
        if (!part.createdAt) return latest
        if (!latest || new Date(part.createdAt) > new Date(latest)) return part.createdAt
        return latest
      }, first.createdAt || null),
      status,
      _parts: parts,
    })
  }
  return out
}

const emptyBook = { salonId: '', serviceIds: [], staffUserId: '', customerId: '', customerName: '', customerPhone: '', customerEmail: '', customerGender: '', when: '', source: 'desk', notes: '', place: 'salon', address: '', homeCharge: '' }
const localDay = (offset = 0) => {
  const day = new Date()
  day.setDate(day.getDate() + offset)
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
}
const dayKey = iso => {
  const day = new Date(iso)
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
}
const dayTitle = key => {
  if (key === localDay()) return 'Today'
  if (key === localDay(1)) return 'Tomorrow'
  return new Date(`${key}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
}
const dayFilterFor = key => (key === localDay() ? 'today' : 'upcoming')
const DAY_FILTERS = [
  { id: 'today', label: 'Today' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'not_closed', label: 'Not Closed' },
]

function DayFilterMenu({ value, onChange, count }) {
  const [open, setOpen] = useState(false)
  const [menuStyle, setMenuStyle] = useState(null)
  const rootRef = useRef(null)
  const menuRef = useRef(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(rootRef, open, close, menuRef)
  const current = DAY_FILTERS.find(item => item.id === value) || DAY_FILTERS[0]
  const rest = DAY_FILTERS.filter(item => item.id !== current.id)

  const placeMenu = () => {
    const el = rootRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    setMenuStyle({
      position: 'fixed',
      top: rect.bottom + 6,
      left: rect.left,
      minWidth: Math.max(rect.width, 188),
      zIndex: 80,
    })
  }

  useLayoutEffect(() => {
    if (!open) return
    placeMenu()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onMove = () => placeMenu()
    window.addEventListener('resize', onMove)
    window.addEventListener('scroll', onMove, true)
    return () => {
      window.removeEventListener('resize', onMove)
      window.removeEventListener('scroll', onMove, true)
    }
  }, [open])

  const countBadge = (id, onDark) => (
    <span
      className="min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold tabular-nums inline-flex items-center justify-center"
      style={onDark
        ? { background: 'var(--invert-text, #fff)', color: 'var(--text-primary)' }
        : { background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }}
    >
      {count(id)}
    </span>
  )

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(currentOpen => !currentOpen)}
        className="pl-4 pr-3 h-10 min-w-[124px] rounded-full text-[13px] font-semibold whitespace-nowrap inline-flex items-center justify-center gap-2"
        style={{ background: 'var(--card-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
      >
        {current.label}
        {countBadge(current.id, false)}
        <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && menuStyle && createPortal(
        <div
          ref={menuRef}
          role="menu"
          className="rounded-xl p-1.5 space-y-0.5"
          style={{
            ...menuStyle,
            background: 'var(--panel)',
            border: '1px solid var(--border)',
            boxShadow: '0 12px 32px rgba(0,0,0,.18)',
          }}
        >
          {rest.map(item => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              onClick={() => { onChange(item.id); setOpen(false) }}
              className="w-full text-left px-2.5 py-2 rounded-lg text-[12.5px] font-semibold text-fg inline-flex items-center justify-between gap-3"
            >
              {item.label}
              {countBadge(item.id, false)}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  )
}
const CLOSED_STATUSES = new Set(['completed', 'billed', 'cancelled', 'no_show'])

function staffCanDo(person, serviceIds) {
  const skills = person?.serviceIds || []
  if (!skills.length) return false
  return (serviceIds || []).every(id => skills.some(skill => String(skill) === String(id)))
}
function staffFitsBooking(person, serviceIds, gender) {
  return staffCanDo(person, serviceIds) && staffServesClient(person, gender)
}
function staffFitsService(person, serviceId, gender) {
  const skills = person?.serviceIds || []
  return skills.some(skill => String(skill) === String(serviceId)) && staffServesClient(person, gender)
}
function groupVisitServices(services, staff, gender, homeOnly) {
  const pool = (homeOnly ? (staff || []).filter(person => person.availableForHome) : (staff || []))
  const groups = []
  for (const service of services || []) {
    const last = groups[groups.length - 1]
    const nextIds = last ? [...last.serviceIds, service.id] : [service.id]
    if (last && pool.some(person => staffFitsBooking(person, nextIds, gender))) {
      last.services.push(service)
      last.serviceIds.push(service.id)
    } else {
      groups.push({ services: [service], serviceIds: [service.id] })
    }
  }
  return groups.map(group => ({
    id: group.serviceIds.map(String).join(','),
    services: group.services,
    serviceIds: group.serviceIds,
    minutes: group.services.reduce((sum, row) => sum + (row.durationMinutes || 0), 0),
    label: group.services.map(row => row.name).join(', '),
  }))
}
const isOpenVisit = row => !CLOSED_STATUSES.has(row.status)
const matchesDayFilter = (row, filter) => {
  if (filter === 'today') return dayKey(row.startsAt) === localDay()
  if (filter === 'upcoming') return dayKey(row.startsAt) > localDay()
  if (filter === 'not_closed') return isOpenVisit(row)
  return true
}
const timeLabel = iso => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
const dateLabel = iso => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
const dayOptions = () => Array.from({ length: 14 }, (_, i) => {
  const day = new Date()
  day.setDate(day.getDate() + i)
  const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
  return { key, label: day.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) }
})

export default function AppointmentsPage() {
  const user = useAuth(s => s.user)
  const desk = useDeskSalon()
  const deskTo = useDeskPath()
  const navigate = useNavigate()
  const isCustomer = user?.role === 'customer'
  const isStaff = user?.role === 'staff'
  const canPriceHome = ['super_admin', 'admin', 'manager', 'staff'].includes(user?.role)
  const isManager = user?.role === 'manager'
  const canMove = !isCustomer && !isStaff
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState(DEFAULT_FILTER)
  const [dayFilter, setDayFilter] = useState('today')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(emptyBook)
  const [lineStaff, setLineStaff] = useState({})
  const [lineParallel, setLineParallel] = useState({})
  const [guestNames, setGuestNames] = useState({})
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [options, setOptions] = useState({ salons: [], services: [], categories: [], staff: [], customers: [] })
  const [heldPacks, setHeldPacks] = useState([])
  const selectedBookSalon = (isCustomer ? options.salons : desk.salons).find(row => String(row.id) === String(form.salonId || desk.salonId))
  const homeOn = user?.featureFlags?.homeService !== false && selectedBookSalon?.offersHomeService !== false
  const [moving, setMoving] = useState(null)
  const [modifying, setModifying] = useState(null)
  const [bills, setBills] = useState([])
  const [step, setStep] = useState(1)
  const [bookKind, setBookKind] = useState('appointment')
  const [freeStaff, setFreeStaff] = useState([])
  const [liveReady, setLiveReady] = useState(false)
  const [stylists, setStylists] = useState(null)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [slots, setSlots] = useState([])
  const [chosen, setChosen] = useState(null)
  const [slotDay, setSlotDay] = useState(localDay)
  const [slotTick, setSlotTick] = useState(0)
  const skipFullDay = useRef(true)
  const slotQuery = useRef('')
  const [done, setDone] = useState(null)
  const slotTaken = 'This time slot was just taken. Please choose another available time.'
  const [busyId, setBusyId] = useState(null)
  const [customerMode, setCustomerMode] = useState('new')
  const [statusConfirm, setStatusConfirm] = useState(null)
  useOverlayLock(Boolean(statusConfirm) || Boolean(done) || Boolean(moving) || Boolean(modifying))
  const savingStatus = useRef(false)
  const knownIds = useRef(null)
  const [fresh, setFresh] = useState([])
  const [unfinished, setUnfinished] = useState([])

  const ACTION_COPY = {
    confirmed: { title: 'Confirm this booking?', body: 'Mark this appointment as confirmed?', ok: 'Confirm' },
    checked_in: { title: 'Check in guest?', body: 'Mark this guest as checked in?', ok: 'Check in' },
    in_service: { title: 'Start service?', body: 'Mark this appointment as in service?', ok: 'Start' },
    completed: { title: 'Complete visit?', body: 'Mark this appointment as completed? A bill may be created.', ok: 'Complete' },
    no_show: { title: "Mark as didn't arrive?", body: 'Guest did not come for this appointment?', ok: "Didn't arrive" },
    cancelled: { title: 'Cancel appointment?', body: 'Cancel this appointment? This cannot be undone from here.', ok: 'Cancel booking' },
  }

  const askStatus = (row, status) => {
    const ids = row.ids || [row.id]
    const copy = row.status === 'no_show' && status === 'confirmed'
      ? { title: 'Confirm this guest?', body: 'The guest asked to keep this booking. Mark it as confirmed?', ok: 'Confirm' }
      : ACTION_COPY[status]
    if (!copy) {
      setStatus(ids, status)
      return
    }
    const needsCharge = canPriceHome && row.place === 'home' && !row.homeChargeSet && ['confirmed', 'checked_in', 'in_service', 'completed'].includes(status)
    setStatusConfirm({
      id: row.id,
      ids,
      status,
      name: row.customerName || 'this guest',
      service: row.serviceName || 'appointment',
      needsCharge,
      homeCharge: '',
      chargeError: '',
      ...copy,
    })
  }

  const askRemove = row => askRemoveRows([row])
  const askRemoveRows = list => {
    const rowsToRemove = (list || []).filter(Boolean)
    if (!rowsToRemove.length) return
    const ids = rowsToRemove.flatMap(row => row.ids || [row.id])
    const one = rowsToRemove.length === 1 ? rowsToRemove[0] : null
    setStatusConfirm({
      id: one?.id,
      ids,
      action: 'remove',
      status: 'remove',
      name: one ? (one.customerName || 'this guest') : `${rowsToRemove.length} appointments`,
      service: one ? (one.serviceName || 'appointment') : '',
      title: one ? 'Move this booking to Removed?' : `Move ${rowsToRemove.length} bookings to Removed?`,
      body: one
        ? 'This booking will leave the list and wait in Removed. You can undo it from there.'
        : 'These bookings will leave the list and wait in Removed. You can undo them from there.',
      ok: one ? 'Remove booking' : 'Remove bookings',
    })
  }

  const askPermanent = row => {
    const ids = row.ids || [row.id]
    setStatusConfirm({
      id: row.id,
      ids,
      action: 'permanent',
      status: 'permanent',
      name: row.customerName || 'this guest',
      service: row.serviceName || 'appointment',
      title: 'Delete permanently?',
      body: 'This booking will be deleted and cannot be restored.',
      ok: 'Delete permanently',
    })
  }

  const removeBooking = async ids => {
    const list = (Array.isArray(ids) ? ids : [ids]).map(String)
    savingStatus.current = true
    setBusyId(list[0])
    setError('')
    const previous = rows
    const removedAt = new Date().toISOString()
    setRows(current => (current || []).map(row => (
      list.includes(String(row.id)) ? { ...row, removedAt } : row
    )))
    try {
      for (const id of list) await del(`/appointments/${id}`)
      setFresh(current => {
        const next = current.filter(item => !list.includes(String(item.id)))
        if (filter === 'new' && next.length === 0) setFilter(DEFAULT_FILTER)
        return next
      })
    } catch (err) {
      setRows(previous)
      setError(err.message || 'Could not remove booking')
    } finally {
      savingStatus.current = false
      setBusyId(null)
    }
  }

  const restoreBooking = async row => {
    const list = (row.ids || [row.id]).map(String)
    savingStatus.current = true
    setBusyId(list[0])
    setError('')
    try {
      for (const id of list) await post(`/appointments/${id}/restore`)
      await load()
    } catch (err) {
      setError(err.message || 'Could not restore booking')
    } finally {
      savingStatus.current = false
      setBusyId(null)
    }
  }

  const deleteForever = async ids => {
    const list = (Array.isArray(ids) ? ids : [ids]).map(String)
    savingStatus.current = true
    setBusyId(list[0])
    setError('')
    const previous = rows
    setRows(current => (current || []).filter(row => !list.includes(String(row.id))))
    try {
      for (const id of list) await del(`/appointments/${id}?permanent=true`)
      if (filter === 'removed' && (previous || []).filter(row => row.removedAt && !list.includes(String(row.id))).length === 0) {
        setFilter(DEFAULT_FILTER)
      }
    } catch (err) {
      setRows(previous)
      setError(err.message || 'Could not delete booking')
    } finally {
      savingStatus.current = false
      setBusyId(null)
    }
  }

  const load = useCallback((signal) => {
    const params = new URLSearchParams()
    if (!isCustomer && desk.salonId) params.set('salonId', desk.salonId)
    const activeReq = get(`/appointments${params.size ? `?${params}` : ''}`, signal ? { signal } : undefined)
    const removedParams = new URLSearchParams(params)
    removedParams.set('removed', 'true')
    const removedReq = canMove
      ? get(`/appointments?${removedParams}`, signal ? { signal } : undefined).catch(() => [])
      : Promise.resolve([])
    Promise.all([activeReq, removedReq])
      .then(([active, removed]) => {
        const data = [...(active || []), ...(removed || [])]
        const ids = (active || []).map(row => String(row.id))
        if (knownIds.current) {
          const knownVisits = new Set(
            (active || [])
              .filter(row => knownIds.current.has(String(row.id)))
              .map(row => visitKey(row.notes))
              .filter(Boolean),
          )
          const added = (active || []).filter(row => {
            if (knownIds.current.has(String(row.id))) return false
            const key = visitKey(row.notes)
            return !(key && knownVisits.has(key))
          })
          if (added.length) {
            setFresh(current => {
              const seen = new Set(current.map(row => String(row.id)))
              return [...added.filter(row => !seen.has(String(row.id))), ...current]
            })
          }
        }
        knownIds.current = new Set([...(knownIds.current || []), ...ids])
        setRows(data)
        setError('')
        if (!isCustomer && desk.salonId) {
          get(`/appointments/unfinished?salonId=${desk.salonId}`, signal ? { signal } : undefined)
            .then(setUnfinished)
            .catch(() => setUnfinished([]))
        }
      })
      .catch(e => {
        if (e.name === 'AbortError') return
        setError(e.message)
      })
    if (isCustomer) {
      get('/me/bills', signal ? { signal } : undefined).then(setBills).catch(e => { if (e.name !== 'AbortError') setBills([]) })
    } else if (desk.salonId) {
      get(`/invoices?salonId=${desk.salonId}`, signal ? { signal } : undefined).then(setBills).catch(e => { if (e.name !== 'AbortError') setBills([]) })
      get(`/appointments/availability?salonId=${desk.salonId}`, signal ? { signal } : undefined)
        .then(data => setStylists(data.stylists || []))
        .catch(e => { if (e.name !== 'AbortError') setStylists([]) })
      get(`/customers?salonId=${desk.salonId}`, signal ? { signal } : undefined)
        .then(customers => setOptions(o => ({ ...o, customers: customers || [] })))
        .catch(() => {})
      get(`/customer-packages?salonId=${desk.salonId}`, signal ? { signal } : undefined)
        .then(rows => setHeldPacks(rows || []))
        .catch(() => setHeldPacks([]))
    } else {
      setBills([])
      setStylists([])
    }
  }, [desk.salonId, isCustomer, canMove])

  useEffect(() => {
    const ac = new AbortController()
    load(ac.signal)
    const timer = setInterval(() => {
      if (savingStatus.current || document.visibilityState === 'hidden') return
      load()
    }, 4000)
    const liveTimer = setInterval(() => {
      if (isCustomer || !desk.salonId || document.visibilityState === 'hidden') return
      get(`/appointments/availability?salonId=${desk.salonId}`)
        .then(data => setStylists(data.stylists || []))
        .catch(() => {})
    }, 1000)
    return () => { ac.abort(); clearInterval(timer); clearInterval(liveTimer) }
  }, [load, desk.salonId, isCustomer])

  useEffect(() => {
    const clock = setInterval(() => setNowTick(Date.now()), 1000)
    return () => clearInterval(clock)
  }, [])

  const billByAppointment = useMemo(() => {
    const map = new Map()
    for (const bill of bills || []) {
      if (bill.appointmentId) map.set(String(bill.appointmentId), bill)
    }
    // Multi-service visits share one invoice on the primary appointment — mirror it to siblings.
    for (const row of rows || []) {
      const key = visitKey(row.notes)
      if (!key) continue
      const bill = map.get(String(row.id))
      if (!bill) continue
      for (const other of rows || []) {
        if (String(other.customerId) !== String(row.customerId)) continue
        if (visitKey(other.notes) === key) map.set(String(other.id), bill)
      }
    }
    return map
  }, [bills, rows])

  const billFor = row => (row.ids || [row.id]).map(id => billByAppointment.get(String(id))).find(Boolean)

  const openBook = async () => {
    setFormError('')
    setStep(1)
    setChosen(null)
    setSlots([])
    setCustomerMode('new')
    const salonId = isCustomer ? '' : desk.salonId
    setBookKind('appointment')
    setForm({ ...emptyBook, salonId, source: 'desk', staffUserId: isStaff ? user.id : 'any' })
    setLineStaff({})
    setLineParallel({})
    setGuestNames({})
    setSlotDay(localDay())
    skipFullDay.current = true
    setOpen(true)
    if (isCustomer) {
      const salons = await get('/public/salons').catch(() => [])
      setOptions({ salons, services: [], categories: [], staff: [], customers: [] })
    }
  }

  useEffect(() => {
    if (!open || !form.salonId) return
    const salonId = form.salonId
    Promise.all([
      get(`/services?salonId=${salonId}`).catch(() => []),
      get(`/service-categories?salonId=${salonId}`).catch(() => []),
      get(`/staff?salonId=${salonId}`).catch(() => []),
      isCustomer ? Promise.resolve([]) : get(`/customers?salonId=${salonId}`).catch(() => []),
      isCustomer ? Promise.resolve([]) : get(`/customer-packages?salonId=${salonId}`).catch(() => []),
    ]).then(([services, categories, staff, customers, packs]) => {
      setOptions(o => ({ ...o, services, categories, staff, customers }))
      if (!isCustomer) setHeldPacks(packs || [])
    })
  }, [open, form.salonId, isCustomer])

  useEffect(() => {
    if (!open || bookKind !== 'walk_in' || !form.salonId || isCustomer) return
    setLiveReady(false)
    get(`/appointments/availability?salonId=${form.salonId}`)
      .then(data => { setFreeStaff((data.stylists || []).filter(person => person.status === 'free')); setLiveReady(true) })
      .catch(() => { setFreeStaff([]); setLiveReady(true) })
  }, [open, bookKind, form.salonId, isCustomer])

  const selectedServices = useMemo(
    () => form.serviceIds.map(id => options.services.find(s => s.id === id)).filter(Boolean),
    [form.serviceIds, options.services],
  )
  const bookingGender = bookingClientGender({
    explicit: form.customerGender,
    customerGender: options.customers.find(row => String(row.id) === String(form.customerId))?.gender,
    services: selectedServices,
  })
  const phoneDigits = String(form.customerPhone || '').replace(/\D/g, '')
  const phoneMatch = !isCustomer && customerMode === 'new' && phoneDigits.length === 10
    ? options.customers.find(row => String(row.phone || '').replace(/\D/g, '').slice(-10) === phoneDigits)
    : null
  useEffect(() => {
    if (!form.staffUserId || form.staffUserId === 'any') return
    const person = options.staff.find(row => String(row.userId) === String(form.staffUserId))
    if (!person) return
    if (!form.serviceIds.length) return
    if (!staffFitsBooking(person, form.serviceIds, bookingGender)) {
      setForm(f => ({ ...f, staffUserId: 'any' }))
    }
  }, [form.staffUserId, form.serviceIds, bookingGender, options.staff])
  const multi = selectedServices.length > 1
  const covering = options.staff.some(person => staffFitsBooking(person, form.serviceIds, bookingGender) && (form.place !== 'home' || person.availableForHome))
  const splitVisit = multi && options.staff.length > 0 && !covering
  const visitGroups = useMemo(
    () => groupVisitServices(selectedServices, options.staff, bookingGender, form.place === 'home'),
    [selectedServices, options.staff, bookingGender, form.place],
  )
  const groupForService = (serviceId) => visitGroups.find(group => group.serviceIds.some(id => String(id) === String(serviceId)))
  const lineStaffKey = visitGroups.map(group => lineStaff[group.id] || 'any').join(',')
  const parallelKey = visitGroups.map(group => (lineParallel[group.id] ? '1' : '0')).join(',')
  const totalMinutes = selectedServices.reduce((sum, s) => sum + (s.durationMinutes || 0), 0)
  const totalPayable = selectedServices.reduce((sum, s) => sum + linePayable(s), 0)
  const gstBreak = selectedServices.reduce((acc, row) => {
    const payable = linePayable(row)
    const rate = Number(row.gstRate) || 0
    if (!rate) return { ...acc, base: acc.base + payable, payable: acc.payable + payable }
    if (row.gstIncluded !== false) {
      const base = Math.round((payable / (1 + rate / 100)) * 100) / 100
      return { base: acc.base + base, gst: acc.gst + Math.round((payable - base) * 100) / 100, payable: acc.payable + payable }
    }
    const gst = Math.round((Number(row.price) || 0) * rate) / 100
    return { base: acc.base + (Number(row.price) || 0), gst: acc.gst + gst, payable: acc.payable + payable }
  }, { base: 0, gst: 0, payable: 0 })
  const homeServicesOk = selectedServices.length > 0 && selectedServices.every(s => s.allowHomeService)

  useEffect(() => {
    if ((!homeOn || (selectedServices.length > 0 && !homeServicesOk)) && form.place === 'home') {
      setForm(f => ({ ...f, place: 'salon', address: '', homeCharge: '', startsAt: '' }))
    }
  }, [homeOn, homeServicesOk, selectedServices.length, form.place])

  useEffect(() => {
    if (!open || step < 2 || !form.salonId || !form.serviceIds.length || !slotDay) return
    const params = new URLSearchParams({
      salonId: form.salonId,
      serviceId: form.serviceIds[0],
      day: slotDay,
      durationMinutes: String(totalMinutes || 15),
    })
    form.serviceIds.slice(1).forEach(id => params.append('alsoServiceId', id))
    if (splitVisit) {
      selectedServices.forEach(row => {
        const group = groupForService(row.id)
        const chosenId = group && lineStaff[group.id] && lineStaff[group.id] !== 'any' ? lineStaff[group.id] : ''
        params.append('lineStaffUserId', chosenId)
      })
      selectedServices.forEach((row, index) => {
        const group = groupForService(row.id)
        const groupIndex = visitGroups.findIndex(item => item.id === group?.id)
        if (index > 0 && groupIndex > 0 && String(group.serviceIds[0]) === String(row.id) && lineParallel[group.id]) {
          params.append('parallelIndex', String(index))
        }
      })
    } else if (form.staffUserId && form.staffUserId !== 'any') params.set('staffUserId', form.staffUserId)
    if (form.place === 'home') params.set('place', 'home')
    if (form.customerId) params.set('customerId', form.customerId)
    const slotGender = bookingClientGender({
      explicit: form.customerGender,
      customerGender: options.customers.find(row => String(row.id) === String(form.customerId))?.gender,
      services: selectedServices,
    })
    if (slotGender) params.set('audience', slotGender)
    const queryKey = params.toString()
    if (slotQuery.current !== queryKey) {
      slotQuery.current = queryKey
      setSlots([])
    }
    get(`/appointments/slots?${params}`)
      .then(data => {
        if (slotQuery.current !== queryKey) return
        setSlots(data)
        if (skipFullDay.current && slotDay === localDay() && !hasOpenSlot(data)) {
          const next = nextDayWithHours(dayOptions(), slotDay)
          if (next !== slotDay) {
            skipFullDay.current = false
            setChosen(null)
            setSlotDay(next)
            return
          }
        }
        skipFullDay.current = false
      })
      .catch(err => setFormError(err.message))
  }, [open, step, form.salonId, form.serviceIds, form.staffUserId, form.place, form.customerId, form.customerGender, slotDay, totalMinutes, slotTick, options.customers, selectedServices, splitVisit, visitGroups, lineStaffKey, parallelKey])

  useEffect(() => {
    if (!open || step !== 2) return
    const timer = setInterval(() => setSlotTick(n => n + 1), 20000)
    return () => clearInterval(timer)
  }, [open, step])

  const detailsError = () => {
    if (!form.salonId) return 'Choose a salon'
    if (!form.serviceIds.length) return 'Choose at least one service'
    if (form.place === 'home' && !form.address.trim()) return 'Enter the home address'
    if (form.place === 'home' && canPriceHome && form.homeCharge === '') return 'Enter the home charge'
    if (!isCustomer && customerMode === 'existing' && !form.customerId) return 'Choose an existing customer'
    if (!isCustomer && customerMode === 'new' && !form.customerId) {
      if (bookKind !== 'walk_in' && !form.customerName.trim()) return 'Enter the customer name before continuing'
      if (bookKind !== 'walk_in' && !/^\d{10}$/.test(form.customerPhone)) return 'Enter a 10-digit phone number'
      if (bookKind === 'walk_in' && form.customerPhone && !/^\d{10}$/.test(form.customerPhone)) return 'Enter a 10-digit phone number'
      if (form.customerEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.customerEmail.trim())) return 'Enter a valid email for the confirmation'
    }
    if (!isCustomer && form.customerGender !== 'women' && form.customerGender !== 'men') return 'Choose Women or Men for this client'
    return ''
  }

  const pickWalkInStaff = async () => {
    const data = await get(`/appointments/availability?salonId=${form.salonId}`).catch(() => ({ stylists: [] }))
    const gender = bookingClientGender({
      explicit: form.customerGender,
      customerGender: options.customers.find(row => String(row.id) === String(form.customerId))?.gender,
      services: selectedServices,
    })
    const free = (data.stylists || []).filter(person => {
      if (person.status !== 'free') return false
      const staff = options.staff.find(row => String(row.userId) === String(person.id))
      if (splitVisit) return selectedServices.some(service => staffFitsService(staff || person, service.id, gender))
      return staffFitsBooking(staff || person, form.serviceIds, gender)
    })
    setFreeStaff(free)
    setLiveReady(true)
    if (splitVisit) {
      const missing = visitGroups.find(group => {
        const chosenId = lineStaff[group.id]
        if (chosenId && chosenId !== 'any') {
          return !free.some(person => String(person.id) === String(chosenId))
        }
        return !free.some(person => {
          const staff = options.staff.find(row => String(row.userId) === String(person.id))
          return staffFitsBooking(staff || person, group.serviceIds, gender)
        })
      })
      if (missing) return free.length ? { busy: true } : null
      const first = free[0]
      return { staffUserId: first.id, staffName: visitGroups.map(group => {
        const chosenId = lineStaff[group.id]
        const person = chosenId && chosenId !== 'any'
          ? free.find(row => String(row.id) === String(chosenId))
          : free.find(row => {
            const staff = options.staff.find(item => String(item.userId) === String(row.id))
            return staffFitsBooking(staff || row, group.serviceIds, gender)
          })
        return person?.name
      }).filter(Boolean).join(', ') }
    }
    if (form.staffUserId && form.staffUserId !== 'any') {
      const person = free.find(row => String(row.id) === String(form.staffUserId))
      return person ? { staffUserId: person.id, staffName: person.name } : { busy: true }
    }
    if (!free.length) return null
    const person = free[Math.floor(Math.random() * free.length)]
    return { staffUserId: person.id, staffName: person.name }
  }

  const fillCustomerNotes = () => {
    if (isCustomer || !form.customerId) return
    const person = options.customers.find(row => String(row.id) === String(form.customerId))
    const notes = guestNote(person?.notes)
    if (!notes) return
    setForm(f => f.notes.trim() ? f : { ...f, notes })
  }

  const useExistingPhoneMatch = () => {
    if (!phoneMatch) return
    setCustomerMode('existing')
    setForm(f => ({
      ...f,
      customerId: phoneMatch.id,
      customerName: '',
      customerPhone: '',
      customerEmail: '',
      customerGender: phoneMatch.gender || f.customerGender,
      notes: guestNote(phoneMatch.notes) || f.notes,
      staffUserId: 'any',
    }))
  }

  const continueDetails = async () => {
    const message = detailsError()
    if (message) { setFormError(message); return }
    setFormError('')
    setChosen(null)
    skipFullDay.current = true
    fillCustomerNotes()
    if (bookKind === 'walk_in') {
      const picked = await pickWalkInStaff()
      if (picked?.busy) { setFormError('That stylist is busy right now'); return }
      if (!picked) { setFormError('No stylist is available right now'); return }
      setChosen({ ...picked, startsAt: new Date().toISOString(), label: 'Now', bookable: true })
      setStep(3)
      return
    }
    setStep(2)
  }

  const book = async () => {
    if (saving) return
    const missing = detailsError()
    if (missing) { setFormError(missing); setStep(1); return }
    if (bookKind !== 'walk_in' && (!chosen || slotIsClosed(chosen))) { setFormError('Pick an open time'); setStep(2); return }
    if (bookKind === 'walk_in' && !chosen?.staffUserId) { setFormError('No stylist is available right now'); setStep(1); return }
    setSaving(true)
    setFormError('')
    try {
      const typedName = form.customerName.trim()
      const known = !isCustomer && !form.customerId
        ? options.customers.find(c => c.phone && c.phone === form.customerPhone.trim())
        : null
      const customerId = form.customerId || known?.id || null
      const guest = {
        customerName: typedName,
        customerPhone: form.customerPhone.trim(),
        customerEmail: form.customerEmail.trim() || null,
      }
      // One request holds the full visit so a second guest cannot take a later service in the same slot.
      const visitId = form.serviceIds.length > 1 ? crypto.randomUUID() : null
      const notes = withVisitNote(visitId, form.notes)
      const body = {
        salonId: form.salonId,
        serviceId: form.serviceIds[0],
        serviceIds: form.serviceIds,
        startsAt: bookKind === 'walk_in' ? new Date().toISOString() : new Date(chosen.startsAt).toISOString(),
        staffUserId: chosen.staffUserId,
        lines: splitVisit ? selectedServices.map((row, index) => {
          const group = groupForService(row.id)
          const groupIndex = visitGroups.findIndex(item => item.id === group?.id)
          const chosenId = group && lineStaff[group.id] && lineStaff[group.id] !== 'any' ? lineStaff[group.id] : ''
          return {
            serviceId: row.id,
            staffUserId: (chosenId || chosen.lines?.[index]?.staffUserId) || null,
            parallel: index > 0 && groupIndex > 0 && String(group?.serviceIds[0]) === String(row.id) && !!lineParallel[group.id],
            guestName: (group && guestNames[group.id] ? guestNames[group.id] : '').trim() || null,
          }
        }) : null,
        notes,
        source: isCustomer ? 'online_platform' : (bookKind === 'walk_in' ? 'walk_in' : (form.source || 'desk')),
        place: form.place || 'salon',
        address: form.place === 'home' ? form.address.trim() : null,
      }
      if (form.place === 'home' && canPriceHome) body.homeCharge = Number(form.homeCharge)
      if (form.customerGender === 'women' || form.customerGender === 'men') body.customerGender = form.customerGender
      if (!isCustomer) {
        if (customerId) body.customerId = customerId
        else {
          if (guest.customerName) body.customerName = guest.customerName
          if (guest.customerPhone) body.customerPhone = guest.customerPhone
          if (guest.customerEmail) body.customerEmail = guest.customerEmail
        }
      }
      const saved = await post('/appointments', body)
      const customer = saved?.customerName || known?.fullName || (form.customerId
        ? options.customers.find(c => c.id === form.customerId)?.fullName
        : typedName) || user.fullName
      const reused = !form.customerId && typedName && customer.toLowerCase() !== typedName.toLowerCase()
      const serviceLabel = selectedServices.map(s => s.name).join(', ')
        || saved?.serviceName
        || 'Appointment'
      setDone({
        customer,
        reused,
        service: serviceLabel,
        when: bookKind === 'walk_in' ? 'Walk-in · now' : `${chosen.label} · ${new Date(`${slotDay}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}`,
        staff: chosen.staffName,
      })
      setOpen(false)
      setDayFilter(bookKind === 'walk_in' ? 'today' : dayFilterFor(slotDay))
      setFilter(bookKind === 'walk_in' ? 'in_salon' : DEFAULT_FILTER)
      if (saved) {
        const incoming = Array.isArray(saved) ? saved : [saved]
        setRows(current => {
          const next = [...(current || [])]
          for (const row of incoming) {
            if (!row?.id || next.some(item => String(item.id) === String(row.id))) continue
            next.push(row)
          }
          return next
        })
        setFresh(current => {
          const seen = new Set(current.map(row => String(row.id)))
          return [...incoming.filter(row => row?.id && !seen.has(String(row.id))), ...current]
        })
      }
      load()
    } catch (err) {
      const taken = err.status === 409 && (err.code === 'staff_busy' || /just taken/i.test(err.message || ''))
      if (taken) {
        setChosen(null)
        setStep(bookKind === 'walk_in' ? 1 : 2)
        setSlotTick(n => n + 1)
        setFormError(bookKind === 'walk_in' ? (err.message || 'No stylist is available right now') : slotTaken)
      } else {
        setFormError(err.message)
      }
      load()
    } finally {
      setSaving(false)
    }
  }

  const setStatus = async (ids, status, extra = {}) => {
    const list = (Array.isArray(ids) ? ids : [ids]).map(String).filter(Boolean)
    if (!list.length) return
    savingStatus.current = true
    setBusyId(list[0])
    setError('')
    const shown = status === 'completed' ? 'billed' : status
    setRows(current => (current || []).map(row => (
      list.includes(String(row.id)) ? { ...row, status: shown } : row
    )))
    try {
      let billed = false
      for (const [index, id] of list.entries()) {
        const body = { status }
        if (extra.homeCharge != null && extra.homeCharge !== '') {
          body.homeCharge = index === 0 ? Number(extra.homeCharge) : 0
        }
        const saved = await patch(`/appointments/${id}`, body)
        setRows(current => (current || []).map(row => (
          String(row.id) === String(id) ? { ...row, ...saved, status: saved.status || shown } : row
        )))
        if (status === 'completed' || saved.status === 'billed') billed = true
      }
      if (billed) {
        if (isCustomer) {
          get('/me/bills').then(setBills).catch(() => {})
        } else if (desk.salonId) {
          get(`/invoices?salonId=${desk.salonId}`).then(setBills).catch(() => {})
          navigate(`${deskTo('/billing')}?appointmentId=${list[0]}`)
          return
        }
      }
      setFresh(current => {
        const next = current.filter(item => !list.includes(String(item.id)))
        if (filter === 'new' && next.length === 0) setFilter(DEFAULT_FILTER)
        return next
      })
      // Keep the row visible after status moves away from the active filter.
      if (!matchesStatus(shown, filter)) setFilter(filterForStatus(shown))
      setSlotTick(n => n + 1)
      load()
    } catch (err) {
      setError(err.message || 'Could not update status')
      load()
    } finally {
      savingStatus.current = false
      setBusyId(null)
    }
  }

  const forgetFresh = row => {
    const ids = new Set((row?.ids || [row?.id]).filter(Boolean).map(String))
    setFresh(current => current.filter(item => !ids.has(String(item.id))))
  }
  const isFreshRow = row => (row.ids || [row.id]).some(id => fresh.some(item => String(item.id) === String(id)))
  const freshCount = groupVisitRows(fresh).length

  const walkInNos = walkInNumberMap(rows)
  const searchQuery = search.trim().toLowerCase()
  const searchDigits = searchQuery.replace(/\D/g, '')
  const matchesGuestSearch = row => {
    if (!searchQuery) return true
    const name = `${guestLabel(row, walkInNos)} ${row.customerName || ''}`.toLowerCase()
    const phone = String(row.customerPhone || '')
    const phoneDigits = phone.replace(/\D/g, '')
    return name.includes(searchQuery) || phone.toLowerCase().includes(searchQuery) || (searchDigits.length > 0 && phoneDigits.includes(searchDigits))
  }
  const searched = groupVisitRows((rows || []).filter(matchesGuestSearch))
  const liveRows = searched.filter(row => !row.removedAt)
  const removedRows = searched.filter(row => row.removedAt)
  const scopedRows = liveRows.filter(row => sourceMatches(row.source, sourceFilter))
  const dayRows = scopedRows.filter(row => matchesDayFilter(row, dayFilter))
  const dayCount = id => scopedRows.filter(row => matchesDayFilter(row, id)).length
  const sourceBase = liveRows.filter(row => matchesDayFilter(row, dayFilter))
  const sourceCount = id => sourceBase.filter(row => sourceMatches(row.source, id)).length
  const liveStaff = stylistNowFromRows(stylists, rows, nowTick)
  const paidBilled = row => {
    const bill = billFor(row)
    return row.status === 'billed' && bill && bill.status !== 'unpaid'
  }
  const filtered = (filter === 'removed' ? removedRows : dayRows.filter(row => (searchQuery ? true : filter === 'new' ? isFreshRow(row) : matchesStatus(row.status, filter))))
    .slice()
    .sort((a, b) => {
      const aLast = paidBilled(a)
      const bLast = paidBilled(b)
      if (aLast !== bLast) return aLast ? 1 : -1
      if (filter === 'all') {
        const aNew = isFreshRow(a)
        const bNew = isFreshRow(b)
        if (aNew !== bNew) return aNew ? -1 : 1
        const created = new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
        if (created) return created
      }
      return new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime()
    })
  const dayGroups = filtered.reduce((groups, row) => {
    const key = dayKey(row.startsAt)
    const last = groups[groups.length - 1]
    if (last?.key === key) last.rows.push(row)
    else groups.push({ key, rows: [row] })
    return groups
  }, [])
  const statusCount = id => dayRows.filter(row => matchesStatus(row.status, id)).length

  const appointmentActions = row => {
    if (row.removedAt) {
      return {
        items: [
          { label: 'Undo', onClick: () => restoreBooking(row) },
          { label: 'Delete permanently', onClick: () => askPermanent(row), danger: true },
        ],
        primary: null,
      }
    }
    const open = !LOCKED.has(row.status)
    const canStatus = isStaff || !isCustomer
    const homeWaiting = row.place === 'home' && !row.homeChargeSet
    const ended = row.endsAt && new Date(row.endsAt).getTime() <= Date.now()
    const waiting = row.status === 'booked'
    const live = ['checked_in', 'in_service'].includes(row.status)
    const opensAt = row.startsAt ? new Date(row.startsAt).getTime() - 15 * 60 * 1000 : 0
    const locked = !live && Date.now() < opensAt
    const lockHint = locked ? 'Opens 15 minutes before the appointment' : undefined
    const items = []
    if (canStatus && open && !(homeWaiting && !canPriceHome)) {
      if (['booked', 'no_show', 'cancelled'].includes(row.status) && (row.status === 'booked' ? !ended : true)) {
        items.push({ label: 'Confirm', onClick: () => askStatus(row, 'confirmed') })
      }
      const lateConfirm = row.status === 'confirmed' && ended
      if (!waiting && (!ended || lateConfirm) && row.status === 'confirmed') {
        items.push({ label: 'Check in', onClick: () => askStatus(row, 'checked_in'), disabled: locked, title: lockHint })
      }
      if (!waiting && (live || !ended || lateConfirm) && ['checked_in', 'confirmed'].includes(row.status)) {
        items.push({ label: 'Start', onClick: () => askStatus(row, 'in_service'), disabled: locked, title: lockHint })
      }
      if (!waiting && (live || !ended || lateConfirm) && ['confirmed', 'checked_in', 'in_service'].includes(row.status)) {
        items.push({ label: 'Complete', onClick: () => askStatus(row, 'completed'), disabled: locked, title: lockHint })
      }
    }
    if (canMove && open && (live || !ended) && !['cancelled', 'no_show', 'completed', 'billed'].includes(row.status)) {
      items.push({ label: 'Add Service', onClick: () => setModifying(row) })
    }
    if (canMove && open && row.status === 'no_show') {
      items.push({ label: 'Re-schedule', onClick: () => setMoving(row) })
    }
    if (canMove && open && (live || !ended) && ['booked', 'confirmed'].includes(row.status)) {
      items.push({ label: 'Re-schedule', onClick: () => setMoving(row), disabled: locked, title: lockHint })
    }
    if (canStatus && open && ['booked', 'confirmed'].includes(row.status) && !ended) {
      items.push({ label: "Didn't arrive", onClick: () => askStatus(row, 'no_show'), danger: true, disabled: locked, title: lockHint })
    }
    if (open && ['booked', 'confirmed', 'checked_in', 'in_service'].includes(row.status) && (isCustomer ? ['booked', 'confirmed'].includes(row.status) : true)) {
      items.push({ label: 'Cancel', onClick: () => askStatus(row, 'cancelled'), danger: true })
    }
    if (canMove) {
      items.push({ label: 'Remove booking', onClick: () => askRemove(row), danger: true })
    }
    const primary = row.status === 'no_show'
      ? items.find(item => item.label === 'Re-schedule')
      : items.find(item => ['Confirm', 'Check in', 'Start', 'Complete'].includes(item.label))
    return { items, primary }
  }

  const bookingActions = row => {
    const busy = busyId && (row.ids || [row.id]).some(id => String(id) === String(busyId))
    const { items, primary } = appointmentActions(row)
    const menuItems = primary ? items.filter(item => item.label !== primary.label) : items
    if (busy) return <span className="text-[12px] text-fg-muted px-2">Updating…</span>
    return (
      <div className="flex items-center justify-end gap-1.5">
        {primary && (
          <button
            type="button"
            disabled={primary.disabled}
            title={primary.title}
            onClick={primary.onClick}
            className="btn-primary px-2.5 py-1.5 rounded-lg text-[12px] font-semibold whitespace-nowrap disabled:opacity-40"
          >
            {primary.label}
          </button>
        )}
        {menuItems.length > 0 && (
          <RowMenu items={menuItems} label={`Actions for ${guestLabel(row, walkInNos) || 'appointment'}`} />
        )}
      </div>
    )
  }

  const bookingColumns = [
    {
      key: 'customer',
      label: 'Customer',
      render: row => (
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => row.customerId && navigate(`${deskTo('/customers')}?customerId=${row.customerId}`)}
              className="text-[14px] font-semibold text-fg truncate text-left max-w-full cursor-pointer"
            >
              {guestLabel(row, walkInNos)}
            </button>
            {!isCustomer && row.customerId && (
              <GuestPerkIcons
                customer={options.customers.find(person => String(person.id) === String(row.customerId))}
                packs={activePacks(heldPacks, row.customerId)}
              />
            )}
            {isFreshRow(row) && (
              <span
                className="flex-shrink-0 inline-flex items-center h-[18px] px-1.5 rounded-full text-[10px] font-bold uppercase tracking-wide"
                style={{ background: 'var(--success)', color: '#fff' }}
              >
                New
              </span>
            )}
          </div>
          {!isCustomer && row.customerId && (
            <GuestPerks
              className="mt-1"
              customer={options.customers.find(person => String(person.id) === String(row.customerId))}
              packs={activePacks(heldPacks, row.customerId)}
            />
          )}
          <p className="text-[12px] text-fg-muted truncate">{sourceCountLabel(row, walkInNos)}</p>
          {guestNote(row.notes) && (
            <p
              className="inline-block mt-1 max-w-full text-[12px] font-medium px-2 py-0.5 rounded-md"
              style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
            >
              {guestNote(row.notes)}
            </p>
          )}
          {row.place === 'home' && (
            <p className="text-[11px] text-fg-muted">
              {row.homeChargePending ? 'Home · charge pending' : `Home charge ${inr.format(row.homeCharge || 0)}`}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'service',
      label: 'Service',
      render: row => (
        <span className="text-fg">
          {row.serviceName || '—'}
          {row.durationMinutes ? <span className="text-fg-muted"> · {row.durationMinutes} min</span> : null}
        </span>
      ),
    },
    {
      key: 'when',
      label: 'When',
      minWidth: 118,
      render: row => (
        <span className="tabular-nums leading-tight whitespace-nowrap">
          <span className="block text-[12px] text-fg-muted">{dayTitle(dayKey(row.startsAt))}</span>
          <span className="block">{timeLabel(row.startsAt)}</span>
          <span className="block text-[12px] text-fg-muted">{dateLabel(row.startsAt)}</span>
        </span>
      ),
    },
    { key: 'staff', label: 'Staff', render: row => row.staffName || 'Unassigned' },
    {
      key: 'price',
      label: 'Price',
      align: 'right',
      render: row => {
        const amount = visitAmount(row)
        return <span className="tabular-nums">{row.place === 'home' && amount == null ? 'Pending' : inr.format(amount || 0)}</span>
      },
    },
    {
      key: 'status',
      label: 'Status',
      render: row => {
        const bill = billFor(row)
        const pill = STATUS_PILL[row.status] || { bg: 'var(--surface)', color: 'var(--text-muted)' }
        const unpaid = bill?.status === 'unpaid'
        return (
          <div className="min-w-0 flex flex-col items-end lg:items-start gap-1">
            <span
              className="inline-flex items-center text-[11px] font-semibold px-2.5 py-1 rounded-full capitalize whitespace-nowrap"
              style={{ background: pill.bg, color: pill.color }}
            >
              {label(row.status)}
            </span>
            {bill && (
              <Link
                to={`${deskTo('/billing')}?billId=${bill.id}`}
                className="inline-flex items-center text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap"
                style={unpaid
                  ? { background: 'var(--warning-soft)', color: 'var(--warning)' }
                  : { background: 'var(--success-soft)', color: 'var(--success)' }}
              >
                {bill.number} · {unpaid ? 'Unpaid' : 'Paid'}
              </Link>
            )}
          </div>
        )
      },
    },
    {
      key: 'actions',
      label: 'Action',
      align: 'right',
      sticky: 'right',
      stopRowClick: true,
      render: bookingActions,
    },
  ]

  return (
    <div className={open ? 'h-full min-h-0 flex flex-col gap-3 overflow-hidden' : 'space-y-5 w-full min-w-0'}>
      {!open && !isCustomer && <DemoDataBanner onRemoved={() => load()} />}
      {isCustomer && (
        <p className="text-[13px] text-fg-muted">
          {homeOn
            ? 'Request a salon or home visit. For home, enter the address. The salon types the charge when they accept it, and you see that amount only after it is entered.'
            : 'Request a salon visit. Choose a service, stylist, and time.'}
        </p>
      )}
      {statusConfirm && createPortal(
        <div className="fixed inset-0 z-[200] bg-black/50 flex items-center justify-center p-4" onClick={() => setStatusConfirm(null)}>
          <div
            role="dialog"
            aria-modal="true"
            onClick={e => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl p-5 space-y-4 shadow-2xl max-h-[min(90dvh,100%)] overflow-y-auto"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
          >
            <div>
              <h3 className="text-[15px] font-semibold text-fg">{statusConfirm.title}</h3>
              <p className="text-[13px] text-fg-2 mt-1.5">
                {statusConfirm.body}{' '}
                <span className="text-fg font-medium">{statusConfirm.name}</span>
                {statusConfirm.service ? ` · ${statusConfirm.service}` : ''}.
              </p>
            </div>
            {statusConfirm.needsCharge && (
              <label className="block text-[12px] text-fg-muted">
                Home charge ₹
                <input
                  type="number"
                  min="0"
                  className="input-field text-sm mt-1"
                  value={statusConfirm.homeCharge}
                  onChange={e => setStatusConfirm(current => ({ ...current, homeCharge: e.target.value, chargeError: '' }))}
                  placeholder="Enter the charge for this visit"
                />
                <span className="block mt-1">The customer sees this amount after you accept the request.</span>
                {statusConfirm.chargeError && <span className="block mt-1" style={{ color: 'var(--danger)' }}>{statusConfirm.chargeError}</span>}
              </label>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setStatusConfirm(null)} className="btn-ghost px-3 py-1.5 rounded-lg text-[13px] font-medium">
                Back
              </button>
              <button
                type="button"
                onClick={() => {
                  const { id, ids, status, action, needsCharge, homeCharge } = statusConfirm
                  if (needsCharge && homeCharge === '') {
                    setStatusConfirm(current => ({ ...current, chargeError: 'Enter the home charge' }))
                    return
                  }
                  setStatusConfirm(null)
                  const target = ids?.length ? ids : [id]
                  if (action === 'remove') removeBooking(target)
                  else if (action === 'permanent') deleteForever(target)
                  else setStatus(target, status, needsCharge ? { homeCharge } : {})
                }}
                className="px-3.5 py-1.5 rounded-lg text-[13px] font-medium"
                style={statusConfirm.status === 'cancelled' || statusConfirm.action === 'remove' || statusConfirm.action === 'permanent'
                  ? { background: 'var(--danger-soft)', color: 'var(--danger)' }
                  : { background: 'var(--brand)', color: '#fff' }}
              >
                {statusConfirm.ok}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {!open && (
      <>
      {!isCustomer && unfinished.length > 0 && (
        <div className="rounded-2xl p-4 space-y-3" style={{ background: 'var(--warning-soft, #fff7ed)', border: '1px solid var(--border)' }}>
          <p className="text-[14px] font-semibold text-fg">Unfinished services from earlier days</p>
          <p className="text-[12px] text-fg-muted">Review each visit and close it. Nothing is marked completed or paid until you choose.</p>
          {unfinished.map(row => (
            <div key={row.id} className="flex flex-wrap items-center gap-2 justify-between rounded-xl px-3 py-2" style={{ background: 'var(--card-bg)', border: '1px solid var(--border)' }}>
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-fg truncate">{row.customerName || 'Guest'} · {row.serviceName}</p>
                <p className="text-[12px] text-fg-muted">{new Date(row.startsAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · {String(row.status).replaceAll('_', ' ')}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" className="btn-primary px-2.5 py-1.5 rounded-lg text-[12px]" onClick={() => askStatus(row, 'completed')}>Complete & Bill</button>
                {['booked', 'confirmed'].includes(row.status) && (
                  <button type="button" className="btn-ghost px-2.5 py-1.5 rounded-lg text-[12px]" onClick={() => askStatus(row, 'no_show')}>No-show</button>
                )}
                <button type="button" className="btn-ghost px-2.5 py-1.5 rounded-lg text-[12px]" onClick={() => askStatus(row, 'cancelled')}>Cancel</button>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="sticky -top-4 sm:-top-5 lg:-top-6 z-20 -mx-4 px-4 sm:-mx-5 sm:px-5 lg:-mx-6 lg:px-6 -mt-4 sm:-mt-5 lg:-mt-6 pt-3 pb-2" style={{ background: 'var(--bg)' }}>
      <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap min-w-0">
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <DayFilterMenu
            value={dayFilter}
            count={dayCount}
            onChange={id => { setDayFilter(id); setFilter(DEFAULT_FILTER) }}
          />
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto sm:flex-1 min-w-0 sm:justify-end flex-wrap sm:flex-nowrap">
          {!isCustomer && !isManager && <SalonPicker {...desk} />}
          <select
            className="input-field text-[12.5px] py-2 min-w-0 flex-1 sm:flex-none sm:w-auto"
            value={sourceFilter}
            onChange={e => setSourceFilter(e.target.value)}
            aria-label="Booking source"
          >
            {SOURCE_FILTERS.map(item => (
              <option key={item.id} value={item.id}>{item.label} ({sourceCount(item.id)})</option>
            ))}
          </select>
          <div className="relative w-full sm:w-[220px] order-last sm:order-none">
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search guest or phone"
              className="input-field pr-9 text-sm py-2 w-full"
            />
            <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-fg-muted pointer-events-none" />
          </div>
          <button onClick={openBook} className="btn-primary px-3.5 py-2 rounded-xl text-sm inline-flex items-center gap-1.5 whitespace-nowrap flex-shrink-0">
            <Plus size={15} /> Book
          </button>
        </div>
      </div>
      <div className="-mx-4 px-4 sm:mx-0 sm:px-0 mt-2 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-2 min-w-max pb-0.5">
          <div
            className="inline-flex items-center p-1 rounded-full"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--border)' }}
          >
            {STATUS_FILTERS.map(item => {
              const count = item.id === 'all' ? dayRows.length : statusCount(item.id)
              const active = filter === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilter(item.id)}
                  className="h-9 px-4 rounded-full text-[13px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer"
                  style={active
                    ? { background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }
                    : { background: 'transparent', color: count ? 'var(--text-primary)' : 'var(--text-muted)' }}
                >
                  {item.label}
                  <span
                    className="min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold tabular-nums inline-flex items-center justify-center"
                    style={active
                      ? { background: 'var(--invert-text, #fff)', color: 'var(--text-primary)' }
                      : { background: count ? 'var(--bg-2)' : 'transparent', color: count ? 'var(--text-primary)' : 'var(--text-muted)' }}
                  >
                    {count}
                  </span>
                </button>
              )
            })}
          </div>
          {!isCustomer && freshCount > 0 && (
            <button
              type="button"
              onClick={() => setFilter('new')}
              className="h-9 px-3 rounded-full text-[12.5px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer"
              style={filter === 'new'
                ? { background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }
                : { background: 'var(--card-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
            >
              New
              <span
                className="min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-bold tabular-nums inline-flex items-center justify-center"
                style={filter === 'new'
                  ? { background: 'var(--invert-text, #fff)', color: 'var(--text-primary)' }
                  : { background: 'var(--bg-2)', color: 'var(--text-primary)' }}
              >
                {freshCount}
              </span>
            </button>
          )}
          {canMove && (removedRows.length > 0 || filter === 'removed') && (
            <button
              type="button"
              onClick={() => setFilter('removed')}
              className="h-9 px-3 rounded-full text-[12.5px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer"
              style={filter === 'removed'
                ? { background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }
                : { background: 'var(--card-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
            >
              Removed
              <span
                className="min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-bold tabular-nums inline-flex items-center justify-center"
                style={filter === 'removed'
                  ? { background: 'var(--invert-text, #fff)', color: 'var(--text-primary)' }
                  : { background: 'var(--bg-2)', color: 'var(--text-primary)' }}
              >
                {removedRows.length}
              </span>
            </button>
          )}
        </div>
      </div>
      </div>

      {isCustomer && bills.some(bill => bill.status === 'unpaid') && (
        <div className="space-y-2">
          <div>
            <p className="text-fg font-semibold">Bills to pay</p>
            <p className="text-[12.5px] text-fg-muted">Paying here updates the bill, your points, and the salon’s records. Cash is still paid at the desk.</p>
          </div>
          <DataTable
            rows={bills.filter(bill => bill.status === 'unpaid')}
            keyField="id"
            empty="No unpaid bills."
            columns={[
              { key: 'number', label: 'Bill' },
              { key: 'total', label: 'Amount', align: 'right', render: bill => inr.format(bill.total) },
              {
                key: 'actions',
                label: 'Pay',
                render: bill => (
                  <div className="flex gap-1.5 flex-wrap" onClick={e => e.stopPropagation()}>
                    <button type="button" className="btn-primary px-2.5 py-1 rounded-lg text-[12px]" onClick={() => post(`/me/bills/${bill.id}/pay`, { payMethod: 'upi' }).then(load).catch(err => setError(err.message))}>UPI</button>
                    <button type="button" className="btn-ghost px-2.5 py-1 rounded-lg text-[12px]" onClick={() => post(`/me/bills/${bill.id}/pay`, { payMethod: 'card' }).then(load).catch(err => setError(err.message))}>Card</button>
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}

      {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
      {!isCustomer && stylists && <StylistNow stylists={stylistNowFromRows(stylists, rows, nowTick)} />}
      {rows && filtered.length === 0 && (
        <div
          className="rounded-2xl px-6 py-14 text-center"
          style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
        >
          <p className="text-[15px] font-semibold text-fg">No bookings</p>
          <p className="text-[13px] text-fg-muted mt-1 max-w-sm mx-auto">
            {filter === 'removed'
              ? 'Removed is empty.'
              : searchQuery
                ? 'Nothing matches this search. Try another guest name or phone.'
              : dayRows.length === 0 && dayFilter === 'today'
                ? 'No bookings today.'
                : dayRows.length === 0 && dayFilter === 'upcoming'
                  ? 'No upcoming bookings.'
                  : dayRows.length === 0 && dayFilter === 'not_closed'
                    ? 'No open bookings.'
                  : filter !== 'all'
                    ? (filter === 'new' ? 'No new bookings in this search.' : 'Nothing matches this filter. Try another status or clear search.')
                    : 'Book the first visit to see it here.'}
          </p>
          {!search && filter !== 'removed' && dayFilter === 'today' && scopedRows.some(row => (
            matchesDayFilter(row, 'upcoming')
            && (filter === 'new' ? isFreshRow(row) : matchesStatus(row.status, filter))
          )) && (
            <button type="button" onClick={() => setDayFilter('upcoming')} className="btn-ghost mt-5 px-4 py-2.5 rounded-xl text-sm">
              Show upcoming
            </button>
          )}
          {!search && (filter === 'all' || filter === DEFAULT_FILTER) && searched.length === 0 && (
            <button onClick={openBook} className="btn-primary mt-5 px-4 py-2.5 rounded-xl text-sm inline-flex items-center gap-1.5">
              <Plus size={15} /> Book
            </button>
          )}
        </div>
      )}

      {rows === null && (
        <div className="h-40 rounded-2xl animate-pulse" style={{ background: 'var(--surface)' }} />
      )}
      {rows && filtered.length > 0 && (
        <div className="space-y-4">
          {dayGroups.map(group => (
            <section key={group.key} className="space-y-2">
              {(dayFilter !== 'today' || searchQuery) && (
                <p className="text-[12px] font-semibold text-fg-muted px-1">{dayTitle(group.key)} · {group.rows.length}</p>
              )}
              <DataTable
                rows={group.rows}
                keyField="id"
                empty="No bookings."
                cardsBelow="lg"
                rowStyle={row => (isFreshRow(row) ? { background: 'var(--success-soft)', boxShadow: 'inset 3px 0 0 var(--success)' } : undefined)}
                columns={bookingColumns}
              />
            </section>
          ))}
        </div>
      )}
      </>
      )}

      {open && (
        <form
          onSubmit={e => { e.preventDefault(); if (step === 3) book() }}
          className="w-full flex-1 min-h-0 rounded-2xl overflow-hidden flex flex-col"
          style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-4 sm:px-5 py-2.5" style={{ borderBottom: '1px solid var(--border)' }}>
            <div className="flex items-start justify-between gap-2 min-w-0 sm:flex-shrink-0">
              <div className="min-w-0">
                <h2 className="text-[14px] font-semibold text-fg tracking-tight">{bookKind === 'walk_in' ? 'Walk-in' : sourceLabel(form.source)}</h2>
                <p className="text-[11px] text-fg-muted">
                  {step === 1 ? 'Service and guest details' : step === 2 ? 'Pick an available time' : 'Review and confirm'}
                </p>
              </div>
              <span className="sm:hidden">
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setOpen(false)}
                  className="btn-icon-close"
                >
                  <X size={15} strokeWidth={2.25} />
                </button>
              </span>
            </div>
            <div className="flex items-center gap-2 sm:ml-auto min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 overflow-x-auto no-scrollbar">
                {['Details', 'Time', 'Confirm'].map((name, index) => {
                  const n = index + 1
                  const active = step === n
                  const doneStep = step > n
                  return (
                    <div key={name} className="flex items-center gap-2">
                      <span
                        className="w-5 h-5 rounded-full text-[10px] font-semibold flex items-center justify-center flex-shrink-0"
                        style={active || doneStep
                          ? { background: 'var(--brand)', color: '#fff' }
                          : { background: 'var(--bg-3)', color: 'var(--text-muted)' }}
                      >
                        {n}
                      </span>
                      <span className={`text-[12px] font-medium whitespace-nowrap ${active ? 'text-fg' : 'text-fg-muted'}`}>{name}</span>
                      {n < 3 && <span className="w-3 sm:w-6 h-px flex-shrink-0" style={{ background: doneStep || active ? 'var(--brand)' : 'var(--border)' }} />}
                    </div>
                  )
                })}
              </div>
              <span className="hidden sm:inline-flex">
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setOpen(false)}
                  className="btn-icon-close"
                >
                  <X size={15} strokeWidth={2.25} />
                </button>
              </span>
            </div>
          </div>

          <div className="px-4 sm:px-6 py-4 w-full flex-1 min-h-0 overflow-y-auto overscroll-contain pb-[max(1rem,env(safe-area-inset-bottom,0px))]">
            {formError && (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 text-[13px] rounded-xl px-3 py-2.5 mb-5"
                style={{ color: 'var(--danger)', background: 'var(--danger-soft)' }}
              >
                <p className="min-w-0">{formError}</p>
                <button
                  type="button"
                  aria-label="Close error"
                  onClick={() => setFormError('')}
                  className="w-7 h-7 rounded-lg inline-flex items-center justify-center flex-shrink-0 cursor-pointer"
                  style={{ color: 'var(--danger)', background: 'transparent' }}
                >
                  <X size={14} strokeWidth={2.25} />
                </button>
              </div>
            )}

            {step === 1 && (
              <div className="space-y-5">
                <div className={`grid grid-cols-1 gap-5 ${isCustomer ? 'lg:grid-cols-3' : 'lg:grid-cols-[1.55fr_1fr]'}`}>
                  <section className="rounded-xl p-4 sm:p-5 space-y-5 min-w-0" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
                    <p className="text-[15px] font-semibold text-fg">Service & stylist</p>

                    {(isCustomer || (!isManager && desk.salons.length > 1)) && (
                      <label className="block min-w-0">
                        <span className="text-[12px] font-medium text-fg-2">Salon</span>
                        <SearchSelect
                          className="mt-1.5"
                          value={form.salonId}
                          placeholder="Select salon"
                          onChange={salonId => setForm(f => ({ ...f, salonId, serviceIds: [], staffUserId: isCustomer || !isStaff ? 'any' : user.id, customerId: isCustomer ? f.customerId : '' }))}
                          options={(isCustomer ? options.salons : desk.salons).map(s => ({
                            value: s.id,
                            label: s.businessName ? `${s.businessName} · ${s.name}` : s.name,
                          }))}
                        />
                      </label>
                    )}
                    <div className={`grid grid-cols-1 gap-3.5 ${isCustomer ? '' : 'sm:grid-cols-[minmax(0,0.9fr)_minmax(260px,1.3fr)]'}`}>
                      {!splitVisit && (
                      <label className="block min-w-0">
                        <span className="text-[12px] font-medium text-fg-2">Stylist</span>
                        <SearchSelect
                          className="mt-1.5"
                          value={form.staffUserId}
                          placeholder="Any available"
                          onChange={staffUserId => setForm(f => ({ ...f, staffUserId }))}
                          options={[
                            { value: 'any', label: form.place === 'home' ? 'Any stylist free for home' : 'Any available' },
                            ...(form.place === 'home' ? options.staff.filter(person => person.availableForHome) : options.staff)
                              .filter(person => staffFitsBooking(person, form.serviceIds, bookingGender))
                              .filter(person => bookKind !== 'walk_in' || freeStaff.some(free => String(free.id) === String(person.userId)))
                              .map(s => {
                                const live = liveStaff.find(person => String(person.id) === String(s.userId))
                                const busy = live?.status === 'busy'
                                const soon = !busy && nextSoon(live?.nextStartsAt, nowTick)
                                return {
                                  value: s.userId,
                                  label: `${s.fullName}${s.jobTitle ? ` · ${s.jobTitle}` : ''}`,
                                  hint: live ? (busy ? 'In service' : 'Available') : undefined,
                                  detail: live
                                    ? (busy
                                      ? `${live.customer || 'Guest'} · available after ${live.endsAt ? timeLabel(live.endsAt) : '—'}`
                                      : soon
                                        ? `Available now · next at ${timeLabel(live.nextStartsAt)}`
                                        : 'Available now')
                                    : undefined,
                                  tone: busy ? 'busy' : soon ? 'soon' : live?.status,
                                }
                              }),
                          ]}
                          searchable={options.staff.length > 6}
                        />
                        {bookKind === 'walk_in' && liveReady && !freeStaff.some(person => {
                          const staff = options.staff.find(row => String(row.userId) === String(person.id))
                          return staffFitsBooking(staff || person, form.serviceIds, bookingGender)
                        }) && (
                          <p className="text-[12px] mt-1.5" style={{ color: 'var(--danger)' }}>No stylist is available right now</p>
                        )}
                      </label>
                      )}
                      {!isCustomer && (
                        <div className="min-w-0">
                          <span className="text-[12px] font-medium text-fg-2">Type</span>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1.5">
                            <select
                              className="input-field text-[12.5px] py-2 w-full min-w-0"
                              value={bookKind === 'walk_in' ? '' : (form.source || 'desk')}
                              onChange={e => {
                                const source = e.target.value
                                if (!source) return
                                setBookKind('appointment')
                                setForm(f => ({ ...f, source }))
                              }}
                              aria-label="Booking source"
                              style={bookKind === 'walk_in'
                                ? { color: 'var(--text-secondary)' }
                                : {
                                    backgroundColor: '#111',
                                    color: '#fff',
                                    border: '1px solid #111',
                                    backgroundImage: 'linear-gradient(45deg, transparent 50%, #fff 50%), linear-gradient(135deg, #fff 50%, transparent 50%)',
                                  }}
                            >
                              {bookKind === 'walk_in' && <option value="" style={{ color: '#111', background: '#fff' }}>{sourceLabel(form.source)}</option>}
                              {BOOKING_SOURCES.map(item => (
                                <option key={item.id} value={item.id} style={{ color: '#111', background: '#fff' }}>{item.label}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => {
                                if (bookKind === 'walk_in') {
                                  setBookKind('appointment')
                                  return
                                }
                                setBookKind('walk_in')
                                setForm(f => ({ ...f, staffUserId: 'any' }))
                              }}
                              className="h-11 w-full px-1.5 text-[12px] font-semibold whitespace-nowrap"
                              style={bookKind === 'walk_in'
                                ? { background: '#111', color: '#fff', border: '1px solid #111', borderRadius: 12 }
                                : { background: 'var(--surface)', color: 'var(--text-secondary)', border: '1px solid var(--border)', borderRadius: 12 }}
                            >
                              Walk-in
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    <div
                      className="space-y-2 rounded-xl"
                      style={formError === 'Choose at least one service'
                        ? { outline: '2px solid var(--danger)', outlineOffset: 6 }
                        : undefined}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[12px] font-medium text-fg-2">Services</span>
                        {form.serviceIds.length > 0 && (
                          <span className="text-[11.5px] text-fg-muted tabular-nums">
                            {form.serviceIds.length} selected · {totalMinutes} min
                          </span>
                        )}
                      </div>
                      <ServicePicker
                        services={options.services || []}
                        categories={options.categories}
                        selectedIds={form.serviceIds}
                        onChange={serviceId => {
                          setForm(f => {
                            const on = f.serviceIds.some(id => String(id) === String(serviceId))
                            return {
                              ...f,
                              serviceIds: on
                                ? f.serviceIds.filter(id => String(id) !== String(serviceId))
                                : [...f.serviceIds, serviceId],
                            }
                          })
                          if (formError === 'Choose at least one service') setFormError('')
                        }}
                        emptyHint={
                          !form.salonId
                            ? 'Choose a salon to see services.'
                            : 'No services yet. Add one under Services first.'
                        }
                      />
                      {selectedServices.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {selectedServices.map(s => (
                            <button
                              type="button"
                              key={s.id}
                              onClick={() => setForm(f => ({
                                ...f,
                                serviceIds: f.serviceIds.filter(id => String(id) !== String(s.id)),
                              }))}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-medium"
                              style={{ background: 'var(--brand-soft)', color: 'var(--brand)', border: '1px solid var(--border-brand)' }}
                              title="Remove service"
                            >
                              {s.name}
                              <span aria-hidden className="opacity-70">×</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {splitVisit && (
                        <div className="space-y-2 pt-1">
                          {visitGroups.map((group, index) => (
                            <div key={group.id} className="rounded-xl p-3 space-y-2" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
                              <p className="text-[13px] font-medium text-fg">{group.label} · {group.minutes} min</p>
                              <SearchSelect
                                value={lineStaff[group.id] || 'any'}
                                placeholder="Any available"
                                onChange={staffUserId => setLineStaff(current => ({ ...current, [group.id]: staffUserId }))}
                                options={[
                                  { value: 'any', label: form.place === 'home' ? 'Any stylist free for home' : 'Any available' },
                                  ...(form.place === 'home' ? options.staff.filter(person => person.availableForHome) : options.staff)
                                    .filter(person => staffFitsBooking(person, group.serviceIds, bookingGender))
                                    .map(person => ({ value: person.userId, label: person.fullName })),
                                ]}
                              />
                              <input
                                className="input-field text-sm"
                                placeholder="Guest name (optional)"
                                value={guestNames[group.id] || ''}
                                onChange={e => setGuestNames(current => ({ ...current, [group.id]: e.target.value }))}
                              />
                              {index > 0 && (
                                <label className="flex items-center gap-2 text-[12px] text-fg-2">
                                  <input type="checkbox" checked={!!lineParallel[group.id]} onChange={e => setLineParallel(current => ({ ...current, [group.id]: e.target.checked }))} />
                                  Same time as previous, if a different stylist is free
                                </label>
                              )}
                            </div>
                          ))}
                          <p className="text-[12px] text-fg-muted">The next service starts after the previous one finishes, unless you choose the same time and the stylists do not overlap.</p>
                        </div>
                      )}
                    </div>
                  </section>

                  <div className={isCustomer ? 'contents' : 'flex flex-col gap-5 min-w-0'}>
                  {homeOn && homeServicesOk && <section className="rounded-xl p-4 sm:p-5 space-y-3 min-w-0" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
                    <div>
                      <p className="text-[15px] font-semibold text-fg tracking-tight">Visit type</p>
                      <p className="text-[12px] text-fg-muted mt-0.5">Salon visit or home visit</p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {[['salon', 'Salon'], ['home', 'Home']].map(([key, label]) => (
                        <button
                          type="button"
                          key={key}
                          onClick={() => setForm(f => ({
                            ...f,
                            place: key,
                            staffUserId: key === 'home' && f.staffUserId !== 'any' && !options.staff.some(person => String(person.userId) === String(f.staffUserId) && person.availableForHome)
                              ? 'any'
                              : f.staffUserId,
                          }))}
                          className="px-3 py-2 rounded-xl text-[13px] font-medium"
                          style={form.place === key
                            ? { background: 'var(--brand)', color: 'var(--invert-text)' }
                            : { background: 'var(--surface)', color: 'var(--text-primary)', border: '1px solid var(--border)' }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {form.place === 'home' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="text-[12px] text-fg-muted sm:col-span-2">Address
                          <input className="input-field text-sm mt-1" value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} placeholder="House, street, area" />
                        </label>
                        {canPriceHome ? (
                          <label className="text-[12px] text-fg-muted sm:col-span-2">Home charge ₹
                            <input type="number" min="0" className="input-field text-sm mt-1" value={form.homeCharge} onChange={e => setForm(f => ({ ...f, homeCharge: e.target.value }))} placeholder="Enter the charge for this visit" />
                          </label>
                        ) : (
                          <p className="text-[12px] text-fg-muted sm:col-span-2">Request the visit. The salon adds the home charge when they accept it.</p>
                        )}
                      </div>
                    )}
                  </section>}

                  {!isCustomer && (
                    <section className="rounded-xl p-4 sm:p-5 space-y-4 min-w-0" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
                      <div>
                        <p className="text-[13px] font-semibold text-fg">Customer</p>
                        <p className="text-[12px] text-fg-muted mt-0.5">Existing guest or new profile</p>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div className="sm:col-span-2 grid grid-cols-2 gap-2">
                          {[['existing', 'Existing customer'], ['new', 'New customer']].map(([key, label]) => (
                            <button
                              type="button"
                              key={key}
                              onClick={() => {
                                setCustomerMode(key)
                                setForm(f => ({ ...f, customerId: '', customerName: '', customerPhone: '', customerEmail: '', customerGender: '', notes: '' }))
                              }}
                              className="h-11 px-1.5 text-[12px] font-semibold whitespace-nowrap"
                              style={customerMode === key
                                ? { background: 'var(--brand)', color: '#fff', border: '1px solid var(--brand)', borderRadius: 12 }
                                : { background: 'var(--surface)', color: 'var(--text-secondary)', border: '1px solid var(--border)', borderRadius: 12 }}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        {customerMode === 'existing' && (
                          <label className="block sm:col-span-2">
                            <span className="text-[12px] font-medium text-fg-2">Customer</span>
                            <SearchSelect
                              className="mt-1.5"
                              value={form.customerId}
                              placeholder="Search customer"
                              onChange={customerId => {
                                const person = options.customers.find(row => String(row.id) === String(customerId))
                                setForm(f => ({ ...f, customerId, customerName: '', customerPhone: '', customerEmail: '', customerGender: person?.gender || '', staffUserId: 'any', notes: guestNote(person?.notes) }))
                              }}
                              options={options.customers
                                .filter(c => c.phone || c.email || !isGenericWalkIn(c.fullName))
                                .map(c => {
                                  const perks = perkSummary(c, activePacks(heldPacks, c.id))
                                  return {
                                    value: c.id,
                                    label: `${c.fullName} · ${c.phone || 'No phone'}${c.email ? ` · ${c.email}` : ''}`,
                                    detail: perks || undefined,
                                    hint: perks ? (c.membershipName ? 'Member' : activePacks(heldPacks, c.id).length ? 'Package' : Number(c.walletBalance || 0) > 0 ? 'Wallet' : undefined) : undefined,
                                  }
                                })}
                            />
                            {form.customerId && (
                              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                <GuestPerkIcons
                                  customer={options.customers.find(person => String(person.id) === String(form.customerId))}
                                  packs={activePacks(heldPacks, form.customerId)}
                                />
                                <GuestPerks
                                  customer={options.customers.find(person => String(person.id) === String(form.customerId))}
                                  packs={activePacks(heldPacks, form.customerId)}
                                />
                              </div>
                            )}
                            {(() => {
                              const note = guestNote(options.customers.find(person => String(person.id) === String(form.customerId))?.notes)
                              return note ? (
                                <p className="mt-2 text-[12px] text-fg-2 whitespace-pre-wrap">Notes: {note}</p>
                              ) : null
                            })()}
                          </label>
                        )}
                        {customerMode === 'new' && (
                          <>
                            <label className="block">
                              <span className="text-[12px] font-medium text-fg-2">Full name{bookKind === 'walk_in' ? ' (optional)' : ''}</span>
                              <input
                                className={`input-field text-sm mt-1.5 ${formError.includes('name') ? 'input-error' : ''}`}
                                placeholder="Guest name"
                                value={form.customerName}
                                onChange={e => setForm(f => ({ ...f, customerName: e.target.value }))}
                              />
                            </label>
                            <label className="block">
                              <span className="text-[12px] font-medium text-fg-2">Phone{bookKind === 'walk_in' ? ' (optional)' : ''}</span>
                              <input
                                className={`input-field text-sm mt-1.5 ${formError.includes('phone') ? 'input-error' : ''}`}
                                inputMode="numeric"
                                placeholder="10 digits"
                                value={form.customerPhone}
                                onChange={e => {
                                  const phone = e.target.value.replace(/\D/g, '').slice(0, 10)
                                  const match = phone.length === 10
                                    ? options.customers.find(row => String(row.phone || '').replace(/\D/g, '').slice(-10) === phone)
                                    : null
                                  setForm(f => ({
                                    ...f,
                                    customerPhone: phone,
                                    customerId: match ? match.id : '',
                                    customerName: match && !f.customerName.trim() ? (match.fullName || '') : f.customerName,
                                    customerEmail: match && !f.customerEmail.trim() ? (match.email || '') : f.customerEmail,
                                    customerGender: match?.gender || f.customerGender,
                                    notes: match ? (f.notes.trim() || guestNote(match.notes)) : f.notes,
                                  }))
                                }}
                              />
                            </label>
                            {phoneMatch && (
                              <div className="sm:col-span-2 flex flex-col gap-2">
                                <p className="text-[12px]" style={{ color: 'var(--warning)' }}>
                                  This number already belongs to existing customer.
                                </p>
                                <button
                                  type="button"
                                  onClick={useExistingPhoneMatch}
                                  className="h-10 px-3 rounded-xl text-[12px] font-semibold self-start"
                                  style={{ background: 'var(--brand)', color: '#fff' }}
                                >
                                  Use existing customer
                                </button>
                              </div>
                            )}
                            <label className="block sm:col-span-2">
                              <span className="text-[12px] font-medium text-fg-2">Email <span className="text-fg-muted font-normal">(optional)</span></span>
                              <input
                                className="input-field text-sm mt-1.5"
                                placeholder="For confirmation"
                                value={form.customerEmail}
                                onChange={e => setForm(f => ({ ...f, customerEmail: e.target.value }))}
                              />
                            </label>
                            {phoneMatch && (
                              <div className="sm:col-span-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <GuestPerkIcons customer={phoneMatch} packs={activePacks(heldPacks, phoneMatch.id)} />
                                  <GuestPerks customer={phoneMatch} packs={activePacks(heldPacks, phoneMatch.id)} />
                                </div>
                                {guestNote(phoneMatch.notes) ? (
                                  <p className="mt-2 text-[12px] text-fg-2 whitespace-pre-wrap">Notes: {guestNote(phoneMatch.notes)}</p>
                                ) : null}
                              </div>
                            )}
                          </>
                        )}
                        <div className="sm:col-span-2">
                          <span className="text-[12px] font-medium text-fg-2">Client</span>
                          <div className="flex flex-wrap gap-2 mt-1.5">
                            {[['women', 'Women'], ['men', 'Men']].map(([id, label]) => (
                              <button
                                type="button"
                                key={id}
                                onClick={() => setForm(f => ({ ...f, customerGender: id, staffUserId: 'any' }))}
                                className="px-3 h-8 rounded-full text-[12px] font-semibold"
                                style={form.customerGender === id
                                  ? { background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }
                                  : { background: 'var(--card-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </section>
                  )}
                  </div>

                  {isCustomer && (
                    <section className="rounded-xl p-4 sm:p-5 lg:col-span-2 flex items-center" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
                      <p className="text-[13px] text-fg-2">Choose a salon and service, then continue to pick your time slot.</p>
                    </section>
                  )}
                </div>

              </div>
            )}

            {step === 2 && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                  {!splitVisit && (
                  <div className="min-w-0">
                    <span className="text-[12px] font-medium text-fg-2">Stylist</span>
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                      {[
                        { userId: 'any', fullName: form.place === 'home' ? 'Any stylist free for home' : 'Any available' },
                        ...(form.place === 'home' ? options.staff.filter(person => person.availableForHome) : options.staff)
                          .filter(person => staffFitsBooking(person, form.serviceIds, bookingGender)),
                      ].map(person => {
                        const on = String(form.staffUserId || 'any') === String(person.userId)
                        return (
                          <button
                            type="button"
                            key={String(person.userId)}
                            onClick={() => { setForm(f => ({ ...f, staffUserId: person.userId })); setChosen(null); setSlots([]) }}
                            className="px-3 h-8 rounded-full text-[12px] font-semibold whitespace-nowrap"
                            style={on
                              ? { background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }
                              : { background: 'var(--card-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                          >
                            {person.fullName}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  )}
                  <div className="min-w-0 flex flex-col sm:flex-row sm:items-end gap-3">
                    <label className="block min-w-0 flex-1">
                      <span className="text-[12px] font-medium text-fg-2">Date</span>
                      <SearchSelect
                        className="mt-1.5"
                        value={slotDay}
                        onChange={day => { skipFullDay.current = false; setSlotDay(day); setChosen(null); setSlots([]) }}
                        options={dayOptions().map(day => ({ value: day.key, label: day.label }))}
                        placeholder="Date"
                      />
                    </label>
                    <div className="flex sm:justify-end items-center gap-2 text-[12.5px] text-fg-muted pb-1 sm:pb-2.5">
                      <span>{slots.filter(slot => !slotIsClosed(slot)).length} open slot{slots.filter(slot => !slotIsClosed(slot)).length === 1 ? '' : 's'}</span>
                      {chosen && <span className="text-fg font-medium">· Selected {chosen.label} · {chosen.staffName}</span>}
                    </div>
                  </div>
                </div>

                <div>
                  <p className="text-[12px] font-medium text-fg-2 mb-2.5">
                    {form.place === 'home' ? 'Stylists free at each time' : 'Available slots'}
                  </p>
                  {form.place === 'home' && (
                    <p className="text-[12px] text-fg-muted -mt-1 mb-2.5">Only stylists marked available for home, and only when they are free, including the 30 minute travel buffer. Passed and already booked times stay closed.</p>
                  )}
                  {form.place !== 'home' && (
                    <p className="text-[12px] text-fg-muted -mt-1 mb-2.5">Times that have already passed, or are already booked, stay closed.</p>
                  )}
                  {slots.length === 0 ? (
                    <div className="rounded-xl px-4 py-12 text-center text-[13px] text-fg-muted" style={{ background: 'var(--bg-2)', border: '1px dashed var(--border)' }}>
                      No free slots this day. Try another date or stylist.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5">
                      {slots.map(slot => {
                        const closed = slotIsClosed(slot)
                        const key = `${slot.startsAt}-${slot.staffUserId}-${slotClosedReason(slot) || 'open'}`
                        if (closed) {
                          return (
                            <div
                              key={key}
                              aria-disabled="true"
                              className="rounded-xl px-3 py-3 text-left select-none"
                              style={{
                                background: 'linear-gradient(165deg, rgba(255,255,255,0.55), rgba(148,163,184,0.22))',
                                border: '1px solid rgba(255,255,255,0.45)',
                                boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.75), 0 6px 14px rgba(15,23,42,0.05)',
                                backdropFilter: 'blur(8px)',
                                WebkitBackdropFilter: 'blur(8px)',
                                color: 'var(--text-muted)',
                                cursor: 'not-allowed',
                                opacity: 0.8,
                              }}
                            >
                              <span className="block text-[13px] font-semibold">{slot.label}</span>
                              <span className="block text-[11px] mt-0.5 truncate">
                                {slotClosedLabel(slotClosedReason(slot))}
                                {slot.staffName ? ` · ${slot.staffName}` : ''}
                              </span>
                            </div>
                          )
                        }
                        const on = chosen?.startsAt === slot.startsAt && chosen?.staffUserId === slot.staffUserId
                        return (
                          <button
                            type="button"
                            key={key}
                            onClick={() => { setChosen(slot); setFormError('') }}
                            className="rounded-xl px-3 py-3 text-left transition-all"
                            style={on
                              ? { background: 'var(--brand-soft)', border: '1px solid var(--border-brand)', color: 'var(--text-primary)', boxShadow: 'inset 0 0 0 1px var(--brand)' }
                              : { background: 'var(--input-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                          >
                            <span className="block text-[13px] font-semibold">{slot.label}</span>
                            <span className="block text-[11px] text-fg-muted mt-0.5 truncate">{slot.staffName}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

              </div>
            )}

            {step === 3 && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
                  {[
                    {
                      label: 'Service',
                      value: selectedServices.map(s => s.name).join(', ') || '—',
                      sub: form.serviceIds.length > 1
                        ? `${form.serviceIds.length} services · one visit row`
                        : undefined,
                    },
                    { label: 'When', value: bookKind === 'walk_in' ? 'Now' : (chosen?.label || '—'), sub: bookKind === 'walk_in' ? 'Starts immediately' : dayOptions().find(day => day.key === slotDay)?.label },
                    { label: 'Stylist', value: chosen?.staffName || '—', sub: (chosen?.lines || []).map((line, index) => {
                      const group = groupForService(selectedServices[index]?.id)
                      const guest = ((group && guestNames[group.id]) || line.guestName || '').trim()
                      return `${line.serviceName} · ${line.staffName}${guest ? ` · ${guest}` : ''}`
                    }).join(' · ') || undefined },
                    { label: 'Customer', value: form.customerId ? options.customers.find(c => c.id === form.customerId)?.fullName : (form.customerName || (bookKind === 'walk_in' ? 'Walk-in' : user.fullName)) },
                    { label: 'Total', value: form.place === 'home' ? 'Home charge set by salon' : inr.format(totalPayable), sub: form.place === 'home' ? `${totalMinutes} min` : `${totalMinutes} min · GST ₹${gstBreak.gst.toFixed(2)} · Price ₹${gstBreak.base.toFixed(2)}` },
                  ].map(card => (
                    <div key={card.label} className="rounded-xl p-4" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
                      <p className="text-[11px] uppercase tracking-[0.08em] text-fg-muted font-semibold">{card.label}</p>
                      <p className="text-[14px] font-semibold text-fg mt-1.5">{card.value}</p>
                      {card.sub && <p className="text-[12px] text-fg-muted mt-0.5">{card.sub}</p>}
                    </div>
                  ))}
                </div>

                <label className="block">
                  <span className="text-[12px] font-medium text-fg-2">Notes <span className="text-fg-muted font-normal">(optional)</span></span>
                  <textarea
                    className="input-field text-sm mt-1.5 min-h-[72px] resize-y"
                    placeholder="Any special request"
                    value={form.notes}
                    onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                  />
                </label>

              </div>
            )}
          </div>
          <div className="flex-none flex justify-between gap-2.5 px-4 sm:px-6 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]" style={{ borderTop: '1px solid var(--border)', background: 'var(--card-bg)' }}>
            {step === 1 ? (
              <button type="button" className="btn-primary w-full px-6 py-2.5 rounded-xl text-sm" onClick={continueDetails}>
                {bookKind === 'walk_in' ? 'Review walk-in' : 'Continue to time'}
              </button>
            ) : (
              <>
                <button type="button" className="btn-ghost px-4 py-2.5 rounded-xl text-sm" onClick={() => setStep(step === 3 && bookKind === 'walk_in' ? 1 : step - 1)}>Back</button>
                {step === 2 ? (
                  <button
                    type="button"
                    className="btn-primary px-6 py-2.5 rounded-xl text-sm"
                    onClick={() => { if (!chosen || slotIsClosed(chosen)) { setFormError('Pick an open time'); return } setFormError(''); fillCustomerNotes(); setStep(3) }}
                  >
                    Review booking
                  </button>
                ) : (
                  <button type="submit" disabled={saving} className="btn-primary px-6 py-2.5 rounded-xl text-sm">
                    {saving ? 'Booking…' : (bookKind === 'walk_in' ? 'Start Service' : 'Confirm booking')}
                  </button>
                )}
              </>
            )}
          </div>
        </form>
      )}

      {done && !open && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setDone(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="booking-done-title"
            onClick={e => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl p-5 space-y-4 max-h-[min(90dvh,100%)] overflow-y-auto"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
          >
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center text-[13px] font-semibold"
              style={{ background: 'var(--success-soft)', color: 'var(--success)' }}
            >
              ✓
            </div>
            <div>
              <h3 id="booking-done-title" className="text-[15px] font-semibold text-fg">Booking confirmed</h3>
              <p className="text-[13px] text-fg-2 mt-1.5">
                {done.reused
                  ? `${done.customer} is already a customer. This visit was added to that profile.`
                  : `${done.customer} is booked for ${done.service}.`}
              </p>
              <p className="text-[12.5px] text-fg-muted mt-2">{done.when} · {done.staff}</p>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                className="btn-primary px-4 py-2 rounded-lg text-[13px] font-medium"
                onClick={() => setDone(null)}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
      {moving && <MoveDialog row={moving} onClose={() => setMoving(null)} onSaved={() => { setMoving(null); load() }} />}
      {modifying && <ModifyDialog row={modifying} onClose={() => setModifying(null)} onSaved={() => { forgetFresh(modifying); setModifying(null); load() }} />}
    </div>
  )
}
