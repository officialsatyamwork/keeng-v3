import { useMemo, useState } from 'react'
import { SOURCE_FILTERS, displayName, guestLabel, sourceCountLabel, sourceMatches, walkInNumberMap } from '../../lib/sources'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

function clock(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
}

const NEXT_SOON_MS = 60 * 60 * 1000
export function nextSoon(iso, now = Date.now()) {
  if (!iso) return false
  const at = new Date(iso).getTime()
  return at > now && at - now <= NEXT_SOON_MS
}

const CHAIR_FREE = new Set(['completed', 'billed', 'cancelled', 'no_show'])
const SERVING = new Set(['checked_in', 'in_service'])
const VISIT_NOTE = /^__visit:([0-9a-f-]{36})__/i
const visitId = row => String(row.notes || '').match(VISIT_NOTE)?.[1] || String(row.id)

function collapseVisits(rows) {
  const grouped = []
  const index = new Map()
  for (const row of rows) {
    const key = visitId(row)
    const at = index.get(key)
    if (at == null) {
      index.set(key, grouped.length)
      grouped.push({ ...row })
      continue
    }
    const current = grouped[at]
    if (new Date(row.startsAt) < new Date(current.startsAt)) {
      current.startsAt = row.startsAt
      current.id = row.id
      current.customerName = row.customerName || current.customerName
    }
    if (new Date(row.endsAt || row.startsAt) > new Date(current.endsAt || current.startsAt)) current.endsAt = row.endsAt
    if (SERVING.has(row.status)) current.status = row.status
  }
  return grouped.sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt))
}

export function stylistNowFromRows(stylists, rows, now = Date.now()) {
  const list = stylists || []
  if (!rows) return list
  const open = rows.filter(row => !row.removedAt && !CHAIR_FREE.has(row.status))
  const numbers = walkInNumberMap(rows)
  return list.map(person => {
    const visits = collapseVisits(open.filter(row => String(row.staffUserId || '') === String(person.id)))
    const serving = visits.find(row => SERVING.has(row.status))
    const current = serving || visits.find(row => {
      const start = new Date(row.startsAt).getTime()
      const end = new Date(row.endsAt || row.startsAt).getTime()
      return start <= now && now < end
    })
    const upcoming = visits.find(row => new Date(row.startsAt).getTime() > now && (!current || String(row.id) !== String(current.id)))
    return {
      ...person,
      status: current ? 'busy' : 'free',
      customer: current ? guestLabel(current, numbers) : null,
      endsAt: current ? current.endsAt : null,
      nextStartsAt: upcoming ? upcoming.startsAt : null,
    }
  })
}

export function StylistNow({ stylists = [] }) {
  const list = [...(stylists || [])].sort((a, b) => Number(a.status === 'busy') - Number(b.status === 'busy'))
  if (list.length === 0) {
    return (
      <p className="text-[13px] text-fg-muted rounded-2xl px-4 py-5" style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}>
        No stylists on this salon yet.
      </p>
    )
  }
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2">
      {list.map(person => {
        const busy = person.status === 'busy'
        const soon = !busy && nextSoon(person.nextStartsAt)
        return (
          <div
            key={person.id}
            className="min-w-0 rounded-2xl px-3.5 py-3"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-semibold text-fg truncate">{displayName(person.name)}</p>
              <span
                className="text-[11px] font-semibold px-2 py-0.5 rounded-full flex-shrink-0"
                style={{
                  background: busy ? 'rgba(180,35,24,0.12)' : 'rgba(6,118,71,0.12)',
                  color: busy ? 'var(--danger)' : 'var(--success)',
                }}
              >
                {busy ? 'In service' : 'Available'}
              </span>
            </div>
            <p
              className="inline-flex max-w-full mt-1.5 text-[10px] font-medium px-2.5 py-0.5 rounded-md truncate"
              style={{
                background: busy ? 'rgba(180,35,24,0.08)' : soon ? 'rgba(234,88,12,0.12)' : 'rgba(6,118,71,0.08)',
                color: busy ? 'var(--danger)' : soon ? '#C2410C' : 'var(--success)',
              }}
            >
              {busy
                ? `${person.customer || 'Guest'} · after ${clock(person.endsAt)}`
                : soon
                  ? `Available · next ${clock(person.nextStartsAt)}`
                  : 'Available now'}
            </p>
          </div>
        )
      })}
    </div>
  )
}

