import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { Check, Loader2 } from 'lucide-react'
import logoBlack from '../../assets/logo-blacks.png'
import CatalogueSetup from '../../components/catalogue/CatalogueSetup'
import SearchSelect from '../../components/ui/SearchSelect'
import ServicePicker from '../../components/ui/ServicePicker'
import { get, patch, post } from '../../lib/api'
import { needsSalonOnboarding, ONBOARDING_STEPS, restoreOnboardingStep } from '../../lib/onboarding'
import { deskPath } from '../../lib/paths'
import { slotClosedLabel } from '../../lib/slots'
import { useAuth } from '../../store/auth'
import { bookingClientGender, staffServesClient } from '../../lib/clientAudience'
import { inr, linePayable } from '../dashboard/useDeskSalon.jsx'

const field = {
  width: '100%',
  appearance: 'none',
  background: '#FFFFFF',
  border: '1px solid rgba(10,10,10,0.18)',
  borderRadius: '10px',
  padding: '12px 14px',
  minHeight: '46px',
  color: '#0A0A0A',
  fontSize: '15px',
  outline: 'none',
}

const primaryBtn = {
  background: '#1A1A1A',
  color: '#FFFFFF',
  borderRadius: '10px',
  minHeight: '46px',
  border: 'none',
  cursor: 'pointer',
}

const ghostBtn = {
  background: '#F5F5F4',
  color: '#0A0A0A',
  borderRadius: '10px',
  minHeight: '46px',
  border: '1px solid rgba(10,10,10,0.12)',
  cursor: 'pointer',
}

const ROLES = [
  { id: 'staff', label: 'Staff' },
  { id: 'manager', label: 'Manager' },
]

function todayIso() {
  const now = new Date()
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 10)
}

function dayOptions() {
  return Array.from({ length: 14 }, (_, i) => {
    const day = new Date()
    day.setDate(day.getDate() + i)
    const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
    return { key, label: day.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) }
  })
}

const withVisitNote = (visitId, notes) => {
  const body = String(notes || '').trim()
  if (!visitId) return body || null
  return body ? `__visit:${visitId}__\n${body}` : `__visit:${visitId}__`
}

const emptyStaff = () => ({ editingId: '', fullName: '', phone: '', role: 'staff', expertise: 'all', serviceIds: [], categoryIds: [] })

function selectedCategories(categories, services) {
  const rows = [...(categories || [])]
  const seen = new Set(rows.map(cat => String(cat.id)))
  for (const service of services || []) {
    const id = String(service.categoryId || '')
    if (!id || seen.has(id)) continue
    seen.add(id)
    rows.push({ id: service.categoryId, name: service.category || 'Other' })
  }
  return rows
}

function categoryIdsFromServices(serviceIds, services) {
  const wanted = new Set((serviceIds || []).map(String))
  const ids = []
  for (const service of services || []) {
    if (!wanted.has(String(service.id)) || !service.categoryId) continue
    const id = String(service.categoryId)
    if (!ids.includes(id)) ids.push(id)
  }
  return ids
}

function expertiseServiceIds(form, services) {
  const rows = services || []
  if (form.expertise === 'women') return rows.filter(row => row.forWhom !== 'men').map(row => row.id)
  if (form.expertise === 'men') return rows.filter(row => row.forWhom !== 'women').map(row => row.id)
  if (form.expertise === 'custom') {
    const categoryIds = (form.categoryIds || []).map(String)
    if (categoryIds.length) {
      return rows.filter(row => categoryIds.includes(String(row.categoryId))).map(row => row.id)
    }
    return (form.serviceIds || []).filter(id => rows.some(row => String(row.id) === String(id)))
  }
  return rows.map(row => row.id)
}

function sameIds(left, right) {
  const a = [...new Set((left || []).map(String))].sort()
  const b = [...new Set((right || []).map(String))].sort()
  return a.length === b.length && a.every((id, index) => id === b[index])
}

function staffFormFromPerson(person, services) {
  const serviceIds = person.serviceIds || []
  const allIds = (services || []).map(row => row.id)
  const womenIds = expertiseServiceIds({ expertise: 'women' }, services)
  const menIds = expertiseServiceIds({ expertise: 'men' }, services)
  let expertise = person.clientAudience === 'women' || person.clientAudience === 'men' || person.clientAudience === 'custom'
    ? person.clientAudience
    : 'custom'
  if (!person.clientAudience || person.clientAudience === 'all') {
    if (!serviceIds.length || sameIds(serviceIds, allIds)) expertise = 'all'
    else if (sameIds(serviceIds, womenIds)) expertise = 'women'
    else if (sameIds(serviceIds, menIds)) expertise = 'men'
  }
  return {
    editingId: person.id,
    fullName: person.fullName || '',
    phone: person.phone || '',
    role: person.role === 'manager' ? 'manager' : 'staff',
    expertise,
    serviceIds,
    categoryIds: categoryIdsFromServices(serviceIds, services),
  }
}

function expertiseLabel(person, services, categories) {
  if (person.clientAudience === 'women') return 'Women only'
  if (person.clientAudience === 'men') return 'Men only'
  const ids = (person.serviceIds || []).map(String)
  const rows = services || []
  if (!ids.length || ids.length === rows.length) return 'All services'
  const picked = rows.filter(row => ids.includes(String(row.id)))
  const cats = selectedCategories(categories, rows)
  const covered = cats.filter(cat => {
    const inCat = rows.filter(row => String(row.categoryId) === String(cat.id) || (!row.categoryId && row.category === cat.name))
    return inCat.length > 0 && inCat.every(row => ids.includes(String(row.id)))
  })
  const coveredIds = new Set(covered.flatMap(cat => rows.filter(row => String(row.categoryId) === String(cat.id) || (!row.categoryId && row.category === cat.name)).map(row => String(row.id))))
  if (covered.length && picked.every(row => coveredIds.has(String(row.id)))) {
    return covered.map(cat => categoryShortName(cat.name)).join(', ')
  }
  const names = picked.map(row => row.name)
  return names.length ? names.join(', ') : 'All services'
}

const emptyBook = () => ({
  customerId: '',
  serviceId: '',
  serviceIds: [],
  staffUserId: 'any',
  day: todayIso(),
  startsAt: '',
  place: 'salon',
  address: '',
  homeCharge: '',
  notes: '',
  customerName: '',
  customerPhone: '',
  customerEmail: '',
  customerGender: '',
  customerMode: 'existing',
})

function staffHasAllServices(person, serviceIds) {
  if (!serviceIds?.length) return true
  const skills = new Set((person?.serviceIds || []).map(String))
  return serviceIds.every(id => skills.has(String(id)))
}

function staffKey(person) {
  return String(person?.userId || person?.id || '')
}

function DemoBadge() {
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold" style={{ background: 'rgba(180,83,9,0.12)', color: '#B45309' }}>
      Demo
    </span>
  )
}

