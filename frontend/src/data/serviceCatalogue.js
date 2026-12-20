/** Shared master-category icons for service pickers. */
import {
  Droplets, Gift, Hand, Layers, Palette, Scissors, Smile, Sparkles, User, Wind,
} from 'lucide-react'

export const CATEGORY_ICONS = {
  scissors: Scissors,
  droplets: Droplets,
  sparkles: Sparkles,
  palette: Palette,
  wind: Wind,
  user: User,
  smile: Smile,
  hand: Hand,
  thread: Scissors,
  lipstick: Sparkles,
  layers: Layers,
  gift: Gift,
}

export function categoryIcon(key) {
  return CATEGORY_ICONS[key] || Sparkles
}

/** Names of the demo catalogue. Matches backend SAMPLE_CATALOGUE names and short labels. */
export const DEMO_CATEGORY_NAMES = [
  'Haircuts & Styling',
  'Haircuts',
  'Hair Wash & Conditioning',
  'Hair Wash',
  'Hair Spa & Treatments',
  'Hair Spa',
  'Hair Coloring',
  'Colour',
  'Hair Straightening & Perming',
  'Straighten',
  'Beard & Moustache',
  'Beard',
  'Facial & Skin Care',
  'Facial',
  'Manicure & Pedicure',
  'Nails',
  'Threading & Waxing',
  'Waxing',
  'Makeup & Party Makeup',
  'Makeup',
  'Hair Extensions',
  'Extensions',
  'Special Packages',
  'Packages',
]

export function inferForWhom(name = '', category = '') {
  const title = String(name || '').toLowerCase()
  const group = String(category || '').toLowerCase()
  const text = `${title} ${group}`
  if (/\b(women'?s?|girls?|bridal)\b/.test(title) || group.includes('makeup')) return 'women'
  if (/\b(men'?s?|boys?|beard|moustache|mustache|shave)\b/.test(text)) return 'men'
  if (/\b(women'?s?|girls?|bridal|makeup)\b/.test(text)) return 'women'
  return 'all'
}

export function matchesAudience(row, audience) {
  if (!audience || audience === 'all') return true
  const who = row?.forWhom || inferForWhom(row?.name, row?.category)
  return who === 'all' || who === audience
}

/** Short label for category tiles when the full name is long. */
export function categoryShortName(name = '') {
  const map = {
    'Haircuts & Styling': 'Haircuts',
    'Hair Wash & Conditioning': 'Hair Wash',
    'Hair Spa & Treatments': 'Hair Spa',
    'Hair Coloring': 'Colour',
    'Hair Straightening & Perming': 'Straighten',
    'Beard & Moustache': 'Beard',
    'Facial & Skin Care': 'Facial',
    'Manicure & Pedicure': 'Nails',
    'Threading & Waxing': 'Waxing',
    'Makeup & Party Makeup': 'Makeup',
    'Hair Extensions': 'Extensions',
    'Special Packages': 'Packages',
  }
  return map[name] || name
}
