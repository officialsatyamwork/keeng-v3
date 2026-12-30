import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, Clock, Gift, Heart, MapPin, Menu, Navigation, Phone, Scissors, Search, Share2, ShieldCheck, ShoppingCart, X } from 'lucide-react'
import { get, post } from '../lib/api'
import { categoryIcon, categoryShortName, matchesAudience } from '../data/serviceCatalogue'
import { catalogueBackground } from '../data/catalogueBackgrounds'
import { catalogueKey, cataloguePlaceFromPath, cataloguePlaceSlug, catalogueSlugFromHost } from '../lib/paths'
import { hasOpenSlot, nextDayWithHours, slotClosedLabel, slotClosedReason, slotIsClosed } from '../lib/slots'
import { bookingClientGender, staffServesClient } from '../lib/clientAudience'
import haircutImg from '../assets/catalogue/haircut.jpg'
import haircut2Img from '../assets/catalogue/haircut-2.jpg'
import washImg from '../assets/catalogue/wash.jpg'
import spaImg from '../assets/catalogue/spa.jpg'
import colorImg from '../assets/catalogue/color.jpg'
import straightenImg from '../assets/catalogue/straighten.jpg'
import beardImg from '../assets/catalogue/beard.jpg'
import facialImg from '../assets/catalogue/facial.jpg'
import nailsImg from '../assets/catalogue/nails.jpg'
import waxImg from '../assets/catalogue/wax.jpg'
import makeupImg from '../assets/catalogue/makeup.jpg'
import packageImg from '../assets/catalogue/package.jpg'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
const clock = iso => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '')
const nextSoon = iso => {
  if (!iso) return false
  const at = new Date(iso).getTime()
  const now = Date.now()
  return at > now && at - now <= 60 * 60 * 1000
}
const staffNote = person => (
  person.status === 'busy'
    ? `Available after ${clock(person.endsAt) || '—'}`
    : nextSoon(person.nextStartsAt)
      ? `Available now · next at ${clock(person.nextStartsAt)}`
      : 'Available now'
)
const staffNoteTone = person => (
  person?.status === 'busy' ? '#B42318' : nextSoon(person?.nextStartsAt) ? '#B45309' : '#067647'
)
const staffNoteBg = person => (
  person?.status === 'busy' ? 'rgba(180,35,24,0.08)' : nextSoon(person?.nextStartsAt) ? 'rgba(180,83,9,0.10)' : 'rgba(6,118,71,0.08)'
)

