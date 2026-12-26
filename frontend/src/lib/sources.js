export const SOURCE_FILTERS = [
  { id: 'all', label: 'All Sources' },
  { id: 'desk', label: 'Desk Booking' },
  { id: 'online', label: 'Catalogue' },
  { id: 'phone', label: 'Phone' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'walk_in', label: 'Walk-in' },
  { id: 'online_platform', label: 'Online Platform' },
]

export function sourceLabel(source) {
  if (source === 'walk_in') return 'Walk-in'
  if (source === 'online') return 'Catalogue'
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
