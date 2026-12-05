import { useState } from 'react'
import SearchSelect from '../../components/ui/SearchSelect'
import { useAuth } from '../../store/auth'

export function useDeskSalon() {
  const salons = useAuth(s => s.user?.salons) || []
  const selected = useAuth(s => s.salonId)
  const [picked, setPicked] = useState('')
  const salonId = selected || picked || salons[0]?.id || ''
  return { salonId, setSalonId: setPicked, salons, locked: Boolean(selected) }
}

export const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

export function SalonPicker({ salonId, setSalonId, salons, locked }) {
  if (!salons.length || locked || salons.length === 1) return null
  return (
    <SearchSelect
      value={salonId}
      onChange={setSalonId}
      options={salons.map(s => ({ value: s.id, label: s.name }))}
      placeholder="Salon"
      className="min-w-[180px]"
    />
  )
}