function CatalogueStaffSelect({ value, onChange, people, anyLabel }) {
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState(null)
  const root = useRef(null)
  const list = useRef(null)
  const selected = people.find(person => String(person.userId) === String(value))
  const placeMenu = () => {
    const box = root.current?.getBoundingClientRect()
    if (!box) return
    setMenu({ top: box.bottom + 4, left: box.left, width: box.width })
  }
  useEffect(() => {
    if (!open) return
    placeMenu()
    const close = event => {
      if (root.current?.contains(event.target) || list.current?.contains(event.target)) return
      setOpen(false)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('resize', placeMenu)
    window.addEventListener('scroll', placeMenu, true)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('resize', placeMenu)
      window.removeEventListener('scroll', placeMenu, true)
    }
  }, [open])
  const pick = next => {
    onChange(next)
    setOpen(false)
  }
  return (
    <div ref={root} className="relative mt-1.5">
      <button
        type="button"
        onClick={() => setOpen(current => !current)}
        className="w-full rounded-xl px-3 py-2.5 text-sm text-left flex items-center justify-between gap-2"
        style={{ border: '1px solid #E5E5E4', background: '#fff' }}
      >
        {selected ? (
          <span className="min-w-0 flex-1 flex items-center justify-between gap-2">
            <span className="font-semibold truncate">{selected.fullName}{selected.jobTitle ? ` · ${selected.jobTitle}` : ''}</span>
            <span className="text-[12px] font-semibold flex-shrink-0" style={{ color: staffNoteTone(selected) }}>{staffNote(selected)}</span>
          </span>
        ) : (
          <span className="min-w-0 truncate">{anyLabel}</span>
        )}
        <ChevronDown size={16} className={`flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && menu && createPortal(
        <div
          ref={list}
          className="rounded-xl p-1 shadow-lg"
          style={{ position: 'fixed', top: menu.top, left: menu.left, width: menu.width, maxHeight: 220, overflowY: 'auto', zIndex: 80, background: '#fff', border: '1px solid #E5E5E4' }}
        >
          <button
            type="button"
            onClick={() => pick('any')}
            className="w-full text-left rounded-lg px-2.5 py-1.5"
            style={value === 'any'
              ? { background: '#111', color: '#fff' }
              : { background: '#F7F7F6', color: '#111' }}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold truncate">{anyLabel}</span>
              <span className="text-[11px] flex-shrink-0" style={{ color: value === 'any' ? 'rgba(255,255,255,0.72)' : '#5C5C5A' }}>We pick a stylist</span>
            </span>
          </button>
          {people.map(person => {
            const on = String(value) === String(person.userId)
            const busy = person.status === 'busy'
            const blocked = person.eligible === false
            return (
              <button
                type="button"
                key={person.userId}
                disabled={blocked}
                onClick={() => { if (!blocked) pick(person.userId) }}
                className="w-full text-left rounded-lg px-2.5 py-1.5 mt-0.5"
                style={blocked
                  ? { background: '#F7F7F6', color: '#8A8A87', cursor: 'not-allowed' }
                  : on
                    ? { background: '#111', color: '#fff' }
                    : { background: '#fff' }}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold truncate">{person.fullName}{person.jobTitle ? ` · ${person.jobTitle}` : ''}</span>
                  <span
                    className="text-[11px] font-medium flex-shrink-0"
                    style={{ color: blocked ? '#8A8A87' : on ? 'rgba(255,255,255,0.86)' : staffNoteTone(person) }}
                  >
                    {blocked ? (person.blockedReason || 'Not available') : staffNote(person)}
                  </span>
                </span>
              </button>
            )
          })}
        </div>,
        document.body,
      )}
    </div>
  )
}

function linePayable(row) {
  const price = Number(row?.price) || 0
  if (row?.gstIncluded !== false) return price
  const rate = Number(row?.gstRate) || 0
  if (!rate) return price
  return Math.round(price * (1 + rate / 100) * 100) / 100
}

function offerEligibleTotal(offer, services) {
  const allowed = new Set((offer?.serviceIds || []).map(String))
  return (services || []).reduce((sum, row) => {
    if (allowed.size && !allowed.has(String(row.id))) return sum
    return sum + linePayable(row)
  }, 0)
}

function offerDiscountAmount(offer, services) {
  if (!offer) return 0
  const base = offerEligibleTotal(offer, services)
  if (base <= 0 || base + 0.001 < Number(offer.minAmount || 0)) return 0
  if (offer.discountType === 'amount') return Math.min(Number(offer.discountValue) || 0, base)
  let amount = base * (Number(offer.discountValue) || 0) / 100
  if (offer.maxDiscount != null && offer.maxDiscount !== '') amount = Math.min(amount, Number(offer.maxDiscount) || 0)
  return Math.round(Math.min(amount, base) * 100) / 100
}

function stackedOfferDiscount(offer, addonOffer, services) {
  const remaining = (services || []).map(row => ({ ...row, price: linePayable(row), gstIncluded: true }))
  let total = 0
  for (const current of [offer, addonOffer]) {
    if (!current) continue
    const amount = offerDiscountAmount(current, remaining)
    total += amount
    if (amount <= 0) continue
    const allowed = new Set((current.serviceIds || []).map(String))
    const base = remaining.reduce((sum, row) => {
      if (allowed.size && !allowed.has(String(row.id))) return sum
      return sum + (Number(row.price) || 0)
    }, 0)
    if (base <= 0) continue
    const share = amount / base
    remaining.forEach(row => {
      if (allowed.size && !allowed.has(String(row.id))) return
      row.price = Math.max(0, Math.round((Number(row.price) || 0) * (1 - share) * 100) / 100)
    })
  }
  const bill = (services || []).reduce((sum, row) => sum + linePayable(row), 0)
  return Math.round(Math.min(total, bill) * 100) / 100
}

function offerMark(offer) {
  return offer?.discountType === 'amount' ? '₹' : '%'
}

function offerCopy(offer) {
  return offer?.eligibility || (offer?.serviceNames || []).join(', ') || 'On selected services'
}

function sealPath(points = 12, outer = 18.6, inner = 15.1, cx = 20, cy = 20) {
  const step = Math.PI / points
  let d = ''
  for (let i = 0; i < points * 2; i += 1) {
    const radius = i % 2 === 0 ? outer : inner
    const angle = -Math.PI / 2 + i * step
    const x = cx + radius * Math.cos(angle)
    const y = cy + radius * Math.sin(angle)
    d += `${i === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`
  }
  return `${d}Z`
}

function OfferSeal({ offer, size = 36 }) {
  return (
    <span className="relative inline-flex items-center justify-center flex-shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 40 40" className="absolute inset-0 w-full h-full" aria-hidden="true">
        <path fill="#1FA34A" d={sealPath()} />
      </svg>
      <span className="relative text-white font-bold leading-none" style={{ fontSize: size > 34 ? 15 : 13 }}>
        {offerMark(offer)}
      </span>
    </span>
  )
}

function OfferCouponCard({ offer, index, total, selected, onSelect }) {
  const copy = offerCopy(offer)
  return (
    <button
      type="button"
      onClick={() => onSelect?.(offer)}
      className="flex-shrink-0 text-left rounded-xl overflow-hidden flex items-stretch min-w-[292px] sm:min-w-[340px] max-w-[380px]"
      style={{
        background: '#fff',
        border: selected ? '1px solid #111' : '1px solid #E6E6E6',
      }}
    >
      <span className="min-w-0 flex-1 flex items-center gap-3 px-3.5 py-3">
        <OfferSeal offer={offer} />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold leading-snug tracking-tight" style={{ color: '#111' }}>{offer.headline}</span>
          <span className="block text-[13px] mt-0.5 leading-snug" style={{ color: '#6B6B69' }}>{copy}</span>
        </span>
      </span>
      {total > 1 && (
        <span className="flex items-stretch flex-shrink-0">
          <span
            className="w-px self-stretch my-2"
            style={{ background: 'repeating-linear-gradient(to bottom, #C8C8C6 0 2px, transparent 2px 5px)' }}
          />
          <span className="w-[52px] flex flex-col items-center justify-center gap-1.5">
            <span className="text-[12px] font-medium tabular-nums" style={{ color: '#8A8A87' }}>
              {index + 1}/{total}
            </span>
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: '#111' }} />
          </span>
        </span>
      )}
    </button>
  )
}

function packageDetailPoints(pack) {
  const services = (pack.serviceNames || []).join(', ')
  return [
    services ? `Includes ${services}` : 'Prepaid salon visits',
    `${pack.sessions} ${pack.sessions === 1 ? 'visit' : 'visits'} included`,
    `Valid for ${pack.validityDays} days`,
    `Package price ${inr.format(pack.price)}`,
  ]
}

function offerDetailPoints(offer) {
  const points = []
  if (offer.eligibility) points.push(offer.eligibility)
  else if ((offer.serviceNames || []).length) points.push(`Valid on ${(offer.serviceNames || []).join(', ')}`)
  else points.push('Valid on selected services')
  if (Number(offer.minAmount) > 0) points.push(`Minimum bill ${inr.format(offer.minAmount)}`)
  if (offer.maxDiscount != null && offer.maxDiscount !== '') points.push(`Maximum discount ${inr.format(offer.maxDiscount)}`)
  points.push('Offer applies on the booking bill. Service prices stay the same.')
  points.push('Salon terms apply.')
  return points
}

function CatalogueDetailModal({ title, headline, points, actionLabel, onAction, onClose }) {
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(17,17,17,0.45)' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="catalogue-offer-detail-title"
        className="w-full max-w-[520px] rounded-[22px] overflow-hidden"
        style={{ background: '#fff', color: '#111' }}
        onClick={e => e.stopPropagation()}
      >
        <div className="px-5 pt-5 pb-3 flex items-start justify-between gap-3">
          <h2 id="catalogue-offer-detail-title" className="text-[18px] font-semibold tracking-tight">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="w-8 h-8 rounded-full inline-flex items-center justify-center" style={{ color: '#5C5C5A' }}>
            <X size={16} />
          </button>
        </div>
        <div className="h-px" style={{ background: '#EEEEEE' }} />
        <div className="p-4">
          <div className="rounded-2xl px-4 py-4" style={{ background: '#F5F5F5' }}>
            <p className="text-[16px] font-semibold leading-snug">{headline}</p>
            <ul className="mt-3 space-y-2">
              {points.map(point => (
                <li key={point} className="flex items-start gap-2 text-[13px] leading-snug" style={{ color: '#6B6B69' }}>
                  <span className="mt-[6px] w-1 h-1 rounded-full flex-shrink-0" style={{ background: '#8A8A87' }} />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>
          {actionLabel && (
            <button
              type="button"
              onClick={onAction}
              className="mt-3 w-full h-11 rounded-full text-[14px] font-semibold"
              style={{ background: '#111', color: '#fff' }}
            >
              {actionLabel}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

function PackageCouponCard({ pack, index, total, onSelect }) {
  const services = (pack.serviceNames || []).join(', ') || 'Prepaid visits'
  const copy = `${services} · ${pack.sessions} ${pack.sessions === 1 ? 'visit' : 'visits'}`
  return (
    <button
      type="button"
      onClick={() => onSelect?.(pack)}
      className="flex-shrink-0 text-left rounded-xl overflow-hidden flex items-stretch min-w-[292px] sm:min-w-[340px] max-w-[380px]"
      style={{ background: '#fff', border: '1px solid #E6E6E6' }}
    >
      <span className="min-w-0 flex-1 flex items-center gap-3 px-3.5 py-3">
        <span className="relative inline-flex items-center justify-center flex-shrink-0" style={{ width: 36, height: 36 }}>
          <svg viewBox="0 0 40 40" className="absolute inset-0 w-full h-full" aria-hidden="true">
            <path fill="#1FA34A" d={sealPath()} />
          </svg>
          <Gift size={15} className="relative text-white" strokeWidth={2.4} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold leading-snug tracking-tight" style={{ color: '#111' }}>
            {pack.name} · {inr.format(pack.price)}
          </span>
          <span className="block text-[13px] mt-0.5 leading-snug" style={{ color: '#6B6B69' }}>{copy}</span>
        </span>
      </span>
      {total > 1 && (
        <span className="flex items-stretch flex-shrink-0">
          <span
            className="w-px self-stretch my-2"
            style={{ background: 'repeating-linear-gradient(to bottom, #C8C8C6 0 2px, transparent 2px 5px)' }}
          />
          <span className="w-[52px] flex flex-col items-center justify-center gap-1.5">
            <span className="text-[12px] font-medium tabular-nums" style={{ color: '#8A8A87' }}>
              {index + 1}/{total}
            </span>
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: '#111' }} />
          </span>
        </span>
      )}
    </button>
  )
}

function OfferCarousel({ children, count }) {
  const scroller = useRef(null)
  const [canLeft, setCanLeft] = useState(false)
  const [canRight, setCanRight] = useState(false)

  const updateArrows = () => {
    const el = scroller.current
    if (!el) return
    setCanLeft(el.scrollLeft > 4)
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4)
  }

  useEffect(() => {
    updateArrows()
    const el = scroller.current
    if (!el) return undefined
    el.addEventListener('scroll', updateArrows, { passive: true })
    window.addEventListener('resize', updateArrows)
    return () => {
      el.removeEventListener('scroll', updateArrows)
      window.removeEventListener('resize', updateArrows)
    }
  }, [count])

  const move = (direction) => {
    const el = scroller.current
    if (!el) return
    const card = el.querySelector(':scope > div')
    const step = (card?.getBoundingClientRect().width || 320) + 12
    el.scrollBy({ left: direction * step, behavior: 'smooth' })
  }

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        aria-label="Previous offers"
        disabled={!canLeft}
        onClick={() => move(-1)}
        className="w-9 h-9 rounded-full inline-flex items-center justify-center flex-shrink-0 disabled:opacity-35"
        style={{ background: '#fff', border: '1px solid #E5E5E4', color: '#111' }}
      >
        <ChevronLeft size={18} />
      </button>
      <div ref={scroller} className="flex gap-3 overflow-x-auto no-scrollbar pb-1 snap-x snap-mandatory min-w-0 flex-1">
        {children}
      </div>
      <button
        type="button"
        aria-label="Next offers"
        disabled={!canRight}
        onClick={() => move(1)}
        className="w-9 h-9 rounded-full inline-flex items-center justify-center flex-shrink-0 disabled:opacity-35"
        style={{ background: '#fff', border: '1px solid #E5E5E4', color: '#111' }}
      >
        <ChevronRight size={18} />
      </button>
    </div>
  )
}

const CATEGORY_PHOTOS = {
  scissors: [haircutImg, haircut2Img],
  droplets: [washImg],
  sparkles: [spaImg, packageImg],
  palette: [colorImg],
  wind: [straightenImg],
  user: [beardImg, haircut2Img],
  smile: [facialImg],
  hand: [nailsImg],
  thread: [waxImg],
  lipstick: [makeupImg],
  layers: [straightenImg, washImg],
  gift: [packageImg, spaImg],
}

function servicePhoto(icon, id) {
  const photos = CATEGORY_PHOTOS[icon] || CATEGORY_PHOTOS.sparkles
  const n = String(id || '').split('').reduce((sum, ch) => sum + ch.charCodeAt(0), 0)
  return photos[n % photos.length]
}

const SERVICE_COPY = {
  scissors: 'A clean cut shaped to suit your look.',
  droplets: 'A wash and finish that leaves hair fresh.',
  sparkles: 'A treatment that restores softness and shine.',
  palette: 'Colour work planned around your hair.',
  wind: 'Smoothing work for a neater finish.',
  user: 'Beard care with a sharp, even line.',
  smile: 'Skin care for a fresh, even finish.',
  hand: 'Nail care with a neat, polished finish.',
  thread: 'Precise hair removal for a clean finish.',
  lipstick: 'Makeup set for the occasion.',
  layers: 'Extension work for added length and volume.',
  gift: 'A combined service package for one visit.',
}

function serviceLine(icon) {
  return SERVICE_COPY[icon] || 'A salon service from this catalogue.'
}

function CatalogueLogo({ src, name }) {
  const [broken, setBroken] = useState(false)
  if (!src || broken) {
    return (
      <span className="w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center flex-shrink-0 text-[16px] font-bold" style={{ background: '#111', color: '#fff' }}>
        {(name || 'S').slice(0, 1)}
      </span>
    )
  }
  return <img src={src} alt="" className="h-9 sm:h-10 w-auto max-w-[72px] object-contain flex-shrink-0" onError={() => setBroken(true)} />
}

function displaySalonName(name) {
  return String(name || '').replace(/\S+/g, word => word.charAt(0).toUpperCase() + word.slice(1))
}

function cataloguePageTitle(salon) {
  const name = displaySalonName(salon?.name)
  const place = [salon?.address, salon?.city].filter(Boolean).join(', ')
  return [name, place, salon?.phone].filter(Boolean).join(' · ')
}

function clockLabel(value) {
  const raw = String(value || '').slice(0, 5)
  if (!/^\d{2}:\d{2}$/.test(raw)) return ''
  const [hour, minute] = raw.split(':').map(Number)
  const suffix = hour >= 12 ? 'PM' : 'AM'
  const hour12 = hour % 12 || 12
  return `${hour12}:${String(minute).padStart(2, '0')} ${suffix}`
}

function minutesNow() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date())
  const hour = Number(parts.find(part => part.type === 'hour')?.value || 0)
  const minute = Number(parts.find(part => part.type === 'minute')?.value || 0)
  return hour * 60 + minute
}

function clockMinutes(value) {
  const raw = String(value || '').slice(0, 5)
  if (!/^\d{2}:\d{2}$/.test(raw)) return null
  const [hour, minute] = raw.split(':').map(Number)
  return hour * 60 + minute
}

function salonStatus(salon) {
  const opens = clockMinutes(salon?.opensAt)
  const closes = clockMinutes(salon?.closesAt)
  if (opens == null || closes == null) return null
  const today = new Date()
  const weekday = (today.getDay() + 6) % 7
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  const closedToday = (salon.closedWeekdays || []).map(Number).includes(weekday) || (salon.closedDates || []).includes(iso)
  const now = minutesNow()
  const open = !closedToday && (opens === closes ? true : opens < closes ? now >= opens && now < closes : now >= opens || now < closes)
  return {
    open,
    label: open ? 'Open' : 'Closed',
    detail: open
      ? `Closes ${clockLabel(salon.closesAt)}`
      : `Opens ${clockLabel(salon.opensAt)} · Closes ${clockLabel(salon.closesAt)}`,
  }
}

function visitorId() {
  const key = 'keeng-visitor'
  try {
    const saved = localStorage.getItem(key)
    if (saved) return saved
    const id = (crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`).slice(0, 64)
    localStorage.setItem(key, id)
    return id
  } catch {
    return 'guest'
  }
}

function trackCatalogue(token, salonId, kind, serviceName) {
  if (!token || !salonId) return
  if (kind === 'scan') {
    const mark = `keeng-scan-${salonId}`
    try {
      if (sessionStorage.getItem(mark)) return
      sessionStorage.setItem(mark, '1')
    } catch { /* still record the visit */ }
  }
  post(`/public/catalogue/${encodeURIComponent(token)}/events`, {
    salonId,
    kind,
    serviceName: serviceName || null,
    visitor: visitorId(),
  }, { auth: false }).catch(() => {})
}

function isHaircutSection(section) {
  const name = String(section?.name || '').toLowerCase()
  return section?.icon === 'scissors' || name.includes('haircut')
}

function readLikes(salonId) {
  try {
    const raw = localStorage.getItem(`keeng-favs-${salonId}`)
    return new Set(raw ? JSON.parse(raw) : [])
  } catch {
    return new Set()
  }
}

const dayOptions = () => Array.from({ length: 14 }, (_, i) => {
  const day = new Date()
  day.setDate(day.getDate() + i)
  const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
  return { key, label: day.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) }
})

