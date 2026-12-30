export const SOURCE_FILTERS = [
  { id: 'all', label: 'All Sources' },
  { id: 'desk', label: 'Desk Booking' },
  { id: 'online', label: 'QR Catalogue' },
  { id: 'phone', label: 'Phone' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'walk_in', label: 'Walk-in' },
  { id: 'online_platform', label: 'Online Platform' },
]

export const BOOKING_SOURCES = [
  { id: 'desk', label: 'Desk Booking' },
  { id: 'phone', label: 'Phone' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'online_platform', label: 'Online Platform' },
]

export function sourceLabel(source) {
  if (source === 'walk_in') return 'Walk-in'
  if (source === 'online') return 'QR Catalogue'
  if (source === 'whatsapp') return 'WhatsApp'
  if (source === 'online_platform') return 'Online Platform'
  if (source === 'phone') return 'Phone'
  if (source === 'desk' || !source) return 'Desk Booking'
  return String(source).replaceAll('_', ' ')
}

export function sourceMatches(source, filter) {
  if (!filter || filter === 'all') return true
  if (filter === 'desk') return source === 'desk' || !source
  return source === filter
}

const VISIT_NOTE = /^__visit:([0-9a-f-]{36})__/i
const visitId = row => String(row?.notes || '').match(VISIT_NOTE)?.[1] || String(row?.id || '')

export function isGenericWalkIn(name) {
  const text = String(name || '').trim().toLowerCase()
  return !text || text === 'walk-in' || text === 'walk in'
}

export function walkInNumberMap(rows) {
  const visits = []
  const seen = new Set()
  for (const row of [...(rows || [])].sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt))) {
    if (row.removedAt) continue
    const key = visitId(row)
    if (!key || seen.has(key)) continue
    seen.add(key)
    visits.push(row)
  }
  const counts = new Map()
  const numbers = new Map()
  for (const row of visits) {
    const day = new Date(row.startsAt)
    const source = row.source || 'desk'
    const dayKey = `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}:${source}`
    const n = (counts.get(dayKey) || 0) + 1
    counts.set(dayKey, n)
    numbers.set(visitId(row), n)
    numbers.set(String(row.id), n)
  }
  return numbers
}

export function sourceNo(row, numbers) {
  if (!row || !numbers) return null
  return numbers.get(visitId(row)) || numbers.get(String(row.id)) || null
}

export function walkInNo(row, numbers) {
  if (!row || row.source !== 'walk_in') return null
  return sourceNo(row, numbers)
}

export function displayName(name) {
  const text = String(name || '').trim()
  if (!text) return ''
  return text.replace(/\S+/g, word => word.charAt(0).toUpperCase() + word.slice(1))
}

export function guestLabel(row, numbers) {
  const n = walkInNo(row, numbers)
  const name = row?.customerName || row?.customer
  if (n && isGenericWalkIn(name)) return 'Guest'
  return displayName(name) || 'Guest'
}

export function sourceCountLabel(row, numbers) {
  const n = sourceNo(row, numbers)
  const label = sourceLabel(row?.source)
  return n ? `${label} (${n})` : label
}
