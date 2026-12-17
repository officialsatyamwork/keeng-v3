import { useCallback, useEffect, useMemo, useState } from 'react'
import QRCode from 'qrcode'
import { Copy, ExternalLink, FolderPlus, Plus, Search, Sparkles, Trash2, X } from 'lucide-react'
import { del, get, patch, post } from '../../lib/api'
import { categoryIcon, categoryShortName } from '../../data/serviceCatalogue'
import { cataloguePublicUrl, catalogueToken } from '../../lib/paths'
import { useAuth } from '../../store/auth'
import { SalonPicker, inr, useDeskSalon } from './useDeskSalon.jsx'

const emptyService = { name: '', categoryId: '', durationMinutes: 30, price: '', gstRate: 18 }
const emptyCategory = { name: '', icon: 'sparkles', sortOrder: 0 }

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between gap-2 mb-1.5">
        <span className="text-[12px] font-medium text-fg">{label}</span>
        {hint && <span className="text-[11px] text-fg-muted">{hint}</span>}
      </span>
      {children}
    </label>
  )
}

export default function ServicesPage() {
  const user = useAuth(s => s.user)
  const role = user?.role
  const publicKey = catalogueToken(user)
  const publicUrl = cataloguePublicUrl(publicKey)
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!publicUrl) { setQr(''); return }
    let live = true
    QRCode.toDataURL(publicUrl, { width: 168, margin: 1 }).then(url => { if (live) setQr(url) }).catch(() => { if (live) setQr('') })
    return () => { live = false }
  }, [publicUrl])
  const catalogue = role !== 'staff'
  const desk = useDeskSalon()
  const [categories, setCategories] = useState(null)
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [formError, setFormError] = useState('')
  const [open, setOpen] = useState(false)
  const [catOpen, setCatOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(emptyService)
  const [catForm, setCatForm] = useState(emptyCategory)
  const [saving, setSaving] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [filterCategory, setFilterCategory] = useState('all')
  const [query, setQuery] = useState('')

  const load = useCallback(() => {
    if (!desk.salonId) return
    const q = `salonId=${desk.salonId}`
    Promise.all([
      get(`/service-categories?${q}`).catch(() => []),
      get(`/services?${q}`),
    ]).then(([cats, services]) => {
      setCategories(cats || [])
      setRows(services || [])
      setError('')
    }).catch(e => setError(e.message))
  }, [desk.salonId])
  useEffect(load, [load])

  const hasCatalogue = (rows?.length || 0) > 0 || (categories?.length || 0) > 0

  const preview = useMemo(() => {
    const price = Number(form.price) || 0
    const gst = Number(form.gstRate) || 0
    const tax = Math.round((price * gst) / 100)
    return { price, tax, total: price + tax }
  }, [form.price, form.gstRate])

  const categoryFilters = useMemo(() => {
    const fromApi = (categories || [])
      .filter(cat => cat.isActive !== false)
      .map(cat => ({
        key: String(cat.id),
        name: cat.name,
        sortOrder: cat.sortOrder ?? 0,
      }))
    if (fromApi.length) {
      return fromApi.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    }
    // Fallback: derive chips from loaded services when categories API is empty.
    const seen = new Map()
    for (const row of rows || []) {
      if (row.isActive === false) continue
      const name = (row.category || '').trim() || 'General'
      const key = row.categoryId ? String(row.categoryId) : `name:${name}`
      if (!seen.has(key)) seen.set(key, { key, name, sortOrder: 999 })
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [categories, rows])

  const removeCategory = async (cat) => {
    if (!cat?.key || String(cat.key).startsWith('name:')) return
    const ok = window.confirm(`Remove category “${cat.name}” and its services from this salon?`)
    if (!ok) return
    setError('')
    try {
      await del(`/service-categories/${cat.key}`)
      if (String(filterCategory) === String(cat.key)) setFilterCategory('all')
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const removeService = async (row) => {
    const ok = window.confirm(`Remove “${row.name}” from the catalogue?`)
    if (!ok) return
    setError('')
    try {
      await del(`/services/${row.id}`)
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const filtered = useMemo(() => {
    const list = rows || []
    if (filterCategory === 'all') return list
    return list.filter(row => {
      if (row.categoryId && String(row.categoryId) === String(filterCategory)) return true
      if (String(filterCategory).startsWith('name:')) {
        return ((row.category || '').trim() || 'General') === filterCategory.slice(5)
      }
      return ((row.category || '').trim() || 'General') === String(filterCategory)
    })
  }, [rows, filterCategory])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return filtered
    return filtered.filter(row => `${row.name} ${row.category || ''}`.toLowerCase().includes(q))
  }, [filtered, query])

  const sections = useMemo(() => {
    const map = new Map()
    for (const cat of categoryFilters) {
      const icon = (categories || []).find(c => String(c.id) === String(cat.key))?.icon
      map.set(String(cat.key), { key: cat.key, name: cat.name, icon, items: [] })
    }
    for (const row of visible) {
      const key = row.categoryId ? String(row.categoryId) : `name:${(row.category || '').trim() || 'General'}`
      if (!map.has(key)) map.set(key, { key, name: (row.category || '').trim() || 'General', icon: 'sparkles', items: [] })
      map.get(key).items.push(row)
    }
    return [...map.values()].filter(section => section.items.length)
  }, [visible, categoryFilters, categories])

  const openEdit = (row) => {
    setEditing(row.id)
    setForm({
      name: row.name,
      categoryId: row.categoryId || '',
      durationMinutes: row.durationMinutes,
      price: row.price,
      gstRate: row.gstRate ?? 18,
    })
    setFormError('')
    setOpen(true)
  }

  const close = () => {
    setOpen(false)
    setEditing(null)
    setForm(emptyService)
    setFormError('')
  }

  const closeCat = () => {
    setCatOpen(false)
    setCatForm(emptyCategory)
    setFormError('')
  }

  const saveCategory = async (e) => {
    e.preventDefault()
    if (!desk.salonId) return
    setSaving(true)
    setFormError('')
    try {
      await post('/service-categories', {
        salonId: desk.salonId,
        name: catForm.name.trim(),
        icon: catForm.icon || 'sparkles',
        sortOrder: Number(catForm.sortOrder) || 0,
      })
      closeCat()
      load()
    } catch (err) {
      setFormError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const save = async (e) => {
    e.preventDefault()
    setSaving(true)
    setFormError('')
    setError('')
    try {
      const selected = (categories || []).find(c => String(c.id) === String(form.categoryId))
      const body = {
        name: form.name.trim(),
        categoryId: form.categoryId || null,
        category: selected?.name || 'General',
        durationMinutes: Number(form.durationMinutes),
        price: Number(form.price),
        gstRate: Number(form.gstRate),
      }
      if (editing) await patch(`/services/${editing}`, body)
      else await post('/services', { ...body, salonId: desk.salonId })
      close()
      load()
    } catch (err) {
      setFormError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const toggle = async (row) => {
    try {
      await patch(`/services/${row.id}`, { isActive: !row.isActive })
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const installSample = async () => {
    if (!desk.salonId) return
    setInstalling(true)
    setError('')
    setNotice('')
    try {
      const result = await post(`/services/install-sample?salonId=${desk.salonId}`, {})
      setNotice(
        `Added ${result.categoriesCreated} categories and ${result.servicesCreated} services.`
        + (result.categoriesCreated + result.servicesCreated === 0 ? ' Everything from the sample list is already here.' : ''),
      )
      load()
    } catch (err) {
      setError(err.message)
    } finally {
      setInstalling(false)
    }
  }

  const clearCatalogue = async () => {
    if (!desk.salonId || !hasCatalogue) return
    const ok = window.confirm('Remove the entire catalogue for this salon? Categories and services will be deleted.')
    if (!ok) return
    setClearing(true)
    setError('')
    setNotice('')
    try {
      for (const cat of categories || []) {
        await del(`/service-categories/${cat.id}`)
      }
      const leftover = await get(`/services?salonId=${desk.salonId}`)
      for (const service of leftover || []) {
        await del(`/services/${service.id}`)
      }
      setFilterCategory('all')
      setNotice('Catalogue removed.')
      load()
    } catch (err) {
      setError(err.message)
      load()
    } finally {
      setClearing(false)
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-[13px] text-fg-muted">The catalogue price is the salon list price, before GST.</p>
      {publicUrl && (
        <div className="rounded-2xl p-4 flex flex-wrap items-center gap-4" style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}>
          {qr ? <img src={qr} alt="Customer catalogue QR" className="w-[84px] h-[84px] rounded-xl" /> : <div className="w-[84px] h-[84px] rounded-xl" style={{ background: 'var(--surface)' }} />}
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-semibold text-fg">Customer catalogue</p>
            <p className="text-[12px] text-fg-muted mt-0.5">Customers scan this QR to open the catalogue. No login.</p>
            <p className="text-[12px] text-fg mt-1 break-all">{publicUrl}</p>
            <div className="flex flex-wrap gap-2 mt-2">
              <button
                type="button"
                className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] inline-flex items-center gap-1.5"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(publicUrl)
                    setCopied(true)
                    setTimeout(() => setCopied(false), 1500)
                  } catch { /* clipboard may be blocked */ }
                }}
              >
                <Copy size={13} /> {copied ? 'Copied' : 'Copy link'}
              </button>
              <a href={publicUrl} target="_blank" rel="noreferrer" className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] inline-flex items-center gap-1.5">
                <ExternalLink size={13} /> Open catalogue
              </a>
            </div>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <SalonPicker {...desk} />
        {catalogue && hasCatalogue ? (
          <button
            type="button"
            onClick={clearCatalogue}
            disabled={!desk.salonId || clearing}
            className="btn-ghost px-3 py-2 rounded-xl text-sm inline-flex items-center gap-1.5"
            style={{ color: 'var(--danger)' }}
          >
            <Trash2 size={15} /> {clearing ? 'Removing…' : 'Remove catalogue'}
          </button>
        ) : catalogue ? (
          <button
            type="button"
            onClick={installSample}
            disabled={!desk.salonId || installing}
            className="btn-ghost px-3 py-2 rounded-xl text-sm inline-flex items-center gap-1.5"
          >
            <Sparkles size={15} /> {installing ? 'Loading…' : 'Load sample catalogue'}
          </button>
        ) : null}
        {catalogue && <button
          type="button"
          onClick={() => { setCatForm(emptyCategory); setFormError(''); setCatOpen(true) }}
          disabled={!desk.salonId}
          className="btn-ghost px-3 py-2 rounded-xl text-sm inline-flex items-center gap-1.5"
        >
          <FolderPlus size={15} /> Add category
        </button>}
        {catalogue && <button
          type="button"
          onClick={() => {
            setEditing(null)
            setForm({
              ...emptyService,
              categoryId: (categories || [])[0]?.id || '',
            })
            setFormError('')
            setOpen(true)
          }}
          disabled={!desk.salonId}
          className="btn-primary ml-auto px-3 py-2 rounded-xl text-sm inline-flex items-center gap-1.5"
        >
          <Plus size={15} /> Add service
        </button>}
      </div>

      {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
      {notice && <p className="text-sm text-fg-2">{notice}</p>}

      <div className="relative">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-muted pointer-events-none" />
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search services or categories"
          aria-label="Search catalogue"
          className="input-field pl-9 text-sm py-2 w-full"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1.5 overflow-x-auto pb-0.5 flex-1 min-w-0">
          <button
            type="button"
            onClick={() => setFilterCategory('all')}
            className="px-3 py-1.5 rounded-full text-[12.5px] font-medium whitespace-nowrap"
            style={filterCategory === 'all'
              ? { background: 'var(--brand)', color: '#fff' }
              : { background: 'var(--surface)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
          >
            All
          </button>
          {categoryFilters.map(cat => {
            const active = String(filterCategory) === String(cat.key)
            return (
              <button
                key={cat.key}
                type="button"
                onClick={() => setFilterCategory(cat.key)}
                className="px-3 py-1.5 rounded-full text-[12.5px] font-medium whitespace-nowrap"
                style={active
                  ? { background: 'var(--brand)', color: '#fff' }
                  : { background: 'var(--surface)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
              >
                {categoryShortName(cat.name)}
              </button>
            )
          })}
        </div>
        {catalogue && filterCategory !== 'all' && (
          <button
            type="button"
            onClick={() => {
              const cat = categoryFilters.find(c => String(c.key) === String(filterCategory))
              if (cat) removeCategory(cat)
            }}
            className="btn-ghost px-2.5 py-1.5 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 flex-shrink-0"
            style={{ color: 'var(--danger)' }}
          >
            <Trash2 size={13} /> Remove category
          </button>
        )}
      </div>

      {rows === null ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3" aria-busy="true">
          {[0, 1, 2, 3].map(i => <div key={i} className="h-[108px] rounded-2xl animate-pulse" style={{ background: 'var(--surface)' }} />)}
        </div>
      ) : sections.length === 0 ? (
        <div className="rounded-2xl px-6 py-14 text-center" style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}>
          <p className="text-[15px] font-semibold text-fg">{query.trim() ? 'Nothing matches that' : 'No services yet'}</p>
          <p className="text-[13px] text-fg-muted mt-1">
            {query.trim() ? 'Try another service name or clear the search.' : 'Load the sample catalogue or add the first one.'}
          </p>
        </div>
      ) : (
        <div className="space-y-7">
          {sections.map((section, index) => {
            const Icon = categoryIcon(section.icon)
            return (
              <section key={section.key}>
                <div className="flex items-baseline gap-3 mb-3">
                  <span className="text-[15px] font-semibold tabular-nums text-fg-muted">{String(index + 1).padStart(2, '0')}</span>
                  <h2 className="text-[18px] font-semibold text-fg tracking-tight">{section.name}</h2>
                  <span className="flex-1 border-b border-dashed" style={{ borderColor: 'var(--border)' }} />
                  <span className="text-[12px] font-medium text-fg-muted whitespace-nowrap">
                    {section.items.length} {section.items.length === 1 ? 'service' : 'services'}
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {section.items.map(row => (
                    <article
                      key={row.id}
                      className="rounded-2xl p-4 flex items-stretch gap-4"
                      style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-medium text-fg-muted">
                          {row.durationMinutes} min · GST {row.gstRate ?? 18}%
                          {catalogue && (
                            <>
                              {' · '}
                              <button
                                type="button"
                                onClick={() => toggle(row)}
                                className="font-semibold"
                                style={{ color: row.isActive ? 'var(--success)' : 'var(--danger)' }}
                              >
                                {row.isActive ? 'Active' : 'Hidden'}
                              </button>
                            </>
                          )}
                        </p>
                        <h3 className="text-[15px] font-semibold text-fg mt-1.5 leading-snug">{row.name}</h3>
                        <p className="text-[16px] font-bold text-fg mt-1 tabular-nums">{inr.format(row.price)}</p>
                        {catalogue && (
                          <div className="flex items-center gap-1.5 mt-3">
                            <button type="button" onClick={() => openEdit(row)} className="btn-ghost px-2.5 py-1 rounded-lg text-[12px]">
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => removeService(row)}
                              className="px-2.5 py-1 rounded-lg text-[12px] font-medium"
                              style={{ color: 'var(--danger)' }}
                            >
                              Remove
                            </button>
                          </div>
                        )}
                      </div>
                      <div
                        className="w-[72px] h-[72px] rounded-2xl flex items-center justify-center flex-shrink-0 self-center"
                        style={{ background: 'var(--surface)', color: 'var(--text-primary)' }}
                        aria-hidden="true"
                      >
                        <Icon size={26} strokeWidth={1.75} />
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      )}

      {catOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={closeCat}>
          <form
            onSubmit={saveCategory}
            onClick={e => e.stopPropagation()}
            className="w-full sm:max-w-[400px] rounded-t-2xl sm:rounded-2xl overflow-hidden"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)', boxShadow: '0 24px 64px rgba(0,0,0,0.28)' }}
          >
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3" style={{ borderBottom: '1px solid var(--border)' }}>
              <div>
                <p className="text-[16px] font-semibold text-fg">New category</p>
                <p className="text-[12px] text-fg-muted mt-1">Master group for related services.</p>
              </div>
              <button type="button" aria-label="Close" className="btn-icon-close mt-0.5" onClick={closeCat}>
                <X size={17} strokeWidth={2.25} />
              </button>
            </div>
            <div className="px-5 py-4 space-y-4">
              <Field label="Category name">
                <input
                  required
                  autoFocus
                  className="input-field text-sm"
                  placeholder="e.g. Facial & Skin Care"
                  value={catForm.name}
                  onChange={e => setCatForm(f => ({ ...f, name: e.target.value }))}
                />
              </Field>
              {formError && <p className="text-[13px]" style={{ color: 'var(--danger)' }}>{formError}</p>}
            </div>
            <div className="px-5 py-4 flex gap-2" style={{ borderTop: '1px solid var(--border)' }}>
              <button type="button" onClick={closeCat} className="btn-ghost flex-1 py-2.5 rounded-xl text-sm font-semibold">Cancel</button>
              <button disabled={saving} className="btn-primary flex-[1.4] py-2.5 rounded-xl text-sm font-semibold">
                {saving ? 'Saving…' : 'Save category'}
              </button>
            </div>
          </form>
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={close}>
          <form
            onSubmit={save}
            onClick={e => e.stopPropagation()}
            className="w-full sm:max-w-[420px] rounded-t-2xl sm:rounded-2xl overflow-hidden flex flex-col max-h-[92vh]"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)', boxShadow: '0 24px 64px rgba(0,0,0,0.28)' }}
          >
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3" style={{ borderBottom: '1px solid var(--border)' }}>
              <div>
                <p className="text-[16px] font-semibold text-fg leading-tight">{editing ? 'Edit service' : 'New service'}</p>
                <p className="text-[12px] text-fg-muted mt-1">Sub-service under a master category.</p>
              </div>
              <button type="button" aria-label="Close" className="btn-icon-close mt-0.5" onClick={close}>
                <X size={17} strokeWidth={2.25} />
              </button>
            </div>

            <div className="px-5 py-4 space-y-4 overflow-y-auto flex-1">
              <Field label="Service name">
                <input
                  required
                  autoFocus
                  className="input-field text-sm"
                  placeholder="e.g. Basic Facial"
                  value={form.name}
                  onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                />
              </Field>

              <Field label="Category">
                <select
                  required
                  className="input-field text-sm"
                  value={form.categoryId}
                  onChange={e => setForm(f => ({ ...f, categoryId: e.target.value }))}
                >
                  <option value="" disabled>Select category</option>
                  {(categories || []).map(cat => (
                    <option key={cat.id} value={cat.id}>{cat.name}</option>
                  ))}
                </select>
              </Field>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Duration" hint="minutes">
                  <input
                    required
                    type="number"
                    min="5"
                    step="5"
                    className="input-field text-sm"
                    value={form.durationMinutes}
                    onChange={e => setForm(f => ({ ...f, durationMinutes: e.target.value }))}
                  />
                </Field>
                <Field label="Price" hint="Salon list price, ₹ before GST. Not the home visit charge.">
                  <input
                    required
                    type="number"
                    min="0"
                    className="input-field text-sm"
                    placeholder="0"
                    value={form.price}
                    onChange={e => setForm(f => ({ ...f, price: e.target.value }))}
                  />
                </Field>
              </div>

              <Field label="GST" hint="%">
                <div className="flex gap-1.5">
                  {[0, 5, 12, 18].map(rate => {
                    const active = Number(form.gstRate) === rate
                    return (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => setForm(f => ({ ...f, gstRate: rate }))}
                        className="flex-1 py-2 rounded-md text-[12px] font-semibold transition-colors"
                        style={active
                          ? { background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }
                          : { background: 'var(--surface)', color: 'var(--text-2)', border: '1px solid var(--border)' }}
                      >
                        {rate}%
                      </button>
                    )
                  })}
                </div>
              </Field>

              <div
                className="rounded-xl px-3.5 py-3 grid grid-cols-3 gap-2"
                style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
              >
                <div>
                  <p className="text-[10.5px] text-fg-muted mb-0.5">Base</p>
                  <p className="text-[13px] font-semibold text-fg">{inr.format(preview.price)}</p>
                </div>
                <div>
                  <p className="text-[10.5px] text-fg-muted mb-0.5">GST</p>
                  <p className="text-[13px] font-semibold text-fg">{inr.format(preview.tax)}</p>
                </div>
                <div>
                  <p className="text-[10.5px] text-fg-muted mb-0.5">Client pays</p>
                  <p className="text-[13px] font-semibold text-fg">{inr.format(preview.total)}</p>
                </div>
              </div>

              {formError && <p className="text-[13px]" style={{ color: 'var(--danger)' }}>{formError}</p>}
            </div>

            <div className="px-5 py-4 flex gap-2" style={{ borderTop: '1px solid var(--border)' }}>
              <button type="button" onClick={close} className="btn-ghost flex-1 py-2.5 rounded-xl text-sm font-semibold">
                Cancel
              </button>
              <button disabled={saving} className="btn-primary flex-[1.4] py-2.5 rounded-xl text-sm font-semibold">
                {saving ? 'Saving…' : editing ? 'Save changes' : 'Save service'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