function CatalogueBooking({ token, salon, homeService, services, audience, offer, addonOffer, onClose, onBooked, onRemove }) {
  const [step, setStep] = useState(1)
  const [staff, setStaff] = useState([])
  const serviceIds = services.map(row => row.id)
  const serviceKey = serviceIds.join(',')
  const [staffUserId, setStaffUserId] = useState('any')
  const [lineStaff, setLineStaff] = useState({})
  const [lineParallel, setLineParallel] = useState({})
  const [guestNames, setGuestNames] = useState({})
  const [place, setPlace] = useState('salon')
  const [address, setAddress] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerEmail, setCustomerEmail] = useState('')
  const [notes, setNotes] = useState('')
  const [slotDay, setSlotDay] = useState(() => dayOptions()[0].key)
  const skipFullDay = useRef(true)
  const slotQuery = useRef('')
  const [slots, setSlots] = useState([])
  const [chosen, setChosen] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(null)
  const [slotTick, setSlotTick] = useState(0)
  const slotTaken = 'This time slot was just taken. Please choose another available time.'

  const totalMinutes = services.reduce((sum, row) => sum + (row.durationMinutes || 0), 0)
  const totalPayable = services.reduce((sum, row) => sum + linePayable(row), 0)
  const offerOff = stackedOfferDiscount(offer, addonOffer, services)
  const payableAfterOffer = Math.max(0, Math.round((totalPayable - offerOff) * 100) / 100)
  const homeAllowed = homeService && services.length > 0 && services.every(row => row.allowHomeService)
  const clientGender = bookingClientGender({ explicit: audience, services })
  const canDoService = (person, serviceId) => {
    const skills = person.serviceIds || []
    return skills.some(skill => String(skill) === String(serviceId))
  }
  const rosterFor = serviceId => staff.map(person => {
    const skilled = canDoService(person, serviceId)
    const homeOk = place !== 'home' || person.availableForHome
    const serves = staffServesClient(person, clientGender)
    return {
      ...person,
      eligible: skilled && homeOk && serves,
      blockedReason: !skilled ? 'Not assigned to this service' : !homeOk ? 'Not available for home' : !serves ? 'Does not take this client' : '',
    }
  })
  const rosterForVisit = () => staff.map(person => {
    const skilled = serviceIds.every(id => canDoService(person, id))
    const homeOk = place !== 'home' || person.availableForHome
    const serves = staffServesClient(person, clientGender)
    return {
      ...person,
      eligible: skilled && homeOk && serves,
      blockedReason: !skilled ? 'Not assigned to this service' : !homeOk ? 'Not available for home' : !serves ? 'Does not take this client' : '',
    }
  })
  const visitRoster = rosterForVisit()
  const covering = visitRoster.some(person => person.eligible)
  const splitVisit = services.length > 1 && staff.length > 0 && !covering
  const roster = splitVisit ? rosterFor(serviceIds[0]) : visitRoster
  const lineStaffKey = services.map(row => lineStaff[row.id] || 'any').join(',')
  const parallelKey = services.map(row => (lineParallel[row.id] ? '1' : '0')).join(',')

  useEffect(() => {
    if (!homeAllowed && place === 'home') setPlace('salon')
  }, [homeAllowed, place])
  const serviceLabel = services.map(row => row.name).join(', ')

  useEffect(() => {
    if (staffUserId === 'any') return
    const chosen = roster.find(person => String(person.userId) === String(staffUserId))
    if (chosen && chosen.eligible === false) setStaffUserId('any')
  }, [staffUserId, serviceKey, place, staff])

  useEffect(() => {
    get(`/public/catalogue/${encodeURIComponent(token)}/staff?salonId=${salon.id}`, { auth: false })
      .then(setStaff)
      .catch(err => setError(err.message || 'Could not load stylists'))
  }, [token, salon.id])

  useEffect(() => {
    if (step !== 2 || !serviceIds.length) return
    const params = new URLSearchParams({
      salonId: salon.id,
      serviceId: serviceIds[0],
      day: slotDay,
      durationMinutes: String(totalMinutes || 15),
      place,
    })
    serviceIds.slice(1).forEach(id => params.append('alsoServiceId', id))
    if (splitVisit) {
      services.forEach(row => params.append('lineStaffUserId', lineStaff[row.id] && lineStaff[row.id] !== 'any' ? lineStaff[row.id] : ''))
      services.forEach((row, index) => {
        if (index > 0 && lineParallel[row.id]) params.append('parallelIndex', String(index))
      })
    } else if (staffUserId !== 'any') params.set('staffUserId', staffUserId)
    if (clientGender) params.set('audience', clientGender)
    const queryKey = params.toString()
    if (slotQuery.current !== queryKey) {
      slotQuery.current = queryKey
      setSlots([])
    }
    get(`/public/catalogue/${encodeURIComponent(token)}/slots?${params}`, { auth: false })
      .then(data => {
        if (slotQuery.current !== queryKey) return
        setSlots(data)
        if (skipFullDay.current && slotDay === dayOptions()[0].key && !hasOpenSlot(data)) {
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
      .catch(err => setError(err.message || 'Could not load times'))
  }, [step, token, salon.id, serviceKey, staffUserId, place, slotDay, totalMinutes, slotTick, clientGender, splitVisit, lineStaffKey, parallelKey])

  useEffect(() => {
    if (step !== 2) return
    const timer = setInterval(() => setSlotTick(n => n + 1), 20000)
    return () => clearInterval(timer)
  }, [step])

  const detailsError = () => {
    if (!customerName.trim()) return 'Enter your name'
    if (!/^\d{10}$/.test(customerPhone)) return 'Enter a 10-digit phone number'
    if (customerEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())) return 'Enter a valid email'
    if (place === 'home' && !address.trim()) return 'Enter the home address'
    return ''
  }

  const confirm = async () => {
    if (saving) return
    if (!chosen || slotIsClosed(chosen)) { setError('Pick an open time'); return }
    setSaving(true)
    setError('')
    try {
      const saved = await post(`/public/catalogue/${encodeURIComponent(token)}/appointments`, {
        salonId: salon.id,
        serviceIds,
        startsAt: chosen.startsAt,
        staffUserId: chosen.staffUserId,
        lines: splitVisit ? services.map((row, index) => ({
          serviceId: row.id,
          staffUserId: (lineStaff[row.id] && lineStaff[row.id] !== 'any' ? lineStaff[row.id] : chosen.lines?.[index]?.staffUserId) || null,
          parallel: index > 0 && !!lineParallel[row.id],
          guestName: (guestNames[row.id] || '').trim() || null,
        })) : null,
        customerName: customerName.trim(),
        customerPhone,
        customerEmail: customerEmail.trim() || null,
        place,
        address: place === 'home' ? address.trim() : null,
        notes: notes.trim() || null,
        customerGender: clientGender || null,
        offerId: offer && offerDiscountAmount(offer, services) > 0 ? offer.id : null,
        addonOfferId: addonOffer && stackedOfferDiscount(offer, addonOffer, services) > offerDiscountAmount(offer, services) ? addonOffer.id : null,
      }, { auth: false })
      setDone(saved)
      trackCatalogue(token, salon.id, 'booking', services.map(row => row.name).join(', '))
      onBooked?.()
    } catch (err) {
      const taken = err.status === 409 && (err.code === 'staff_busy' || /just taken/i.test(err.message || ''))
      if (taken) {
        setChosen(null)
        setStep(2)
        setSlotTick(n => n + 1)
        setError(slotTaken)
      } else {
        setError(err.message || 'Could not book this visit')
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: 'rgba(17,17,17,0.45)' }} onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="catalogue-book-title"
        className="w-full sm:max-w-2xl max-h-[min(92dvh,100%)] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl"
        style={{ background: '#fff', color: '#111', paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2 id="catalogue-book-title" className="text-[18px] font-semibold">{done ? 'Booking confirmed' : 'Book appointment'}</h2>
            {!done && step === 1 ? (
              <div className="mt-3 space-y-2">
                <p className="text-[13px] font-semibold">Your services</p>
                {services.map(row => (
                  <div key={row.id} className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium truncate">{row.name}</p>
                      <p className="text-[12px]" style={{ color: '#5C5C5A' }}>{row.durationMinutes} min · {inr.format(linePayable(row))}</p>
                    </div>
                    {onRemove && (
                      <button type="button" onClick={() => onRemove(row)} className="text-[12px] font-medium">Remove</button>
                    )}
                  </div>
                ))}
                {(offer || addonOffer) && (
                  <div className="rounded-xl px-3 py-2" style={{ background: '#F7F7F6', border: '1px solid #E5E5E4' }}>
                    {offer && <p className="text-[12px] font-medium">{offer.headline}</p>}
                    {addonOffer && <p className="text-[12px] font-medium">{addonOffer.headline}</p>}
                    <p className="text-[12px] mt-0.5" style={{ color: '#5C5C5A' }}>
                      {offerOff > 0
                        ? `Offer saves ${inr.format(offerOff)}. Pay ${inr.format(payableAfterOffer)} at the salon. Service prices stay the same.`
                        : 'This offer does not apply to the selected services.'}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[12px] mt-0.5" style={{ color: '#5C5C5A' }}>
                {done ? 'The salon can see this visit on the appointments list.' : `${serviceLabel} · ${totalMinutes} min`}
              </p>
            )}
          </div>
          <button type="button" aria-label="Close booking" onClick={onClose} className="p-1"><X size={18} /></button>
        </div>

        {done ? (
          <div className="mt-5 space-y-3">
            <p className="text-[14px]">{done.customerName} is booked for {done.serviceName}.</p>
            <p className="text-[13px]" style={{ color: '#5C5C5A' }}>
              {new Date(done.startsAt).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
              {done.staffName ? ` · ${done.staffName}` : ''}
              {done.place === 'home' ? ' · Home visit' : ''}
            </p>
            <button type="button" onClick={onClose} className="mt-2 px-4 py-2.5 rounded-full text-[14px] font-semibold" style={{ background: '#111', color: '#fff' }}>Done</button>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            {error && <p className="text-[13px] rounded-xl px-3 py-2" style={{ background: '#FDECEC', color: '#B42318' }}>{error}</p>}

            {step === 1 && (
              <>
                {splitVisit ? (
                  <div className="space-y-3">
                    <span className="text-[12px] font-medium">Stylist for each service</span>
                    {services.map((row, index) => {
                      const lineRoster = rosterFor(row.id)
                      return (
                        <div key={row.id} className="rounded-xl p-3 space-y-2" style={{ border: '1px solid #E5E5E4' }}>
                          <p className="text-[13px] font-medium">{row.name} · {row.durationMinutes} min</p>
                          <CatalogueStaffSelect
                            value={lineStaff[row.id] || 'any'}
                            onChange={value => setLineStaff(current => ({ ...current, [row.id]: value }))}
                            people={[...lineRoster].sort((a, b) => Number(a.eligible === false) - Number(b.eligible === false) || Number(a.status === 'busy') - Number(b.status === 'busy'))}
                            anyLabel={place === 'home' ? 'Any stylist free for home' : 'Any available'}
                          />
                          {staff.length > 0 && !lineRoster.some(person => person.eligible) && (
                            <p className="text-[12px]" style={{ color: '#B42318' }}>No stylist is assigned to this service.</p>
                          )}
                          <label className="block">
                            <span className="text-[12px] font-medium">Guest name <span style={{ color: '#8A8A87' }}>(optional)</span></span>
                            <input className="mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm" style={{ border: '1px solid #E5E5E4' }} value={guestNames[row.id] || ''} onChange={e => setGuestNames(current => ({ ...current, [row.id]: e.target.value }))} placeholder="Who this service is for" />
                          </label>
                          {index > 0 && (
                            <label className="flex items-center gap-2 text-[12px]">
                              <input type="checkbox" checked={!!lineParallel[row.id]} onChange={e => setLineParallel(current => ({ ...current, [row.id]: e.target.checked }))} />
                              Same time as previous, if a different stylist is free
                            </label>
                          )}
                        </div>
                      )
                    })}
                    <p className="text-[12px]" style={{ color: '#5C5C5A' }}>The next service starts after the previous one finishes, unless you choose the same time and the stylists do not overlap.</p>
                  </div>
                ) : (
                <div>
                  <span className="text-[12px] font-medium">Stylist</span>
                  <CatalogueStaffSelect
                    value={staffUserId}
                    onChange={setStaffUserId}
                    people={[...roster].sort((a, b) => Number(a.eligible === false) - Number(b.eligible === false) || Number(a.status === 'busy') - Number(b.status === 'busy'))}
                    anyLabel={place === 'home' ? 'Any stylist free for home' : 'Any available'}
                  />
                  {staff.length > 0 && !roster.some(person => person.eligible) && (
                    <p className="text-[12px] mt-1.5" style={{ color: '#B42318' }}>No stylist is assigned to this service.</p>
                  )}
                </div>
                )}

                {homeAllowed && (
                  <div>
                    <p className="text-[12px] font-medium">Visit type</p>
                    <div className="mt-1.5 grid grid-cols-2 gap-2">
                      {[['salon', 'Salon'], ['home', 'Home']].map(([key, label]) => (
                        <button
                          type="button"
                          key={key}
                          onClick={() => {
                            setPlace(key)
                            if (key === 'home' && staffUserId !== 'any' && !staff.some(person => String(person.userId) === String(staffUserId) && person.availableForHome)) setStaffUserId('any')
                          }}
                          className="px-3 py-2 rounded-xl text-[13px] font-medium"
                          style={place === key ? { background: '#111', color: '#fff' } : { background: '#F5F5F4', border: '1px solid #E5E5E4' }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {place === 'home' && (
                      <label className="block mt-3">
                        <span className="text-[12px] font-medium">Home address</span>
                        <input className="mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm" style={{ border: '1px solid #E5E5E4' }} value={address} onChange={e => setAddress(e.target.value)} placeholder="House, street, area" />
                        <span className="block text-[12px] mt-1" style={{ color: '#5C5C5A' }}>The salon adds the home charge when they accept the visit.</span>
                      </label>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-[12px] font-medium">Full name</span>
                    <input className="mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm" style={{ border: '1px solid #E5E5E4' }} value={customerName} onChange={e => setCustomerName(e.target.value)} placeholder="Your name" />
                  </label>
                  <label className="block">
                    <span className="text-[12px] font-medium">Phone</span>
                    <input className="mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm" style={{ border: '1px solid #E5E5E4' }} inputMode="numeric" value={customerPhone} onChange={e => setCustomerPhone(e.target.value.replace(/\D/g, '').slice(0, 10))} placeholder="10 digits" />
                  </label>
                  <label className="block sm:col-span-2">
                    <span className="text-[12px] font-medium">Email <span style={{ color: '#8A8A87' }}>(optional)</span></span>
                    <input className="mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm" style={{ border: '1px solid #E5E5E4' }} value={customerEmail} onChange={e => setCustomerEmail(e.target.value)} placeholder="For confirmation" />
                  </label>
                </div>

                <button
                  type="button"
                  className="w-full px-4 py-2.5 rounded-full text-[14px] font-semibold"
                  style={{ background: '#111', color: '#fff' }}
                  onClick={() => {
                    const message = detailsError()
                    if (message) { setError(message); return }
                    setError('')
                    setChosen(null)
                    setStep(2)
                  }}
                >
                  Continue to time
                </button>
              </>
            )}

            {step === 2 && (
              <>
                <label className="block">
                  <span className="text-[12px] font-medium">Date</span>
                  <select className="mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm" style={{ border: '1px solid #E5E5E4' }} value={slotDay} onChange={e => { skipFullDay.current = false; setSlotDay(e.target.value); setChosen(null); setSlots([]) }}>
                    {dayOptions().map(day => <option key={day.key} value={day.key}>{day.label}</option>)}
                  </select>
                </label>
                <p className="text-[12px]" style={{ color: '#5C5C5A' }}>{slots.filter(slot => !slotIsClosed(slot)).length} open slots. Passed and booked times stay closed.</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {slots.map(slot => {
                    const closed = slotIsClosed(slot)
                    const on = chosen?.startsAt === slot.startsAt && chosen?.staffUserId === slot.staffUserId
                    return (
                      <button
                        type="button"
                        key={`${slot.startsAt}-${slot.staffUserId}-${slot.closedReason || 'open'}`}
                        disabled={closed}
                        onClick={() => { setChosen(slot); setError('') }}
                        className="rounded-xl px-3 py-2.5 text-left"
                        style={closed
                          ? { background: '#F5F5F4', color: '#8A8A87', border: '1px solid #E5E5E4' }
                          : on
                            ? { background: '#111', color: '#fff' }
                            : { background: '#fff', border: '1px solid #E5E5E4' }}
                      >
                        <span className="block text-[13px] font-semibold">{slot.label}</span>
                        <span className="block text-[11px] mt-0.5 truncate">{closed ? slotClosedLabel(slotClosedReason(slot)) : slot.staffName}</span>
                      </button>
                    )
                  })}
                </div>
                {slots.length === 0 && <p className="text-[13px]" style={{ color: '#5C5C5A' }}>No free slots this day. Try another date or stylist.</p>}
                <div className="flex gap-2">
                  <button type="button" className="flex-1 px-4 py-2.5 rounded-full text-[14px] font-semibold" style={{ border: '1px solid #E5E5E4' }} onClick={() => setStep(1)}>Back</button>
                  <button type="button" className="flex-1 px-4 py-2.5 rounded-full text-[14px] font-semibold" style={{ background: '#111', color: '#fff' }} onClick={() => { if (!chosen || slotIsClosed(chosen)) { setError('Pick an open time'); return } setError(''); setStep(3) }}>Review booking</button>
                </div>
              </>
            )}

            {step === 3 && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    ['Service', serviceLabel],
                    ['When', `${chosen?.label || ''} · ${dayOptions().find(day => day.key === slotDay)?.label || ''}`],
                    ['Stylist', chosen?.staffName || ''],
                    ...(chosen?.lines || []).map((line, index) => {
                      const guest = (guestNames[services[index]?.id] || line.guestName || '').trim()
                      return [
                        line.serviceName,
                        `${clock(line.startsAt)}–${clock(line.endsAt)} · ${line.staffName}${guest ? ` · ${guest}` : ''}${line.parallel ? ' · same time' : ''}`,
                      ]
                    }),
                    ['Name', customerName],
                    ['Phone', customerPhone],
                    ['Visit', place === 'home' ? `Home · ${address}` : 'Salon'],
                    ['Duration', `${totalMinutes} min`],
                    ['Total', place === 'home' ? 'Home charge set by salon' : inr.format(totalPayable)],
                  ].map(([label, value], index) => (
                    <div key={`${label}-${index}`} className="rounded-xl px-3 py-2.5" style={{ background: '#F5F5F4' }}>
                      <p className="text-[11px] uppercase tracking-wide" style={{ color: '#8A8A87' }}>{label}</p>
                      <p className="text-[13px] font-medium mt-0.5">{value}</p>
                    </div>
                  ))}
                </div>
                {customerEmail.trim() && <p className="text-[13px]" style={{ color: '#5C5C5A' }}>{customerEmail.trim()}</p>}
                <label className="block">
                  <span className="text-[12px] font-medium">Notes <span style={{ color: '#8A8A87' }}>(optional)</span></span>
                  <input className="mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm" style={{ border: '1px solid #E5E5E4' }} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Any special request" />
                </label>
                <div className="flex gap-2">
                  <button type="button" className="flex-1 px-4 py-2.5 rounded-full text-[14px] font-semibold" style={{ border: '1px solid #E5E5E4' }} onClick={() => setStep(2)}>Back</button>
                  <button type="button" disabled={saving} className="flex-1 px-4 py-2.5 rounded-full text-[14px] font-semibold" style={{ background: '#111', color: '#fff' }} onClick={confirm}>{saving ? 'Booking…' : 'Confirm booking'}</button>
                </div>
              </>
            )}
          </div>
        )}
        </div>
      </div>
    </div>
  )
}

export default function CustomerCataloguePage() {
  const { groupHex } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const catalogueId = catalogueKey(groupHex)
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [audience, setAudience] = useState('all')
  const [showSaved, setShowSaved] = useState(false)
  const [liked, setLiked] = useState(() => new Set())
  const [cart, setCart] = useState([])
  const [cartOpen, setCartOpen] = useState(false)
  const [booking, setBooking] = useState(false)
  const [shareNote, setShareNote] = useState('')
  const [compactCats, setCompactCats] = useState(false)
  const [catMenuOpen, setCatMenuOpen] = useState(false)
  const catSentinelRef = useRef(null)
  const stickyHeaderRef = useRef(null)

  useEffect(() => {
    const root = document.documentElement
    const previous = root.getAttribute('data-theme')
    root.setAttribute('data-theme', 'light')
    return () => {
      if (previous) root.setAttribute('data-theme', previous)
      else root.removeAttribute('data-theme')
    }
  }, [])

  useEffect(() => {
    const ctrl = new AbortController()
    setData(null)
    setError('')
    get(`/public/catalogue/${encodeURIComponent(catalogueId || '')}`, { auth: false, signal: ctrl.signal })
      .then(setData)
      .catch(err => { if (err.name !== 'AbortError') setError(err.message || 'Catalogue not found') })
    const refresh = () => {
      get(`/public/catalogue/${encodeURIComponent(catalogueId || '')}`, { auth: false })
        .then(setData)
        .catch(() => {})
    }
    window.addEventListener('focus', refresh)
    return () => {
      ctrl.abort()
      window.removeEventListener('focus', refresh)
    }
  }, [catalogueId])

  const salon = useMemo(() => {
    const salons = data?.salons || []
    const wanted = params.get('salon')
    return salons.find(s => String(s.id) === wanted) || salons[0] || null
  }, [data, params])

  useEffect(() => {
    if (!salon?.id) return
    setLiked(readLikes(salon.id))
    setCart([])
    setCartOpen(false)
    setBooking(false)
    const previous = document.title
    document.title = cataloguePageTitle(salon) || salon.name
    trackCatalogue(catalogueId, salon.id, 'scan')
    return () => { document.title = previous }
  }, [salon?.id, salon?.name, salon?.address, salon?.city, salon?.phone, catalogueId])

  useEffect(() => {
    if (!salon) return
    const wanted = cataloguePlaceSlug(salon)
    if (!wanted) return
    const current = cataloguePlaceFromPath(location.pathname)
    if (current === wanted) return
    const search = location.search || ''
    if (catalogueSlugFromHost()) {
      navigate(`/catalogue/${wanted}${search}`, { replace: true })
      return
    }
    if (groupHex) navigate(`/${groupHex}/catalogue/${wanted}${search}`, { replace: true })
  }, [salon, location.pathname, location.search, groupHex, navigate])

  useEffect(() => {
    const scroller = document.scrollingElement || document.documentElement
    const update = () => {
      if (window.innerWidth >= 640) {
        setCompactCats(false)
        setCatMenuOpen(false)
        return
      }
      const sentinel = catSentinelRef.current
      if (!sentinel) return
      const headerBottom = stickyHeaderRef.current?.getBoundingClientRect().bottom ?? 116
      const next = sentinel.getBoundingClientRect().top <= headerBottom
      setCompactCats(next)
      if (!next) setCatMenuOpen(false)
    }
    scroller.addEventListener('scroll', update, { passive: true })
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    update()
    return () => {
      scroller.removeEventListener('scroll', update)
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [compactCats, salon?.id])

  const toggleLike = (id) => {
    if (!salon?.id) return
    setLiked(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      try { localStorage.setItem(`keeng-favs-${salon.id}`, JSON.stringify([...next])) } catch { /* storage may be blocked */ }
      return next
    })
  }

  const toggleCart = (row) => {
    const adding = !cart.some(item => String(item.id) === String(row.id))
    if (adding) trackCatalogue(catalogueId, salon?.id, 'service_view', row.name)
    setCart(prev => (adding
      ? [...prev, row]
      : prev.filter(item => String(item.id) !== String(row.id))))
  }

  const cartTotal = cart.reduce((sum, row) => sum + linePayable(row), 0)
  const cartMinutes = cart.reduce((sum, row) => sum + (Number(row.durationMinutes) || 0), 0)

  const sections = useMemo(() => {
    if (!salon) return []
    const q = query.trim().toLowerCase()
    const cats = [...(salon.categories || [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name))
    const services = (salon.services || []).filter(row => {
      if (showSaved && !liked.has(String(row.id))) return false
      if (!showSaved && filter !== 'all' && String(row.categoryId || '') !== String(filter) && row.category !== filter) return false
      if (!q) return true
      return `${row.name} ${row.category}`.toLowerCase().includes(q)
    })
    const map = new Map()
    for (const cat of cats) map.set(String(cat.id), { key: String(cat.id), name: cat.name, icon: cat.icon, items: [] })
    for (const row of services) {
      const key = row.categoryId ? String(row.categoryId) : `name:${row.category || 'General'}`
      if (!map.has(key)) map.set(key, { key, name: row.category || 'General', icon: 'sparkles', items: [] })
      map.get(key).items.push(row)
    }
    return [...map.values()].filter(section => section.items.length)
  }, [salon, query, filter, showSaved, liked])

  const cataloguePackages = useMemo(() => {
    if (!salon || showSaved) return []
    const q = query.trim().toLowerCase()
    const rows = [...(salon.packages || [])]
    rows.sort((a, b) => Number(Boolean(b.isFeatured)) - Number(Boolean(a.isFeatured)) || String(a.name).localeCompare(String(b.name)))
    if (!q) return rows
    return rows.filter(row => `${row.name} ${(row.serviceNames || []).join(' ')}`.toLowerCase().includes(q))
  }, [salon, query, showSaved])

  const catalogueOffers = useMemo(() => {
    if (!salon || showSaved) return []
    return [...(salon.offers || [])]
  }, [salon, showSaved])
  const specialOffers = useMemo(() => catalogueOffers.filter(row => row.kind !== 'addon'), [catalogueOffers])
  const addonOffers = useMemo(() => catalogueOffers.filter(row => row.kind === 'addon'), [catalogueOffers])
  const [selectedOfferId, setSelectedOfferId] = useState('')
  const [selectedAddonId, setSelectedAddonId] = useState('')
  const [detailPackage, setDetailPackage] = useState(null)
  const [detailOffer, setDetailOffer] = useState(null)
  const selectedOffer = specialOffers.find(row => String(row.id) === String(selectedOfferId)) || null
  const selectedAddon = addonOffers.find(row => String(row.id) === String(selectedAddonId)) || null

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center px-5" style={{ background: '#fff', color: '#111' }}>
        <div className="text-center max-w-sm">
          <p className="text-[20px] font-semibold">Catalogue not found</p>
          <p className="text-[14px] mt-2" style={{ color: '#5C5C5A' }}>This QR may be out of date. Ask the salon for a fresh code.</p>
        </div>
      </div>
    )
  }

  if (!data || !salon) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: '#fff' }}>
        <div className="w-8 h-8 rounded-full border-2 animate-spin" style={{ borderColor: '#E5E5E4', borderTopColor: '#111' }} />
      </div>
    )
  }

  const place = [salon.address, salon.city].filter(Boolean).join(', ')
  const hours = salonStatus(salon)
  const background = catalogueBackground(salon.catalogueBg)
  const serviceCount = salon.services?.length || 0
  const categoryCount = salon.categories?.length || 0
  const activeCategory = (salon.categories || []).find(cat => String(cat.id) === String(filter))
  const activeLabel = filter === 'all' ? 'All categories' : categoryShortName(activeCategory?.name || 'Categories')
  const chooseCategory = (id) => {
    setFilter(id)
    setShowSaved(false)
    setCatMenuOpen(false)
  }

  const chooseAudience = (id) => {
    setAudience(id)
    setShowSaved(false)
  }

  const openFavourites = () => {
    setShowSaved(open => {
      const next = !open
      if (next) {
        setCatMenuOpen(false)
        requestAnimationFrame(() => {
          document.getElementById('my-favourites')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        })
      }
      return next
    })
  }

  const copyCatalogueUrl = async (url) => {
    try {
      await navigator.clipboard.writeText(url)
      return true
    } catch { /* clipboard permission may be blocked */ }
    const field = document.createElement('textarea')
    field.value = url
    field.setAttribute('readonly', '')
    field.style.position = 'fixed'
    field.style.left = '-9999px'
    document.body.appendChild(field)
    field.select()
    let copied = false
    try { copied = document.execCommand('copy') } catch { copied = false }
    document.body.removeChild(field)
    return copied
  }

  const shareCatalogue = async () => {
    const url = window.location.href
    try {
      if (navigator.share) {
        await navigator.share({ title: cataloguePageTitle(salon) || salon.name, text: cataloguePageTitle(salon) || salon.name, url })
        return
      }
    } catch (err) {
      if (err?.name === 'AbortError') return
    }
    const copied = await copyCatalogueUrl(url)
    setShareNote(copied ? 'Link copied' : 'Copy the page link')
    setTimeout(() => setShareNote(''), 1600)
  }

  return (
    <div className="min-h-screen overflow-x-hidden" style={{ background: '#fff', color: '#111' }}>
      <div ref={stickyHeaderRef} className="sticky top-0 z-30 bg-[#F5F5F4] sm:bg-white" style={{ borderBottom: '1px solid #EEE' }}>
        <div className="max-w-[1264px] mx-auto px-4 sm:px-6 min-h-16 py-2 flex items-center gap-3 bg-[#F5F5F4] sm:bg-white">
          <div className="flex items-center gap-2 min-w-0 flex-1 sm:flex-none sm:max-w-[42%]">
            {salon.logoUrl ? (
              <CatalogueLogo key={salon.logoUrl} src={salon.logoUrl} name={displaySalonName(salon.name)} />
            ) : (
              <span className="w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center flex-shrink-0 text-[16px] font-bold" style={{ background: '#111', color: '#fff' }}>
                {(displaySalonName(salon.name) || 'S').slice(0, 1)}
              </span>
            )}
            <p className="text-[20px] sm:text-[24px] font-bold tracking-tight leading-tight break-words" style={{ color: '#111' }}>{displaySalonName(salon.name)}</p>
          </div>
          <div className="relative hidden sm:block flex-1 max-w-xl mx-auto">
            <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: '#8A8A87' }} />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search services..."
              aria-label="Search the catalogue"
              className="w-full rounded-full pl-11 pr-11 py-2.5 text-sm outline-none"
              style={{ background: '#F4F4F3', color: '#111' }}
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="absolute right-4 top-1/2 -translate-y-1/2" style={{ color: '#8A8A87' }}>
                <X size={15} />
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0 ml-auto">
            <button
              type="button"
              aria-label={showSaved ? 'Close My Favourites' : 'My Favourites'}
              aria-pressed={showSaved}
              onClick={openFavourites}
              className="relative h-10 inline-flex items-center justify-center gap-1.5 px-1 sm:px-2"
              style={{ color: showSaved || liked.size ? '#E11D48' : '#111' }}
            >
              <Heart size={20} className="text-[#E11D48] sm:text-current" fill={showSaved || liked.size ? '#E11D48' : 'none'} />
              <span className="hidden sm:inline text-[14px] font-semibold whitespace-nowrap" style={{ color: showSaved || liked.size ? '#E11D48' : '#111' }}>My Favourites</span>
              {liked.size > 0 && (
                <span className="absolute -top-0.5 -right-0.5 sm:static min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-semibold inline-flex items-center justify-center" style={{ background: '#E11D48', color: '#fff' }}>
                  {liked.size}
                </span>
              )}
            </button>
            {salon.phone && (
              <a href={`tel:${salon.phone}`} className="inline-flex items-center gap-1.5 sm:gap-2 text-[13px] sm:text-[16px] font-semibold whitespace-nowrap" style={{ color: '#111' }}>
                <Phone size={18} />
                <span>{salon.phone}</span>
              </a>
            )}
          </div>
        </div>
        <div className="sm:hidden px-4 pb-3">
          <div className="relative">
            <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: '#8A8A87' }} />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search services..."
              aria-label="Search the catalogue"
              className="w-full rounded-full pl-11 pr-11 py-2.5 text-sm outline-none"
              style={{ background: '#fff', color: '#111', border: '1px solid #E5E5E4' }}
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="absolute right-4 top-1/2 -translate-y-1/2" style={{ color: '#8A8A87' }}>
                <X size={15} />
              </button>
            )}
          </div>
        </div>
        {compactCats && (
          <div className="sm:hidden px-4 pb-3 flex items-center justify-between gap-3">
            <p className="text-[15px] font-semibold truncate">{activeLabel}</p>
            <button
              type="button"
              aria-label="Open categories"
              aria-expanded={catMenuOpen}
              onClick={() => setCatMenuOpen(true)}
              className="w-10 h-10 rounded-full inline-flex items-center justify-center flex-shrink-0"
              style={{ background: '#111', color: '#fff' }}
            >
              <Menu size={18} />
            </button>
          </div>
        )}
      </div>
      <header className="relative overflow-hidden" style={{ color: '#fff' }}>
        <img src={background.image} alt="" className="absolute inset-0 w-full h-full object-cover object-[center_28%] sm:object-center" />
        <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, rgba(8,8,8,0.78) 0%, rgba(8,8,8,0.48) 58%, rgba(8,8,8,0.28) 100%)' }} />
        <div className="relative max-w-[1264px] mx-auto px-3 sm:px-6 pt-3 sm:pt-8 pb-6 sm:pb-5 sm:min-h-[245px]">
          <div className="flex items-center justify-between gap-3 min-h-10 sm:min-h-0">
            <div className="flex items-center gap-2 min-w-0">
              <Scissors size={15} className="flex-shrink-0" />
              <p className="text-[11px] uppercase tracking-[0.18em] font-semibold" style={{ color: 'rgba(255,255,255,0.78)' }}>Service catalogue</p>
            </div>
            <button
              type="button"
              aria-label={showSaved ? 'Show all services' : 'Show saved services'}
              aria-pressed={showSaved}
              onClick={() => setShowSaved(open => !open)}
              className="relative sm:hidden w-10 h-10 rounded-full inline-flex items-center justify-center flex-shrink-0"
              style={showSaved ? { background: '#fff', color: '#111' } : { background: 'rgba(255,255,255,0.12)', color: '#fff', border: '1px solid rgba(255,255,255,0.28)' }}
            >
              <Heart size={18} fill={showSaved || liked.size ? '#E11D48' : 'none'} color={showSaved || liked.size ? '#E11D48' : 'currentColor'} />
              {liked.size > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-semibold inline-flex items-center justify-center" style={{ background: '#E11D48', color: '#fff' }}>
                  {liked.size}
                </span>
              )}
            </button>
          </div>

          <div className="-mt-1 sm:mt-2 min-w-0">
            <h1 className="font-bold tracking-tight leading-none" style={{ fontSize: 'clamp(32px, 3.5vw, 44px)', lineHeight: 1.05 }}>{displaySalonName(salon.name)}</h1>
            {place && (
              <p className="mt-2 inline-flex items-center gap-1.5 min-w-0 text-[12px] sm:text-[14px]" style={{ color: 'rgba(255,255,255,0.86)' }}>
                <MapPin size={15} className="flex-shrink-0" />
                <span className="truncate">{place}</span>
              </p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] sm:text-[14px]" style={{ color: 'rgba(255,255,255,0.86)' }}>
              {hours && (
                <p className="inline-flex items-center gap-2 font-semibold">
                  <span className="inline-flex items-center gap-1.5" style={{ color: hours.open ? '#86EFAC' : '#FCA5A5' }}>
                    <span className="w-2 h-2 rounded-full" style={{ background: hours.open ? '#86EFAC' : '#FCA5A5' }} />
                    {hours.label}
                  </span>
                  <span style={{ color: 'rgba(255,255,255,0.82)' }}>{hours.detail}</span>
                </p>
              )}
              <span className="inline-flex items-center gap-1.5 font-medium"><Scissors size={14} /> {serviceCount} {serviceCount === 1 ? 'service' : 'services'}</span>
              <span className="inline-flex items-center gap-1.5 font-medium"><ShieldCheck size={14} /> {categoryCount} {categoryCount === 1 ? 'category' : 'categories'}</span>
            </div>
          </div>

          <div className="mt-2.5 sm:mt-2 lg:-mt-2 sm:ml-auto sm:w-fit flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              aria-label={showSaved ? 'Close My Favourites' : 'My Favourites'}
              aria-pressed={showSaved}
              onClick={openFavourites}
              className="relative hidden sm:inline-flex h-10 sm:h-8 lg:h-10 items-center gap-2 sm:gap-1.5 lg:gap-2 px-3.5 sm:px-2.5 lg:px-3.5 rounded-full text-[12px] sm:text-[11px] lg:text-[12px] font-semibold"
              style={showSaved ? { background: '#fff', color: '#111' } : { background: 'rgba(255,255,255,0.12)', color: '#fff', border: '1px solid rgba(255,255,255,0.28)' }}
            >
              <Heart size={15} fill={showSaved || liked.size ? '#E11D48' : 'none'} color={showSaved || liked.size ? '#E11D48' : 'currentColor'} />
              My Favourites
              {liked.size > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-semibold inline-flex items-center justify-center" style={{ background: '#E11D48', color: '#fff' }}>
                  {liked.size}
                </span>
              )}
            </button>
            {place && (
              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place)}`}
                target="_blank"
                rel="noreferrer"
                className="h-8 lg:h-10 flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-2.5 lg:px-3.5 rounded-full text-[11px] lg:text-[12px] font-semibold"
                style={{ background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.28)', color: '#fff' }}
              >
                <Navigation size={13} /> Directions
              </a>
            )}
            <button
              type="button"
              onClick={shareCatalogue}
              className="h-8 lg:h-10 flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-2.5 lg:px-3.5 rounded-full text-[11px] lg:text-[12px] font-semibold"
              style={{ background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.28)', color: '#fff' }}
            >
              <Share2 size={13} /> {shareNote || 'Share'}
            </button>
            {salon.phone && (
              <a
                href={`tel:${salon.phone}`}
                className="h-8 lg:h-10 flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-2.5 lg:px-3.5 rounded-full text-[11px] lg:text-[12px] font-semibold"
                style={{ background: '#fff', color: '#111' }}
              >
                <Phone size={13} /> Call Now
              </a>
            )}
          </div>
        </div>
        <svg className="absolute left-0 right-0 bottom-[-1px] w-full h-5 sm:h-10" viewBox="0 0 1440 48" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 48 V22 C 360 2, 1080 2, 1440 22 V48 Z" fill="#fff" />
        </svg>
      </header>

      <main className={`max-w-[1264px] mx-auto px-4 sm:px-6 ${cart.length ? 'pb-28' : 'pb-8'}`}>
        {data.salons.length > 1 && (
          <div className="flex gap-1.5 overflow-x-auto pb-3 no-scrollbar">
            {data.salons.map(item => (
              <button
                key={item.id}
                type="button"
                onClick={() => { setParams({ salon: item.id }); setFilter('all') }}
                className="px-3 py-1.5 rounded-full text-[12.5px] font-medium whitespace-nowrap"
                style={item.id === salon.id
                  ? { background: '#111', color: '#fff' }
                  : { background: '#fff', border: '1px solid #E5E5E4' }}
              >
                {item.address || item.city ? `${item.name} · ${[item.address, item.city].filter(Boolean).join(', ')}` : item.name}
              </button>
            ))}
          </div>
        )}

        <div ref={catSentinelRef} aria-hidden="true" />
        <div className={`${compactCats ? 'hidden sm:block' : 'block'} sm:sticky sm:top-16 z-20 pt-4 pb-3`} style={{ background: '#fff' }}>
          <div className="flex flex-wrap justify-center gap-1.5">
            <button
              type="button"
              onClick={() => chooseCategory('all')}
              className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-full text-[12px] font-medium whitespace-nowrap"
              style={filter === 'all' ? { background: '#111', color: '#fff' } : { background: '#fff', border: '1px solid #E5E5E4' }}
            >
              <Scissors size={13} className="flex-shrink-0" /> All
            </button>
            {(salon.categories || []).map(cat => {
              const Icon = categoryIcon(cat.icon)
              const on = String(filter) === String(cat.id)
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => chooseCategory(String(cat.id))}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-full text-[12px] font-medium whitespace-nowrap"
                  style={on ? { background: '#111', color: '#fff' } : { background: '#fff', border: '1px solid #E5E5E4' }}
                >
                  <Icon size={13} className="flex-shrink-0" />
                  {categoryShortName(cat.name)}
                </button>
              )
            })}
          </div>
        </div>

        {catMenuOpen && (
          <div className="fixed inset-0 z-40 sm:hidden">
            <button type="button" aria-label="Close categories" className="absolute inset-0" style={{ background: 'rgba(17,17,17,0.38)' }} onClick={() => setCatMenuOpen(false)} />
            <aside className="absolute top-0 right-0 h-full w-[78%] max-w-[300px] overflow-y-auto px-4 py-5" style={{ background: '#fff' }}>
              <div className="flex items-center justify-between gap-3 mb-4">
                <p className="text-[16px] font-semibold">Categories</p>
                <button type="button" aria-label="Close categories" onClick={() => setCatMenuOpen(false)} className="w-9 h-9 rounded-full inline-flex items-center justify-center" style={{ background: '#fff', border: '1px solid #E5E5E4' }}>
                  <X size={16} />
                </button>
              </div>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => chooseCategory('all')}
                  className="inline-flex items-center gap-2 px-3 py-2.5 rounded-2xl text-[14px] font-medium text-left"
                  style={filter === 'all' ? { background: '#111', color: '#fff' } : { background: '#fff', border: '1px solid #E5E5E4' }}
                >
                  <Scissors size={15} /> All
                </button>
                {(salon.categories || []).map(cat => {
                  const Icon = categoryIcon(cat.icon)
                  const on = String(filter) === String(cat.id)
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => chooseCategory(String(cat.id))}
                      className="inline-flex items-center gap-2 px-3 py-2.5 rounded-2xl text-[14px] font-medium text-left"
                      style={on ? { background: '#111', color: '#fff' } : { background: '#fff', border: '1px solid #E5E5E4' }}
                    >
                      <Icon size={15} />
                      {categoryShortName(cat.name)}
                    </button>
                  )
                })}
              </div>
            </aside>
          </div>
        )}

        {showSaved && (
          <div id="my-favourites" className="flex items-end justify-between gap-3 pt-1">
            <div>
              <h2 className="text-[22px] font-semibold tracking-tight sm:hidden">Saved</h2>
              <h2 className="hidden sm:block text-[22px] font-semibold tracking-tight">My Favourites</h2>
              <p className="text-[13px] mt-0.5" style={{ color: '#5C5C5A' }}>{liked.size} {liked.size === 1 ? 'service' : 'services'}</p>
            </div>
            <button
              type="button"
              aria-label="Close My Favourites"
              onClick={() => setShowSaved(false)}
              className="h-9 inline-flex items-center gap-1.5 px-3 rounded-full text-[13px] font-semibold"
              style={{ background: '#111', color: '#fff' }}
            >
              <X size={15} /> Close
            </button>
          </div>
        )}

        {(catalogueOffers.length > 0 || cataloguePackages.length > 0) && (
          <section className="mt-5">
            <h2 className="text-[22px] font-semibold tracking-tight mb-3">Offers</h2>
            <OfferCarousel count={cataloguePackages.length + catalogueOffers.length}>
              {cataloguePackages.map((pack, index) => (
                <div key={`package-${pack.id}`} className="snap-start">
                  <PackageCouponCard
                    pack={pack}
                    index={index}
                    total={cataloguePackages.length + catalogueOffers.length}
                    onSelect={setDetailPackage}
                  />
                </div>
              ))}
              {catalogueOffers.map((offer, index) => {
                const addon = offer.kind === 'addon'
                const selectedId = addon ? selectedAddonId : selectedOfferId
                return (
                  <div key={offer.id} className="snap-start">
                    <OfferCouponCard
                      offer={offer}
                      index={cataloguePackages.length + index}
                      total={cataloguePackages.length + catalogueOffers.length}
                      selected={String(selectedId) === String(offer.id)}
                      onSelect={setDetailOffer}
                    />
                  </div>
                )
              })}
            </OfferCarousel>
          </section>
        )}

        {sections.length === 0 ? (
          <div className="rounded-2xl px-6 py-14 text-center mt-2" style={{ background: '#fff', border: '1px solid #E5E5E4' }}>
            {showSaved ? (
              <>
                <p className="text-[15px] font-semibold sm:hidden">No saved services yet</p>
                <p className="hidden sm:block text-[15px] font-semibold">No favourites yet. Tap the heart on a service to save it.</p>
                <p className="text-[13px] mt-1 sm:hidden" style={{ color: '#5C5C5A' }}>Tap the heart on a service to save it here.</p>
              </>
            ) : (
              <>
                <p className="text-[15px] font-semibold">Nothing matches that</p>
                <p className="text-[13px] mt-1" style={{ color: '#5C5C5A' }}>Try another service name.</p>
              </>
            )}
          </div>
        ) : sections.map(section => {
          const haircuts = isHaircutSection(section)
          const items = haircuts ? section.items.filter(row => matchesAudience(row, audience)) : section.items
          return (
          <section key={section.key} id={`cat-${section.key}`} className="mt-4">
            {haircuts && !showSaved && (
              <div className="flex justify-start gap-1.5 mb-3 -mt-1.5 sm:mt-0">
                {[
                  ['all', 'All'],
                  ['men', 'Men'],
                  ['women', 'Women'],
                ].map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => chooseAudience(id)}
                    className="px-2.5 py-1 rounded-full text-[12px] font-medium"
                    style={audience === id
                      ? { background: '#111', color: '#fff' }
                      : { background: '#fff', border: '1px solid #E5E5E4', color: '#111' }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-end justify-between gap-3 mb-3">
              <div className="flex items-start gap-3 min-w-0">
                <span className="w-1 self-stretch rounded-full flex-shrink-0" style={{ background: '#111' }} />
                <div className="min-w-0">
                  <h2 className="text-[22px] font-semibold tracking-tight">{section.name}</h2>
                  <p className="text-[13px] mt-0.5" style={{ color: '#5C5C5A' }}>{items.length} {items.length === 1 ? 'service' : 'services'}</p>
                </div>
              </div>
              {filter === 'all' && !showSaved && (
                <button
                  type="button"
                  onClick={() => { setFilter(section.key); setShowSaved(false) }}
                  className="inline-flex items-center gap-1 text-[13px] font-medium whitespace-nowrap"
                >
                  View all <ArrowRight size={14} />
                </button>
              )}
            </div>
            {items.length === 0 ? (
              <div className="rounded-2xl px-6 py-10 text-center" style={{ background: '#fff', border: '1px solid #E5E5E4' }}>
                <p className="text-[14px] font-semibold">No haircuts in this list</p>
                <p className="text-[13px] mt-1" style={{ color: '#5C5C5A' }}>Try All, Women, or Men.</p>
              </div>
            ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {items.map(row => {
                const saved = liked.has(String(row.id))
                const inCart = cart.some(item => String(item.id) === String(row.id))
                return (
                  <article
                    key={row.id}
                    className="rounded-2xl p-3 sm:p-4 flex items-stretch gap-3 sm:gap-4"
                    style={{ background: '#fff', border: '1px solid #E5E5E4' }}
                  >
                    <img
                      src={servicePhoto(section.icon, row.id)}
                      alt=""
                      className="w-[108px] h-[108px] sm:w-[132px] sm:h-[132px] rounded-2xl object-cover flex-shrink-0"
                    />
                    <div className="min-w-0 flex-1 flex flex-col">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-[16px] sm:text-[18px] font-semibold leading-snug">{row.name}</h3>
                        <button
                          type="button"
                          aria-label={saved ? `Remove ${row.name} from saved` : `Save ${row.name}`}
                          aria-pressed={saved}
                          onClick={() => toggleLike(String(row.id))}
                          className="p-1.5 -mr-1 -mt-1"
                          style={{ color: '#E11D48' }}
                        >
                          <Heart size={24} fill={saved ? 'currentColor' : 'none'} />
                        </button>
                      </div>
                      <p className="text-[13px] mt-1 leading-snug" style={{ color: '#5C5C5A' }}>{row.description || serviceLine(section.icon)}</p>
                      <p className="text-[18px] sm:text-[20px] font-bold mt-2 tabular-nums">{inr.format(row.price)}</p>
                      <div className="mt-auto pt-2 flex items-end justify-between gap-2">
                        <p className="text-[12px] inline-flex items-center gap-1" style={{ color: '#5C5C5A' }}>
                          <Clock size={13} /> {row.durationMinutes} min · {row.gstIncluded ? 'GST included' : `GST ${row.gstRate}%`}
                        </p>
                        <button
                          type="button"
                          aria-pressed={inCart}
                          aria-label={inCart ? `Remove ${row.name} from cart` : `Add ${row.name} to cart`}
                          onClick={() => toggleCart(row)}
                          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full text-[15px] font-semibold whitespace-nowrap"
                          style={inCart ? { background: '#fff', color: '#111', border: '1px solid #111' } : { background: '#111', color: '#fff' }}
                        >
                          <ShoppingCart size={17} /> {inCart ? 'Added' : 'Add'}
                        </button>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
            )}
          </section>
          )
        })}

        <p className="text-center text-[12px] pt-6" style={{ color: '#8A8A87' }}>Catalogue by Keeng</p>
      </main>
      {cart.length > 0 && !booking && (
        <div className="fixed bottom-[max(1rem,env(safe-area-inset-bottom,0px))] left-1/2 z-40 w-[min(420px,calc(100%-24px))] -translate-x-1/2">
          {cartOpen && (
            <div className="mb-2 rounded-2xl p-3 shadow-lg" style={{ background: '#fff', border: '1px solid #E5E5E4' }}>
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-[14px] font-semibold">Cart</p>
                <button type="button" onClick={() => setCartOpen(false)} className="text-[12px] font-medium">Close</button>
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {cart.map(row => (
                  <div key={row.id} className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium truncate">{row.name}</p>
                      <p className="text-[12px]" style={{ color: '#5C5C5A' }}>{row.durationMinutes} min · {inr.format(row.price)}</p>
                    </div>
                    <button type="button" onClick={() => toggleCart(row)} className="text-[12px] font-medium">Remove</button>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="flex items-center gap-3 rounded-full px-5 py-3.5 shadow-lg" style={{ background: '#111', color: '#fff' }}>
            <button type="button" onClick={() => setCartOpen(open => !open)} className="min-w-0 flex-1 text-left">
              <span className="block text-[14px] font-semibold">{cart.length} {cart.length === 1 ? 'service' : 'services'}</span>
              <span className="block text-[12px]" style={{ color: 'rgba(255,255,255,0.72)' }}>{inr.format(cartTotal)} · {cartMinutes} min</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                setCartOpen(false)
                try {
                  const latest = await get(`/public/catalogue/${encodeURIComponent(catalogueId || '')}`, { auth: false })
                  setData(latest)
                } catch {
                  /* keep the catalogue already on screen */
                }
                setBooking(true)
              }}
              className="px-4 py-2 rounded-full text-[14px] font-semibold"
              style={{ background: '#fff', color: '#111' }}
            >
              Book
            </button>
          </div>
        </div>
      )}
      {booking && (
        <CatalogueBooking
          token={catalogueId}
          salon={salon}
          homeService={data.homeService !== false && salon?.offersHomeService !== false && cart.every(row => row.allowHomeService)}
          services={cart}
          audience={audience}
          offer={selectedOffer}
          addonOffer={selectedAddon}
          onClose={() => setBooking(false)}
          onBooked={() => { setCart([]); setCartOpen(false) }}
          onRemove={row => {
            toggleCart(row)
            if (cart.length === 1) setBooking(false)
          }}
        />
      )}
      {detailPackage && (
        <CatalogueDetailModal
          title="Package"
          headline={`${detailPackage.name} · ${inr.format(detailPackage.price)}`}
          points={packageDetailPoints(detailPackage)}
          onClose={() => setDetailPackage(null)}
        />
      )}
      {detailOffer && (
        <CatalogueDetailModal
          title={detailOffer.kind === 'addon' ? 'Add on Offer' : 'Offer'}
          headline={detailOffer.headline}
          points={offerDetailPoints(detailOffer)}
          actionLabel={
            String(detailOffer.kind === 'addon' ? selectedAddonId : selectedOfferId) === String(detailOffer.id)
              ? 'Remove offer'
              : 'Apply offer'
          }
          onAction={() => {
            if (detailOffer.kind === 'addon') {
              setSelectedAddonId(current => String(current) === String(detailOffer.id) ? '' : detailOffer.id)
            } else {
              setSelectedOfferId(current => String(current) === String(detailOffer.id) ? '' : detailOffer.id)
            }
            setDetailOffer(null)
          }}
          onClose={() => setDetailOffer(null)}
        />
      )}
    </div>
  )
}
