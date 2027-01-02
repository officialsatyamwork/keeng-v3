import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Check, Plus, Printer, Search, X } from 'lucide-react'
import { get, patch, post } from '../../lib/api'
import useDeskPath from '../../hooks/useDeskPath'
import useOverlayLock from '../../hooks/useOverlayLock'
import DataTable from '../../components/ui/DataTable'
import SearchSelect from '../../components/ui/SearchSelect'
import ServicePicker from '../../components/ui/ServicePicker'
import RowMenu from '../../components/ui/RowMenu'
import { SalonPicker, inr, useDeskSalon } from './useDeskSalon.jsx'
import { useAuth } from '../../store/auth'
import { sourceLabel } from '../../lib/sources'
import GuestPerks, { GuestPerkIcons, activePacks } from '../../components/dashboard/GuestPerks'

const inrExact = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 })

function money(value) {
  return Math.round((Number(value) || 0) * 100) / 100
}

const empty = {
  customerId: '',
  customerName: '',
  customerPhone: '',
  customerEmail: '',
  discount: 0,
  discountKind: 'percent',
  discountValue: '',
  showDiscount: false,
  payMethod: 'upi',
  payNow: true,
  staffUserId: '',
  splitUserId: '',
  splitPercent: '',
  redeemPoints: '',
  walletAmount: '',
  showWallet: false,
  packageSessions: '',
  showPackage: false,
}

const UNKNOWN_STAFF = 'unknown'
const VISIT_NOTE = /^__visit:([0-9a-f-]{36})__(?:\n)?/i
const visitKey = notes => String(notes || '').match(VISIT_NOTE)?.[1] || null

/** Same visit grouping as Appointments — one bill row for multi-service visits. */
function groupVisitAppointments(list) {
  const sorted = [...(list || [])].sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt))
  const used = new Set()
  const groups = []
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
    groups.push(parts.map(p => String(p.id)))
  }
  return groups
}

function mergeBillParts(parts) {
  const ordered = [...parts].sort((a, b) => String(a.number || '').localeCompare(String(b.number || '')))
  const primary = ordered[0]
  const lines = ordered.flatMap(p => p.lines || [])
  const status = ordered.every(p => p.status === primary.status)
    ? primary.status
    : (ordered.some(p => p.status === 'unpaid') ? 'unpaid' : primary.status)
  return {
    ...primary,
    ids: ordered.map(p => p.id),
    // One visit = one bill number in the list (same idea as appointments).
    number: primary.number,
    lines,
    subtotal: ordered.reduce((sum, p) => sum + Number(p.subtotal || 0), 0),
    discount: ordered.reduce((sum, p) => sum + Number(p.discount || 0), 0),
    discountPercent: ordered.every(p => Number(p.discountPercent || 0) === Number(primary.discountPercent || 0))
      ? Number(primary.discountPercent || 0)
      : 0,
    gst: ordered.reduce((sum, p) => sum + Number(p.gst || 0), 0),
    total: ordered.reduce((sum, p) => sum + Number(p.total || 0), 0),
    status,
    _parts: ordered,
  }
}

function groupBillRows(invoices, appointments) {
  const visitGroups = groupVisitAppointments(appointments)
  const visitOfAppt = new Map()
  visitGroups.forEach((ids, index) => {
    const key = `v${index}`
    ids.forEach(id => visitOfAppt.set(id, key))
  })

  const used = new Set()
  const out = []
  for (const inv of invoices || []) {
    if (used.has(String(inv.id))) continue
    const vkey = inv.appointmentId ? visitOfAppt.get(String(inv.appointmentId)) : null
    const parts = [inv]
    used.add(String(inv.id))
    if (vkey) {
      for (const other of invoices || []) {
        if (used.has(String(other.id))) continue
        if (!other.appointmentId) continue
        if (visitOfAppt.get(String(other.appointmentId)) !== vkey) continue
        parts.push(other)
        used.add(String(other.id))
      }
    }
    out.push(mergeBillParts(parts))
  }
  return out
}

