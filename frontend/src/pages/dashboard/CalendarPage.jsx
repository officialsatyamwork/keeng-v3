import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { get } from '../../lib/api'
import { useAuth } from '../../store/auth'
import MoveDialog from './MoveDialog.jsx'
import { SalonPicker, inr, useDeskSalon } from './useDeskSalon.jsx'

const DAY_START_H = 9
const DAY_END_H = 20
const PX_PER_MIN = 1.15
const HOURS = Array.from({ length: DAY_END_H - DAY_START_H }, (_, i) => DAY_START_H + i)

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

function minutesFromDayStart(date) {
  return (date.getHours() - DAY_START_H) * 60 + date.getMinutes()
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

export default function CalendarPage() {
  const role = useAuth(s => s.user?.role)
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

  const atToday = isSameDay(day, today)
  const startIso = day.toISOString()
  const endIso = useMemo(() => addDays(day, 1).toISOString(), [startIso]) // day identity via startIso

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
    }
    return () => ac.abort()
  }, [startIso, endIso, desk.salonId, isOwner, isCustomer, reload])

  const dayRows = useMemo(
    () => (rows || []).filter(r => r.status !== 'cancelled'),
    [rows],
  )

  const staffCols = useMemo(() => {
    const fromTeam = (team || []).map(p => ({
      id: p.userId || p.id,
      name: (p.fullName || 'Staff').split(' ')[0],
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
          name: (row.staffName || 'Staff').split(' ')[0],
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
    const waiting = dayRows.filter(r => r.status === 'checked_in').length
    const expected = active.reduce((s, r) => s + (Number(r.price) || 0), 0)
    const noShows = dayRows.filter(r => r.status === 'no_show')
    const firstNoShow = noShows[0]
    const noShowHint = firstNoShow
      ? `${(firstNoShow.customerName || 'Guest').split(' ')[0]}, ${new Date(firstNoShow.startsAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`
      : null
    return { booked, checked: checked.length, waiting, expected, noShows: noShows.length, noShowHint }
  }, [dayRows])

  const gridHeight = (DAY_END_H - DAY_START_H) * 60 * PX_PER_MIN

  const title = atToday
    ? null
    : day.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })
  const subtitle = [
    `${stats.booked} booking${stats.booked === 1 ? '' : 's'}`,
    `${inr.format(stats.expected)} expected`,
  ].join(' · ')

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
        <p className="text-[13px] text-fg-muted">Your bookings are on Appointments and the home dashboard.</p>
        <Link to="/dashboard/appointments" className="btn-primary inline-flex px-3.5 py-2 rounded-xl text-sm">View bookings</Link>
      </div>
    )
  }

  return (
    <div className="space-y-5 w-full">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5">
        <div className="min-w-0">
          <h1 className="text-[15px] sm:text-[16px] font-semibold text-fg tracking-tight leading-tight truncate">
            {atToday ? (
              <>
                Today
                <span className="text-fg-muted font-medium"> · {day.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</span>
              </>
            ) : title}
          </h1>
          <p className="text-[11px] text-fg-muted mt-px">{subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
          <SalonPicker {...desk} />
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
          {canBook && (
            <Link
              to="/dashboard/appointments"
              className="btn-primary px-3.5 h-9 rounded-lg text-[13px] font-semibold inline-flex items-center gap-1.5"
            >
              <Plus size={16} /> New booking
            </Link>
          )}
        </div>
      </div>

      {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}

      <div className="grid grid-cols-3 gap-2">
        {[
          { label: 'Booked', value: `${stats.booked} booking${stats.booked === 1 ? '' : 's'}` },
          { label: 'Checked in', value: `${stats.checked}${stats.waiting ? ` (${stats.waiting} waiting)` : ''}` },
          { label: "Didn't arrive", value: stats.noShows ? `${stats.noShows}${stats.noShowHint ? ` (${stats.noShowHint})` : ''}` : '0' },
        ].map(card => (
          <div
            key={card.label}
            className="rounded-md px-3 py-2"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
          >
            <p className="text-[10.5px] font-medium text-fg-muted mb-0.5">{card.label}</p>
            <p className="text-[13px] font-semibold text-fg leading-snug truncate">{card.value}</p>
          </div>
        ))}
      </div>

      <div
        className="rounded-2xl overflow-hidden"
        style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
      >
        <div className="overflow-x-auto">
          <div style={{ minWidth: Math.max(640, 56 + staffCols.length * 180) }}>
            <div
              className="grid sticky top-0 z-20"
              style={{
                gridTemplateColumns: `56px repeat(${staffCols.length}, minmax(160px, 1fr))`,
                background: 'var(--card-bg)',
                borderBottom: '1px solid var(--border)',
              }}
            >
              <div
                className="sticky left-0 z-30"
                style={{ background: 'var(--card-bg)' }}
              />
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
                {HOURS.map(hour => {
                  const top = (hour - DAY_START_H) * 60 * PX_PER_MIN
                  const isFirst = hour === DAY_START_H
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
                  {hourLabel(DAY_END_H)}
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
                    {HOURS.map(hour => (
                      <div
                        key={hour}
                        className="absolute left-0 right-0 pointer-events-none"
                        style={{
                          top: (hour - DAY_START_H) * 60 * PX_PER_MIN,
                          borderTop: hour === DAY_START_H ? 'none' : '1px solid var(--border)',
                          opacity: 0.65,
                        }}
                      />
                    ))}
                    <div
                      className="absolute left-0 right-0 pointer-events-none"
                      style={{ bottom: 0, borderBottom: '1px solid var(--border)', opacity: 0.65 }}
                    />
                    {colRows.map(row => {
                      const start = new Date(row.startsAt)
                      const mins = minutesFromDayStart(start)
                      const dur = Math.max(row.durationMinutes || 30, 20)
                      if (mins + dur <= 0 || mins >= (DAY_END_H - DAY_START_H) * 60) return null
                      const top = Math.max(mins, 0) * PX_PER_MIN + 2
                      const height = Math.max(dur * PX_PER_MIN - 4, 36)
                      return (
                        <button
                          type="button"
                          key={row.id}
                          onClick={() => canMove && !['completed', 'billed', 'cancelled', 'no_show'].includes(row.status) && setMoving(row)}
                          className="absolute left-1.5 right-1.5 rounded-xl px-2.5 py-2 text-left overflow-hidden transition-shadow hover:shadow-md z-[1]"
                          style={{
                            top,
                            height,
                            background: 'var(--surface, #f4f4f5)',
                            border: '1px solid var(--border)',
                          }}
                          title={`${row.customerName} — ${row.serviceName}`}
                        >
                          <div className="flex items-start gap-1.5 min-w-0">
                            <span
                              className="w-1.5 h-1.5 rounded-full mt-1.5 flex-shrink-0"
                              style={{ background: statusDot(row.status) }}
                            />
                            <div className="min-w-0">
                              <p className="text-[12.5px] font-semibold text-fg truncate leading-tight">
                                {(row.customerName || 'Guest').split(' ')[0]} — {row.serviceName}
                              </p>
                              <p className="text-[11px] text-fg-muted mt-0.5 capitalize truncate">
                                {statusLabel(row.status)}
                              </p>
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