export default function OnboardingPage() {
  const user = useAuth(s => s.user)
  const bootstrap = useAuth(s => s.bootstrap)
  const navigate = useNavigate()
  const salon = user?.salons?.[0]
  const salonName = useMemo(() => salon?.name || 'your salon', [salon?.name])
  const homeOn = user?.featureFlags?.homeService !== false && salon?.offersHomeService !== false
  const [step, setStep] = useState(3)
  const [accepted, setAccepted] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)
  const [staffCount, setStaffCount] = useState('')
  const [unassignedServices, setUnassignedServices] = useState([])
  const [allocationChecked, setAllocationChecked] = useState(false)
  const [staff, setStaff] = useState([])
  const [customers, setCustomers] = useState([])
  const [services, setServices] = useState([])
  const [demoAppointment, setDemoAppointment] = useState(null)
  const [staffForm, setStaffForm] = useState(emptyStaff)
  const [customerForm, setCustomerForm] = useState({ fullName: '', phone: '', gender: '', editingId: '' })
  const [book, setBook] = useState(emptyBook)
  const [bookStep, setBookStep] = useState(1)
  const [slotTick, setSlotTick] = useState(0)
  const slotTaken = 'This time slot was just taken. Please choose another available time.'
  const [categories, setCategories] = useState([])
  const [bookStaff, setBookStaff] = useState([])
  const [slots, setSlots] = useState([])
  const [slotsReady, setSlotsReady] = useState(false)
  const saveTimer = useRef(null)

  const persist = useCallback(async (nextStep, draft, { throwOnError = false } = {}) => {
    try {
      const data = await patch('/onboarding', { step: nextStep, draft })
      setUnassignedServices(data.unassignedServices || [])
      return data
    } catch (err) {
      if (throwOnError) throw err
      /* keep local progress if a save blip happens */
      return null
    }
  }, [])

  const queueSave = useCallback((nextStep, draft) => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => persist(nextStep, draft), 400)
  }, [persist])

  const applyState = useCallback((data, restore = false) => {
    setStaff(data.staff || [])
    setCustomers(data.customers || [])
    setServices(data.services || [])
    setCategories(data.categories || [])
    setDemoAppointment(data.demoAppointment || null)
    setUnassignedServices(data.unassignedServices || [])
    if (!restore) return
    const draft = data.draft || {}
    if (draft.staffCount) setStaffCount(String(draft.staffCount))
    if (draft.staffForm) {
      const role = draft.staffForm.role === 'employee' ? 'staff' : (draft.staffForm.role || 'staff')
      const serviceIds = draft.staffForm.serviceIds || []
      const categoryIds = draft.staffForm.categoryIds || categoryIdsFromServices(serviceIds, data.services || [])
      setStaffForm(f => ({ ...f, ...draft.staffForm, role, expertise: draft.staffForm.expertise || 'all', serviceIds, categoryIds, editingId: draft.staffForm.editingId || '' }))
    }
    if (draft.customerForm) setCustomerForm(f => ({ ...f, ...draft.customerForm }))
    if (draft.book) {
      const restored = { ...emptyBook(), ...draft.book, staffUserId: draft.book.staffUserId || 'any' }
      if (!Array.isArray(restored.serviceIds) || restored.serviceIds.length === 0) {
        restored.serviceIds = restored.serviceId ? [restored.serviceId] : []
      }
      restored.serviceId = restored.serviceIds[0] || ''
      setBook(restored)
    }
    if (draft.accepted) setAccepted(true)
    setStep(restoreOnboardingStep(data))
  }, [])

  useEffect(() => {
    if (!needsSalonOnboarding(user) || !salon?.id) return
    get('/onboarding')
      .then(data => applyState(data, true))
      .catch(err => setError(err.message))
      .finally(() => setReady(true))
  }, [user, salon?.id, applyState])

  useEffect(() => {
    if (!ready) return
    queueSave(step, { staffCount: Number(staffCount) || 0, staffForm, customerForm, book, accepted })
  }, [ready, step, staffCount, staffForm, customerForm, book, accepted, queueSave])

  useEffect(() => {
    if (step !== 5) return
    setAllocationChecked(false)
    setError('')
  }, [step])

  useEffect(() => {
    if (!ready || (step !== 4 && step !== 5 && step !== 7) || !salon?.id) return undefined
    let cancelled = false
    get('/onboarding')
      .then(data => { if (!cancelled) applyState(data) })
      .catch(err => { if (!cancelled) setError(err.message) })
    return () => { cancelled = true }
  }, [ready, step, salon?.id, applyState])

  useEffect(() => {
    if (step !== 7 || !salon?.id) return
    Promise.all([
      get(`/service-categories?salonId=${salon.id}`).catch(() => []),
      get(`/staff?salonId=${salon.id}&includeManagers=true`).catch(() => []),
    ]).then(([cats, people]) => {
      setCategories(cats || [])
      setBookStaff(people || [])
    })
  }, [step, salon?.id])

  const homeServicesOk = (book.serviceIds || []).length > 0
    && (book.serviceIds || []).every(id => services.find(row => row.id === id)?.allowHomeService)

  useEffect(() => {
    if ((!homeOn || ((book.serviceIds || []).length > 0 && !homeServicesOk)) && book.place === 'home') {
      setBook(b => ({ ...b, place: 'salon', address: '', homeCharge: '', startsAt: '' }))
    }
  }, [homeOn, homeServicesOk, book.place, book.serviceIds])

  useEffect(() => {
    if (step !== 7) return undefined
    const mq = window.matchMedia('(min-width: 1024px)')
    const apply = () => {
      const lock = mq.matches
      document.documentElement.style.overflow = lock ? 'hidden' : ''
      document.body.style.overflow = lock ? 'hidden' : ''
      document.documentElement.style.height = lock ? '100%' : ''
      document.body.style.height = lock ? '100%' : ''
    }
    apply()
    mq.addEventListener('change', apply)
    return () => {
      mq.removeEventListener('change', apply)
      document.documentElement.style.overflow = ''
      document.body.style.overflow = ''
      document.documentElement.style.height = ''
      document.body.style.height = ''
    }
  }, [step])

  useEffect(() => {
    if (step !== 7 || bookStep < 2 || !salon?.id || !book.serviceIds?.length || !book.day) {
      if (bookStep < 2) {
        setSlots([])
        setSlotsReady(false)
      }
      return
    }
    setSlotsReady(false)
    const selected = book.serviceIds.map(id => services.find(s => s.id === id)).filter(Boolean)
    const totalMinutes = selected.reduce((sum, s) => sum + (s.durationMinutes || 0), 0)
    const params = new URLSearchParams({
      salonId: salon.id,
      serviceId: book.serviceIds[0],
      day: book.day,
      durationMinutes: String(totalMinutes || 15),
    })
    book.serviceIds.slice(1).forEach(id => params.append('alsoServiceId', id))
    if (book.staffUserId && book.staffUserId !== 'any') params.set('staffUserId', book.staffUserId)
    if (book.place === 'home') params.set('place', 'home')
    if (book.customerId) params.set('customerId', book.customerId)
    const gender = bookingClientGender({
      explicit: book.customerGender,
      customerGender: customers.find(row => row.id === book.customerId)?.gender,
      services: selected,
    })
    if (gender) params.set('audience', gender)
    get(`/appointments/slots?${params}`)
      .then(rows => {
        setError('')
        setSlots(rows || [])
        setSlotsReady(true)
        if (book.startsAt && !(rows || []).some(row => row.startsAt === book.startsAt && row.bookable !== false)) {
          setBook(b => ({ ...b, startsAt: '' }))
        }
      })
      .catch(err => {
        setSlots([])
        setError(err.message)
        setSlotsReady(true)
      })
  }, [step, bookStep, salon?.id, book.serviceIds, book.staffUserId, book.day, book.place, book.customerId, book.customerGender, customers, services, slotTick])

  useEffect(() => {
    if (step !== 7) return
    if (!book.staffUserId || book.staffUserId === 'any') return
    const selectedServices = (book.serviceIds || []).map(id => services.find(row => row.id === id)).filter(Boolean)
    const selectedCustomer = customers.find(row => row.id === book.customerId)
    const gender = bookingClientGender({
      explicit: book.customerGender,
      customerGender: selectedCustomer?.gender,
      services: selectedServices,
    })
    const people = (book.place === 'home' ? bookStaff.filter(person => person.availableForHome) : (bookStaff.length ? bookStaff : staff))
      .filter(person => staffServesClient(person, gender))
      .filter(person => staffHasAllServices(person, book.serviceIds))
    if (people.some(person => staffKey(person) === String(book.staffUserId))) return
    setBook(b => ({ ...b, staffUserId: 'any', startsAt: '' }))
    setError('')
  }, [step, book.staffUserId, book.serviceIds, book.place, book.customerId, book.customerGender, bookStaff, staff, services, customers])

  if (!needsSalonOnboarding(user)) {
    return <Navigate to={deskPath(user)} replace />
  }

  const draftPayload = () => ({ staffCount: Number(staffCount) || 0, staffForm, customerForm, book, accepted })

  const go = async (next) => {
    setError('')
    try {
      const data = await persist(next, draftPayload(), { throwOnError: true })
      setStep(next)
      if (data) applyState(data)
      if (next === 4 || next === 5 || next === 7) {
        applyState(await get('/onboarding'))
      }
    } catch (err) {
      setError(err.message)
      if (err.code === 'services_unassigned') {
        setUnassignedServices(err.details?.unassignedServices || [])
      }
    }
  }

  const saveStaff = async ({ stay = false } = {}) => {
    const name = staffForm.fullName.trim()
    const phone = staffForm.phone.replace(/\D/g, '')
    if (!name) { setError('Enter the staff name'); return false }
    if (!/^\d{10}$/.test(phone)) { setError('Enter a 10-digit phone number'); return false }
    const role = staffForm.role === 'employee' ? 'staff' : staffForm.role
    setBusy(true)
    setError('')
    try {
      const editing = staffForm.editingId ? staff.find(row => String(row.id) === String(staffForm.editingId)) : null
      const phoneOwner = staff.find(row => row.phone === phone)
      if (phoneOwner && (!editing || String(phoneOwner.id) !== String(editing.id))) {
        setError('That phone number is already used by another staff member')
        return false
      }
      const existing = editing || phoneOwner
      if (existing) {
        await patch(`/users/${existing.id}`, { fullName: name, phone, role })
      } else {
        await post('/users', {
          fullName: name,
          phone,
          role,
          salonIds: [salon.id],
          onboarding: true,
          sendInvite: false,
        })
      }
      const data = await get('/onboarding')
      applyState(data)
      setStaffForm(emptyStaff())
      if (stay) return true
      const needed = Number(staffCount) || 0
      if ((data.staff || []).length < needed) {
        setError(`Add all ${needed} staff members before continuing. ${needed - (data.staff || []).length} still needed.`)
        return true
      }
      await go(5)
      return true
    } catch (err) {
      setError(err.message)
      return false
    } finally {
      setBusy(false)
    }
  }

  const continueFromStaff = async () => {
    const name = staffForm.fullName.trim()
    const phone = staffForm.phone.replace(/\D/g, '')
    if (name || phone) {
      await saveStaff({ stay: false })
      return
    }
    const needed = Number(staffCount) || 0
    if (staff.length < needed) {
      setError(`Add all ${needed} staff members before continuing. ${needed - staff.length} still needed.`)
      return
    }
    await go(5)
  }

  const emptyCustomer = () => ({ fullName: '', phone: '', gender: '', editingId: '' })

  const addCustomer = async () => {
    const name = customerForm.fullName.trim()
    const phone = customerForm.phone.replace(/\D/g, '')
    if (!name) { setError('Enter the customer name'); return }
    if (!/^\d{10}$/.test(phone)) { setError('Enter a 10-digit phone number'); return }
    setBusy(true)
    setError('')
    try {
      if (customerForm.editingId) {
        await patch(`/customers/${customerForm.editingId}`, { fullName: name, phone, gender: customerForm.gender || null })
      } else {
        const existing = customers.find(row => row.phone === phone)
        if (!existing) {
          await post('/customers', { salonId: salon.id, fullName: name, phone, gender: customerForm.gender || null })
        }
      }
      const data = await get('/onboarding')
      applyState(data)
      setCustomerForm(emptyCustomer())
    } catch (err) {
      if (err.code === 'customer_exists') {
        const data = await get('/onboarding')
        applyState(data)
        setCustomerForm(emptyCustomer())
      } else {
        setError(err.message)
      }
    } finally {
      setBusy(false)
    }
  }

  const addDemoCustomer = async () => {
    setBusy(true)
    setError('')
    try {
      await post('/onboarding/demo-customer', { salonId: salon.id })
      const data = await get('/onboarding')
      applyState(data)
      const demo = (data.customers || []).find(row => row.isDemo)
      if (demo) setBook(b => ({ ...b, customerId: demo.id, customerMode: 'existing' }))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const detailsError = () => {
    if (!book.serviceIds?.length) return 'Choose at least one service'
    if (book.place === 'home' && !book.address.trim()) return 'Enter the home address'
    if (book.place === 'home' && book.homeCharge === '') return 'Enter the home charge'
    if (book.customerMode !== 'new' && !book.customerId) return 'Choose an existing customer'
    if (book.customerMode === 'new') {
      if (!book.customerName.trim()) return 'Enter the customer name before continuing'
      if (!/^\d{10}$/.test(book.customerPhone)) return 'Enter a 10-digit phone number'
    }
    if (book.customerGender !== 'women' && book.customerGender !== 'men') return 'Choose Women or Men for this client'
    return ''
  }

  const continueToTime = async () => {
    const message = detailsError()
    if (message) { setError(message); return }
    setError('')
    if (book.customerMode === 'new') {
      setBusy(true)
      try {
        const created = await post('/customers', {
          salonId: salon.id,
          fullName: book.customerName.trim(),
          phone: book.customerPhone,
          email: book.customerEmail.trim() || null,
          gender: book.customerGender || null,
        })
        const data = await get('/onboarding')
        applyState(data)
        setBook(b => ({ ...b, customerId: created.id, customerMode: 'existing' }))
      } catch (err) {
        if (err.code === 'customer_exists') {
          const data = await get('/onboarding')
          applyState(data)
          const existing = (data.customers || []).find(row => row.phone === book.customerPhone)
          if (existing) setBook(b => ({ ...b, customerId: existing.id, customerMode: 'existing' }))
          else { setError(err.message); setBusy(false); return }
        } else {
          setError(err.message)
          setBusy(false)
          return
        }
      } finally {
        setBusy(false)
      }
    }
    setBookStep(2)
  }

  const confirmBooking = async () => {
    if (demoAppointment) {
      await go(8)
      return
    }
    if (!book.customerId) { setError('Choose a customer'); return }
    if (!book.serviceIds?.length) { setError('Choose at least one service'); return }
    const slot = slots.find(row => row.startsAt === book.startsAt)
    const splitLines = (slot?.lines || []).length > 1
      ? slot.lines.map(line => ({
        serviceId: line.serviceId,
        staffUserId: line.staffUserId || null,
        parallel: !!line.parallel,
        guestName: line.guestName || null,
      }))
      : null
    const staffUserId = book.staffUserId && book.staffUserId !== 'any'
      ? book.staffUserId
      : (splitLines ? null : slot?.staffUserId)
    if (!staffUserId && !splitLines) { setError('Choose a staff member'); return }
    if (!book.startsAt) { setError('Choose a date and time'); return }
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const visitId = book.serviceIds.length > 1 ? crypto.randomUUID() : null
      const notes = withVisitNote(visitId, book.notes)
      await post('/appointments', {
        salonId: salon.id,
        customerId: book.customerId,
        serviceId: book.serviceIds[0],
        serviceIds: book.serviceIds,
        staffUserId,
        lines: splitLines,
        startsAt: new Date(book.startsAt).toISOString(),
        source: 'desk',
        place: book.place || 'salon',
        address: book.place === 'home' ? book.address.trim() : null,
        homeCharge: book.place === 'home' ? Number(book.homeCharge) : null,
        notes,
        isDemo: true,
        customerGender: book.customerGender || selectedCustomer?.gender || null,
      })
      const data = await get('/onboarding')
      applyState(data)
      await go(8)
    } catch (err) {
      const taken = err.status === 409 && (err.code === 'staff_busy' || /just taken/i.test(err.message || ''))
      if (taken) {
        setBook(b => ({ ...b, startsAt: '' }))
        setBookStep(2)
        setSlotTick(n => n + 1)
        setError(slotTaken)
      } else {
        setError(err.message)
      }
    } finally {
      setBusy(false)
    }
  }

  const finish = async () => {
    if (!accepted) {
      setError('Please accept the terms to continue')
      return
    }
    setBusy(true)
    setError('')
    try {
      await post('/onboarding/complete', { acceptedTerms: true })
      await bootstrap()
      navigate(deskPath(useAuth.getState().user), { replace: true })
    } catch (err) {
      setError(err.message)
      if (err.code === 'services_unassigned') {
        setUnassignedServices(err.details?.unassignedServices || [])
      }
    } finally {
      setBusy(false)
    }
  }

  const current = ONBOARDING_STEPS.find(item => item.id === step) || ONBOARDING_STEPS[0]
  const selectedCustomer = customers.find(row => row.id === book.customerId)
  const selectedServices = (book.serviceIds || []).map(id => services.find(row => row.id === id)).filter(Boolean)
  const totalMinutes = selectedServices.reduce((sum, row) => sum + (row.durationMinutes || 0), 0)
  const totalPayable = selectedServices.reduce((sum, row) => sum + linePayable(row), 0)
  const selectedStaff = staff.find(row => row.id === book.staffUserId)
  const bookGender = bookingClientGender({
    explicit: book.customerGender,
    customerGender: selectedCustomer?.gender,
    services: selectedServices,
  })
  const bookPeople = (book.place === 'home' ? bookStaff.filter(person => person.availableForHome) : (bookStaff.length ? bookStaff : staff))
    .filter(person => staffServesClient(person, bookGender))
    .filter(person => staffHasAllServices(person, book.serviceIds))
  const selectedSlot = slots.find(row => row.startsAt === book.startsAt)

  return (
    <div
      className={step === 7
        ? 'h-[100dvh] max-h-[100dvh] overflow-y-auto px-3 py-2 sm:px-4 flex flex-col max-lg:h-auto max-lg:max-h-none max-lg:min-h-[100dvh] [@media(max-height:760px)]:h-auto [@media(max-height:760px)]:max-h-none [@media(max-height:760px)]:min-h-[100dvh]'
        : 'min-h-screen px-3 py-3 sm:px-6 sm:py-8'}
      style={{ background: '#F5F5F4' }}
    >
      <div className={`${step === 7 ? 'max-w-6xl w-full flex-1 min-h-0 flex flex-col max-lg:min-h-0' : 'max-w-5xl'} mx-auto`}>
        <img src={logoBlack} alt="Keeng" className={`logo-img ${step === 7 ? 'h-8 mb-2 self-start w-auto' : 'h-10 mb-3 sm:h-14 sm:mb-6'}`} />
        <div
          className={`rounded-[20px] ${step === 7 ? 'p-3 sm:p-4 flex-1 min-h-0 flex flex-col overflow-hidden max-lg:overflow-visible [@media(max-height:760px)]:overflow-visible' : 'p-4 sm:p-7'}`}
          style={{ background: '#FFFFFF', border: '1px solid rgba(10,10,10,0.08)', boxShadow: '0 12px 40px rgba(0,0,0,0.08)' }}
        >
          <div className={`flex flex-wrap items-center justify-between gap-2 ${step === 7 ? 'mb-1.5' : 'mb-3'}`}>
            <p className="text-[12px] font-medium" style={{ color: '#5C5C5A' }}>Step {step - 2} of 6 · {current.time}</p>
            <p className="text-[12px]" style={{ color: '#5C5C5A' }}>{current.title}</p>
          </div>
          <div className={`flex gap-1.5 ${step === 7 ? 'mb-2' : 'mb-5'}`} aria-hidden="true">
            {ONBOARDING_STEPS.map(item => (
              <div
                key={item.id}
                className="h-1.5 flex-1 rounded-full"
                style={{ background: item.id <= step ? '#1A1A1A' : 'rgba(10,10,10,0.08)' }}
              />
            ))}
          </div>

          {!ready ? (
            <p className="type-body" style={{ color: '#5C5C5A' }}>Loading your setup…</p>
          ) : step === 3 ? (
            <>
              <h1 className="type-h1 mb-1" style={{ color: '#0A0A0A' }}>How many staff members work at your salon?</h1>
              <p className="type-body mb-5" style={{ color: '#5C5C5A' }}>
                Enter the total number of people who work at {salonName}. You will add each person next, then assign services to them.
              </p>
              <label className="block mb-4 max-w-xs">
                <span className="text-[12px] font-medium" style={{ color: '#0A0A0A' }}>Staff members</span>
                <input
                  style={field}
                  className="mt-1.5"
                  inputMode="numeric"
                  min={1}
                  max={50}
                  placeholder="e.g. 4"
                  value={staffCount}
                  onChange={e => setStaffCount(e.target.value.replace(/\D/g, '').slice(0, 2))}
                />
              </label>
              {error && <p className="text-[13px] rounded-xl px-3 py-2.5 mb-3" style={{ color: '#B42318', background: 'rgba(180,35,24,0.08)' }}>{error}</p>}
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    const count = Number(staffCount)
                    if (!count || count < 1) { setError('Enter how many staff members work at your salon'); return }
                    if (count > 50) { setError('Enter a staff count of 50 or fewer'); return }
                    go(4)
                  }}
                  className="type-label px-5"
                  style={primaryBtn}
                >
                  Continue
                </button>
              </div>
            </>
          ) : step === 4 ? (
            <>
              <h1 className="type-h1 mb-1" style={{ color: '#0A0A0A' }}>Add Staff</h1>
              <p className="type-body mb-1 sm:mb-2" style={{ color: '#5C5C5A' }}>
                Add all {Number(staffCount) || 0} staff members. {staff.length} of {Number(staffCount) || 0} added.
              </p>
              <p className="text-[12px] mb-3 sm:mb-5" style={{ color: '#5C5C5A' }}>Name, phone number, and role are required for each person.</p>
              {staff.length > 0 && (
                <div className="rounded-2xl p-4 mb-4" style={{ background: '#FAFAF9', border: '1px solid rgba(10,10,10,0.08)' }}>
                  <p className="text-[12px] font-medium mb-2" style={{ color: '#5C5C5A' }}>Already added. Tap a person to edit.</p>
                  <div className="space-y-1">
                    {staff.map(row => {
                      const editing = String(staffForm.editingId) === String(row.id)
                      return (
                        <button
                          key={row.id}
                          type="button"
                          onClick={() => { setError(''); setStaffForm(staffFormFromPerson(row, services)) }}
                          className="w-full text-left rounded-xl px-3 py-2 text-[14px]"
                          style={editing
                            ? { background: '#1A1A1A', color: '#fff' }
                            : { background: '#fff', color: '#0A0A0A', border: '1px solid rgba(10,10,10,0.08)' }}
                        >
                          {row.fullName} · {row.phone} · {row.role}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
              {staffForm.editingId && (
                <div className="flex items-center justify-between gap-2 mb-3">
                  <p className="text-[13px]" style={{ color: '#5C5C5A' }}>Editing {staffForm.fullName || 'staff'}. Change the details, then save.</p>
                  <button type="button" onClick={() => { setError(''); setStaffForm(emptyStaff()) }} className="text-[12px] font-medium" style={{ color: '#0A0A0A' }}>Cancel</button>
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-3 mb-3">
                <label className="block">
                  <span className="text-[12px] font-medium" style={{ color: '#0A0A0A' }}>Staff Name</span>
                  <input style={field} className="mt-1.5" value={staffForm.fullName} onChange={e => setStaffForm(f => ({ ...f, fullName: e.target.value }))} />
                </label>
                <label className="block">
                  <span className="text-[12px] font-medium" style={{ color: '#0A0A0A' }}>Phone Number</span>
                  <input style={field} className="mt-1.5" inputMode="numeric" maxLength={10} placeholder="10 digits" value={staffForm.phone} onChange={e => setStaffForm(f => ({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))} />
                </label>
                <label className="block">
                  <span className="text-[12px] font-medium" style={{ color: '#0A0A0A' }}>Role</span>
                  <select style={field} className="mt-1.5" value={staffForm.role} onChange={e => setStaffForm(f => ({ ...f, role: e.target.value }))}>
                    {ROLES.map(role => <option key={role.id} value={role.id}>{role.label}</option>)}
                  </select>
                </label>
              </div>
              {error && <p className="text-[13px] rounded-xl px-3 py-2.5 mb-3" style={{ color: '#B42318', background: 'rgba(180,35,24,0.08)' }}>{error}</p>}
              <div className="flex flex-col sm:flex-row gap-2">
                <button type="button" onClick={() => go(3)} className="type-label flex-1" style={ghostBtn}>Back</button>
                <button type="button" onClick={() => saveStaff({ stay: true })} disabled={busy} className="type-label flex-1" style={ghostBtn}>
                  {staffForm.editingId ? 'Save changes' : 'Save and add another'}
                </button>
                <button type="button" onClick={continueFromStaff} disabled={busy} className="type-label flex-[1.4] flex items-center justify-center gap-2" style={{ ...primaryBtn, opacity: busy ? 0.7 : 1 }}>
                  {busy && <Loader2 size={15} className="animate-spin" />}
                  {staffForm.editingId ? 'Save and continue' : (staff.length > 0 && !staffForm.fullName.trim() && !staffForm.phone ? 'Continue' : 'Save and continue')}
                </button>
              </div>
            </>
          ) : step === 5 ? (
            <>
              <h1 className="type-h1 mb-1" style={{ color: '#0A0A0A' }}>Set up your catalogue</h1>
              <p className="type-body mb-5" style={{ color: '#5C5C5A' }}>
                Choose the categories {salonName} offers, add the services you provide, then assign each service to one or more staff members.
              </p>
              {error && (
                <p className="text-[13px] rounded-xl px-3 py-2.5 mb-4" style={{ color: '#B42318', background: 'rgba(180,35,24,0.08)' }}>{error}</p>
              )}
              <CatalogueSetup
                salonId={salon?.id}
                canEdit
                compact
                includeManagers
                showAllocationWarnings={allocationChecked}
                onChange={() => {
                  get('/onboarding')
                    .then(data => {
                      applyState(data)
                      if (!(data.unassignedServices || []).length) setError('')
                    })
                    .catch(() => {})
                }}
              />
              <div className="flex flex-col sm:flex-row gap-2 mt-6">
                <button type="button" onClick={() => go(4)} className="type-label flex-1" style={ghostBtn}>Back</button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      setAllocationChecked(true)
                      const data = await get('/onboarding')
                      applyState(data)
                      if (!(data.services || []).length) {
                        setError('Add at least one service before continuing')
                        return
                      }
                      const names = data.unassignedServices || []
                      if (names.length) {
                        setUnassignedServices(names)
                        setError('')
                        return
                      }
                      await go(6)
                    } catch (err) {
                      setError(err.message)
                    }
                  }}
                  className="type-label flex-[1.4]"
                  style={primaryBtn}
                >
                  Continue
                </button>
              </div>
            </>
          ) : step === 6 ? (
            <>
              <h1 className="type-h1 mb-1" style={{ color: '#0A0A0A' }}>Add Customers</h1>
              <p className="type-body mb-2" style={{ color: '#5C5C5A' }}>Add a few customers now, or skip if you do not have details handy.</p>
              <p className="text-[12px] mb-5" style={{ color: '#5C5C5A' }}>Estimated time: 1 minute</p>
              {customers.length > 0 && (
                <div className="rounded-2xl p-4 mb-4" style={{ background: '#FAFAF9', border: '1px solid rgba(10,10,10,0.08)' }}>
                  <p className="text-[12px] font-medium mb-2" style={{ color: '#5C5C5A' }}>Already added. Tap a customer to set Women or Men.</p>
                  <div className="space-y-1">
                    {customers.map(row => {
                      const editing = String(customerForm.editingId) === String(row.id)
                      const client = row.gender === 'women' ? 'Women' : row.gender === 'men' ? 'Men' : ''
                      return (
                        <button
                          key={row.id}
                          type="button"
                          onClick={() => {
                            setError('')
                            setCustomerForm({
                              fullName: row.fullName || '',
                              phone: row.phone || '',
                              gender: row.gender === 'women' || row.gender === 'men' ? row.gender : '',
                              editingId: row.id,
                            })
                          }}
                          className="w-full text-left rounded-xl px-3 py-2 text-[14px] flex items-center justify-between gap-2"
                          style={editing
                            ? { background: '#1A1A1A', color: '#fff' }
                            : { background: '#fff', color: '#0A0A0A', border: '1px solid rgba(10,10,10,0.08)' }}
                        >
                          <span>{row.fullName} · {row.phone}{client ? ` · ${client}` : ''}</span>
                          {row.isDemo && <DemoBadge />}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
              {customerForm.editingId && (
                <div className="flex items-center justify-between gap-2 mb-3">
                  <p className="text-[13px]" style={{ color: '#5C5C5A' }}>Editing {customerForm.fullName || 'customer'}. Choose Women or Men, then save.</p>
                  <button type="button" onClick={() => { setError(''); setCustomerForm(emptyCustomer()) }} className="text-[12px] font-medium" style={{ color: '#0A0A0A' }}>Cancel</button>
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2 mb-4">
                <label className="block">
                  <span className="text-[12px] font-medium" style={{ color: '#0A0A0A' }}>Customer Name</span>
                  <input style={field} className="mt-1.5" value={customerForm.fullName} onChange={e => setCustomerForm(f => ({ ...f, fullName: e.target.value }))} />
                </label>
                <label className="block">
                  <span className="text-[12px] font-medium" style={{ color: '#0A0A0A' }}>Phone Number</span>
                  <input style={field} className="mt-1.5" inputMode="numeric" maxLength={10} placeholder="10 digits" value={customerForm.phone} onChange={e => setCustomerForm(f => ({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))} />
                </label>
                <div className="sm:col-span-2">
                  <span className="text-[12px] font-medium" style={{ color: '#0A0A0A' }}>Client</span>
                  <span className="text-[11px] ml-1.5" style={{ color: '#5C5C5A' }}>optional</span>
                  <div className="flex flex-wrap gap-2 mt-1.5">
                    {[['women', 'Women'], ['men', 'Men']].map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setCustomerForm(f => ({ ...f, gender: f.gender === id ? '' : id }))}
                        className="px-3 py-1.5 rounded-full text-[12px] font-medium"
                        style={customerForm.gender === id
                          ? { background: '#1A1A1A', color: '#fff' }
                          : { background: '#FFFFFF', color: '#3F3F3D', border: '1px solid rgba(10,10,10,0.12)' }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {error && <p className="text-[13px] rounded-xl px-3 py-2.5 mb-3" style={{ color: '#B42318', background: 'rgba(180,35,24,0.08)' }}>{error}</p>}
              <div className="flex flex-col sm:flex-row gap-2 mb-3">
                <button type="button" onClick={addCustomer} disabled={busy} className="type-label flex-1" style={primaryBtn}>{customerForm.editingId ? 'Save customer' : 'Add customer'}</button>
                <button type="button" onClick={addDemoCustomer} disabled={busy} className="type-label flex-1" style={ghostBtn}>Use a demo customer</button>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <button type="button" onClick={() => go(5)} className="type-label flex-1" style={ghostBtn}>Back</button>
                <button type="button" onClick={() => go(7)} className="type-label flex-1" style={ghostBtn}>Skip for now</button>
                <button type="button" onClick={() => go(7)} className="type-label flex-[1.4]" style={primaryBtn}>Continue</button>
              </div>
            </>
          ) : step === 7 ? (
            <div className="flex-1 min-h-0 flex flex-col max-lg:flex-none">
              {demoAppointment && (
                <div className="rounded-2xl p-4 mb-4" style={{ background: '#FAFAF9', border: '1px solid rgba(10,10,10,0.08)' }}>
                  <div className="flex items-center gap-2 mb-1">
                    <p className="text-[14px] font-medium" style={{ color: '#0A0A0A' }}>Demo appointment saved</p>
                    <DemoBadge />
                  </div>
                  <p className="text-[13px]" style={{ color: '#5C5C5A' }}>
                    {demoAppointment.customerName} · {demoAppointment.serviceName} · {demoAppointment.staffName}
                  </p>
                </div>
              )}
              {!demoAppointment && (
                <div className="rounded-2xl overflow-hidden mb-2 flex-1 min-h-0 flex flex-col max-lg:overflow-visible" style={{ background: 'var(--card-bg, #fff)', border: '1px solid var(--card-border, rgba(10,10,10,0.08))' }}>
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3 sm:px-4 py-1.5 flex-shrink-0" style={{ borderBottom: '1px solid var(--border, rgba(10,10,10,0.08))' }}>
                    <div className="min-w-0 flex-shrink-0">
                      <h2 className="text-[14px] font-semibold tracking-tight" style={{ color: '#0A0A0A' }}>Book Your First Demo Booking</h2>
                      <p className="text-[11px]" style={{ color: '#5C5C5A' }}>
                        {bookStep === 1 ? 'Service and guest details' : bookStep === 2 ? 'Pick an available time' : 'Review and confirm'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {['Details', 'Time', 'Confirm'].map((name, index) => {
                        const n = index + 1
                        const active = bookStep === n
                        const doneStep = bookStep > n
                        return (
                          <div key={name} className="flex items-center gap-2">
                            <span
                              className="w-5 h-5 rounded-full text-[10px] font-semibold flex items-center justify-center flex-shrink-0"
                              style={active || doneStep ? { background: '#1A1A1A', color: '#fff' } : { background: '#F5F5F4', color: '#8A8A87' }}
                            >
                              {n}
                            </span>
                            <span className="text-[12px] font-medium whitespace-nowrap" style={{ color: active ? '#0A0A0A' : '#8A8A87' }}>{name}</span>
                            {n < 3 && <span className="w-6 h-px flex-shrink-0" style={{ background: doneStep || active ? '#1A1A1A' : 'rgba(10,10,10,0.12)' }} />}
                          </div>
                        )
                      })}
                    </div>
                  </div>

                  <div className="px-3 sm:px-4 py-2 flex-1 min-h-0 flex flex-col">
                    {error && <p className="text-[12px] rounded-xl px-3 py-1.5 mb-2 flex-shrink-0" style={{ color: '#B42318', background: 'rgba(180,35,24,0.08)' }}>{error}</p>}

                    {bookStep === 1 && (
                      <div className="flex-1 min-h-0 flex flex-col gap-2">
                        <div className="grid grid-cols-1 lg:grid-cols-[1.55fr_1fr] gap-2 flex-1 min-h-0">
                          <section className="rounded-xl p-2.5 sm:p-3 space-y-2 min-w-0 min-h-0 flex flex-col" style={{ background: '#F7F7F6', border: '1px solid rgba(10,10,10,0.08)' }}>
                            <p className="text-[13px] font-semibold flex-shrink-0" style={{ color: '#0A0A0A' }}>Service & stylist</p>
                            <label className="block min-w-0 flex-shrink-0">
                              <span className="text-[12px] font-medium" style={{ color: '#3F3F3D' }}>Stylist</span>
                              <SearchSelect
                                className="mt-1"
                                size="sm"
                                value={book.staffUserId || 'any'}
                                placeholder="Any available"
                                onChange={staffUserId => { setError(''); setBook(b => ({ ...b, staffUserId, startsAt: '' })) }}
                                options={[
                                  { value: 'any', label: book.place === 'home' ? 'Any stylist free for home' : 'Any available' },
                                  ...bookPeople.map(person => ({
                                    value: person.userId || person.id,
                                    label: person.fullName,
                                  })),
                                ]}
                              />
                            </label>
                            <div className="min-h-0 flex-1 flex flex-col gap-1">
                              <div className="flex items-baseline justify-between gap-2 flex-shrink-0">
                                <span className="text-[12px] font-medium" style={{ color: '#3F3F3D' }}>Services</span>
                                {(book.serviceIds || []).length > 0 && (
                                  <span className="text-[11px] tabular-nums" style={{ color: '#5C5C5A' }}>
                                    {book.serviceIds.length} selected · {totalMinutes} min
                                  </span>
                                )}
                              </div>
                              <ServicePicker
                                compact
                                services={services}
                                categories={categories}
                                selectedIds={book.serviceIds || []}
                                onChange={serviceId => {
                                  setError('')
                                  setBook(b => {
                                    const ids = b.serviceIds || []
                                    const on = ids.some(id => String(id) === String(serviceId))
                                    const serviceIds = on ? ids.filter(id => String(id) !== String(serviceId)) : [...ids, serviceId]
                                    return { ...b, serviceIds, serviceId: serviceIds[0] || '', startsAt: '' }
                                  })
                                }}
                                emptyHint="No services yet. Add one in catalogue setup first."
                              />
                              {selectedServices.length > 0 && (
                                <div className="flex flex-wrap gap-1 flex-shrink-0">
                                  {selectedServices.map(service => (
                                    <button
                                      type="button"
                                      key={service.id}
                                      onClick={() => setBook(b => {
                                        const serviceIds = (b.serviceIds || []).filter(id => String(id) !== String(service.id))
                                        return { ...b, serviceIds, serviceId: serviceIds[0] || '', startsAt: '' }
                                      })}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium"
                                      style={{ background: '#FFFFFF', color: '#0A0A0A', border: '1px solid rgba(10,10,10,0.12)' }}
                                      title="Remove service"
                                    >
                                      {service.name}
                                      <span aria-hidden className="opacity-70">×</span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </section>

                          <div className="flex flex-col gap-2 min-w-0 min-h-0">
                            {homeOn && homeServicesOk && <section className="rounded-xl p-2.5 sm:p-3 space-y-2 min-w-0 flex-shrink-0" style={{ background: '#F7F7F6', border: '1px solid rgba(10,10,10,0.08)' }}>
                              <div>
                                <p className="text-[13px] font-semibold tracking-tight" style={{ color: '#0A0A0A' }}>Visit type</p>
                                <p className="text-[11px] mt-0.5" style={{ color: '#5C5C5A' }}>Salon visit or home visit</p>
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                {[['salon', 'Salon'], ['home', 'Home']].map(([key, label]) => (
                                  <button
                                    type="button"
                                    key={key}
                                    onClick={() => setBook(b => ({ ...b, place: key, startsAt: '' }))}
                                    className="px-3 py-1.5 rounded-xl text-[12px] font-medium"
                                    style={book.place === key
                                      ? { background: '#1A1A1A', color: '#fff' }
                                      : { background: '#FFFFFF', color: '#0A0A0A', border: '1px solid rgba(10,10,10,0.12)' }}
                                  >
                                    {label}
                                  </button>
                                ))}
                              </div>
                              {book.place === 'home' && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  <label className="text-[12px]" style={{ color: '#5C5C5A' }}>Address
                                    <input className="input-field text-sm mt-1 !min-h-0 !h-8 !py-1" value={book.address} onChange={e => setBook(b => ({ ...b, address: e.target.value }))} placeholder="House, street, area" />
                                  </label>
                                  <label className="text-[12px]" style={{ color: '#5C5C5A' }}>Home charge ₹
                                    <input type="number" min="0" className="input-field text-sm mt-1 !min-h-0 !h-8 !py-1" value={book.homeCharge} onChange={e => setBook(b => ({ ...b, homeCharge: e.target.value }))} placeholder="Enter the charge for this visit" />
                                  </label>
                                </div>
                              )}
                            </section>}

                            <section className="rounded-xl p-2.5 sm:p-3 space-y-2 min-w-0 flex-1 min-h-0" style={{ background: '#F7F7F6', border: '1px solid rgba(10,10,10,0.08)' }}>
                              <div>
                                <p className="text-[13px] font-semibold" style={{ color: '#0A0A0A' }}>Customer</p>
                                <p className="text-[11px] mt-0.5" style={{ color: '#5C5C5A' }}>Existing guest or new profile</p>
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                {[['existing', 'Existing customer'], ['new', 'New customer']].map(([key, label]) => (
                                  <button
                                    type="button"
                                    key={key}
                                    onClick={() => setBook(b => ({ ...b, customerMode: key, customerId: '', customerName: '', customerPhone: '', customerEmail: '', customerGender: '' }))}
                                    className="px-3 py-1.5 rounded-xl text-[12px] font-medium"
                                    style={book.customerMode === key
                                      ? { background: '#1A1A1A', color: '#fff' }
                                      : { background: '#FFFFFF', color: '#3F3F3D', border: '1px solid rgba(10,10,10,0.12)' }}
                                  >
                                    {label}
                                  </button>
                                ))}
                              </div>
                              {book.customerMode !== 'new' && (
                                <label className="block">
                                  <span className="text-[12px] font-medium" style={{ color: '#3F3F3D' }}>Customer</span>
                                  <SearchSelect
                                    className="mt-1"
                                    size="sm"
                                    value={book.customerId}
                                    placeholder="Search customer"
                                    onChange={customerId => {
                                      const person = customers.find(row => row.id === customerId)
                                      setBook(b => ({ ...b, customerId, customerGender: person?.gender || b.customerGender || '' }))
                                    }}
                                    options={customers.map(c => ({ value: c.id, label: `${c.fullName}${c.phone ? ` · ${c.phone}` : ''}${c.isDemo ? ' · Demo' : ''}` }))}
                                  />
                                </label>
                              )}
                              {book.customerMode === 'new' && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  <label className="block">
                                    <span className="text-[12px] font-medium" style={{ color: '#3F3F3D' }}>Full name</span>
                                    <input className="input-field text-sm mt-1 !min-h-0 !h-8 !py-1" placeholder="Guest name" value={book.customerName} onChange={e => setBook(b => ({ ...b, customerName: e.target.value }))} />
                                  </label>
                                  <label className="block">
                                    <span className="text-[12px] font-medium" style={{ color: '#3F3F3D' }}>Phone</span>
                                    <input className="input-field text-sm mt-1 !min-h-0 !h-8 !py-1" inputMode="numeric" maxLength={10} placeholder="10 digits" value={book.customerPhone} onChange={e => setBook(b => ({ ...b, customerPhone: e.target.value.replace(/\D/g, '').slice(0, 10) }))} />
                                  </label>
                                  <label className="block sm:col-span-2">
                                    <span className="text-[12px] font-medium" style={{ color: '#3F3F3D' }}>Email <span className="font-normal" style={{ color: '#8A8A87' }}>(optional)</span></span>
                                    <input className="input-field text-sm mt-1 !min-h-0 !h-8 !py-1" placeholder="For confirmation" value={book.customerEmail} onChange={e => setBook(b => ({ ...b, customerEmail: e.target.value }))} />
                                  </label>
                                </div>
                              )}
                              <div>
                                <span className="text-[12px] font-medium" style={{ color: '#3F3F3D' }}>Client</span>
                                <div className="flex flex-wrap gap-2 mt-1">
                                  {[['women', 'Women'], ['men', 'Men']].map(([id, label]) => (
                                    <button
                                      key={id}
                                      type="button"
                                      onClick={() => setBook(b => ({ ...b, customerGender: id, staffUserId: 'any', startsAt: '' }))}
                                      className="px-3 py-1.5 rounded-full text-[12px] font-medium"
                                      style={book.customerGender === id
                                        ? { background: '#1A1A1A', color: '#fff' }
                                        : { background: '#FFFFFF', color: '#3F3F3D', border: '1px solid rgba(10,10,10,0.12)' }}
                                    >
                                      {label}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              {customers.length === 0 && book.customerMode !== 'new' && (
                                <button type="button" onClick={addDemoCustomer} className="type-label px-4" style={ghostBtn}>Use a demo customer</button>
                              )}
                            </section>
                          </div>
                        </div>

                        {staff.length === 0 && (
                          <p className="text-[13px]" style={{ color: '#B45309' }}>Add a staff member first, or skip this sample booking.</p>
                        )}

                        <div className="flex justify-end pt-1 flex-shrink-0" style={{ borderTop: '1px solid rgba(10,10,10,0.08)' }}>
                          <button type="button" className="btn-primary px-5 py-1.5 rounded-xl text-sm" disabled={busy} onClick={continueToTime}>
                            Continue to time
                          </button>
                        </div>
                      </div>
                    )}

                    {bookStep === 2 && (
                      <div className="flex-1 min-h-0 flex flex-col gap-2">
                        <div className="grid grid-cols-1 md:grid-cols-4 gap-2 items-end flex-shrink-0">
                          <label className="block md:col-span-1">
                            <span className="text-[12px] font-medium" style={{ color: '#3F3F3D' }}>Date</span>
                            <SearchSelect
                              className="mt-1"
                              size="sm"
                              value={book.day}
                              onChange={day => setBook(b => ({ ...b, day, startsAt: '' }))}
                              options={dayOptions().map(day => ({ value: day.key, label: day.label }))}
                              placeholder="Date"
                            />
                          </label>
                          <div className="md:col-span-3 flex md:justify-end items-center gap-2 text-[12.5px] pb-1" style={{ color: '#5C5C5A' }}>
                            <span>{slots.filter(slot => slot.bookable !== false).length} open slot{slots.filter(slot => slot.bookable !== false).length === 1 ? '' : 's'}</span>
                            {selectedSlot && <span className="font-medium" style={{ color: '#0A0A0A' }}>· Selected {selectedSlot.label}{selectedSlot.staffName ? ` · ${selectedSlot.staffName}` : ''}</span>}
                          </div>
                        </div>
                        <div className="flex-1 min-h-0 flex flex-col">
                          <p className="text-[12px] font-medium mb-1 flex-shrink-0" style={{ color: '#3F3F3D' }}>
                            {book.place === 'home' ? 'Stylists free at each time' : 'Available slots'}
                          </p>
                          <p className="text-[12px] mb-2 flex-shrink-0" style={{ color: '#5C5C5A' }}>Times that have already passed, or are already booked, stay closed.</p>
                          {!slotsReady ? (
                            <p className="text-[13px]" style={{ color: '#5C5C5A' }}>Loading times…</p>
                          ) : slots.length === 0 ? (
                            <div className="rounded-xl px-4 py-6 text-center text-[13px]" style={{ background: '#F7F7F6', border: '1px dashed rgba(10,10,10,0.12)', color: '#5C5C5A' }}>
                              No free slots this day. Try another date or stylist.
                            </div>
                          ) : (
                            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-1">
                              {slots.map(slot => {
                                const closed = slot.bookable === false
                                const key = `${slot.startsAt}-${slot.staffUserId || 'any'}-${slot.closedReason || 'open'}`
                                if (closed) {
                                  return (
                                    <div key={key} aria-disabled="true" className="rounded-lg px-2 py-1 text-left" style={{ background: '#F5F5F4', border: '1px solid rgba(10,10,10,0.08)', color: '#8A8A87' }}>
                                      <span className="block text-[12px] font-semibold">{slot.label}</span>
                                      <span className="block text-[10px] truncate">{slotClosedLabel(slot.closedReason)}</span>
                                    </div>
                                  )
                                }
                                const on = book.startsAt === slot.startsAt && (!slot.staffUserId || book.staffUserId === 'any' || String(book.staffUserId) === String(slot.staffUserId))
                                return (
                                  <button
                                    type="button"
                                    key={key}
                                    onClick={() => setBook(b => ({ ...b, startsAt: slot.startsAt }))}
                                    className="rounded-lg px-2 py-1 text-left"
                                    style={on
                                      ? { background: '#F5F5F4', border: '1px solid #1A1A1A', color: '#0A0A0A' }
                                      : { background: '#FFFFFF', border: '1px solid rgba(10,10,10,0.12)', color: '#0A0A0A' }}
                                  >
                                    <span className="block text-[12px] font-semibold">{slot.label}</span>
                                    <span className="block text-[10px] truncate" style={{ color: '#5C5C5A' }}>{slot.staffName}</span>
                                  </button>
                                )
                              })}
                            </div>
                          )}
                        </div>
                        <div className="flex justify-between gap-2.5 pt-2 flex-shrink-0" style={{ borderTop: '1px solid rgba(10,10,10,0.08)' }}>
                          <button type="button" className="btn-ghost px-4 py-1.5 rounded-xl text-sm" onClick={() => { setError(''); setBookStep(1) }}>Back</button>
                          <button type="button" className="btn-primary px-5 py-1.5 rounded-xl text-sm" onClick={() => { if (!book.startsAt) { setError('Pick an open time'); return } setError(''); setBookStep(3) }}>
                            Review booking
                          </button>
                        </div>
                      </div>
                    )}

                    {bookStep === 3 && (
                      <div className="flex-1 min-h-0 flex flex-col gap-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
                          {[
                            { label: 'Service', value: selectedServices.map(row => row.name).join(', ') || '—', sub: selectedServices.length > 1 ? `${selectedServices.length} services · ${totalMinutes} min` : null },
                            { label: 'When', value: selectedSlot?.label || '—', sub: dayOptions().find(day => day.key === book.day)?.label },
                            { label: 'Stylist', value: selectedSlot?.staffName || selectedStaff?.fullName || '—' },
                            { label: 'Customer', value: selectedCustomer?.fullName || book.customerName || '—' },
                            { label: 'Total', value: book.place === 'home' ? 'Home charge set by salon' : inr.format(totalPayable), sub: `${totalMinutes} min` },
                          ].map(card => (
                            <div key={card.label} className="rounded-xl p-2.5" style={{ background: '#F7F7F6', border: '1px solid rgba(10,10,10,0.08)' }}>
                              <p className="text-[11px] uppercase tracking-[0.08em] font-semibold" style={{ color: '#8A8A87' }}>{card.label}</p>
                              <p className="text-[14px] font-semibold mt-1.5" style={{ color: '#0A0A0A' }}>{card.value}</p>
                              {card.sub && <p className="text-[12px] mt-0.5" style={{ color: '#5C5C5A' }}>{card.sub}</p>}
                            </div>
                          ))}
                        </div>
                        <label className="block">
                          <span className="text-[12px] font-medium" style={{ color: '#3F3F3D' }}>Notes <span className="font-normal" style={{ color: '#8A8A87' }}>(optional)</span></span>
                          <input className="input-field text-sm mt-1 !min-h-0 !h-8 !py-1" placeholder="Any special request" value={book.notes} onChange={e => setBook(b => ({ ...b, notes: e.target.value }))} />
                        </label>
                        <div className="flex justify-between gap-2.5 pt-2 flex-shrink-0 mt-auto" style={{ borderTop: '1px solid rgba(10,10,10,0.08)' }}>
                          <button type="button" className="btn-ghost px-4 py-1.5 rounded-xl text-sm" onClick={() => setBookStep(2)}>Back</button>
                          <button type="button" disabled={busy} className="btn-primary px-5 py-1.5 rounded-xl text-sm" onClick={confirmBooking}>
                            {busy ? 'Booking…' : 'Confirm booking'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
              {demoAppointment && error && <p className="text-[13px] rounded-xl px-3 py-2.5 mb-3" style={{ color: '#B42318', background: 'rgba(180,35,24,0.08)' }}>{error}</p>}
              <div className="flex flex-col sm:flex-row gap-2 flex-shrink-0">
                <button type="button" onClick={() => go(6)} className="type-label flex-1" style={{ ...ghostBtn, minHeight: '38px' }}>Back</button>
                <button type="button" onClick={() => go(8)} className="type-label flex-1" style={{ ...ghostBtn, minHeight: '38px' }}>Skip for now</button>
                {demoAppointment && (
                  <button type="button" onClick={confirmBooking} disabled={busy} className="type-label flex-[1.4] flex items-center justify-center gap-2" style={{ ...primaryBtn, minHeight: '38px', opacity: busy ? 0.7 : 1 }}>
                    {busy && <Loader2 size={15} className="animate-spin" />}
                    Continue
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="text-center py-4">
                <div className="mx-auto mb-4 w-14 h-14 rounded-full flex items-center justify-center" style={{ background: 'rgba(22,163,74,0.12)', color: '#16A34A' }}>
                  <Check size={28} />
                </div>
                <h1 className="type-h1 mb-2" style={{ color: '#0A0A0A' }}>You're All Set!</h1>
                <p className="type-body mb-5" style={{ color: '#5C5C5A' }}>
                  Your salon is ready. Start exploring Keeng and manage your salon operations in one place.
                </p>
              </div>
              <div className="rounded-2xl p-4 mb-4 text-[13px] leading-relaxed" style={{ background: '#FAFAF9', color: '#3F3F3D', border: '1px solid rgba(10,10,10,0.08)' }}>
                <p className="mb-2">By using Keeng you confirm that {salonName} is authorised to offer the services in this catalogue, that prices and GST details are accurate, and that customer bookings will be honoured as listed.</p>
                <p>You agree to keep login details private, use the platform for salon operations only, and follow applicable tax and consumer rules for the services you sell.</p>
              </div>
              {error && (
                <p className="text-[13px] rounded-xl px-3 py-2.5 mb-3" style={{ color: '#B42318', background: 'rgba(180,35,24,0.08)' }}>{error}</p>
              )}
              {unassignedServices.length > 0 && (
                <button type="button" onClick={() => go(5)} className="type-label w-full mb-3" style={ghostBtn}>
                  Return to service allocation
                </button>
              )}
              <label className="flex items-start gap-2.5 cursor-pointer mb-5">
                <input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} className="mt-1" />
                <span className="text-[13px] leading-snug" style={{ color: '#3F3F3D' }}>
                  I accept the Keeng terms of use and confirm the salon catalogue is ready.
                </span>
              </label>
              <button
                type="button"
                onClick={finish}
                disabled={busy}
                className="type-label w-full flex items-center justify-center gap-2 mb-3"
                style={{ background: '#16A34A', color: '#FFFFFF', borderRadius: '12px', minHeight: '54px', border: 'none', cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.7 : 1, fontSize: '15px', padding: '0 12px', textAlign: 'center' }}
              >
                {busy && <Loader2 size={16} className="animate-spin" />}
                Start My 14-Day Free Trial
              </button>
              <button type="button" onClick={() => go(7)} className="type-label w-full" style={ghostBtn}>Back</button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