function walletSplit(bill) {
  const parts = bill?._parts?.length ? bill._parts : (bill ? [bill] : [])
  return parts.reduce((sum, part) => {
    const settlement = part?.settlement || {}
    return {
      actual: sum.actual + Number(settlement.realWallet || 0),
      bonus: sum.bonus + Number(settlement.bonus || 0),
    }
  }, { actual: 0, bonus: 0 })
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Build receipt HTML, then print via a hidden iframe (no new tab). */
function salonPlace(salon = {}) {
  return [salon.address, salon.city].filter(Boolean).join(', ')
}

function invoiceWhen(bill) {
  const raw = bill?.paidAt || bill?.createdAt
  const date = raw ? new Date(raw) : new Date()
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}

function printBillReceipt(bill, salon = {}) {
  if (!bill) return false
  const salonName = salon.name || 'Salon'
  const lines = bill.lines || []
  const rows = lines.map(line => {
    const qty = Number(line.qty || 1)
    const amount = listedFromSavedLine(line)
    return `<tr>
      <td>
        <strong>${escapeHtml(line.name)}</strong>
        ${line.staffName ? `<div class="muted">${escapeHtml(line.staffName)}</div>` : ''}
      </td>
      <td class="num">${qty}</td>
      <td class="num">${escapeHtml(inrExact.format(amount))}</td>
    </tr>`
  }).join('')
  const status = bill.status || 'saved'
  const method = bill.payMethod || ''
  const split = walletSplit(bill)
  const hideGst = pricesIncludeGst(lines)
  const when = invoiceWhen(bill)
  const place = salonPlace(salon)
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${escapeHtml(salonName)} · ${escapeHtml(bill.number || 'Bill')}</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: Georgia, "Times New Roman", serif; margin: 0; padding: 28px; color: #111; background: #fff; }
  .wrap { max-width: 720px; margin: 0 auto; }
  .brand { display: flex; align-items: center; gap: 16px; padding-bottom: 18px; border-bottom: 2px solid #111; }
  .logo { width: 64px; height: 64px; object-fit: cover; border-radius: 12px; border: 1px solid #ddd; }
  .salon { font-size: 28px; line-height: 1.15; margin: 0; letter-spacing: -0.02em; }
  .place { margin: 6px 0 0; font-family: ui-sans-serif, system-ui, sans-serif; font-size: 13px; color: #444; line-height: 1.45; }
  .top { display: flex; justify-content: space-between; gap: 24px; margin: 22px 0 18px; font-family: ui-sans-serif, system-ui, sans-serif; }
  .kicker { font-size: 11px; letter-spacing: 0.14em; text-transform: uppercase; color: #666; margin: 0 0 4px; }
  .inv { font-size: 20px; font-weight: 700; margin: 0; }
  .meta { font-size: 13px; color: #444; margin: 4px 0 0; line-height: 1.45; }
  table { width: 100%; border-collapse: collapse; font-family: ui-sans-serif, system-ui, sans-serif; font-size: 13px; }
  th { text-align: left; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #666; padding: 0 0 8px; border-bottom: 1px solid #ddd; }
  td { padding: 10px 0; vertical-align: top; border-bottom: 1px solid #eee; }
  .num { text-align: right; white-space: nowrap; width: 90px; }
  .muted { color: #666; font-size: 12px; margin-top: 2px; }
  .totals { width: 280px; margin: 16px 0 0 auto; }
  .totals td { border: 0; padding: 5px 0; }
  .total td { font-size: 16px; font-weight: 700; padding-top: 10px; border-top: 2px solid #111; }
  .pay { margin-top: 22px; font-family: ui-sans-serif, system-ui, sans-serif; font-size: 13px; color: #333; }
  .foot { margin-top: 28px; padding-top: 14px; border-top: 1px solid #ddd; text-align: center; font-size: 14px; }
  @media print { body { padding: 0; } }
</style></head><body>
<div class="wrap">
  <div class="brand">
    ${salon.logoUrl ? `<img class="logo" src="${escapeHtml(salon.logoUrl)}" alt="">` : ''}
    <div>
      <h1 class="salon">${escapeHtml(salonName)}</h1>
      <p class="place">
        ${place ? `${escapeHtml(place)}<br>` : ''}
        ${salon.phone ? `Phone ${escapeHtml(salon.phone)}` : ''}
      </p>
    </div>
  </div>
  <div class="top">
    <div>
      <p class="kicker">Bill to</p>
      <p class="inv">${escapeHtml(bill.customerName || 'Guest')}</p>
      <p class="meta">
        ${bill.customerPhone ? `${escapeHtml(bill.customerPhone)}<br>` : ''}
        ${bill.customerEmail ? `${escapeHtml(bill.customerEmail)}` : ''}
      </p>
    </div>
    <div style="text-align:right">
      <p class="kicker">Invoice</p>
      <p class="inv">${escapeHtml(bill.number || 'Draft')}</p>
      <p class="meta">${escapeHtml(when)}<br>${escapeHtml(status)}${method ? ` · ${escapeHtml(method)}` : ''}</p>
    </div>
  </div>
  <table>
    <thead><tr><th>Service</th><th class="num">Qty</th><th class="num">Amount</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="3">No items</td></tr>'}</tbody>
  </table>
  <table class="totals">
    <tr><td>Subtotal</td><td class="num">${escapeHtml(inrExact.format(Number(bill.subtotal || 0)))}</td></tr>
    ${Number(bill.discount || 0) > 0 ? `<tr><td>${escapeHtml(discountLabel(shownDiscountPercent(bill, bill.subtotal, bill.discount)))}</td><td class="num">−${escapeHtml(inrExact.format(Number(bill.discount)))}</td></tr>` : ''}
    ${hideGst ? '' : `<tr><td>CGST</td><td class="num">${escapeHtml(inrExact.format(money((Number(bill.gst || 0) / 2))))}</td></tr>
    <tr><td>SGST</td><td class="num">${escapeHtml(inrExact.format(money((Number(bill.gst || 0) - money(Number(bill.gst || 0) / 2)))))}</td></tr>`}
    <tr class="total"><td>Total</td><td class="num">${escapeHtml(inrExact.format(Number(bill.total || 0)))}</td></tr>
    ${split.bonus > 0 ? `<tr><td>Wallet bonus</td><td class="num">−${escapeHtml(inr.format(split.bonus))}</td></tr>` : ''}
    ${split.actual > 0 ? `<tr><td>Wallet actual amount</td><td class="num">−${escapeHtml(inr.format(split.actual))}</td></tr>` : ''}
  </table>
  <p class="pay">Payment status: ${escapeHtml(status)}${method ? ` · ${escapeHtml(method)}` : ''}</p>
  <p class="foot">Thank you for visiting ${escapeHtml(salonName)}</p>
</div>
</body></html>`

  let frame = document.getElementById('keeng-bill-print')
  if (!frame) {
    frame = document.createElement('iframe')
    frame.id = 'keeng-bill-print'
    frame.title = 'Print bill'
    frame.setAttribute('aria-hidden', 'true')
    Object.assign(frame.style, {
      position: 'fixed',
      right: '0',
      bottom: '0',
      width: '0',
      height: '0',
      border: '0',
      opacity: '0',
      pointerEvents: 'none',
    })
    document.body.appendChild(frame)
  }

  const doc = frame.contentDocument || frame.contentWindow?.document
  const win = frame.contentWindow
  if (!doc || !win) return false

  doc.open()
  doc.write(html)
  doc.close()

  const trigger = () => {
    try {
      win.focus()
      win.print()
    } catch { /* ignore */ }
  }
  // Wait a tick so the iframe finishes painting before the print dialog.
  if (typeof win.requestAnimationFrame === 'function') {
    win.requestAnimationFrame(() => setTimeout(trigger, 50))
  } else {
    setTimeout(trigger, 100)
  }
  return true
}

function priceBeforeGst(row) {
  const price = Number(row?.price) || 0
  const rate = Number(row?.gstRate) || 0
  if (!row?.gstIncluded || !rate) return price
  const tax = money((price * rate) / (100 + rate))
  return money(price - tax)
}

function grossFromNet(net, rate) {
  const amount = money(net)
  const taxRate = Number(rate) || 0
  if (!taxRate) return amount
  return money(amount + money(amount * taxRate / 100))
}

function linePayable(item) {
  const qty = Number(item.qty) || 1
  const rate = Number(item.gstRate) || 0
  const included = Boolean(item.gstIncluded)
  if (included && item.listed != null) return money((Number(item.listed) || 0) * qty)
  const net = money((Number(item.price) || 0) * qty)
  return rate ? grossFromNet(net, rate) : net
}

function listedFromSavedLine(line) {
  const qty = Math.max(1, Number(line.qty || 1))
  const rate = Number(line.gstRate || 0)
  if (line.unitPrice == null) return money(line.lineTotal || 0)
  const net = money((Number(line.unitPrice) || 0) * qty)
  return rate ? grossFromNet(net, rate) : money(line.lineTotal ?? net)
}

function pricesIncludeGst(lines) {
  const taxed = (lines || []).filter(line => Number(line.gstRate || 0) > 0)
  if (!taxed.length) return true
  return taxed.every(line => line.gstIncluded !== false)
}

function shownDiscountPercent(bill, subtotal, discount) {
  const stored = bill?.discountPercent
  if (stored != null && stored !== '') return Number(stored) || 0
  const base = Number(subtotal) || 0
  const off = Number(discount) || 0
  if (base <= 0 || off <= 0) return 0
  const percent = money(off / base * 100)
  return money(base * percent / 100) === money(off) ? percent : 0
}

function discountLabel(percent) {
  const value = Number(percent) || 0
  if (value <= 0) return 'Discount'
  const text = Number.isInteger(value) ? String(value) : String(money(value))
  return `Discount ${text}%`
}

function previewBillTotals(lines, discountPercent, discountAmount) {
  return cartTotals(
    (lines || []).map(line => ({
      price: Number(line.amount) || 0,
      listed: Number(line.amount) || 0,
      gstRate: Number(line.gstRate) || 0,
      gstIncluded: true,
      qty: 1,
    })),
    discountPercent,
    discountAmount,
  )
}

function cartTotals(cart, discountPercent, discountAmount) {
  const pays = cart.map(linePayable)
  const subtotal = money(pays.reduce((sum, pay) => sum + pay, 0))
  const discount = discountAmount != null && discountAmount !== ''
    ? money(Math.min(subtotal, Math.max(0, Number(discountAmount) || 0)))
    : money(subtotal * Number(discountPercent || 0) / 100)
  const remaining = money(subtotal - discount)
  let gst = 0
  let allocated = 0
  pays.forEach((pay, index) => {
    const share = index === pays.length - 1
      ? money(remaining - allocated)
      : (subtotal === 0 ? 0 : money(pay / subtotal * remaining))
    if (index !== pays.length - 1) allocated = money(allocated + share)
    const rate = Number(cart[index]?.gstRate) || 0
    const tax = rate ? money(share * rate / (100 + rate)) : 0
    gst = money(gst + tax)
  })
  return { subtotal, discount, gst, total: remaining }
}

export default function BillingPage() {
  const role = useAuth(s => s.user?.role)
  const canDiscount = ['super_admin', 'admin', 'manager', 'employee'].includes(role)
  const desk = useDeskSalon()
  const deskTo = useDeskPath()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const billId = params.get('billId') || ''
  const appointmentId = params.get('appointmentId') || ''
  const openedAppointment = useRef('')
  const openedBillId = useRef('')

  const [tab, setTab] = useState(billId ? 'editor' : 'bills')
  const [services, setServices] = useState([])
  const [categories, setCategories] = useState([])
  const [products, setProducts] = useState([])
  const [customers, setCustomers] = useState([])
  const [invoices, setInvoices] = useState(null)
  const [cart, setCart] = useState([])
  const [form, setForm] = useState(empty)
  const assignedStaffId = form.staffUserId && form.staffUserId !== UNKNOWN_STAFF ? form.staffUserId : ''
  const [staff, setStaff] = useState([])
  const [visits, setVisits] = useState([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [query, setQuery] = useState('')
  const [viewing, setViewing] = useState(null)
  const [omittedServices, setOmittedServices] = useState([])
  const [filter, setFilter] = useState('unpaid')
  const [savedConfirm, setSavedConfirm] = useState(null)
  const [payConfirm, setPayConfirm] = useState(null)
  const [sendingWhatsApp, setSendingWhatsApp] = useState(false)
  const [whatsappNote, setWhatsappNote] = useState('')
  const [resendConfirm, setResendConfirm] = useState(null)
  useOverlayLock(Boolean(savedConfirm) || Boolean(payConfirm) || Boolean(resendConfirm))
  const [heldPackages, setHeldPackages] = useState([])
  const [showProducts, setShowProducts] = useState(false)

  const load = useCallback(() => {
    if (!desk.salonId) return
    const q = `salonId=${desk.salonId}`
    Promise.all([
      get(`/services?${q}`).catch(() => []),
      get(`/service-categories?${q}`).catch(() => []),
      get(`/products?${q}`).catch(() => []),
      get(`/customers?${q}`).catch(() => []),
      get(`/invoices?${q}`).catch(err => { setError(err.message); return [] }),
      get(`/staff?${q}`).catch(() => []),
      get(`/appointments?${q}`).catch(() => []),
      get(`/customer-packages?${q}`).catch(() => []),
    ]).then(([svc, cats, prod, cust, bills, people, bookings, packs]) => {
      setServices((svc || []).filter(row => row.isActive))
      setCategories(cats || [])
      setProducts((prod || []).filter(row => row.isActive))
      setCustomers(cust || [])
      setInvoices(bills || [])
      setStaff(people || [])
      setVisits(bookings || [])
      setHeldPackages(packs || [])
      if (Array.isArray(bills)) setError('')
    })
  }, [desk.salonId])

  useEffect(load, [load])

  useEffect(() => {
    if (viewing || !form.customerId) return
    setCart(list => {
      let changed = false
      const next = list.map(item => {
        if (item.kind !== 'service' && item.kind !== 'home') return item
        const pinned = item.appointmentId
          ? visits.find(row => String(row.id) === String(item.appointmentId))
          : null
        if (item.appointmentId && pinned?.place !== 'home') return item
        const visit = pinned?.place === 'home' ? pinned : homeVisitFor(form.customerId, item.refId, assignedStaffId)
        if (!visit || billedAppointmentIds.has(String(visit.id))) return item
        const priced = Boolean(visit.homeChargeSet)
        const price = priced ? (Number(visit.homeCharge) || 0) : (item.appointmentId === visit.id && item.price !== '' ? item.price : '')
        if (
          item.kind === 'home'
          && item.appointmentId === visit.id
          && item.needsAmount === !priced
          && item.price === price
          && item.gstRate === 0
        ) return item
        changed = true
        return {
          ...item,
          kind: 'home',
          price,
          gstRate: 0,
          needsAmount: !priced,
          appointmentId: visit.id,
          when: visit.startsAt,
        }
      })
      return changed ? next : list
    })
  }, [visits, invoices, form.customerId, assignedStaffId, viewing])

  useEffect(() => {
    if (!billId) {
      openedBillId.current = ''
      return
    }
    if (!invoices) return
    const found = invoices.find(row => String(row.id) === String(billId))
    if (!found) {
      setError('Bill not found')
      return
    }
    const sameBill = openedBillId.current === String(found.id)
    openedBillId.current = String(found.id)
    setViewing(found)
    setOmittedServices([])
    setTab('editor')
    if (sameBill) return
    setCart([])
    const percent = shownDiscountPercent(found, found.subtotal, found.discount)
    setForm({
      ...empty,
      customerId: found.customerId || '',
      customerName: found.customerName || '',
      payMethod: found.payMethod || 'upi',
      payNow: found.status !== 'paid',
      discountKind: percent > 0 ? 'percent' : (Number(found.discount) > 0 ? 'amount' : 'percent'),
      discountValue: percent > 0 ? String(percent) : (Number(found.discount) > 0 ? String(found.discount) : ''),
      discount: percent,
      showDiscount: Number(found.discount) > 0,
    })
  }, [billId, invoices])

  useEffect(() => {
    if (!appointmentId) {
      openedAppointment.current = ''
      return
    }
    if (billId || !visits.length || invoices === null) return
    if (openedAppointment.current === appointmentId) return
    const visit = visits.find(row => String(row.id) === String(appointmentId))
    if (!visit) return
    const key = visitKey(visit.notes)
    const parts = key
      ? visits.filter(row => visitKey(row.notes) === key && String(row.customerId) === String(visit.customerId))
      : [visit]
    const ids = new Set(parts.map(row => String(row.id)))
    const existing = (invoices || []).find(row => ids.has(String(row.appointmentId)))
    openedAppointment.current = appointmentId
    if (existing) {
      navigate(`${deskTo('/billing')}?billId=${existing.id}`, { replace: true })
      return
    }
    const whenOf = row => new Date(row.startsAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    setViewing(null)
    setOmittedServices([])
    setTab('editor')
    setCart(parts.map(row => {
      const service = services.find(item => String(item.id) === String(row.serviceId))
      const name = row.serviceName || service?.name || 'Service'
      if (row.place === 'home') {
        const priced = Boolean(row.homeChargeSet)
        return {
          kind: 'home',
          refId: row.serviceId,
          name: `${name} · ${whenOf(row)}`,
          price: priced ? (Number(row.homeCharge) || 0) : '',
          gstRate: 0,
          qty: 1,
          needsAmount: !priced,
          appointmentId: row.id,
          when: row.startsAt,
        }
      }
      return {
        kind: 'service',
        refId: row.serviceId,
        name,
        price: service?.gstIncluded ? priceBeforeGst(service) : (service?.price ?? row.price ?? 0),
        listed: service?.price ?? row.price ?? 0,
        gstRate: service?.gstRate ?? 0,
        gstIncluded: Boolean(service?.gstIncluded),
        qty: 1,
        appointmentId: row.id,
      }
    }))
    setForm({
      ...empty,
      customerId: visit.customerId || '',
      customerName: visit.customerName || '',
      staffUserId: visit.staffUserId || '',
      payNow: true,
    })
    setError('')
    setNotice('')
  }, [appointmentId, billId, visits, invoices, services, deskTo, navigate])

  useEffect(() => {
    if (!viewing) return
    const visit = viewing.appointmentId
      ? visits.find(row => String(row.id) === String(viewing.appointmentId))
      : null
    const lineStaff = (viewing.lines || []).find(line => line.staffName)?.staffName
    const byName = lineStaff
      ? staff.find(person => person.fullName === lineStaff)
      : null
    const assigned = visit?.staffUserId || byName?.userId || ''
    if (!assigned) return
    setForm(f => (f.staffUserId ? f : { ...f, staffUserId: assigned }))
  }, [viewing, visits, staff])

  const billedAppointmentIds = useMemo(() => {
    const ids = new Set()
    for (const invoice of invoices || []) {
      if (invoice.appointmentId) ids.add(String(invoice.appointmentId))
      for (const part of invoice._parts || []) {
        if (part.appointmentId) ids.add(String(part.appointmentId))
      }
    }
    return ids
  }, [invoices])

  const homeVisitFor = (customerId, serviceId, staffUserId) => {
    if (!customerId || !serviceId) return null
    const matches = visits.filter(item => (
      String(item.customerId) === String(customerId)
      && String(item.serviceId) === String(serviceId)
      && item.place === 'home'
      && !['cancelled', 'no_show', 'billed'].includes(item.status)
      && !billedAppointmentIds.has(String(item.id))
    ))
    if (!matches.length) return null
    const pool = staffUserId
      ? matches.filter(item => String(item.staffUserId) === String(staffUserId))
      : matches
    const list = pool.length ? pool : matches
    return [...list].sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt))[0]
  }

  const add = (kind, row, visit) => {
    const home = kind === 'service'
      ? (visit?.place === 'home' && !billedAppointmentIds.has(String(visit.id)) && !['cancelled', 'no_show', 'billed'].includes(visit.status)
        ? visit
        : homeVisitFor(form.customerId, row.id, assignedStaffId))
      : null
    const priced = Boolean(home?.homeChargeSet)
    const when = home?.startsAt
      ? new Date(home.startsAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
      : ''
    const item = home
      ? {
          kind: 'home',
          refId: row.id,
          name: when ? `${row.name} · ${when}` : row.name,
          price: priced ? (Number(home.homeCharge) || 0) : '',
          gstRate: 0,
          qty: 1,
          needsAmount: !priced,
          appointmentId: home.id,
          when: home.startsAt,
        }
      : { kind, refId: row.id, name: row.name, price: row.gstIncluded ? priceBeforeGst(row) : row.price, listed: row.price, gstRate: row.gstRate, gstIncluded: Boolean(row.gstIncluded), qty: 1 }
    setCart(list => {
      const found = list.find(entry => entry.kind === item.kind && String(entry.refId) === String(row.id))
      if (found) return list
      return [...list, item]
    })
  }

  const toggleService = id => {
    const row = services.find(item => String(item.id) === String(id))
    if (!row) return
    const inCart = cart.some(item => (item.kind === 'service' || item.kind === 'home') && String(item.refId) === String(id))
    if (inCart) {
      setCart(list => list.filter(item => !((item.kind === 'service' || item.kind === 'home') && String(item.refId) === String(id))))
      return
    }
    const onBill = (viewing?.lines || []).some(line => line.kind === 'service' && line.name === row.name)
    if (onBill) {
      setOmittedServices(list => (
        list.includes(row.name)
          ? list.filter(name => name !== row.name)
          : [...list, row.name]
      ))
      return
    }
    add('service', row)
  }

  const chargeMissing = cart.some(item => item.needsAmount && item.price === '')
  const discountAmountInput = form.discountKind === 'amount' ? form.discountValue : null
  const discountPercentInput = form.discountKind === 'percent' ? (form.discountValue || form.discount) : 0
  const { subtotal, discount, gst, total } = cartTotals(cart, discountPercentInput, discountAmountInput)
  const picked = customers.find(row => String(row.id) === String(form.customerId || viewing?.customerId || ''))
  const customerLabel = viewing?.customerName || picked?.fullName || form.customerName.trim() || 'Guest'
  const customerId = form.customerId || viewing?.customerId || ''
  const billServiceIds = useMemo(() => {
    const ids = new Set()
    for (const line of (viewing?.lines || cart)) {
      const id = line.serviceId || line.refId || services.find(item => item.name === line.name)?.id
      if (id && (line.kind === 'service' || !line.kind)) ids.add(String(id))
    }
    return ids
  }, [viewing, cart, services])
  const heldPacks = useMemo(() => activePacks(heldPackages, customerId), [heldPackages, customerId])
  const customerPacks = useMemo(() => (
    heldPacks.filter(row => (row.serviceIds || []).some(id => billServiceIds.has(String(id))))
  ), [heldPacks, billServiceIds])
  const realWallet = picked && picked.realWallet != null ? Number(picked.realWallet) : Number(picked?.walletBalance || 0)
  const bonusWallet = Number(picked?.bonusWallet || 0)
  const walletBalance = realWallet
  const loyaltyPoints = Number(picked?.loyaltyPoints || 0)
  const memberPercent = Number(picked?.membershipDiscountPercent || 0)
  const sessionsLeft = customerPacks.reduce(
    (sum, pack) => sum + Math.max(0, Number(pack.sessionsTotal || 0) - Number(pack.sessionsUsed || 0)),
    0,
  )

  const savedLines = (viewing?.lines || []).filter(line => (
    line.kind !== 'service' || !omittedServices.includes(line.name)
  ))
  const omittedGst = (viewing?.lines || [])
    .filter(line => line.kind === 'service' && omittedServices.includes(line.name))
    .reduce((sum, line) => sum + (Number(line.lineTotal) || 0) * (Number(line.gstRate) || 0) / (100 + (Number(line.gstRate) || 0)), 0)
  const omittedAmount = (viewing?.lines || [])
    .filter(line => line.kind === 'service' && omittedServices.includes(line.name))
    .reduce((sum, line) => sum + (Number(line.lineTotal) || 0), 0)

  const billLines = viewing
    ? [
        ...savedLines.map((line, i) => ({
          id: `saved-${i}-${line.name}`,
          name: line.name,
          kind: line.kind,
          qty: line.qty,
          amount: listedFromSavedLine(line),
          gstRate: line.gstRate,
          gstIncluded: line.gstIncluded,
        })),
        ...cart.map((item, i) => ({
          id: `cart-${item.kind}-${item.refId}-${i}`,
          name: item.name,
          kind: item.kind,
          qty: item.qty,
          amount: item.price === '' ? 0 : linePayable(item),
          pending: item.price === '',
          gstRate: item.gstRate,
          gstIncluded: item.gstIncluded,
          listed: item.listed,
          onRemove: () => setCart(list => list.filter(row => !(row.kind === item.kind && row.refId === item.refId))),
        })),
      ]
    : cart.map((item, i) => ({
        id: `${item.kind}-${item.refId}-${i}`,
        name: item.name,
        kind: item.kind,
        qty: item.qty,
        amount: item.price === '' ? 0 : linePayable(item),
        pending: item.price === '',
        gstRate: item.gstRate,
        gstIncluded: item.gstIncluded,
        listed: item.listed,
        onRemove: () => setCart(list => list.filter(row => !(row.kind === item.kind && row.refId === item.refId))),
      }))

  const typingDiscount = Boolean(
    viewing && viewing.status !== 'paid' && !cart.length && String(form.discountValue || '') !== '',
  )
  const typedTotals = typingDiscount
    ? previewBillTotals(billLines, discountPercentInput, discountAmountInput)
    : null
  const displayGst = typedTotals
    ? typedTotals.gst
    : viewing && !cart.length
      ? Math.max(0, Number(viewing.gst || 0) - omittedGst)
      : (viewing ? Math.max(0, Number(viewing.gst || 0) - omittedGst) + gst : gst)
  const displayTotal = typedTotals
    ? typedTotals.total
    : viewing && !cart.length
      ? Math.max(0, Number(viewing.total || 0) - omittedAmount)
      : (viewing ? Math.max(0, Number(viewing.total || 0) - omittedAmount) + total : total)
  const displaySubtotal = typedTotals
    ? typedTotals.subtotal
    : viewing && !cart.length
      ? Math.max(0, Number(viewing.subtotal || 0) - omittedAmount)
      : (viewing ? Math.max(0, Number(viewing.subtotal || 0) - omittedAmount) + subtotal : subtotal)
  const displayDiscount = typedTotals
    ? typedTotals.discount
    : viewing && !cart.length
      ? Number(viewing.discount || 0)
      : (viewing ? Number(viewing.discount || 0) + discount : discount)
  const displayDiscountPercent = viewing
    ? (typingDiscount
      ? (form.discountKind === 'percent' ? Number(form.discountValue || 0) : 0)
      : shownDiscountPercent(viewing, displaySubtotal, displayDiscount))
    : (form.discountKind === 'percent' ? Number(form.discountValue || form.discount || 0) : 0)
  const serviceUnits = useMemo(() => {
    const units = []
    for (const line of billLines.filter(row => !row.kind || row.kind === 'service')) {
      const qty = Math.max(1, Number(line.qty || 1))
      const gross = line.gstIncluded && line.listed != null
        ? Number(line.listed) || 0
        : line.gstRate == null
          ? Number(line.amount || 0)
          : Number(line.amount || 0) * (1 + Number(line.gstRate) / 100)
      const each = gross / qty
      for (let i = 0; i < qty; i += 1) units.push(each)
    }
    // Match backend: cover highest-value services first.
    return units.filter(v => v > 0).sort((a, b) => b - a)
  }, [billLines])
  const packageUse = Math.min(
    Math.max(0, Number(form.packageSessions || 0)),
    sessionsLeft,
    serviceUnits.length,
  )
  const packageOff = serviceUnits.slice(0, packageUse).reduce((sum, v) => sum + v, 0)
  const serviceGross = billLines.filter(line => line.kind === 'service').reduce((sum, line) => {
    const base = Number(line.amount || 0)
    if (line.gstIncluded && line.listed != null) return sum + (Number(line.listed) || 0) * Math.max(1, Number(line.qty || 1))
    return sum + (line.gstRate == null ? base : base * (1 + Number(line.gstRate) / 100))
  }, 0)
  const memberBase = Math.max(0, Math.min(serviceGross, displayTotal) - packageOff)
  const memberOff = Math.round(memberBase * memberPercent) / 100
  const afterMember = Math.max(0, displayTotal - packageOff - memberOff)
  const bonusUse = Math.min(bonusWallet, afterMember)
  const pointValue = 1
  const pointsAsked = Math.max(0, Number(form.redeemPoints || 0))
  const pointsUse = Math.min(pointsAsked, loyaltyPoints, Math.floor(Math.max(0, afterMember - bonusUse) / pointValue))
  const afterPoints = Math.max(0, afterMember - bonusUse - pointsUse * pointValue)
  const walletUse = Math.min(
    Math.max(0, Number(form.walletAmount || 0)),
    walletBalance,
    afterPoints,
  )
  const amountDue = Math.max(0, afterPoints - walletUse)

  const customerSuggestions = useMemo(() => {
    const text = query.trim().toLowerCase()
    if (text.length < 1) return null
    const digits = query.trim().replace(/\D/g, '')
    return customers.filter(row =>
      (row.fullName || '').toLowerCase().includes(text)
      || (digits.length >= 2 && (row.phone || '').includes(digits))
      || (row.email || '').toLowerCase().includes(text)
    ).slice(0, 8)
  }, [customers, query])

  const chooseCustomer = (row) => {
    const open = visits
      .filter(item => (
        item.customerId === row.id
        && !['cancelled', 'no_show', 'billed'].includes(item.status)
        && !billedAppointmentIds.has(String(item.id))
      ))
      .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt))
    const visit = open.find(item => item.place === 'home') || open[0]
    const service = visit && services.find(item => item.id === visit.serviceId)
    setForm(current => ({
      ...current,
      customerId: row.id,
      customerName: row.fullName || '',
      customerPhone: row.phone || '',
      customerEmail: row.email || '',
      staffUserId: visit?.staffUserId || current.staffUserId,
    }))
    if (service && !viewing) add('service', service, visit)
    setQuery('')
  }

  const openCreate = () => {
    setTab('editor')
    setViewing(null)
    setOmittedServices([])
    setCart([])
    setForm(empty)
    setError('')
    setNotice('')
    navigate(deskTo('/billing'), { replace: true })
  }

  const closeEditor = () => {
    setTab('bills')
    setViewing(null)
    setOmittedServices([])
    setCart([])
    setForm(empty)
    setError('')
    setNotice('')
    navigate(deskTo('/billing'), { replace: true })
  }

  const currentSalon = desk.salons.find(s => String(s.id) === String(desk.salonId)) || desk.salons[0] || {}

  const printBill = (bill) => {
    const ok = printBillReceipt(bill, currentSalon)
    if (!ok) setError('Could not open the print dialog. Try Print again.')
    return ok
  }

  const finishSaved = (bill, extra = {}) => {
    const shouldPrint = Boolean(extra.print)
    const { print: _print, ...rest } = extra
    setSavedConfirm({
      number: bill.number,
      customer: bill.customerName,
      total: bill.total,
      status: bill.status,
      bill,
      ...rest,
    })
    setTab('bills')
    setViewing(null)
    setOmittedServices([])
    setCart([])
    setForm(empty)
    setQuery('')
    navigate(deskTo('/billing'), { replace: true })
    load()
    if (shouldPrint) printBill(bill)
  }

  const openBill = (row) => {
    // Multi-service visit bills open as one combined view (same as appointments).
    if (row._parts?.length > 1) {
      setViewing(mergeBillParts(row._parts))
      setOmittedServices([])
      setTab('editor')
      setCart([])
      const merged = mergeBillParts(row._parts)
      const percent = shownDiscountPercent(merged, merged.subtotal, merged.discount)
      setForm({
        ...empty,
        customerId: row.customerId || '',
        customerName: row.customerName || '',
        payMethod: row.payMethod || 'upi',
        payNow: row.status !== 'paid',
        discountKind: percent > 0 ? 'percent' : (Number(merged.discount) > 0 ? 'amount' : 'percent'),
        discountValue: percent > 0 ? String(percent) : (Number(merged.discount) > 0 ? String(merged.discount) : ''),
        discount: percent,
        showDiscount: Number(merged.discount) > 0,
      })
      navigate(deskTo('/billing'), { replace: true })
      return
    }
    navigate(`${deskTo('/billing')}?billId=${row.id}`)
  }

  const checkout = async () => {
    if (viewing) {
      const needsPay = viewing.status !== 'paid'
        || (viewing._parts || []).some(part => part.status !== 'paid')
      // Paid bill, nothing new — just print.
      if (!cart.length && !needsPay) {
        finishSaved(viewing, { print: true })
        return
      }
      if (needsPay && !form.payMethod) {
        setError('Choose how this bill is paid')
        return
      }
      if (needsPay && packagePayload() > sessionsLeft) {
        setError(`Only ${sessionsLeft} prepaid visit${sessionsLeft === 1 ? '' : 's'} left`)
        return
      }
      if (needsPay && walletPayload() > walletBalance) {
        setError(`Wallet only has ${inr.format(walletBalance)}`)
        return
      }
      if (needsPay && amountDue > 0 && !['upi', 'cash', 'card'].includes(form.payMethod)) {
        setError('Choose UPI, cash, or card for the remaining amount')
        return
      }
      setSaving(true)
      setError('')
      try {
        let bill = viewing
        if (cart.length) {
          bill = await post(`/invoices/${viewing.id}/lines`, {
            staffUserId: assignedStaffId || null,
            lines: cart.map(item => ({ kind: item.kind, refId: item.refId, qty: item.qty })),
          })
        }
        if (needsPay) {
          const ids = viewing.ids || [viewing.id]
          let last = bill
          const walletAmount = walletPayload()
          const packageSessions = packagePayload()
          const method = amountDue <= 0
            ? (packageSessions > 0 ? 'package' : (walletAmount > 0 ? 'wallet' : form.payMethod))
            : form.payMethod
          for (const id of ids) {
            const target = (viewing._parts || [viewing]).find(p => String(p.id) === String(id)) || viewing
            if (target.status === 'paid') continue
            const body = { payMethod: method }
            // Apply membership only on the primary bill part.
            if (String(id) === String(viewing.id)) {
              if (walletAmount > 0) body.walletAmount = walletAmount
              if (bonusWallet > 0) body.bonusAmount = bonusUse
              if (pointsUse > 0) body.redeemPoints = pointsUse
              if (packageSessions > 0) body.packageSessions = packageSessions
            }
            last = await post(`/invoices/${id}/pay`, body)
          }
          const printed = {
            ...(last || bill),
            number: viewing.number || last?.number,
            customerName: viewing.customerName || last?.customerName,
            customerPhone: viewing.customerPhone || last?.customerPhone,
            lines: bill.lines || viewing.lines || last?.lines,
            subtotal: viewing.subtotal ?? bill.subtotal ?? last?.subtotal,
            discount: last?.discount ?? viewing.discount ?? bill.discount,
            gst: viewing.gst ?? bill.gst ?? last?.gst,
            total: last?.total ?? amountDue,
            status: 'paid',
            payMethod: method,
          }
          finishSaved(printed, { print: true, paid: true, added: Boolean(cart.length) })
        } else {
          finishSaved(bill, { added: true, print: true })
        }
      } catch (err) {
        setError(err.message)
      } finally {
        setSaving(false)
      }
      return
    }

    if (!cart.length) return
    if (cart.some(item => item.needsAmount && item.price === '')) {
      setError('Enter the home charge for this visit')
      return
    }
    const homeAppointmentId = cart.find(item => item.appointmentId)?.appointmentId
    const existingHomeBill = homeAppointmentId
      ? (invoices || []).find(row => String(row.appointmentId) === String(homeAppointmentId))
      : null
    if (existingHomeBill && cart.every(item => item.kind !== 'product')) {
      if (!form.payNow || existingHomeBill.status === 'paid') {
        openBill(existingHomeBill)
        return
      }
      setSaving(true)
      setError('')
      try {
        const paid = await post(`/invoices/${existingHomeBill.id}/pay`, {
          payMethod: amountDue <= 0 ? (walletPayload() > 0 ? 'wallet' : form.payMethod) : form.payMethod,
          ...(walletPayload() > 0 ? { walletAmount: walletPayload() } : {}),
          ...(bonusWallet > 0 ? { bonusAmount: bonusUse } : {}),
          ...(pointsUse > 0 ? { redeemPoints: pointsUse } : {}),
          ...(packagePayload() > 0 ? { packageSessions: packagePayload() } : {}),
        })
        finishSaved(paid, { print: true, paid: true })
      } catch (err) {
        setError(err.message)
      } finally {
        setSaving(false)
      }
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const split = Number(form.splitPercent)
      const body = {
        salonId: desk.salonId,
        discountPercent: form.discountKind === 'percent' ? Number(form.discountValue || form.discount || 0) : 0,
        ...(form.discountKind === 'amount' && Number(form.discountValue) > 0 ? { discountAmount: Number(form.discountValue) } : {}),
        payNow: form.payNow,
        lines: cart.map(item => {
          const line = { kind: item.kind === 'home' ? 'service' : item.kind, refId: item.refId, qty: item.qty }
          if (item.kind === 'service' && form.splitUserId && split > 0 && split < 100 && assignedStaffId) {
            line.shares = [
              { staffUserId: assignedStaffId, percent: 100 - split },
              { staffUserId: form.splitUserId, percent: split },
            ]
          }
          return line
        }),
      }
      if (form.payNow) {
        const walletAmount = walletPayload()
        const packageSessions = packagePayload()
        body.payMethod = amountDue <= 0
          ? (packageSessions > 0 ? 'package' : (walletAmount > 0 ? 'wallet' : form.payMethod))
          : form.payMethod
        const points = Number(form.redeemPoints || 0)
        if (points > 0) body.redeemPoints = pointsUse || points
        if (bonusWallet > 0) body.bonusAmount = bonusUse
        if (walletAmount > 0) body.walletAmount = walletAmount
        if (packageSessions > 0) body.packageSessions = packageSessions
      }
      if (assignedStaffId) body.staffUserId = assignedStaffId
      if (homeAppointmentId) body.appointmentId = homeAppointmentId
      for (const item of cart.filter(row => row.needsAmount && row.appointmentId)) {
        await patch(`/appointments/${item.appointmentId}`, { homeCharge: Number(item.price) })
      }
      const typedName = form.customerName.trim()
      const typedEmail = form.customerEmail.trim()
      if (typedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typedEmail)) {
        setError('Enter a valid email, or leave it blank')
        setSaving(false)
        return
      }
      const known = !form.customerId ? customers.find(row => row.phone && row.phone === form.customerPhone) : null
      if (form.customerId) body.customerId = form.customerId
      else if (known) body.customerId = known.id
      else {
        if (!typedName) { setError('Enter the customer name'); setSaving(false); return }
        if (!/^\d{10}$/.test(form.customerPhone)) { setError('Enter a 10-digit phone number'); setSaving(false); return }
        body.customerName = typedName
        body.customerPhone = form.customerPhone
      }
      if (typedEmail) body.customerEmail = typedEmail
      const saved = await post('/invoices', body)
      const reused = !form.customerId && saved.customerName && typedName && saved.customerName.toLowerCase() !== typedName.toLowerCase()
      if (reused) {
        setNotice(`${saved.customerName} is already a customer. This bill was added to that profile.`)
      } else setNotice('')
      finishSaved(saved, { reused, print: Boolean(form.payNow), paid: Boolean(form.payNow) })
    } catch (err) {
      if (err.code === 'already_billed' && homeAppointmentId) {
        const fresh = await get(`/invoices?salonId=${desk.salonId}`).catch(() => [])
        const found = (fresh || []).find(row => String(row.appointmentId) === String(homeAppointmentId))
        if (found) {
          openBill(found)
          return
        }
      }
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const payLabel = (method) => (
    method === 'upi' ? 'UPI'
      : method === 'card' ? 'card'
        : method === 'wallet' ? 'wallet'
          : method === 'package' ? 'package'
            : 'cash'
  )

  const payMethodOptions = [
    ['upi', 'UPI'],
    ['cash', 'Cash'],
    ['card', 'Card'],
  ]

  const walletPayload = () => {
    const amount = Math.min(
      Math.max(0, Number(form.walletAmount || 0)),
      walletBalance,
      Math.max(0, displayTotal - packageOff),
    )
    return amount > 0 ? amount : 0
  }

  const packagePayload = () => {
    const sessions = Math.min(
      Math.max(0, Number(form.packageSessions || 0)),
      sessionsLeft,
      serviceUnits.length,
    )
    return sessions > 0 ? sessions : 0
  }

  const askPay = (row, payMethod) => {
    const methodLabel = payLabel(payMethod)
    setPayConfirm({
      row,
      payMethod,
      title: `Collect ${methodLabel} payment?`,
      body: `Mark ${row.number || 'this bill'} for ${row.customerName || 'this guest'} as paid by ${methodLabel}?`,
      amount: row.total,
      ok: `Pay ${methodLabel}`,
    })
  }

  const changePayment = async (row, payMethod) => {
    setError('')
    try {
      const ids = row.ids || [row.id]
      for (const id of ids) {
        await patch(`/invoices/${id}/payment`, { payMethod })
      }
      setNotice(`${row.number || 'Bill'} is now recorded as ${payLabel(payMethod)}. The amount is unchanged.`)
      if (viewing && ids.some(id => String(id) === String(viewing.id))) {
        setViewing(current => current ? { ...current, payMethod, status: 'paid' } : current)
      }
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const collect = async (row, payMethod) => {
    setError('')
    const ids = row.ids || [row.id]
    try {
      let last = null
      let paidTotal = 0
      for (const id of ids) {
        const target = (row._parts || [row]).find(p => String(p.id) === String(id)) || row
        if (target.status === 'paid') continue
        last = await post(`/invoices/${id}/pay`, { payMethod })
        paidTotal += Number(target.total || last?.total || 0)
      }
      const amount = paidTotal || Number(row.total || last?.total || 0)
      const methodLabel = payLabel(payMethod)
      const printed = {
        ...(last || row),
        number: row.number || last?.number,
        customerName: row.customerName || last?.customerName,
        customerPhone: row.customerPhone || last?.customerPhone,
        lines: row.lines || last?.lines,
        subtotal: row.subtotal ?? last?.subtotal,
        discount: row.discount ?? last?.discount,
        gst: row.gst ?? last?.gst,
        total: amount,
        status: 'paid',
        payMethod,
      }
      setSavedConfirm({
        number: printed.number,
        customer: printed.customerName,
        total: amount,
        status: `paid · ${methodLabel}`,
        paid: true,
        bill: printed,
      })
      setViewing(null)
      setTab('bills')
      navigate(deskTo('/billing'), { replace: true })
      load()
      printBill(printed)
    } catch (err) {
      setError(err.message)
    }
  }

  const removeDiscount = async () => {
    setForm(current => ({
      ...current,
      discountKind: 'percent',
      discountValue: '',
      discount: 0,
      showDiscount: false,
    }))
    if (!viewing || viewing.status === 'paid') return
    try {
      const saved = await patch(`/invoices/${viewing.id}/discount`, { discountAmount: 0 })
      setViewing(saved)
      setInvoices(current => (current || []).map(row => String(row.id) === String(saved.id) ? saved : row))
    } catch (err) {
      setError(err.message)
    }
  }

  const whatsappSent = (bill) => ['sent', 'delivered', 'read'].includes(bill?.whatsappStatus)
  const whatsappFailed = (bill) => bill?.whatsappStatus === 'failed'
  const whatsappLabel = (bill) => {
    if (sendingWhatsApp) return 'Sending invoice…'
    if (whatsappFailed(bill)) return 'Retry WhatsApp invoice'
    if (whatsappSent(bill)) return 'Resend Invoice'
    return 'WhatsApp invoice'
  }
  const whatsappStatusText = (bill) => {
    if (sendingWhatsApp || bill?.whatsappStatus === 'sending') return 'Sending invoice…'
    if (bill?.whatsappStatus === 'read') return 'WhatsApp invoice read'
    if (bill?.whatsappStatus === 'delivered') return 'WhatsApp invoice delivered'
    if (bill?.whatsappStatus === 'sent') return 'WhatsApp invoice sent'
    if (bill?.whatsappStatus === 'failed') return bill.whatsappError || 'WhatsApp delivery failed'
    return ''
  }

  const sendWhatsAppInvoice = async (bill, { resend = false } = {}) => {
    if (!bill?.id && !(bill?.ids || []).length) {
      setError('Save and collect payment before sending the WhatsApp invoice')
      return
    }
    if (bill.status !== 'paid' && !(bill._parts || []).every(part => part.status === 'paid')) {
      setError('Record payment before sending the WhatsApp invoice')
      return
    }
    if (sendingWhatsApp) return
    if (whatsappSent(bill) && !resend) {
      setResendConfirm(bill)
      return
    }
    setError('')
    setNotice('')
    setWhatsappNote('Sending invoice…')
    setSendingWhatsApp(true)
    try {
      const ids = bill.ids || [bill.id]
      let last = null
      for (const id of ids) {
        last = await post(`/invoices/${id}/whatsapp`, { resend: Boolean(resend || whatsappSent(bill)) })
      }
      const status = last?.status
      if (status === 'sent' || status === 'delivered' || status === 'read') {
        setWhatsappNote(status === 'sent' ? 'WhatsApp invoice sent' : `WhatsApp invoice ${status}`)
        setNotice(`Invoice sent to ${last.phone || bill.customerPhone || 'the customer'} on WhatsApp.`)
      } else {
        setWhatsappNote(last?.error || 'WhatsApp delivery failed')
        setError(last?.error || 'WhatsApp delivery failed. The PDF is saved. You can retry.')
      }
      if (viewing && ids.some(id => String(id) === String(viewing.id))) {
        setViewing(current => current ? {
          ...current,
          whatsappStatus: last?.status,
          whatsappSentAt: last?.sentAt,
          whatsappError: last?.error,
          whatsappMessageId: last?.messageId,
        } : current)
      }
      load()
    } catch (err) {
      setWhatsappNote(err.message)
      setError(err.message)
    } finally {
      setSendingWhatsApp(false)
    }
  }

  const previewBill = () => ({
    ...(viewing || {}),
    number: viewing?.number,
    customerName: customerLabel,
    customerPhone: picked?.phone || form.customerPhone || viewing?.customerPhone || '',
    customerEmail: picked?.email || form.customerEmail || viewing?.customerEmail || '',
    lines: billLines.map(line => ({
      name: line.name,
      qty: line.qty,
      lineTotal: Number(line.amount) || 0,
      price: Number(line.amount) || 0,
      gstRate: line.gstRate,
      gstIncluded: line.gstIncluded,
    })),
    subtotal: displaySubtotal,
    discount: displayDiscount,
    discountPercent: displayDiscountPercent,
    gst: displayGst,
    total: displayTotal,
    status: viewing?.status || 'draft',
    payMethod: form.payMethod,
  })

  const filtered = useMemo(
    () => groupBillRows(
      (invoices || []).filter(row => filter === 'all' || row.status === filter),
      visits,
    ),
    [invoices, visits, filter],
  )

  const billCard = (opts) => {
    const {
      title,
      lines,
      tax,
      taxLabel = 'CGST + SGST',
      amount,
      due = amount,
      walletOff = 0,
      bonusOff = 0,
      pointsOff = 0,
      membershipOff = null,
      payMethods = null,
      walletPanel = null,
      footer,
      bill,
      subtotalAmount = 0,
      discountAmount = 0,
      discountPercent = 0,
      onRemoveDiscount = null,
      hideGst = false,
    } = opts
    const packageCut = Number(membershipOff?.package || 0)
    const walletCut = Number(membershipOff?.wallet || 0)
    const bonusCut = Number(bonusOff || 0)
    const pointsCut = Number(pointsOff || 0)
    const anyCut = packageCut > 0 || walletCut > 0 || bonusCut > 0 || walletOff > 0 || pointsCut > 0
    return (
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-[0.14em] text-fg-muted">{currentSalon.name || 'Salon'}</p>
            <p className="text-[15px] font-semibold text-fg mt-0.5">{title}</p>
            {bill?.number && <p className="text-[12px] text-fg-muted mt-0.5">{bill.number} · {bill.status}</p>}
          </div>
        </div>
        <div className="billing-ticket-lines">
          {lines.length === 0 ? (
            <p className="text-[13px] text-fg-muted py-4 text-center">Select a service to start this bill.</p>
          ) : lines.map((line, i) => (
            <div key={line.id || `${line.name}-${i}`} className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-fg truncate">
                  {line.name}{line.qty > 1 ? ` × ${line.qty}` : ''}
                </p>
                {line.onRemove && (
                  <button type="button" className="text-[11px] text-fg-muted" onClick={line.onRemove}>Remove</button>
                )}
              </div>
              <span className={`text-[13px] tabular-nums whitespace-nowrap ${line.pending ? 'text-fg-muted' : 'text-fg font-medium'}`}>
                {line.pending ? 'Enter amount' : inrExact.format(Number(line.amount) || 0)}
              </span>
            </div>
          ))}
        </div>
        <div className="space-y-1.5 pt-1" style={{ borderTop: '1px solid var(--border)' }}>
          <div className="billing-summary-row pt-2">
            <span className="text-fg-muted">Subtotal</span>
            <span className="tabular-nums text-fg">{inrExact.format(subtotalAmount)}</span>
          </div>
          <div className="billing-summary-row">
            <span className="text-fg-muted inline-flex items-center gap-2">
              {discountLabel(discountPercent)}
              {onRemoveDiscount && discountAmount > 0 && (
                <button
                  type="button"
                  className="inline-flex items-center justify-center h-6 px-2 rounded-md text-[11px] font-semibold"
                  style={{ color: 'var(--danger)', background: 'var(--danger-soft)', border: '1px solid var(--danger)' }}
                  onClick={onRemoveDiscount}
                >
                  Remove
                </button>
              )}
            </span>
            <span className="tabular-nums text-fg">{discountAmount > 0 ? `−${inrExact.format(discountAmount)}` : inrExact.format(0)}</span>
          </div>
          {!hideGst && (
            <>
              <div className="billing-summary-row">
                <span className="text-fg-muted">CGST</span>
                <span className="tabular-nums text-fg">{inrExact.format(money((Number(tax) || 0) / 2))}</span>
              </div>
              <div className="billing-summary-row">
                <span className="text-fg-muted">SGST</span>
                <span className="tabular-nums text-fg">{inrExact.format(money((Number(tax) || 0) - money((Number(tax) || 0) / 2)))}</span>
              </div>
            </>
          )}
          <div className="flex justify-between gap-3 items-baseline pt-1">
            <span className="text-[14px] font-semibold text-fg">Grand total</span>
            <span className="text-[22px] font-bold text-fg tracking-tight tabular-nums">{inrExact.format(amount)}</span>
          </div>
          {anyCut && (
            <>
              {packageCut > 0 && (
                <div className="billing-summary-row">
                  <span className="text-fg-muted">Prepaid visits used</span>
                  <span className="tabular-nums" style={{ color: 'var(--success)' }}>−{inr.format(packageCut)}</span>
                </div>
              )}
              {bonusCut > 0 && (
                <div className="billing-summary-row">
                  <span className="text-fg-muted">Wallet bonus</span>
                  <span className="tabular-nums" style={{ color: 'var(--success)' }}>−{inr.format(bonusCut)}</span>
                </div>
              )}
              {pointsCut > 0 && (
                <div className="billing-summary-row">
                  <span className="text-fg-muted">Loyalty points</span>
                  <span className="tabular-nums" style={{ color: 'var(--success)' }}>−{inr.format(pointsCut)}</span>
                </div>
              )}
              {walletCut > 0 && (
                <div className="billing-summary-row">
                  <span className="text-fg-muted">Wallet actual amount</span>
                  <span className="tabular-nums" style={{ color: 'var(--success)' }}>−{inr.format(walletCut)}</span>
                </div>
              )}
              {!membershipOff && walletOff > 0 && (
                <div className="billing-summary-row">
                  <span className="text-fg-muted">Membership used</span>
                  <span className="tabular-nums" style={{ color: 'var(--success)' }}>−{inr.format(walletOff)}</span>
                </div>
              )}
              <div className="flex justify-between gap-3 items-baseline">
                <span className="text-[14px] font-semibold text-fg">To collect</span>
                <span className="text-[18px] font-bold text-fg tracking-tight tabular-nums">{inr.format(due)}</span>
              </div>
            </>
          )}
        </div>
        {walletPanel}
        {payMethods && (
          <div>
            <p className="text-[12px] font-medium text-fg-2 mb-2">Payment method</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(payMethods.options || payMethodOptions).map(([value, label]) => (
                <button
                  type="button"
                  key={value}
                  onClick={() => payMethods.onSelect(value)}
                  className="px-2 py-2 rounded-xl text-sm font-medium"
                  style={payMethods.active === value
                    ? { background: 'var(--brand)', color: '#fff' }
                    : { background: 'var(--surface)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        {footer}
      </div>
    )
  }

  const stockProducts = products.filter(row => row.stock > 0)

  const editor = (
    <div className="billing-editor">
      <section className="billing-panel billing-catalog">
        <div>
          <p className="text-[13px] font-semibold text-fg">Staff / stylist</p>
          <div className="mt-2">
            <SearchSelect
              value={form.staffUserId}
              placeholder="Who did this service"
              onChange={staffUserId => setForm(f => ({ ...f, staffUserId }))}
              options={[
                { value: UNKNOWN_STAFF, label: "Don't know", pin: true },
                ...staff.map(person => ({ value: person.userId, label: person.fullName })),
              ]}
            />
          </div>
        </div>
        <div className="flex flex-col min-h-0 flex-1">
          <p className="text-[13px] font-semibold text-fg mb-2">Services</p>
          <ServicePicker
            fill
            services={services.map(service => {
              const visit = homeVisitFor(form.customerId || viewing?.customerId, service.id, assignedStaffId)
              if (!visit) return service
              if (!visit.homeChargeSet) return { ...service, priceLabel: 'Enter amount' }
              return { ...service, price: Number(visit.homeCharge) || 0, gstRate: 0 }
            })}
            categories={categories}
            selectedIds={[
              ...cart.filter(item => item.kind === 'service' || item.kind === 'home').map(item => item.refId),
              ...services
                .filter(svc => (
                  (viewing?.lines || []).some(line => (line.kind === 'service' || line.kind === 'home') && line.name === svc.name)
                  && !omittedServices.includes(svc.name)
                ))
                .map(svc => svc.id),
            ]}
            onChange={toggleService}
            emptyHint="No active services."
          />
        </div>
        {cart.filter(item => item.needsAmount).map(item => (
          <label key={item.appointmentId} className="block text-[12px] text-fg-muted">
            Home charge for {item.name}
            <input
              type="number"
              min="0"
              className="input-field text-sm mt-1"
              placeholder="Enter the amount for this visit"
              value={item.price}
              onChange={e => setCart(list => list.map(row => (
                row.appointmentId === item.appointmentId ? { ...row, price: e.target.value } : row
              )))}
            />
          </label>
        ))}
      </section>

      <section className="billing-panel billing-ticket">
        {!viewing && (
          <div className="space-y-2.5">
            <p className="text-[12px] font-medium text-fg-2">Customer</p>
            {picked || form.customerId ? (
              <div className="flex items-center justify-between gap-2 rounded-xl px-3 py-2.5" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
                <p className="text-[13px] text-fg min-w-0">
                  <span className="font-medium inline-flex items-center gap-1">
                    {picked?.fullName || form.customerName || 'Customer'}
                    <GuestPerkIcons customer={picked} packs={heldPacks} />
                  </span>
                  <span className="block text-[12px] text-fg-muted">
                    {picked?.phone || form.customerPhone || 'No phone'}
                    {(picked?.email || form.customerEmail) ? ` · ${picked?.email || form.customerEmail}` : ''}
                    {loyaltyPoints > 0 ? ` · ${loyaltyPoints} points` : ''}
                  </span>
                  <GuestPerks className="mt-1.5" customer={picked} packs={heldPacks} />
                </p>
                <button
                  type="button"
                  className="text-[12px] font-medium flex-shrink-0"
                  style={{ color: 'var(--danger)' }}
                  onClick={() => {
                    setForm(f => ({ ...f, customerId: '', customerName: '', customerPhone: '', customerEmail: '' }))
                    setQuery('')
                  }}
                >
                  Change
                </button>
              </div>
            ) : (
              <>
                <div className="relative">
                  <div className="relative">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-muted pointer-events-none" />
                    <input
                      className="input-field text-sm w-full pl-9"
                      placeholder="Search by name, phone, or email"
                      value={query}
                      onChange={e => setQuery(e.target.value)}
                      autoComplete="off"
                    />
                  </div>
                  {customerSuggestions && customerSuggestions.length > 0 && (
                    <div
                      className="absolute z-20 left-0 right-0 mt-1.5 rounded-xl overflow-hidden max-h-52 overflow-y-auto shadow-lg"
                      style={{ background: 'var(--card-bg)', border: '1px solid var(--border)' }}
                    >
                      {customerSuggestions.map(row => (
                        <button
                          type="button"
                          key={row.id}
                          onClick={() => chooseCustomer(row)}
                          className="w-full text-left px-3 py-2.5 text-sm transition-colors"
                          style={{ borderBottom: '1px solid var(--border)' }}
                        >
                          <span className="text-fg font-medium inline-flex items-center gap-1">
                            {row.fullName}
                            <GuestPerkIcons customer={row} packs={activePacks(heldPackages, row.id)} />
                          </span>
                          <span className="block text-[12px] text-fg-muted">
                            {row.phone || 'No phone'}{row.email ? ` · ${row.email}` : ''}
                          </span>
                          <GuestPerks className="mt-1" customer={row} packs={activePacks(heldPackages, row.id)} />
                        </button>
                      ))}
                    </div>
                  )}
                  {customerSuggestions && customerSuggestions.length === 0 && (
                    <p className="text-[12px] text-fg-muted mt-1.5">No match found. Enter a new customer below.</p>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    className="input-field text-sm"
                    placeholder="Customer name"
                    value={form.customerName}
                    onChange={e => setForm(f => ({ ...f, customerName: e.target.value }))}
                  />
                  <input
                    className="input-field text-sm"
                    inputMode="numeric"
                    placeholder="10-digit phone"
                    value={form.customerPhone}
                    onChange={e => setForm(f => ({ ...f, customerPhone: e.target.value.replace(/\D/g, '').slice(0, 10) }))}
                  />
                  <input
                    className="input-field text-sm sm:col-span-2"
                    type="email"
                    placeholder="Email (optional)"
                    value={form.customerEmail}
                    onChange={e => setForm(f => ({ ...f, customerEmail: e.target.value }))}
                    autoComplete="email"
                  />
                </div>
              </>
            )}
          </div>
        )}

        {viewing && (
          <div>
            <p className="text-[12px] font-medium text-fg-2">Customer</p>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <p className="text-[13px] font-medium text-fg inline-flex items-center gap-1">
                {viewing.customerName || 'Guest'}
                <GuestPerkIcons customer={picked} packs={heldPacks} />
              </p>
              <GuestPerks customer={picked} packs={heldPacks} />
            </div>
            {loyaltyPoints > 0 && (
              <p className="text-[12px] text-fg-muted mt-1">{loyaltyPoints} loyalty points</p>
            )}
            {(viewing.customerPhone || viewing.customerEmail) && (
              <p className="text-[12px] text-fg-muted">
                {[viewing.customerPhone, viewing.customerEmail].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
        )}

        {canDiscount && (!viewing || viewing.status !== 'paid') && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setForm(f => ({ ...f, showDiscount: !f.showDiscount }))}
              className="w-full px-3 py-2 rounded-xl text-sm font-medium text-left"
              style={form.showDiscount || Number(form.discountValue) > 0 || Number(viewing?.discount) > 0
                ? { background: 'var(--brand-soft)', color: 'var(--brand)', border: '1px solid var(--border-brand)' }
                : { background: 'var(--surface)', color: 'var(--text-primary)', border: '1px solid var(--border)' }}
            >
              Discount
              <span className="float-right text-[12px] opacity-80">{form.showDiscount ? 'Hide' : 'Add'}</span>
            </button>
            {form.showDiscount && (
              <div className="rounded-xl p-3 space-y-2" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
                <div className="grid grid-cols-2 gap-2">
                  {[['percent', '%'], ['amount', '₹']].map(([kind, label]) => (
                    <button
                      key={kind}
                      type="button"
                      className="px-3 py-2 rounded-lg text-sm font-medium"
                      style={form.discountKind === kind
                        ? { background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }
                        : { background: 'var(--surface)', border: '1px solid var(--border)' }}
                      onClick={() => setForm(f => ({ ...f, discountKind: kind }))}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min="0"
                  max={form.discountKind === 'percent' ? 100 : undefined}
                  className="input-field text-sm"
                  placeholder={form.discountKind === 'percent' ? 'Percent off' : 'Rupees off'}
                  value={form.discountValue}
                  onChange={e => setForm(f => ({ ...f, discountValue: e.target.value, discount: f.discountKind === 'percent' ? e.target.value : f.discount }))}
                />
                {viewing && viewing.status !== 'paid' && (
                  <button
                    type="button"
                    className="btn-primary w-full py-2 rounded-xl text-sm"
                    onClick={async () => {
                      try {
                        const body = form.discountKind === 'amount'
                          ? { discountAmount: Number(form.discountValue || 0) }
                          : { discountPercent: Number(form.discountValue || 0) }
                        const saved = await patch(`/invoices/${viewing.id}/discount`, body)
                        setViewing(saved)
                        setInvoices(current => (current || []).map(row => String(row.id) === String(saved.id) ? saved : row))
                        const percent = shownDiscountPercent(saved, saved.subtotal, saved.discount)
                        setForm(current => ({
                          ...current,
                          discountKind: percent > 0 ? 'percent' : 'amount',
                          discountValue: percent > 0 ? String(percent) : String(saved.discount || ''),
                          discount: percent,
                        }))
                      } catch (err) {
                        setError(err.message)
                      }
                    }}
                  >
                    Apply discount
                  </button>
                )}
                {(Number(form.discountValue) > 0 || Number(viewing?.discount) > 0 || displayDiscount > 0) && (
                  <button
                    type="button"
                    className="w-full py-2 rounded-xl text-sm font-semibold"
                    style={{ color: 'var(--danger)', background: 'var(--danger-soft)', border: '1px solid var(--danger)' }}
                    onClick={removeDiscount}
                  >
                    Remove discount
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {stockProducts.length > 0 && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setShowProducts(open => !open)}
              className="text-[12px] font-medium text-fg-2"
            >
              {showProducts ? 'Hide products' : 'Add a product'}
            </button>
            {showProducts && (
              <div className="rounded-xl overflow-hidden" style={{ border: '1px solid var(--border)' }}>
                {stockProducts.map(row => (
                  <button
                    type="button"
                    key={row.id}
                    onClick={() => add('product', row)}
                    className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left"
                    style={{ borderBottom: '1px solid var(--border)' }}
                  >
                    <span className="text-[13px] text-fg truncate">{row.name}</span>
                    <span className="text-[12px] tabular-nums text-fg-muted">{inr.format(row.price)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {viewing?.status === 'paid' && (
          <div className="space-y-2">
            <p className="text-[13px] font-semibold text-fg">Payment mode</p>
            <p className="text-[12px] text-fg-muted">Recorded as {payLabel(viewing.payMethod)}. Changing this does not change the amount.</p>
            {(walletSplit(viewing).actual > 0 || walletSplit(viewing).bonus > 0) && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="rounded-xl px-3 py-2" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
                  <p className="text-[11px] text-fg-muted">Wallet actual amount</p>
                  <p className="text-[14px] font-semibold text-fg tabular-nums">{inr.format(walletSplit(viewing).actual)}</p>
                </div>
                <div className="rounded-xl px-3 py-2" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
                  <p className="text-[11px] text-fg-muted">Wallet bonus</p>
                  <p className="text-[14px] font-semibold text-fg tabular-nums">{inr.format(walletSplit(viewing).bonus)}</p>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {payMethodOptions.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  disabled={viewing.payMethod === value}
                  onClick={() => changePayment(viewing, value)}
                  className="px-2 py-2 rounded-xl text-sm font-medium disabled:opacity-60"
                  style={viewing.payMethod === value
                    ? { background: 'var(--brand)', color: '#fff' }
                    : { background: 'var(--surface)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        {billCard({
          title: `Bill · ${customerLabel}`,
          bill: viewing || undefined,
          lines: billLines,
          tax: displayGst,
          taxLabel: !viewing && discount > 0 ? `GST (after ₹${discount} off)` : 'CGST + SGST',
          hideGst: pricesIncludeGst(billLines),
          subtotalAmount: displaySubtotal,
          discountAmount: displayDiscount,
          discountPercent: displayDiscountPercent,
          onRemoveDiscount: (!viewing || viewing.status !== 'paid') ? removeDiscount : null,
          amount: displayTotal,
          due: viewing?.status === 'paid'
            ? (viewing._parts?.length ? viewing._parts : [viewing]).reduce((sum, part) => sum + Number(part.settlement?.tender || 0), 0)
            : amountDue,
          walletOff: (viewing?.status === 'paid' ? walletSplit(viewing).actual : ((viewing || form.payNow) ? walletUse : 0)) + packageOff,
          bonusOff: viewing?.status === 'paid' ? walletSplit(viewing).bonus : ((viewing || form.payNow) ? bonusUse : 0),
          pointsOff: viewing?.status === 'paid'
            ? (viewing._parts?.length ? viewing._parts : [viewing]).reduce((sum, part) => sum + Number(part.settlement?.points || 0), 0)
            : ((viewing || form.payNow) ? pointsUse * pointValue : 0),
          membershipOff: {
            wallet: viewing?.status === 'paid' ? walletSplit(viewing).actual : ((viewing || form.payNow) ? walletUse : 0),
            package: packageOff,
          },
          walletPanel: (viewing ? viewing.status !== 'paid' : form.payNow) && (sessionsLeft > 0 || walletBalance > 0 || memberPercent > 0) ? (
            <div className="space-y-2">
              {sessionsLeft > 0 && (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setForm(f => {
                      const open = !f.showPackage
                      const maxUse = Math.min(sessionsLeft, serviceUnits.length)
                      return {
                        ...f,
                        showPackage: open,
                        packageSessions: open ? (f.packageSessions || String(maxUse)) : '',
                      }
                    })}
                    className="w-full px-3 py-2 rounded-xl text-sm font-medium text-left"
                    style={form.showPackage || packageUse > 0
                      ? { background: 'var(--brand-soft)', color: 'var(--brand)', border: '1px solid var(--border-brand)' }
                      : { background: 'var(--surface)', color: 'var(--text-primary)', border: '1px solid var(--border)' }}
                  >
                    Prepaid package · {sessionsLeft} visit{sessionsLeft === 1 ? '' : 's'} left
                    <span className="float-right text-[12px] opacity-80">{form.showPackage ? 'Hide' : 'Use'}</span>
                  </button>
                  {form.showPackage && (
                    <div className="rounded-xl p-3 space-y-2" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
                      <label className="block text-[12px] text-fg-muted">
                        Visits to use on this bill
                        <span className="block text-[11px] mt-0.5">Each visit covers one service at ₹0. This does not come out of the wallet.</span>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          max={Math.min(sessionsLeft, serviceUnits.length)}
                          className="input-field text-sm mt-1"
                          value={form.packageSessions}
                          onChange={e => setForm(f => ({ ...f, packageSessions: e.target.value }))}
                        />
                      </label>
                      <p className="text-[12px] text-fg-muted">
                        {packageUse > 0
                          ? `These ${packageUse} visit${packageUse === 1 ? '' : 's'} cover about ${inr.format(packageOff)}, highest-priced services first.`
                          : 'Each visit covers one service on this bill at ₹0.'}
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] font-medium"
                          onClick={() => setForm(f => ({
                            ...f,
                            packageSessions: String(Math.min(sessionsLeft, serviceUnits.length)),
                          }))}
                        >
                          Use {Math.min(sessionsLeft, serviceUnits.length)} visit{Math.min(sessionsLeft, serviceUnits.length) === 1 ? '' : 's'}
                        </button>
                        <button
                          type="button"
                          className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] font-medium"
                          onClick={() => setForm(f => ({ ...f, packageSessions: '', showPackage: false }))}
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {(walletBalance > 0 || bonusWallet > 0) && (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setForm(f => {
                      const open = !f.showWallet
                      const maxUse = Math.min(walletBalance, afterPoints)
                      return {
                        ...f,
                        showWallet: open,
                        walletAmount: open ? (f.walletAmount || String(maxUse)) : '',
                      }
                    })}
                    className="w-full px-3 py-2 rounded-xl text-sm font-medium text-left"
                    style={form.showWallet || walletUse > 0
                      ? { background: 'var(--brand-soft)', color: 'var(--brand)', border: '1px solid var(--border-brand)' }
                      : { background: 'var(--surface)', color: 'var(--text-primary)', border: '1px solid var(--border)' }}
                  >
                    Real wallet · available {inr.format(walletBalance)} · bonus {inr.format(bonusWallet)} is used first
                    <span className="float-right text-[12px] opacity-80">{form.showWallet ? 'Hide' : 'Use'}</span>
                  </button>
                  {form.showWallet && (
                    <div className="rounded-xl p-3 space-y-2" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
                      <label className="block text-[12px] text-fg-muted">
                        Amount to take from wallet
                        <input
                          type="number"
                          min="0"
                          step="1"
                          max={Math.min(walletBalance, afterPoints)}
                          className="input-field text-sm mt-1"
                          value={form.walletAmount}
                          onChange={e => setForm(f => ({ ...f, walletAmount: e.target.value }))}
                        />
                      </label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] font-medium"
                          onClick={() => setForm(f => ({
                            ...f,
                            walletAmount: String(Math.min(walletBalance, afterPoints)),
                          }))}
                        >
                          Use full {inr.format(Math.min(walletBalance, afterPoints))}
                        </button>
                        <button
                          type="button"
                          className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] font-medium"
                          onClick={() => setForm(f => ({ ...f, walletAmount: '', showWallet: false }))}
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {loyaltyPoints > 0 && (
                <label className="block text-[12px] text-fg-muted">
                  Loyalty points · {loyaltyPoints} available · 1 point = ₹1 · can pay the rest
                  <input
                    type="number"
                    min="0"
                    max={loyaltyPoints}
                    className="input-field text-sm mt-1"
                    value={form.redeemPoints}
                    onChange={e => setForm(f => ({ ...f, redeemPoints: e.target.value }))}
                  />
                </label>
              )}
            </div>
          ) : null,
          payMethods: (viewing ? viewing.status !== 'paid' : form.payNow)
            ? {
                active: form.payMethod || 'upi',
                options: payMethodOptions,
                onSelect: value => setForm(f => ({ ...f, payMethod: value })),
              }
            : null,
          footer: (
            <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                disabled={saving || (!viewing && !cart.length) || chargeMissing}
                onClick={checkout}
                className="btn-primary w-full py-2.5 rounded-xl text-[13px] font-semibold disabled:cursor-not-allowed"
              >
                {saving
                  ? 'Saving…'
                  : viewing
                    ? 'Save bill'
                    : chargeMissing
                      ? 'Enter the home charge'
                      : (form.payNow
                        ? (amountDue > 0 ? `Collect ${inrExact.format(amountDue)}` : 'Save bill')
                        : 'Save unpaid bill')}
              </button>
              <button
                type="button"
                disabled={!billLines.length}
                onClick={() => printBill(previewBill())}
                className="btn-ghost w-full py-2.5 rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:cursor-not-allowed"
              >
                <Printer size={14} /> Print invoice
              </button>
              <button
                type="button"
                disabled={sendingWhatsApp || viewing?.status !== 'paid'}
                onClick={() => sendWhatsAppInvoice(viewing)}
                className="w-full py-2.5 rounded-xl text-[13px] font-semibold disabled:cursor-not-allowed disabled:opacity-40"
                style={{ background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }}
              >
                {whatsappLabel(viewing)}
              </button>
            </div>
            {(whatsappNote || whatsappStatusText(viewing)) && (
              <p className="text-[12px] text-fg-muted">{whatsappNote || whatsappStatusText(viewing)}</p>
            )}
          </>
          ),
        })}
      </section>
    </div>
  )

  return (
    <div className={`billing-page space-y-4 ${tab === 'editor' ? 'is-editor' : ''}`}>
      {resendConfirm && createPortal(
        <div
          className="fixed inset-0 z-[200] bg-black/50 flex items-center justify-center p-4"
          onClick={() => setResendConfirm(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="resend-invoice-title"
            className="w-full max-w-sm rounded-2xl p-5 space-y-4"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--border)' }}
            onClick={e => e.stopPropagation()}
          >
            <div>
              <h3 id="resend-invoice-title" className="text-[15px] font-semibold text-fg">Resend Invoice</h3>
              <p className="text-[13px] text-fg-2 mt-1.5">
                Send {resendConfirm.number || 'this invoice'} to {resendConfirm.customerName || 'the customer'} on WhatsApp again?
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost px-3 py-2 rounded-lg text-[13px] font-medium" onClick={() => setResendConfirm(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary px-4 py-2 rounded-lg text-[13px] font-medium"
                onClick={() => {
                  const bill = resendConfirm
                  setResendConfirm(null)
                  sendWhatsAppInvoice(bill, { resend: true })
                }}
              >
                Resend Invoice
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {payConfirm && createPortal(
        <div
          className="fixed inset-0 z-[200] bg-black/50 flex items-center justify-center p-4"
          onClick={() => setPayConfirm(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={e => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl p-5 space-y-4 shadow-2xl max-h-[min(90dvh,100%)] overflow-y-auto"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
          >
            <div>
              <h3 className="text-[15px] font-semibold text-fg">{payConfirm.title}</h3>
              <p className="text-[13px] text-fg-2 mt-1.5">{payConfirm.body}</p>
              <p className="text-[12.5px] text-fg-muted mt-2">{inr.format(payConfirm.amount)}</p>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPayConfirm(null)} className="btn-ghost px-3 py-1.5 rounded-lg text-[13px] font-medium">
                Back
              </button>
              <button
                type="button"
                className="px-3.5 py-1.5 rounded-lg text-[13px] font-medium"
                style={{ background: 'var(--brand)', color: 'var(--invert-text, #fff)' }}
                onClick={() => {
                  const { row, payMethod } = payConfirm
                  setPayConfirm(null)
                  queueMicrotask(() => collect(row, payMethod))
                }}
              >
                {payConfirm.ok}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {savedConfirm && createPortal(
        <div
          className="fixed inset-0 z-[200] bg-black/50 flex items-center justify-center p-4"
          onClick={() => setSavedConfirm(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="bill-saved-title"
            onClick={e => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl p-5 space-y-4 shadow-2xl max-h-[min(90dvh,100%)] overflow-y-auto"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
          >
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center text-[13px] font-semibold"
              style={{ background: 'var(--success-soft)', color: 'var(--success)' }}
            >
              ✓
            </div>
            <div>
              <h3 id="bill-saved-title" className="text-[15px] font-semibold text-fg">
                {savedConfirm.paid ? 'Payment collected' : 'Bill saved'}
              </h3>
              <p className="text-[13px] text-fg-2 mt-1.5">
                {savedConfirm.paid
                  ? `${savedConfirm.number} for ${savedConfirm.customer} is marked paid.`
                  : savedConfirm.added
                    ? `Items added to ${savedConfirm.number} for ${savedConfirm.customer}.`
                    : savedConfirm.reused
                      ? `${savedConfirm.customer} is already a customer. ${savedConfirm.number} was added to that profile.`
                      : `${savedConfirm.number} for ${savedConfirm.customer} is saved.`}
              </p>
              <p className="text-[12.5px] text-fg-muted mt-2 capitalize">
                {inr.format(savedConfirm.total)} · {savedConfirm.status}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              {savedConfirm.bill && (
                <button
                  type="button"
                  className="btn-ghost px-3 py-2 rounded-lg text-[13px] font-medium inline-flex items-center gap-1.5"
                  onClick={() => printBill(savedConfirm.bill)}
                >
                  <Printer size={14} /> Print again
                </button>
              )}
              {savedConfirm.paid && savedConfirm.bill && (
                <button
                  type="button"
                  disabled={sendingWhatsApp}
                  className="btn-ghost px-3 py-2 rounded-lg text-[13px] font-medium disabled:cursor-not-allowed"
                  onClick={() => sendWhatsAppInvoice(savedConfirm.bill)}
                >
                  {whatsappLabel(savedConfirm.bill)}
                </button>
              )}
              <button
                type="button"
                className="btn-primary px-4 py-2 rounded-lg text-[13px] font-medium"
                onClick={() => setSavedConfirm(null)}
              >
                Done
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-fg-muted">
          {tab === 'editor'
            ? (viewing ? `${viewing.number} · ${viewing.customerName}` : 'Choose services, confirm the customer, then collect payment.')
            : 'Bills for this salon. Open a bill to collect payment, print, or send the invoice.'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <SalonPicker {...desk} />
          {tab !== 'editor' && (
            <button type="button" onClick={openCreate} className="btn-primary px-3.5 py-2 rounded-xl text-[13px] inline-flex items-center gap-1.5">
              <Plus size={15} /> Create bill
            </button>
          )}
          {tab === 'editor' && (
            <button type="button" onClick={closeEditor} className="btn-ghost px-3 py-2 rounded-xl text-[13px] inline-flex items-center gap-1.5">
              <X size={15} /> Back to bills
            </button>
          )}
        </div>
      </div>

      {error && <p className="text-sm rounded-xl px-3 py-2.5" style={{ color: 'var(--danger)', background: 'var(--danger-soft)' }}>{error}</p>}
      {notice && (
        <p
          role="status"
          className="text-sm rounded-xl px-3 py-2.5 flex items-start gap-2"
          style={{
            color: 'var(--success)',
            background: 'var(--success-soft)',
            border: '1px solid color-mix(in srgb, var(--success) 28%, transparent)',
          }}
        >
          <Check size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </p>
      )}

      {tab === 'editor' && editor}

      {tab === 'bills' && (
        <>
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {['unpaid', 'paid', 'all'].map(key => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className="px-3 py-1.5 rounded-full text-[12.5px] font-medium capitalize whitespace-nowrap"
                style={filter === key
                  ? { background: 'var(--brand)', color: '#fff' }
                  : { background: 'var(--surface)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
              >
                {key}
              </button>
            ))}
          </div>

          <DataTable
            loading={invoices === null}
            rows={filtered}
            keyField="id"
            empty={filter === 'unpaid' ? 'No unpaid bills.' : filter === 'paid' ? 'No paid bills.' : 'No bills yet. Create the first one.'}
            onRowClick={openBill}
            columns={[
              {
                key: 'customer',
                label: 'Customer',
                render: row => {
                  const person = customers.find(item => String(item.id) === String(row.customerId))
                  return (
                    <div className="min-w-0">
                      <span className="font-semibold text-fg inline-flex items-center gap-1">
                        {row.customerName}
                        <GuestPerkIcons customer={person} packs={activePacks(heldPackages, row.customerId)} />
                      </span>
                      <GuestPerks className="mt-1" customer={person} packs={activePacks(heldPackages, row.customerId)} />
                    </div>
                  )
                },
              },
              { key: 'number', label: 'Bill' },
              { key: 'source', label: 'Source', render: row => row.source ? sourceLabel(row.source) : '—' },
              {
                key: 'items',
                label: 'Items',
                render: row => (row.lines || []).map(l => l.name).join(', ') || '—',
              },
              { key: 'total', label: 'Total', align: 'right', render: row => inrExact.format(row.total) },
              { key: 'gst', label: 'GST', align: 'right', render: row => inrExact.format(row.gst) },
              {
                key: 'status',
                label: 'Status',
                render: row => (
                  <span
                    className="text-[11px] font-medium capitalize px-2.5 py-1 rounded-full whitespace-nowrap"
                    style={{ background: 'var(--brand-soft)', color: 'var(--brand)', border: '1px solid var(--border-brand)' }}
                  >
                    {row.status}{row.payMethod ? ` · ${row.payMethod}` : ''}
                  </span>
                ),
              },
              {
                key: 'actions',
                label: 'Actions',
                render: row => {
                  const items = [
                    { label: 'Open bill', onClick: () => openBill(row) },
                    { label: 'Print bill', onClick: () => printBill(row) },
                  ]
                  if (row.status === 'paid') {
                    items.push({
                      label: whatsappFailed(row) ? 'Retry WhatsApp invoice' : whatsappSent(row) ? 'Resend Invoice' : 'WhatsApp invoice',
                      onClick: () => sendWhatsAppInvoice(row),
                    })
                  }
                  if (row.status === 'unpaid') {
                    items.push(
                      { label: 'Pay UPI', onClick: () => askPay(row, 'upi') },
                      { label: 'Pay cash', onClick: () => askPay(row, 'cash') },
                      { label: 'Pay card', onClick: () => askPay(row, 'card') },
                    )
                  }
                  if (row.status === 'paid') {
                    for (const [value, label] of payMethodOptions) {
                      if (row.payMethod === value) continue
                      items.push({ label: `Record as ${label}`, onClick: () => changePayment(row, value) })
                    }
                  }
                  return (
                    <div className="flex justify-end" onClick={e => e.stopPropagation()}>
                      <RowMenu items={items} label={`Actions for ${row.number}`} />
                    </div>
                  )
                },
              },
            ]}
          />
        </>
      )}
    </div>
  )
}
