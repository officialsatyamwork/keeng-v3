import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { get } from '../../lib/api'
import useDeskPath from '../../hooks/useDeskPath'
import { useAuth } from '../../store/auth'
import MoveDialog from './MoveDialog.jsx'
import { SalonPicker, inr, useDeskSalon, visitAmount } from './useDeskSalon.jsx'
import { displayName, sourceLabel } from '../../lib/sources'

const PX_PER_MIN = 1.4

function clockHour(value, fallback) {
  const [h, m] = String(value || '').split(':').map(Number)
  if (!Number.isFinite(h)) return fallback
  return { h, m: Number.isFinite(m) ? m : 0 }
}

function dayHours(opensAt, closesAt, rows) {
  const open = clockHour(opensAt, { h: 9, m: 0 })
  const close = clockHour(closesAt, { h: 20, m: 0 })
  let start = open.h
  let end = close.m > 0 ? close.h + 1 : close.h
  if (end <= start) end = 24
  for (const row of rows || []) {
    const s = new Date(row.startsAt)
    const e = visitEnd(row)
    start = Math.min(start, s.getHours())
    const endHour = e.getMinutes() || e.getSeconds() ? e.getHours() + 1 : e.getHours()
    end = Math.max(end, endHour === 0 ? 24 : endHour)
  }
  start = Math.max(0, Math.min(start, 23))
  end = Math.max(start + 1, Math.min(24, end))
  return { start, end, hours: Array.from({ length: end - start }, (_, i) => start + i) }
}

function startOfDay(date = new Date()) {
  const x = new Date(date)
  x.setHours(0, 0, 0, 0)
  return x
}

function addDays(date, amount) {
  const next = new Date(date)
  next.setDate(date.getDate() + amount)
  return startOfDay(next)
}

function isSameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

function minutesFromDayStart(date, startH) {
  return (date.getHours() - startH) * 60 + date.getMinutes()
}

function statusLabel(status) {
  return String(status || '').replaceAll('_', ' ')
}

function statusDot(status) {
  if (status === 'no_show' || status === 'cancelled') return 'var(--danger)'
  if (status === 'checked_in' || status === 'in_service') return 'var(--warning)'
  if (status === 'completed' || status === 'billed' || status === 'confirmed') return 'var(--success)'
  return 'var(--success)'
}

function hourLabel(hour) {
  const suffix = hour >= 12 ? 'PM' : 'AM'
  const h = hour % 12 || 12
  return `${h} ${suffix}`
}

function timeLabel(iso) {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
}

function weekAround(day) {
  const start = addDays(day, -3)
  return Array.from({ length: 7 }, (_, i) => addDays(start, i))
}

const VISIT_NOTE = /^__visit:([0-9a-f-]{36})__(?:\n)?/i
const visitKey = notes => String(notes || '').match(VISIT_NOTE)?.[1] || null
const LIVE = new Set(['checked_in', 'in_service'])

/** Added services stay one visit, so the board uses the last service end. */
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
    const statuses = parts.map(p => p.status)
    const status = statuses.every(s => s === statuses[0])
      ? statuses[0]
      : (statuses.find(s => s === 'in_service')
        || statuses.find(s => s === 'checked_in')
        || statuses.find(s => s === 'confirmed')
        || statuses.find(s => s === 'billed' || s === 'completed')
        || statuses[0])
    out.push({
      ...first,
      ids: parts.map(p => p.id),
      serviceName: parts.map(p => p.serviceName).filter(Boolean).join(', '),
      durationMinutes: parts.reduce((sum, p) => sum + (Number(p.durationMinutes) || 0), 0),
      price: parts.reduce((sum, p) => sum + (Number(p.price) || 0), 0),
      payable: parts.reduce((sum, p) => sum + (Number(p.payable ?? p.price) || 0), 0),
      startsAt: first.startsAt,
      endsAt: last.endsAt,
      status,
    })
  }
  return out
}

function visitEnd(row) {
  if (row.endsAt) return new Date(row.endsAt)
  const start = new Date(row.startsAt)
  return new Date(start.getTime() + (row.durationMinutes || 30) * 60000)
}

/** Past only after the visit end. An extended or still-running visit stays active. */
function isPastSlot(row, { atToday, dayIsPast, now = new Date() }) {
  if (dayIsPast) return true
  if (!atToday) return false
  if (LIVE.has(row.status)) return false
  return visitEnd(row).getTime() <= now.getTime()
}