export default function LiveDesk({ stylists = [], activeServices = [], onFinish, finishingId }) {
  const [source, setSource] = useState('all')
  const walkInNos = useMemo(() => walkInNumberMap(activeServices), [activeServices])
  const rows = useMemo(
    () => (activeServices || []).filter(row => sourceMatches(row.source, source)),
    [activeServices, source],
  )

  return (
    <div className="space-y-4">
      <div>
        <p className="text-[15px] font-semibold text-fg mb-2">Stylists now</p>
        <StylistNow stylists={stylists} />
      </div>

      <div className="rounded-2xl overflow-hidden" style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3" style={{ borderBottom: '1px solid var(--border)' }}>
          <p className="text-[15px] font-semibold text-fg">Active services</p>
          <select
            className="input-field text-[12.5px] py-1.5 w-auto"
            value={source}
            onChange={e => setSource(e.target.value)}
            aria-label="Booking source"
          >
            {SOURCE_FILTERS.map(item => (
              <option key={item.id} value={item.id}>{item.label}</option>
            ))}
          </select>
        </div>
        {rows.length === 0 ? (
          <p className="text-[13px] text-fg-muted px-4 py-8 text-center">No active services for this source.</p>
        ) : (
          <>
          <div className="md:hidden divide-y" style={{ borderColor: 'var(--border)' }}>
            {rows.map(row => (
              <div key={row.id} className="px-4 py-3 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-fg">{guestLabel(row, walkInNos)}</p>
                    <p className="text-[11px] text-fg-muted">{sourceCountLabel(row, walkInNos)}</p>
                  </div>
                  <p className="text-[12px] capitalize text-fg-muted flex-shrink-0">{String(row.status || '').replaceAll('_', ' ')}</p>
                </div>
                <p className="text-[12.5px] text-fg">{row.service}<span className="text-fg-muted"> · {row.durationMinutes} min</span></p>
                <p className="text-[12px] text-fg-muted">{clock(row.startsAt)} · {row.staff} · {inr.format(row.price || 0)}</p>
                <button
                  type="button"
                  disabled={finishingId === row.id}
                  onClick={() => {
                    if (!window.confirm('Finish this service and create the bill?')) return
                    onFinish?.(row)
                  }}
                  className="btn-primary w-full px-2.5 py-2 rounded-lg text-[12px]"
                >
                  {finishingId === row.id ? 'Billing…' : 'Finish & Bill'}
                </button>
              </div>
            ))}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left min-w-[720px]">
              <thead>
                <tr className="text-[11px] text-fg-muted">
                  {['Customer', 'Service', 'Started', 'Stylist', 'Price', 'Status', ''].map(label => (
                    <th key={label || 'action'} className="px-3 py-2 font-medium">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.id} style={{ borderTop: '1px solid var(--border)' }}>
                    <td className="px-3 py-2.5">
                      <p className="text-[13px] font-semibold text-fg">{guestLabel(row, walkInNos)}</p>
                      <p className="text-[11px] text-fg-muted">{sourceCountLabel(row, walkInNos)}</p>
                    </td>
                    <td className="px-3 py-2.5 text-[12.5px] text-fg">
                      {row.service}
                      <span className="text-fg-muted"> · {row.durationMinutes} min</span>
                    </td>
                    <td className="px-3 py-2.5 text-[12.5px] tabular-nums">{clock(row.startsAt)}</td>
                    <td className="px-3 py-2.5 text-[12.5px]">{row.staff}</td>
                    <td className="px-3 py-2.5 text-[12.5px] tabular-nums">{inr.format(row.price || 0)}</td>
                    <td className="px-3 py-2.5 text-[12px] capitalize">{String(row.status || '').replaceAll('_', ' ')}</td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        disabled={finishingId === row.id}
                        onClick={() => {
                          if (!window.confirm('Finish this service and create the bill?')) return
                          onFinish?.(row)
                        }}
                        className="btn-primary px-2.5 py-1 rounded-lg text-[12px]"
                      >
                        {finishingId === row.id ? 'Billing…' : 'Finish & Bill'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>
    </div>
  )
}
