import { useCallback, useEffect, useMemo, useState } from 'react'
import { get } from '../../lib/api'
import DataTable from '../../components/ui/DataTable'
import { useDeskSalon } from './useDeskSalon.jsx'

export default function SuppliersPage() {
  const desk = useDeskSalon()
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    if (!desk.salonId) return
    get(`/products?salonId=${desk.salonId}`).then(setRows).catch(err => setError(err.message))
  }, [desk.salonId])
  useEffect(load, [load])

  const suppliers = useMemo(() => {
    const map = new Map()
    for (const row of rows || []) {
      const name = String(row.supplier || '').trim()
      if (!name) continue
      const current = map.get(name) || { id: name, name, products: 0 }
      current.products += 1
      map.set(name, current)
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [rows])

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[20px] font-bold text-fg">Suppliers</h2>
        <p className="text-[13px] text-fg-muted">Supplier names come from the products in Inventory.</p>
      </div>
      {error && <p role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
      <DataTable
        rows={rows ? suppliers : null}
        empty="No suppliers yet."
        columns={[
          { key: 'name', label: 'Supplier' },
          { key: 'products', label: 'Products' },
        ]}
      />
    </div>
  )
}
