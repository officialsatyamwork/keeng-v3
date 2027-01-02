import { useEffect, useState } from 'react'
import { MessageSquare } from 'lucide-react'
import { get } from '../../lib/api'
import { Field, Modal, TextInput } from '../ui/Modal'

const FALLBACK = { salesWhatsapp: '', salesEmail: 'hello@keeng.in', pricingCtaMode: 'both' }

export function digitsPhone(value) {
  const digits = String(value || '').replace(/\D/g, '')
  if (digits.length === 10) return `91${digits}`
  return digits
}

export function whatsappHref(phone, text) {
  const digits = digitsPhone(phone)
  if (!digits) return ''
  const query = text ? `?text=${encodeURIComponent(text)}` : ''
  return `https://wa.me/${digits}${query}`
}

export function usePricingContact() {
  const [contact, setContact] = useState(FALLBACK)
  useEffect(() => {
    get('/public/pricing-contact', { auth: false }).then(setContact).catch(() => setContact(FALLBACK))
  }, [])
  return contact
}

export function openPlanContact(planName, contact, setPlan) {
  const mode = contact.pricingCtaMode || 'both'
  const wa = whatsappHref(contact.salesWhatsapp, `Hi Keeng, I want the ${planName} plan.`)
  if (mode === 'whatsapp' && wa) {
    window.location.assign(wa)
    return
  }
  setPlan(planName)
}

export default function PlanContactModal({ planName, contact, onClose }) {
  const [form, setForm] = useState({
    name: '',
    phone: '',
    salon: '',
    message: `I want the ${planName} plan.`,
  })
  const [error, setError] = useState('')
  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }))
  const setPhone = (e) => setForm(f => ({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))
  const mode = contact.pricingCtaMode || 'both'
  const showForm = mode !== 'whatsapp'
  const sendOnWhatsapp = mode !== 'form'
  const summary = [
    `Hi Keeng, I want the ${planName} plan.`,
    form.name && `Name: ${form.name}`,
    form.phone && `Phone: ${form.phone}`,
    form.salon && `Salon: ${form.salon}`,
    form.message,
  ].filter(Boolean).join('\n')
  const wa = whatsappHref(contact.salesWhatsapp, summary)
  const mail = contact.salesEmail
    ? `mailto:${contact.salesEmail}?subject=${encodeURIComponent(`${planName} plan enquiry`)}&body=${encodeURIComponent(summary)}`
    : ''

  const submit = (e) => {
    e.preventDefault()
    if (form.phone.replace(/\D/g, '').length !== 10) {
      setError('Enter a 10-digit phone number.')
      return
    }
    if (sendOnWhatsapp) {
      if (!wa) {
        setError('Sales WhatsApp is not set yet. Ask the platform admin to add the number.')
        return
      }
      window.location.assign(wa)
      return
    }
    if (mail) window.location.href = mail
    onClose()
  }

  return (
    <Modal title={`${planName} plan`} subtitle="Payment is not open yet. Fill this form and tap WhatsApp us." onClose={onClose}>
      <form onSubmit={submit} className="space-y-3 pb-2">
        {showForm && (
          <>
            <Field label="Your name"><TextInput value={form.name} onChange={set('name')} autoFocus required /></Field>
            <Field label="Phone">
              <TextInput value={form.phone} onChange={setPhone} inputMode="numeric" autoComplete="tel"
                maxLength={10} minLength={10} pattern="[0-9]{10}" placeholder="10-digit mobile" required />
            </Field>
            <Field label="Salon name"><TextInput value={form.salon} onChange={set('salon')} /></Field>
            <Field label="Message">
              <textarea value={form.message} onChange={set('message')} rows={3}
                className="w-full bg-fg/5 border border-line rounded-xl px-4 py-2.5 text-fg text-sm focus:outline-none" />
            </Field>
          </>
        )}
        {error && <p role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
        <div className="sticky bottom-0 z-10 flex gap-3 pt-3 pb-1" style={{ background: 'var(--panel)' }}>
          <button type="button" onClick={onClose} className="flex-1 glass py-2.5 rounded-xl text-fg-2 text-sm font-medium">Cancel</button>
          <button type="submit"
            className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-semibold"
            style={{ background: sendOnWhatsapp ? '#25D366' : undefined, color: '#fff' }}>
            {sendOnWhatsapp && <MessageSquare size={15} />}
            {sendOnWhatsapp ? 'WhatsApp us' : 'Send email'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
