import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { get, patch } from '../../lib/api'
import ServicePicker from '../../components/ui/ServicePicker'
import useOverlayLock from '../../hooks/useOverlayLock'

export default function ModifyDialog({ row, onClose, onSaved }) {
  const currentIds = (row._parts || [row]).map(part => part.serviceId).filter(Boolean)
  const [serviceIds, setServiceIds] = useState(currentIds)
  const [services, setServices] = useState([])
  const [categories, setCategories] = useState([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useOverlayLock(true)

  useEffect(() => {
    Promise.all([
      get(`/services?salonId=${row.salonId}`).catch(() => []),
      get(`/service-categories?salonId=${row.salonId}`).catch(() => []),
    ]).then(([nextServices, nextCategories]) => {
      setServices(nextServices)
      setCategories(nextCategories)
    }).catch(err => setError(err.message))
  }, [row.salonId])

  const save = async (e) => {
    e.preventDefault()
    if (!serviceIds.length) {
      setError('Choose at least one service')
      return
    }
    setSaving(true)
    setError('')
    try {
      await patch(`/appointments/${row.id}`, { serviceIds })
      onSaved()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[env(safe-area-inset-top,0px)]" onClick={onClose}>
      <form onSubmit={save} onClick={e => e.stopPropagation()} className="glass-card rounded-t-2xl sm:rounded-2xl w-full max-w-lg max-h-[100dvh] sm:max-h-[min(90dvh,100%)] flex flex-col overflow-hidden">
        <div className="flex-none flex items-center justify-between px-5 pt-5 pb-3">
          <p className="text-fg font-semibold">Add Service</p>
          <button type="button" onClick={onClose} aria-label="Close" className="btn-icon-close"><X size={17} strokeWidth={2.25} /></button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 pb-4 space-y-3">
        <p className="text-[13px] text-fg-2">{row.customerName} · {row.serviceName}</p>
        {error && <p className="text-[13px]" style={{ color: 'var(--danger)' }}>{error}</p>}
        <ServicePicker
          services={services}
          categories={categories}
          selectedIds={serviceIds}
          onChange={serviceId => {
            setServiceIds(list => (
              list.some(id => String(id) === String(serviceId))
                ? list.filter(id => String(id) !== String(serviceId))
                : [...list, serviceId]
            ))
            if (error === 'Choose at least one service') setError('')
          }}
          emptyHint="No services yet. Add one under Services first."
        />
        </div>
        <div className="flex-none px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]" style={{ borderTop: '1px solid var(--border)' }}>
          <button disabled={saving} className="btn-primary w-full py-2.5 rounded-xl text-sm">{saving ? 'Saving…' : 'Save services'}</button>
        </div>
      </form>
    </div>
  )
}
