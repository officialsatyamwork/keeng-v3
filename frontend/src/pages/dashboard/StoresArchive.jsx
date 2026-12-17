import { useEffect, useMemo, useState } from 'react'
import { Search, Trash2 } from 'lucide-react'
import { del, get } from '../../lib/api'
import DataTable from '../../components/ui/DataTable'

const licenseTone = {
  basic: { bg: 'rgba(138,138,135,0.14)', color: 'var(--ink-subtle)' },
  pro: { bg: 'rgba(6,118,71,0.12)', color: 'var(--success)' },
  plus: { bg: 'rgba(10,10,10,0.08)', color: 'var(--text-primary)' },
}

function fmtRenewal(value) {
  if (!value) return '—'
  return new Date(value).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
}

export default function StoresArchive() {
  const [rows, setRows] = useState(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let stop = false
    get('/salons?includeInactive=false')
      .then(salons => { if (!stop) setRows(salons) })
      .catch(e => { if (!stop) setError(e.message) })
    return () => { stop = true }
  }, [])

  const stores = useMemo(() => {
    const list = (rows || []).filter(s => s.status === 'active')
    const q = query.trim().toLowerCase()
    if (!q) return list
    return list.filter(s => {
      const name = (s.name || '').toLowerCase()
      const biz = (s.businessName || '').toLowerCase()
      const city = (s.city || '').toLowerCase()
      return name.includes(q) || biz.includes(q) || city.includes(q)
    })
  }, [rows, query])

  const removeStore = async (s) => {
    if (!window.confirm(`Remove “${s.name}” from the archive? It will be deactivated.`)) return
    setError('')
    try {
      await del(`/salons/${s.id}`)
      setRows(list => (list || []).map(row => row.id === s.id ? { ...row, status: 'inactive' } : row))
    } catch (e) {
      setError(e.message)
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="type-h2 text-fg">Store archive</h2>
        <p className="type-body text-fg-2 mt-1">Search by store name or city.</p>
      </div>

      <div className="relative">
        <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Store name or city…"
          className="input-field pl-11 text-[15px]"
          style={{ minHeight: 52, borderRadius: 14 }}
        />
      </div>

      {error && (
        <p role="alert" className="text-[13px] rounded-xl px-3 py-2.5" style={{ color: 'var(--danger)', background: 'var(--danger-soft)' }}>
          {error}
        </p>
      )}

      <DataTable
        loading={!rows && !error}
        rows={stores}
        keyField="id"
        empty="No store matches that name."
        columns={[
          {
            key: 'store',
            label: 'Store',
            render: s => (
              <div>
                <p className="font-semibold text-fg">{s.name}</p>
                <p className="text-fg-muted text-xs">{[s.address, s.city].filter(Boolean).join(', ') || '—'}</p>
              </div>
            ),
          },
          {
            key: 'license',
            label: 'License',
            render: s => {
              const plan = (s.licensePlan || 'basic').toLowerCase()
              const tone = licenseTone[plan] || licenseTone.basic
              return <span className="badge capitalize" style={{ background: tone.bg, color: tone.color }}>{plan}</span>
            },
          },
          { key: 'staff', label: 'Staff', render: s => s.staff ?? 0 },
          {
            key: 'status',
            label: 'Status',
            render: s => (
              <span
                className="badge capitalize"
                style={s.status === 'active'
                  ? { background: 'var(--success-soft)', color: 'var(--success)' }
                  : { background: 'var(--surface)', color: 'var(--text-muted)' }}
              >
                {s.status}
              </span>
            ),
          },
          { key: 'renewal', label: 'Renewal', render: s => fmtRenewal(s.renewalAt) },
          {
            key: 'actions',
            label: '',
            align: 'right',
            render: s => (
              <button
                type="button"
                title={`Remove ${s.name}`}
                onClick={e => { e.stopPropagation(); removeStore(s) }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[12px] font-medium"
                style={{ color: 'var(--danger)' }}
              >
                <Trash2 size={13} /> Remove
              </button>
            ),
          },
        ]}
      />
    </div>
  )
}
