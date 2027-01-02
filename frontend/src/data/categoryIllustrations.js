import beard from '../assets/catalogue/beard.svg'
import colour from '../assets/catalogue/colour.svg'
import extensions from '../assets/catalogue/extensions.svg'
import facial from '../assets/catalogue/facial.svg'
import hairSpa from '../assets/catalogue/hair-spa.svg'
import hairWash from '../assets/catalogue/hair-wash.svg'
import haircuts from '../assets/catalogue/haircuts.svg'
import makeup from '../assets/catalogue/makeup.svg'
import nails from '../assets/catalogue/nails.svg'
import packages from '../assets/catalogue/packages.svg'
import straighten from '../assets/catalogue/straighten.svg'
import waxing from '../assets/catalogue/waxing.svg'
import { categoryShortName } from './serviceCatalogue'

const BY_LABEL = {
  Haircuts: haircuts,
  'Haircuts & Styling': haircuts,
  'Hair Wash': hairWash,
  'Hair Wash & Conditioning': hairWash,
  'Hair Spa': hairSpa,
  'Hair Spa & Treatments': hairSpa,
  Colour: colour,
  'Hair Coloring': colour,
  Straighten: straighten,
  'Hair Straightening & Perming': straighten,
  Beard: beard,
  'Beard & Moustache': beard,
  Facial: facial,
  'Facial & Skin Care': facial,
  Nails: nails,
  'Manicure & Pedicure': nails,
  Waxing: waxing,
  'Threading & Waxing': waxing,
  Makeup: makeup,
  'Makeup & Party Makeup': makeup,
  Extensions: extensions,
  'Hair Extensions': extensions,
  Packages: packages,
  'Special Packages': packages,
}

function keyOf(value) {
  return String(value || '').trim().toLowerCase()
}

const BY_LABEL_LOWER = Object.fromEntries(
  Object.entries(BY_LABEL).map(([name, src]) => [keyOf(name), src]),
)

export function categoryIllustration({ name, label } = {}) {
  const candidates = [label, name, categoryShortName(name), categoryShortName(label)]
  for (const candidate of candidates) {
    const src = BY_LABEL_LOWER[keyOf(candidate)]
    if (src) return src
  }
  return null
}
