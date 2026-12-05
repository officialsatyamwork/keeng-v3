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