const MIN_CARD_H = 72

function cardBox(row, startH, endH) {
  const start = new Date(row.startsAt)
  const mins = minutesFromDayStart(start, startH)
  const dur = Math.max((visitEnd(row).getTime() - start.getTime()) / 60000, 1)
  const dayMins = (endH - startH) * 60
  if (mins + dur <= 0 || mins >= dayMins) return null
  const top = Math.max(mins, 0) * PX_PER_MIN + 2
  const height = Math.max(dur * PX_PER_MIN - 4, MIN_CARD_H)
  return { row, top, height, visualEnd: top + height, startMs: start.getTime(), endMs: visitEnd(row).getTime(), col: 0, cols: 1 }
}

function timesOverlap(a, b) {
  return a.startMs < b.endMs && b.startMs < a.endMs
}

/** Overlapping visits sit side by side. Sequential short cards still stack full width. */
function packCards(rows, startH, endH) {
  const items = rows.map(row => cardBox(row, startH, endH)).filter(Boolean).sort((a, b) => a.startMs - b.startMs || b.endMs - a.endMs)
  const groups = []
  for (const item of items) {
    const group = groups.find(list => list.some(other => timesOverlap(item, other)))
    if (group) group.push(item)
    else groups.push([item])
  }
  for (const group of groups) {
    const columns = []
    for (const item of group) {
      let col = columns.findIndex(end => end <= item.startMs)
      if (col < 0) {
        col = columns.length
        columns.push(item.endMs)
      } else {
        columns[col] = item.endMs
      }
      item.col = col
    }
    const cols = Math.max(1, columns.length)
    for (const item of group) item.cols = cols
  }
  let floor = -Infinity
  for (const item of items) {
    if (item.cols === 1 && item.top < floor) item.top = floor
    item.visualEnd = item.top + item.height
    if (item.cols === 1) floor = item.visualEnd + 4
  }
  return items
}

function DayNav({ day, today, setDay }) {
  return (
    <div
      className="inline-flex items-center rounded-lg overflow-hidden"
      style={{ border: '1px solid var(--border)', background: 'var(--card-bg)' }}
    >
      <button
        type="button"
        onClick={() => setDay(d => addDays(d, -1))}
        aria-label="Previous day"
        className="w-9 h-9 inline-flex items-center justify-center text-fg-2 hover:text-fg"
      >
        <ChevronLeft size={18} />
      </button>
      <button
        type="button"
        onClick={() => setDay(today)}
        className="px-2.5 h-9 min-w-[2.75rem] flex flex-col items-center justify-center leading-none text-fg"
        style={{ borderLeft: '1px solid var(--border)', borderRight: '1px solid var(--border)' }}
        title="Jump to today"
      >
        <span className="text-[13px] font-semibold">{day.getDate()}</span>
        <span className="text-[9px] font-medium text-fg-muted uppercase mt-px">
          {day.toLocaleDateString('en-IN', { month: 'short' })}
        </span>
      </button>
      <button
        type="button"
        onClick={() => setDay(d => addDays(d, 1))}
        aria-label="Next day"
        className="w-9 h-9 inline-flex items-center justify-center text-fg-2 hover:text-fg"
      >
        <ChevronRight size={18} />
      </button>
    </div>
  )
}

function StatsRow({ stats }) {
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {[
        { label: 'Booked', value: String(stats.booked) },
        { label: 'Checked in', value: String(stats.checked) },
        { label: "No-show", value: String(stats.noShows) },
      ].map(card => (
        <div
          key={card.label}
          className="rounded-lg px-2 py-1.5 text-center"
          style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
        >
          <p className="text-[15px] font-bold text-fg leading-none tabular-nums">{card.value}</p>
          <p className="text-[10px] font-medium text-fg-muted mt-0.5">{card.label}</p>
        </div>
      ))}
    </div>
  )
}

function MobileAgenda({ dayRows, staffCols, staffFilter, setStaffFilter, canMove, setMoving, onOpen }) {
  const filtered = useMemo(() => {
    if (staffFilter === 'all') return dayRows
    if (staffFilter === '__unassigned') return dayRows.filter(r => !r.staffUserId)
    return dayRows.filter(r => String(r.staffUserId) === String(staffFilter))
  }, [dayRows, staffFilter])

  const sorted = useMemo(
    () => [...filtered].sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt)),
    [filtered],
  )

  return (
    <div className="space-y-3 lg:hidden">
      <div className="-mx-4 px-4 overflow-x-auto no-scrollbar">
        <div className="flex gap-2 min-w-max pb-0.5">
          <button
            type="button"
            onClick={() => setStaffFilter('all')}
            className="px-3.5 h-9 rounded-full text-[12.5px] font-semibold transition-colors"
            style={
              staffFilter === 'all'
                ? { background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }
                : { background: 'var(--card-bg)', border: '1px solid var(--border)', color: 'var(--fg-2, inherit)' }
            }
          >
            All · {dayRows.length}
          </button>
          {staffCols.map(col => {
            const count = dayRows.filter(r =>
              col.id === '__unassigned'
                ? !r.staffUserId
                : String(r.staffUserId) === String(col.id),
            ).length
            const active = String(staffFilter) === String(col.id)
            return (
              <button
                key={String(col.id)}
                type="button"
                onClick={() => setStaffFilter(col.id)}
                className="px-3.5 h-9 rounded-full text-[12.5px] font-semibold transition-colors"
                style={
                  active
                    ? { background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }
                    : { background: 'var(--card-bg)', border: '1px solid var(--border)', color: 'var(--fg-2, inherit)' }
                }
              >
                {col.name}{count ? ` · ${count}` : ''}
              </button>
            )
          })}
        </div>
      </div>

      {sorted.length === 0 ? (
        <div
          className="rounded-2xl px-4 py-10 text-center"
          style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
        >
          <p className="text-[14px] font-semibold text-fg">No bookings</p>
          <p className="text-[12.5px] text-fg-muted mt-1">Nothing lined up for this filter.</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {sorted.map(row => {
            const start = new Date(row.startsAt)
            const end = visitEnd(row)
            return (
              <button
                key={row.id}
                type="button"
                onClick={() => onOpen(row)}
                className="w-full text-left rounded-2xl px-3.5 py-3 flex gap-3 transition-shadow active:scale-[0.99]"
                style={{
                  background: 'var(--card-bg)',
                  border: '1px solid var(--card-border)',
                  opacity: row.status === 'no_show' ? 0.72 : 1,
                }}
              >
                <div className="w-14 flex-shrink-0 pt-0.5">
                  <p className="text-[13px] font-semibold text-fg leading-tight tabular-nums">
                    {timeLabel(row.startsAt)}
                  </p>
                  <p className="text-[11px] text-fg-muted mt-0.5 tabular-nums">
                    {end.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}
                  </p>
                </div>
                <div
                  className="w-px self-stretch flex-shrink-0"
                  style={{ background: statusDot(row.status), opacity: 0.85 }}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-semibold text-fg truncate leading-tight">
                    {displayName(row.customerName) || 'Guest'}
                  </p>
                  <p className="text-[12.5px] text-fg-2 mt-0.5 truncate">
                    {row.serviceName || 'Service'}
                    {row.staffName ? ` · ${row.staffName.split(' ')[0]}` : ''}
                    {row.source ? ` · ${sourceLabel(row.source)}` : ''}
                  </p>
                  <p className="text-[11.5px] text-fg-muted mt-1 capitalize">
                    {statusLabel(row.status)}
                    {visitAmount(row) != null ? ` · ${inr.format(visitAmount(row))}` : row.place === 'home' ? ' · Charge pending' : ''}
                  </p>
                </div>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function DesktopBoard({ staffCols, dayRows, canMove, setMoving, onOpen, gridHeight, atToday, dayIsPast, startH, endH, hours }) {
  const now = useMemo(() => new Date(), [dayRows, atToday, dayIsPast])
  return (
    <div
      className="hidden lg:block rounded-2xl overflow-hidden"
      style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)', maxHeight: 'calc(100dvh - 15.5rem)' }}
    >
      <div className="overflow-auto" style={{ maxHeight: 'calc(100dvh - 15.5rem)' }}>
        <div style={{ minWidth: Math.max(640, 56 + staffCols.length * 180) }}>
          <div
            className="grid sticky top-0 z-20"
            style={{
              gridTemplateColumns: `56px repeat(${staffCols.length}, minmax(160px, 1fr))`,
              background: 'var(--card-bg)',
              borderBottom: '1px solid var(--border)',
            }}
          >
            <div className="sticky left-0 z-30" style={{ background: 'var(--card-bg)' }} />
            {staffCols.map(col => (
              <div
                key={String(col.id)}
                className="px-3 py-3 text-[13.5px] font-semibold text-fg text-center"
                style={{ borderLeft: '1px solid var(--border)' }}
              >
                {col.name}
              </div>
            ))}
          </div>

            <div
              className="grid relative"
              style={{
                gridTemplateColumns: `56px repeat(${staffCols.length}, minmax(160px, 1fr))`,
                height: gridHeight,
              }}
            >
              <div
                className="relative sticky left-0 z-10"
                style={{
                  borderRight: '1px solid var(--border)',
                  background: 'var(--card-bg)',
                }}
              >
              {hours.map(hour => {
                const top = (hour - startH) * 60 * PX_PER_MIN
                const isFirst = hour === startH
                return (
                  <div
                    key={hour}
                    className="absolute left-0 right-0 pr-2 text-right text-[11px] font-medium text-fg-muted leading-none whitespace-nowrap"
                    style={{
                      top: isFirst ? 4 : top,
                      transform: isFirst ? 'none' : 'translateY(-50%)',
                    }}
                  >
                    {hourLabel(hour)}
                  </div>
                )
              })}
              <div
                className="absolute left-0 right-0 pr-2 text-right text-[11px] font-medium text-fg-muted leading-none whitespace-nowrap"
                style={{ bottom: 4 }}
              >
                {hourLabel(endH)}
              </div>
            </div>

            {staffCols.map(col => {
              const colRows = dayRows.filter(r =>
                col.id === '__unassigned'
                  ? !r.staffUserId
                  : String(r.staffUserId) === String(col.id),
              )
              return (
                <div
                  key={String(col.id)}
                  className="relative"
                  style={{ borderLeft: '1px solid var(--border)' }}
                >
                  {hours.map(hour => (
                    <div
                      key={hour}
                      className="absolute left-0 right-0 pointer-events-none"
                      style={{
                        top: (hour - startH) * 60 * PX_PER_MIN,
                        borderTop: hour === startH ? 'none' : '1px solid var(--border)',
                        opacity: 0.65,
                      }}
                    />
                  ))}
                  <div
                    className="absolute left-0 right-0 pointer-events-none"
                    style={{ bottom: 0, borderBottom: '1px solid var(--border)', opacity: 0.65 }}
                  />
                    {packCards(colRows, startH, endH).map(({ row, top, height, col, cols }) => {
                      const past = isPastSlot(row, { atToday, dayIsPast, now })
                      const movable = !past && canMove && !['completed', 'billed', 'cancelled', 'no_show'].includes(row.status)
                      return (
                        <button
                          type="button"
                          key={row.id}
                          onClick={() => onOpen(row)}
                          className={`absolute rounded-xl px-2.5 py-1.5 text-left overflow-hidden z-[1] ${movable ? 'transition-shadow hover:shadow-md' : ''}`}
                          style={{
                            top,
                            height,
                            left: `calc(${(col / cols) * 100}% + 4px)`,
                            width: `calc(${100 / cols}% - 8px)`,
                            background: row.place === 'home' ? '#ffedd5' : '#dbeafe',
                            border: `1px solid ${row.place === 'home' ? '#f97316' : '#2563eb'}`,
                          }}
                          title={`${row.customerName} — ${row.serviceName}${past ? ' (past)' : ''}`}
                        >
                        <div className="flex items-start gap-1.5 min-w-0 h-full">
                          <span
                            className="w-1.5 h-1.5 rounded-full mt-1.5 flex-shrink-0"
                            style={{ background: statusDot(row.status) }}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-[12.5px] font-semibold text-fg truncate leading-tight">
                              {displayName((row.customerName || 'Guest').split(' ')[0]) || 'Guest'}
                            </p>
                            <p className="text-[11.5px] text-fg mt-0.5 leading-tight break-words">
                              {row.serviceName}
                            </p>
                            {row.status === 'billed' ? (
                              <span
                                className="inline-flex items-center mt-1 px-1.5 py-0.5 rounded-full text-[10.5px] font-semibold capitalize leading-none"
                                style={{ background: 'var(--success-soft)', color: 'var(--success)' }}
                              >
                                Billed
                              </span>
                            ) : (
                              <p className="text-[11.5px] font-medium text-fg mt-0.5 capitalize truncate leading-tight">
                                {statusLabel(row.status)}
                              </p>
                            )}
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

export default function CalendarPage() {
  const role = useAuth(s => s.user?.role)
  const deskTo = useDeskPath()
  const navigate = useNavigate()
  const openBilling = row => navigate(`${deskTo('/billing')}?appointmentId=${row.id}`)
  const isCustomer = role === 'customer'
  const isOwner = role === 'platform_admin'
  const canMove = role && role !== 'customer' && role !== 'staff'
  const canBook = role && !['customer', 'platform_admin'].includes(role)
  const desk = useDeskSalon()
  const today = useMemo(() => startOfDay(new Date()), [])
  const [day, setDay] = useState(today)
  const [rows, setRows] = useState([])
  const [team, setTeam] = useState([])
  const [error, setError] = useState('')
  const [moving, setMoving] = useState(null)
  const [reload, setReload] = useState(0)
  const [staffFilter, setStaffFilter] = useState('all')
  const [hoursSalon, setHoursSalon] = useState(null)

  const atToday = isSameDay(day, today)
  const dayIsPast = day.getTime() < today.getTime()
  const startIso = day.toISOString()
  const endIso = useMemo(() => addDays(day, 1).toISOString(), [startIso])

  useEffect(() => {
    if (isOwner || isCustomer) return
    const ac = new AbortController()
    const params = new URLSearchParams({ start: startIso, end: endIso })
    if (desk.salonId) params.set('salonId', desk.salonId)
    get(`/appointments?${params}`, { signal: ac.signal })
      .then(data => {
        setRows(data)
        setError('')
      })
      .catch(e => {
        if (e.name === 'AbortError') return
        setError(e.message)
      })
    if (desk.salonId) {
      get(`/staff?salonId=${desk.salonId}`, { signal: ac.signal })
        .then(setTeam)
        .catch(e => { if (e.name !== 'AbortError') setTeam([]) })
      get(`/salons/${desk.salonId}`, { signal: ac.signal })
        .then(setHoursSalon)
        .catch(e => { if (e.name !== 'AbortError') setHoursSalon(null) })
    }
    return () => ac.abort()
  }, [startIso, endIso, desk.salonId, isOwner, isCustomer, reload])

  useEffect(() => {
    setStaffFilter('all')
  }, [startIso, desk.salonId])

  const dayRows = useMemo(
    () => groupVisitRows((rows || []).filter(r => r.status !== 'cancelled')),
    [rows],
  )

  const staffCols = useMemo(() => {
    const fromTeam = (team || []).map(p => ({
      id: p.userId || p.id,
      name: displayName((p.fullName || 'Staff').split(' ')[0]) || 'Staff',
      fullName: p.fullName || 'Staff',
    }))
    const ids = new Set(fromTeam.map(s => String(s.id)))
    const extras = []
    for (const row of dayRows) {
      const sid = row.staffUserId
      if (sid && !ids.has(String(sid))) {
        ids.add(String(sid))
        extras.push({
          id: sid,
          name: displayName((row.staffName || 'Staff').split(' ')[0]) || 'Staff',
          fullName: row.staffName || 'Staff',
        })
      }
    }
    const cols = [...fromTeam, ...extras]
    const hasUnassigned = dayRows.some(r => !r.staffUserId)
    if (hasUnassigned || cols.length === 0) {
      cols.push({ id: '__unassigned', name: 'Open', fullName: 'Unassigned' })
    }
    return cols
  }, [team, dayRows])

  const stats = useMemo(() => {
    const active = dayRows.filter(r => r.status !== 'no_show')
    const booked = active.length
    const checked = dayRows.filter(r => r.status === 'checked_in' || r.status === 'in_service')
    const noShows = dayRows.filter(r => r.status === 'no_show')
    return { booked, checked: checked.length, noShows: noShows.length }
  }, [dayRows])

  const hours = useMemo(() => dayHours(hoursSalon?.opensAt, hoursSalon?.closesAt, dayRows), [hoursSalon, dayRows])
  const gridHeight = (hours.end - hours.start) * 60 * PX_PER_MIN
  const week = useMemo(() => weekAround(day), [day])

  const title = atToday
    ? null
    : day.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })

  if (isOwner) {
    return (
      <div className="space-y-4">
        <h1 className="text-[22px] font-semibold text-fg tracking-tight">Calendar</h1>
        <p className="text-[13px] text-fg-muted">Salon day boards live with each Super Admin. Use Store archive and Team & Access from here.</p>
      </div>
    )
  }

  if (isCustomer) {
    return (
      <div className="space-y-4">
        <h1 className="text-[22px] font-semibold text-fg tracking-tight">Calendar</h1>
        <p className="text-[13px] text-fg-muted">Your bookings are on Bookings and the home dashboard.</p>
        <Link to={deskTo('/appointments')} className="btn-primary inline-flex px-3.5 py-2 rounded-xl text-sm">View bookings</Link>
      </div>
    )
  }

  return (
    <div className="space-y-4 sm:space-y-5 w-full">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[15px] sm:text-[16px] font-semibold text-fg tracking-tight leading-tight truncate">
            {atToday ? (
              <>
                Today
                <span className="text-[12px] sm:text-[13px] text-fg-muted font-medium"> · {day.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</span>
              </>
            ) : title}
          </h1>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <div className="hidden sm:block">
            <SalonPicker {...desk} />
          </div>
          <div className="hidden sm:block">
            <DayNav day={day} today={today} setDay={setDay} />
          </div>
          {canBook && (
            <Link
              to={deskTo('/appointments')}
              className="btn-primary px-3 sm:px-3.5 h-9 rounded-lg text-[13px] font-semibold inline-flex items-center gap-1.5"
            >
              <Plus size={16} />
              <span className="sm:hidden">Book</span>
              <span className="hidden sm:inline">New booking</span>
            </Link>
          )}
        </div>
      </div>

      <div className="sm:hidden -mx-4 px-4 overflow-x-auto no-scrollbar">
        <div className="flex gap-1 min-w-max">
          {week.map(d => {
            const active = isSameDay(d, day)
            const isToday = isSameDay(d, today)
            return (
              <button
                key={d.toISOString()}
                type="button"
                onClick={() => setDay(d)}
                className="w-11 h-[50px] rounded-lg flex flex-col items-center justify-center gap-px transition-colors"
                style={
                  active
                    ? { background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }
                    : { background: 'var(--card-bg)', border: '1px solid var(--card-border)', color: 'inherit' }
                }
              >
                <span className={`text-[9px] font-semibold uppercase ${active ? 'opacity-80' : 'text-fg-muted'}`}>
                  {d.toLocaleDateString('en-IN', { weekday: 'short' }).slice(0, 2)}
                </span>
                <span className="text-[13px] font-bold leading-none tabular-nums">{d.getDate()}</span>
                {isToday && !active && (
                  <span className="w-1 h-1 rounded-full mt-px" style={{ background: 'var(--text-primary)' }} />
                )}
              </button>
            )
          })}
        </div>
      </div>

      <div className="sm:hidden">
        <SalonPicker {...desk} />
      </div>

      {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}

      <StatsRow stats={stats} />

      <MobileAgenda
        dayRows={dayRows}
        staffCols={staffCols}
        staffFilter={staffFilter}
        setStaffFilter={setStaffFilter}
        canMove={canMove}
        setMoving={setMoving}
        onOpen={openBilling}
      />

      <DesktopBoard
        staffCols={staffCols}
        dayRows={dayRows}
        canMove={canMove}
        setMoving={setMoving}
        onOpen={openBilling}
        gridHeight={gridHeight}
        atToday={atToday}
        dayIsPast={dayIsPast}
        startH={hours.start}
        endH={hours.end}
        hours={hours.hours}
      />

      {!atToday && (
        <button type="button" onClick={() => setDay(today)} className="btn-ghost px-3 py-1.5 rounded-lg text-[13px]">
          Jump to today
        </button>
      )}

      {moving && (
        <MoveDialog
          row={moving}
          onClose={() => setMoving(null)}
          onSaved={() => { setMoving(null); setReload(n => n + 1) }}
        />
      )}
    </div>
  )
}
