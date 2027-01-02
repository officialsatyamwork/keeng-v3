import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, FolderPlus, Pencil, Plus, Search, Trash2, Users, X } from 'lucide-react'
import { del, get, patch, post, put } from '../../lib/api'
import useOverlayLock from '../../hooks/useOverlayLock'
import { categoryShortName, inferForWhom } from '../../data/serviceCatalogue'
import CategoryIcon from './CategoryIcon'
import { inr } from '../../pages/dashboard/useDeskSalon.jsx'

const SERVICE_GST_RATE = 5
const DURATIONS = [15, 20, 30, 45, 60, 90, 120]

function durationOptions(current) {
  const minutes = Number(current)
  const list = DURATIONS.includes(minutes) || !minutes ? [...DURATIONS] : [...DURATIONS, minutes]
  return list.sort((a, b) => a - b)
}
const emptyService = {
  name: '',
  categoryId: '',
  durationMinutes: 30,
  price: '',
  compareAtPrice: '',
  gstRate: SERVICE_GST_RATE,
  gstIncluded: true,
  forWhom: 'all',
  description: '',
}

function namesMatch(a, b) {
  return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()
}

function staffCanTake(person, service) {
  const audience = person?.clientAudience || 'all'
  const who = service?.forWhom || 'all'
  if (audience === 'women' && who === 'men') return false
  if (audience === 'men' && who === 'women') return false
  return true
}

function staffHasService(person, serviceId) {
  return (person?.serviceIds || []).some(id => String(id) === String(serviceId))
}

function servicePriceLabel(row) {
  const sale = Number(row?.price) || 0
  const original = Number(row?.compareAtPrice) || 0
  if (original > sale) return `${inr.format(sale)} ${inr.format(original)}`
  return inr.format(sale)
}

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between gap-2 mb-1.5">
        <span className="text-[12px] font-medium text-fg">{label}</span>
        {hint && <span className="hidden sm:inline text-[11px] text-fg-muted">{hint}</span>}
      </span>
      {children}
    </label>
  )
}

export default function CatalogueSetup({ salonId, canEdit = true, compact = false, includeManagers = false, onChange, showAllocationWarnings = true }) {
  const [suggestions, setSuggestions] = useState([])
  const [categories, setCategories] = useState(null)
  const [services, setServices] = useState(null)
  const [staff, setStaff] = useState(null)
  const [query, setQuery] = useState('')
  const [openKey, setOpenKey] = useState('')
  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')
  const [priceError, setPriceError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [serviceOpen, setServiceOpen] = useState(false)
  const [categoryOpen, setCategoryOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(emptyService)
  const [categoryName, setCategoryName] = useState('')
  const [staffFor, setStaffFor] = useState(null)
  const [staffError, setStaffError] = useState('')
  const [staffSaving, setStaffSaving] = useState('')
  const priceRef = useRef(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const load = useCallback(async () => {
    if (!salonId) return
    const q = `salonId=${salonId}`
    try {
      const [packs, cats, rows, people] = await Promise.all([
        get('/catalogue-suggestions').catch(() => []),
        get(`/service-categories?${q}`).catch(() => []),
        get(`/services?${q}`),
        get(`/staff?${q}${includeManagers ? '&includeManagers=true' : ''}`).catch(() => []),
      ])
      setSuggestions(packs || [])
      setCategories(cats || [])
      setServices(rows || [])
      setStaff(people || [])
      setError('')
      onChangeRef.current?.()
    } catch (err) {
      setError(err.message)
    }
  }, [salonId, includeManagers])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!serviceOpen) return undefined
    const id = requestAnimationFrame(() => {
      priceRef.current?.focus()
      priceRef.current?.select()
    })
    return () => cancelAnimationFrame(id)
  }, [serviceOpen])

  useOverlayLock(serviceOpen || Boolean(staffFor) || categoryOpen)

  const salonNames = useMemo(
    () => new Set((services || []).map(row => String(row.name || '').trim().toLowerCase())),
    [services],
  )

  const tiles = useMemo(() => {
    const used = new Set()
    const fromSuggestions = (suggestions || []).map(pack => {
      const match = (categories || []).find(cat => namesMatch(cat.name, pack.label) || namesMatch(cat.name, pack.name))
      if (match) used.add(String(match.id))
      const count = match
        ? (services || []).filter(row => String(row.categoryId) === String(match.id)).length
        : 0
      return {
        key: match ? String(match.id) : `suggest:${pack.label}`,
        id: match?.id || null,
        name: match?.name || pack.label,
        label: pack.label,
        icon: match?.icon || pack.icon,
        sortOrder: pack.sortOrder ?? 0,
        selected: Boolean(match),
        count,
        suggestion: pack,
      }
    })
    const extras = (categories || [])
      .filter(cat => !used.has(String(cat.id)))
      .map(cat => ({
        key: String(cat.id),
        id: cat.id,
        name: cat.name,
        label: categoryShortName(cat.name),
        icon: cat.icon,
        sortOrder: cat.sortOrder ?? 999,
        selected: true,
        count: (services || []).filter(row => String(row.categoryId) === String(cat.id)).length,
        suggestion: null,
      }))
    return [...fromSuggestions, ...extras].sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label))
  }, [suggestions, categories, services])

  const openTile = tiles.find(tile => (
    tile.key === openKey
    || (tile.id && String(tile.id) === String(openKey))
    || `suggest:${tile.label}` === openKey
  )) || null

  const searchHits = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const hits = []
    for (const pack of suggestions || []) {
      for (const item of pack.services || []) {
        if (!String(item.name || '').toLowerCase().includes(q)) continue
        hits.push({
          kind: salonNames.has(String(item.name).toLowerCase()) ? 'owned' : 'suggestion',
          name: item.name,
          category: pack.label,
          durationMinutes: item.durationMinutes,
          price: item.price,
          forWhom: item.forWhom,
          pack,
        })
      }
    }
    for (const row of services || []) {
      if (!`${row.name} ${row.category || ''}`.toLowerCase().includes(q)) continue
      if (hits.some(hit => namesMatch(hit.name, row.name))) continue
      hits.push({
        kind: 'owned',
        name: row.name,
        category: row.category,
        durationMinutes: row.durationMinutes,
        price: row.price,
        row,
      })
    }
    return hits
  }, [query, suggestions, services, salonNames])

  const ensureCategory = async (tile) => {
    if (tile.id) return tile.id
    const created = await post('/service-categories', {
      salonId,
      name: tile.label,
      icon: tile.icon || 'sparkles',
      sortOrder: tile.sortOrder || 0,
    })
    return created.id
  }

  const openCategory = async (tile) => {
    setError('')
    try {
      let id = tile.id
      if (canEdit && !id) {
        id = await ensureCategory(tile)
        await load()
      }
      setOpenKey(id ? String(id) : tile.key)
    } catch (err) {
      setError(err.message)
    }
  }

  const startAdd = ({ name = '', categoryId = '', durationMinutes = 30, price = '', description = '', forWhom = '' } = {}) => {
    const categoryName = (categories || []).find(cat => String(cat.id) === String(categoryId || openTile?.id))?.name || openTile?.label || ''
    setEditing(null)
    setForm({
      ...emptyService,
      name,
      categoryId: categoryId || openTile?.id || (categories || [])[0]?.id || '',
      durationMinutes,
      price,
      description,
      forWhom: forWhom || inferForWhom(name, categoryName),
    })
    setFormError('')
    setPriceError(false)
    setServiceOpen(true)
  }

  const startEdit = (row) => {
    setEditing(row.id)
    setForm({
      name: row.name,
      categoryId: row.categoryId || '',
      durationMinutes: row.durationMinutes,
      price: row.price,
      compareAtPrice: row.compareAtPrice ?? '',
      gstRate: SERVICE_GST_RATE,
      gstIncluded: row.gstIncluded !== false,
      forWhom: row.forWhom || inferForWhom(row.name, row.category),
      description: row.description || '',
    })
    setFormError('')
    setPriceError(false)
    setServiceOpen(true)
  }

  const saveService = async (e) => {
    e.preventDefault()
    if (!salonId) return
    const name = form.name.trim()
    if (!name) { setFormError('Enter a service name'); return }
    if (form.price === '' || form.price == null || Number.isNaN(Number(form.price))) {
      setPriceError(true)
      setFormError('Enter a price')
      return
    }
    if (form.compareAtPrice !== '' && form.compareAtPrice != null && Number(form.compareAtPrice) <= Number(form.price)) {
      setPriceError(true)
      setFormError('Original price must be higher than the selling price')
      return
    }
    setPriceError(false)
    if (salonNames.has(name.toLowerCase()) && !(editing && namesMatch((services || []).find(row => row.id === editing)?.name, name))) {
      setFormError('A service with this name already exists')
      return
    }
    setSaving(true)
    setFormError('')
    try {
      let categoryId = form.categoryId
      if (!categoryId && openTile) categoryId = await ensureCategory(openTile)
      const selected = (categories || []).find(cat => String(cat.id) === String(categoryId))
      const body = {
        name,
        categoryId: categoryId || null,
        category: selected?.name || openTile?.label || 'General',
        durationMinutes: Number(form.durationMinutes),
        price: Number(form.price),
        compareAtPrice: form.compareAtPrice === '' || form.compareAtPrice == null ? null : Number(form.compareAtPrice),
        gstRate: SERVICE_GST_RATE,
        gstIncluded: Boolean(form.gstIncluded),
        forWhom: form.forWhom || 'all',
        description: form.description.trim() || null,
      }
      if (editing) await patch(`/services/${editing}`, body)
      else await post('/services', { ...body, salonId })
      setServiceOpen(false)
      setEditing(null)
      load()
    } catch (err) {
      setFormError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const saveCategory = async (e) => {
    e.preventDefault()
    const name = categoryName.trim()
    if (!name) { setFormError('Enter a category name'); return }
    setSaving(true)
    setFormError('')
    try {
      const created = await post('/service-categories', {
        salonId,
        name,
        icon: 'sparkles',
        sortOrder: 200,
      })
      setCategoryOpen(false)
      setCategoryName('')
      setOpenKey(String(created.id))
      load()
    } catch (err) {
      setFormError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const removeService = async (row) => {
    if (!window.confirm(`Remove “${row.name}” from the catalogue?`)) return
    setError('')
    try {
      await del(`/services/${row.id}`)
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const removeCategory = async (tile) => {
    if (!tile.id) return
    if (!window.confirm(`Remove “${tile.label}” and its services from this salon?`)) return
    setError('')
    try {
      await del(`/service-categories/${tile.id}`)
      if (openKey === tile.key) setOpenKey('')
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const toggleActive = async (row) => {
    try {
      await patch(`/services/${row.id}`, { isActive: !row.isActive })
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const openStaff = (row) => {
    setStaffFor(row)
    setStaffError('')
    setStaffSaving('')
  }

  const openBulkStaff = (title, rows) => {
    const active = (rows || []).filter(row => row && row.isActive !== false && row.id)
    if (!active.length) return
    setStaffFor({ bulk: true, name: title, services: active })
    setStaffError('')
    setStaffSaving('')
  }

  const assignServices = async (person, rows) => {
    if (!salonId || !person?.userId) return
    const takeable = (rows || []).filter(row => row?.id && staffCanTake(person, row))
    if (!takeable.length) {
      setStaffError('This person cannot take these services')
      return
    }
    const alreadyAdded = takeable.every(row => staffHasService(person, row.id))
    const drop = new Set(takeable.map(row => String(row.id)))
    const nextIds = alreadyAdded
      ? (person.serviceIds || []).filter(id => !drop.has(String(id)))
      : [...new Set([...(person.serviceIds || []).map(String), ...takeable.map(row => String(row.id))])]
    setStaffSaving(String(person.userId))
    setStaffError('')
    try {
      await put(`/staff/${person.userId}/skills`, {
        salonId,
        serviceIds: nextIds,
        skillTags: person.skillTags || [],
        clientAudience: person.clientAudience || 'all',
      })
      await load()
    } catch (err) {
      setStaffError(err.message)
    } finally {
      setStaffSaving('')
    }
  }

  const toggleStaffService = async (person, row) => {
    if (!salonId || !person?.userId || !row?.id) return
    const assigned = staffHasService(person, row.id)
    const nextIds = assigned
      ? (person.serviceIds || []).filter(id => String(id) !== String(row.id))
      : [...(person.serviceIds || []), row.id]
    setStaffSaving(String(person.userId))
    setStaffError('')
    try {
      await put(`/staff/${person.userId}/skills`, {
        salonId,
        serviceIds: nextIds,
        skillTags: person.skillTags || [],
        clientAudience: person.clientAudience || 'all',
      })
      await load()
    } catch (err) {
      setStaffError(err.message)
    } finally {
      setStaffSaving('')
    }
  }

  const categoryServices = useMemo(() => {
    if (!openTile?.id) return []
    return (services || []).filter(row => String(row.categoryId) === String(openTile.id))
  }, [openTile, services])

  const unusedSuggestions = useMemo(() => {
    const pack = openTile?.suggestion
    if (!pack) return []
    return (pack.services || []).filter(item => !salonNames.has(String(item.name).toLowerCase()))
  }, [openTile, salonNames])

  const assignedIds = useMemo(() => {
    const ids = new Set()
    for (const person of staff || []) {
      for (const id of person.serviceIds || []) ids.add(String(id))
    }
    return ids
  }, [staff])
  const unallocated = useMemo(
    () => (services || []).filter(row => row.isActive !== false && !assignedIds.has(String(row.id))),
    [services, assignedIds],
  )
  const unallocatedIds = useMemo(() => new Set(unallocated.map(row => String(row.id))), [unallocated])

  if (!salonId) return <p className="text-sm text-fg-muted">No salon is linked to this account yet.</p>
  if (categories === null || services === null || staff === null) {
    return <div className="rounded-2xl h-40 animate-pulse" style={{ background: 'var(--surface)' }} />
  }

  return (
    <div className="space-y-4">
      {!compact && (
        <div>
          <h2 className="text-[22px] font-semibold text-fg tracking-tight">Salon catalogue</h2>
          <p className="text-[13px] text-fg-muted mt-0.5">Pick the categories you offer, then add only the services you provide.</p>
        </div>
      )}

      {showAllocationWarnings && unallocated.length > 0 && (
        <div className="rounded-2xl px-4 py-3" style={{ background: 'var(--danger-soft, #FDECEC)', border: '1px solid var(--danger)' }}>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-[13px] font-medium" style={{ color: 'var(--danger)' }}>Service not allocated</p>
              <p className="text-[12px] mt-0.5" style={{ color: 'var(--danger)' }}>
                {unallocated.map(row => row.name).join(', ')}. Assign each service, or give all of them to one staff member.
              </p>
            </div>
            {canEdit && (
              <button type="button" onClick={() => openBulkStaff('All services', unallocated)} className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] whitespace-nowrap shrink-0">
                Assign all to one staff
              </button>
            )}
          </div>
        </div>
      )}

      {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-muted pointer-events-none" />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search services across every category"
            aria-label="Search catalogue"
            className="input-field pl-9 text-sm py-2 w-full"
          />
        </div>
        {canEdit && (
          <div className="flex gap-2">
            <button type="button" onClick={() => { setCategoryName(''); setFormError(''); setCategoryOpen(true) }} className="btn-ghost px-3 py-2 rounded-xl text-sm inline-flex items-center gap-1.5">
              <FolderPlus size={15} /> Category
            </button>
            <button type="button" onClick={() => startAdd()} className="btn-primary px-3 py-2 rounded-xl text-sm inline-flex items-center gap-1.5">
              <Plus size={15} /> Add service
            </button>
          </div>
        )}
      </div>

      {query.trim() ? (
        <div className="rounded-2xl overflow-hidden" style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}>
          {searchHits.length === 0 ? (
            <div className="p-5">
              <p className="text-sm text-fg">No service named “{query.trim()}”.</p>
              {canEdit && (
                <button type="button" onClick={() => startAdd({ name: query.trim() })} className="btn-primary mt-3 px-3 py-2 rounded-xl text-sm">
                  Add “{query.trim()}”
                </button>
              )}
            </div>
          ) : searchHits.map(hit => (
            <div key={`${hit.kind}-${hit.category}-${hit.name}`} className="px-4 py-3 flex flex-wrap items-center gap-3" style={{ borderBottom: '1px solid var(--border)' }}>
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-medium text-fg">{hit.name}</p>
                <p className="text-[12px] text-fg-muted">
                  {hit.kind === 'suggestion'
                    ? `${hit.category} · ${hit.durationMinutes} min`
                    : `${hit.category} · ${hit.durationMinutes} min · ${servicePriceLabel(hit)}`}
                </p>
              </div>
              {hit.kind === 'suggestion' && canEdit ? (
                <button
                  type="button"
                  className="btn-primary px-3 py-1.5 rounded-lg text-[12px]"
                  onClick={async () => {
                    const tile = tiles.find(item => item.label === hit.category) || { label: hit.category, icon: hit.pack?.icon, sortOrder: hit.pack?.sortOrder }
                    const categoryId = await ensureCategory(tile)
                    await load()
                    startAdd({ name: hit.name, categoryId, durationMinutes: hit.durationMinutes, forWhom: hit.forWhom })
                  }}
                >
                  Add
                </button>
              ) : (
                <span className="text-[12px] text-fg-muted">Already in catalogue</span>
              )}
            </div>
          ))}
        </div>
      ) : openTile ? (
        <div className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
            <div className="flex items-center justify-between gap-2 sm:contents">
              <button type="button" onClick={() => setOpenKey('')} className="btn-ghost px-3 py-2 rounded-xl text-sm inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                <ArrowLeft size={15} /> Categories
              </button>
              {canEdit && openTile.id && (
                <button type="button" onClick={() => removeCategory(openTile)} className="btn-ghost px-3 py-2 rounded-xl text-sm shrink-0 whitespace-nowrap sm:order-last" style={{ color: 'var(--danger)' }}>
                  Remove category
                </button>
              )}
            </div>
            <div className="min-w-0 sm:flex-1">
              <p className="text-[16px] sm:text-[18px] font-semibold text-fg leading-tight truncate">{openTile.label}</p>
              <p className="text-[12px] text-fg-muted whitespace-nowrap">{categoryServices.length} service{categoryServices.length === 1 ? '' : 's'} in this salon</p>
            </div>
            {canEdit && categoryServices.some(row => row.isActive !== false) && (
              <button type="button" onClick={() => openBulkStaff(openTile.label, categoryServices)} className="btn-ghost px-3 py-2 rounded-xl text-sm whitespace-nowrap">
                Assign all to one staff
              </button>
            )}
          </div>

          {categoryServices.length > 0 && (
            <div className="rounded-2xl overflow-hidden" style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}>
              {categoryServices.map(row => {
                const holders = (staff || []).filter(person => staffHasService(person, row.id))
                return (
                <div key={row.id} className="px-3 py-3 sm:px-4 sm:flex sm:items-center sm:gap-3" style={{ borderBottom: '1px solid var(--border)' }}>
                  <div className="min-w-0 sm:flex-1">
                    <p className="text-[14px] font-medium text-fg leading-snug break-words">{row.name}</p>
                    <p className="text-[12px] text-fg-muted mt-0.5 leading-snug">
                      {servicePriceLabel(row)} · {row.durationMinutes} min · {row.forWhom === 'women' ? 'Women' : row.forWhom === 'men' ? 'Men' : 'All'} · {row.gstIncluded ? 'Including GST 5%' : 'Excluding GST 5%'} · {row.isActive === false ? 'Inactive' : 'Active'}
                    </p>
                    {row.description && <p className="text-[12px] text-fg-muted mt-0.5">{row.description}</p>}
                    {holders.length > 0 && (
                      <p className="text-[12px] text-fg-muted mt-0.5">Staff: {holders.map(person => person.fullName).join(', ')}</p>
                    )}
                    {showAllocationWarnings && row.isActive !== false && unallocatedIds.has(String(row.id)) && (
                      <p className="text-[12px] mt-0.5" style={{ color: 'var(--danger)' }}>Service not allocated</p>
                    )}
                  </div>
                  {canEdit && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5 sm:mt-0 sm:items-center sm:shrink-0">
                      <button type="button" onClick={() => openStaff(row)} className="btn-ghost px-2 py-1.5 rounded-lg text-[12px] whitespace-nowrap">
                        Add staff
                      </button>
                      <button type="button" onClick={() => toggleActive(row)} className="btn-ghost px-2 py-1.5 rounded-lg text-[12px] whitespace-nowrap">
                        {row.isActive === false ? 'Activate' : 'Deactivate'}
                      </button>
                      <button type="button" onClick={() => startEdit(row)} className="btn-ghost px-2 py-1.5 rounded-lg text-[12px] inline-flex items-center justify-center gap-1 whitespace-nowrap">
                        <Pencil size={13} /> Edit
                      </button>
                      <button type="button" onClick={() => removeService(row)} className="btn-ghost px-2 py-1.5 rounded-lg text-[12px] inline-flex items-center justify-center gap-1 whitespace-nowrap" style={{ color: 'var(--danger)' }}>
                        <Trash2 size={13} /> Remove
                      </button>
                    </div>
                  )}
                </div>
                )
              })}
            </div>
          )}

          {canEdit && unusedSuggestions.length > 0 && (
            <div>
              <p className="text-[13px] font-medium text-fg mb-2">Suggested services</p>
              <div className="grid sm:grid-cols-2 gap-2">
                {unusedSuggestions.map(item => (
                  <button
                    key={item.name}
                    type="button"
                    onClick={async () => {
                      const categoryId = await ensureCategory(openTile)
                      startAdd({ name: item.name, categoryId, durationMinutes: item.durationMinutes, forWhom: item.forWhom })
                    }}
                    className="text-left rounded-2xl p-3"
                    style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
                  >
                    <p className="text-[14px] font-medium text-fg">{item.name}</p>
                    <p className="text-[12px] text-fg-muted mt-0.5">{item.durationMinutes} min</p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {categoryServices.length === 0 && unusedSuggestions.length === 0 && (
            <p className="text-sm text-fg-muted">No services in this category yet. Add one to get started.</p>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
          {tiles.map(tile => {
            const missing = showAllocationWarnings && tile.id
              ? (services || []).some(row => String(row.categoryId) === String(tile.id) && unallocatedIds.has(String(row.id)))
              : false
            const categoryRows = tile.id
              ? (services || []).filter(row => String(row.categoryId) === String(tile.id) && row.isActive !== false)
              : []
            return (
              <div
                key={tile.key}
                className="text-left rounded-2xl p-4 min-h-[112px]"
                style={{
                  background: 'var(--card-bg)',
                  border: missing ? '1px solid var(--danger)' : tile.selected ? '1px solid var(--brand)' : '1px solid var(--card-border)',
                }}
              >
                <button type="button" onClick={() => openCategory(tile)} className="w-full text-left">
                  <CategoryIcon name={tile.name} label={tile.label} className="mb-3" />
                  <p className="text-[15px] font-semibold text-fg">{tile.label}</p>
                  <p className="text-[12px] mt-1" style={{ color: missing ? 'var(--danger)' : 'var(--text-muted)' }}>
                    {missing ? 'Service not allocated' : tile.selected ? `${tile.count} service${tile.count === 1 ? '' : 's'}` : 'Tap to set up'}
                  </p>
                </button>
                {canEdit && categoryRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => openBulkStaff(tile.label, categoryRows)}
                    className="mt-3 w-full btn-ghost px-2.5 py-1.5 rounded-lg text-[12px] font-medium inline-flex items-center justify-center gap-1.5 text-center leading-snug"
                  >
                    <Users size={13} />
                    Assign all to one staff
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}

      {serviceOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center px-0 sm:px-4 pt-[env(safe-area-inset-top,0px)] pb-0 sm:py-4"
          style={{ background: 'rgba(10,10,10,0.35)' }}
        >
          <form
            onSubmit={saveService}
            className="w-full max-w-md h-[100dvh] max-h-[100dvh] sm:h-auto sm:max-h-[min(90dvh,720px)] flex flex-col overflow-hidden rounded-none sm:rounded-2xl"
            style={{ background: 'var(--card-bg)' }}
          >
            <div className="flex-none px-4 sm:px-5 pt-4 sm:pt-5 pb-2">
              <p className="text-[16px] font-semibold text-fg">{editing ? 'Edit service' : 'Add service'}</p>
              {formError && <p className="text-sm mt-1" style={{ color: 'var(--danger)' }}>{formError}</p>}
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5 pb-4 space-y-2.5 sm:space-y-3">
              <Field label="Service name">
                <input className="input-field w-full" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
              </Field>
              <Field label="Category">
                <select className="input-field w-full" value={form.categoryId} onChange={e => setForm({ ...form, categoryId: e.target.value })}>
                  <option value="">Select category</option>
                  {(categories || []).map(cat => <option key={cat.id} value={cat.id}>{categoryShortName(cat.name)}</option>)}
                </select>
              </Field>
              <Field label="Price" hint={form.gstIncluded ? '₹ including GST' : '₹ excluding GST'}>
                <div className="grid grid-cols-2 gap-2 sm:gap-3">
                  <input
                    ref={priceRef}
                    className={`input-field w-full${priceError ? ' input-error' : ''}`}
                    type="number"
                    min="0"
                    value={form.price}
                    placeholder="Selling price"
                    aria-label="Selling price"
                    aria-invalid={priceError}
                    autoFocus
                    style={{ background: '#1B8A3E', color: '#fff', fontWeight: 700 }}
                    onChange={e => {
                      setForm({ ...form, price: e.target.value })
                      if (priceError) setPriceError(false)
                      if (formError === 'Enter a price' || formError === 'Original price must be higher than the selling price') setFormError('')
                    }}
                  />
                  <input
                    className={`input-field w-full${priceError ? ' input-error' : ''}`}
                    type="number"
                    min="0"
                    value={form.compareAtPrice}
                    placeholder="Original price"
                    aria-label="Original price"
                    aria-invalid={priceError}
                    style={{ textDecoration: form.compareAtPrice === '' ? 'none' : 'line-through', color: '#6B6B6B' }}
                    onChange={e => {
                      setForm({ ...form, compareAtPrice: e.target.value })
                      if (priceError) setPriceError(false)
                      if (formError === 'Original price must be higher than the selling price') setFormError('')
                    }}
                  />
                </div>
              </Field>
              <Field label="Duration" hint="minutes">
                <select className="input-field w-full" value={form.durationMinutes} onChange={e => setForm({ ...form, durationMinutes: e.target.value })}>
                  {durationOptions(form.durationMinutes).map(mins => (
                    <option key={mins} value={mins}>{mins} min</option>
                  ))}
                </select>
              </Field>
              <div>
                <p className="text-[12px] font-medium text-fg mb-1.5">GST</p>
                <div className="grid grid-cols-2 gap-2 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, gstIncluded: true, gstRate: SERVICE_GST_RATE })}
                    className="px-3 py-2 rounded-xl text-sm font-medium"
                    style={form.gstIncluded
                      ? { background: '#111', color: '#fff' }
                      : { background: 'var(--card-bg)', border: '1px solid var(--card-border)', color: 'var(--text-primary)' }}
                  >
                    Including GST
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, gstIncluded: false, gstRate: SERVICE_GST_RATE })}
                    className="px-3 py-2 rounded-xl text-sm font-medium"
                    style={!form.gstIncluded
                      ? { background: '#111', color: '#fff' }
                      : { background: 'var(--card-bg)', border: '1px solid var(--card-border)', color: 'var(--text-primary)' }}
                  >
                    Excluding GST
                  </button>
                </div>
              </div>
              <p className="text-[12px] text-fg-muted">Salon services use 5% GST. Inclusive prices already contain GST.</p>
              <div>
                <p className="text-[12px] font-medium text-fg mb-1.5">For</p>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    ['all', 'All'],
                    ['women', 'Women'],
                    ['men', 'Men'],
                  ].map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setForm({ ...form, forWhom: id })}
                      className="px-3 py-2 rounded-xl text-sm font-medium"
                      style={form.forWhom === id
                        ? { background: '#111', color: '#fff' }
                        : { background: 'var(--card-bg)', border: '1px solid var(--card-border)', color: 'var(--text-primary)' }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <Field label="Description" hint="optional">
                <textarea className="input-field w-full min-h-[56px] sm:min-h-[72px]" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
              </Field>
            </div>
            <div
              className="flex-none flex gap-2 px-4 sm:px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]"
              style={{ background: 'var(--card-bg)', borderTop: '1px solid var(--card-border)' }}
            >
              <button type="button" onClick={() => setServiceOpen(false)} className="btn-ghost flex-1 px-3 py-2 rounded-xl text-sm">Cancel</button>
              <button type="submit" disabled={saving} className="btn-primary flex-1 px-3 py-2 rounded-xl text-sm">{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </form>
        </div>
      )}

      {staffFor && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center px-0 sm:px-4 pt-[env(safe-area-inset-top,0px)]" style={{ background: 'rgba(10,10,10,0.35)' }}>
          <div className="w-full max-w-md h-[100dvh] max-h-[100dvh] sm:h-auto sm:max-h-[min(90dvh,720px)] flex flex-col overflow-hidden rounded-none sm:rounded-2xl" style={{ background: 'var(--card-bg)' }}>
            <div className="flex-none flex items-start justify-between gap-3 px-4 sm:px-5 pt-4 sm:pt-5 pb-2">
              <p className="text-[16px] font-semibold text-fg">{staffFor.bulk ? 'Assign all to one staff' : 'Add staff'}</p>
              <button
                type="button"
                onClick={() => { setStaffFor(null); setStaffError('') }}
                className="shrink-0 w-8 h-8 rounded-lg inline-flex items-center justify-center"
                style={{ background: 'var(--surface)', color: 'var(--text-primary)' }}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5 pb-4 space-y-3">
            <p className="text-[13px] text-fg-muted">
              {staffFor.bulk
                ? `Choose one person for ${staffFor.services.length} service${staffFor.services.length === 1 ? '' : 's'} in ${staffFor.name}. Tap Remove to take those services off. Their other services stay assigned.`
                : `${staffFor.name} needs at least 1 staff member.`}
            </p>
            {staffError && <p className="text-sm" style={{ color: 'var(--danger)' }}>{staffError}</p>}
            {(staff || []).length === 0 ? (
              <p className="text-sm text-fg-muted">No staff yet. Add your staff first, then assign them to this service.</p>
            ) : (
              <div className="rounded-2xl overflow-hidden" style={{ border: '1px solid var(--border)' }}>
                {(staff || []).map(person => {
                  const bulkRows = staffFor.bulk ? (staffFor.services || []).filter(row => staffCanTake(person, row)) : []
                  const assigned = staffFor.bulk
                    ? bulkRows.length > 0 && bulkRows.every(row => staffHasService(person, row.id))
                    : staffHasService(person, staffFor.id)
                  const allowed = staffFor.bulk ? bulkRows.length > 0 : staffCanTake(person, staffFor)
                  const busy = staffSaving === String(person.userId)
                  return (
                    <button
                      key={person.userId}
                      type="button"
                      disabled={!allowed || Boolean(staffSaving)}
                      onClick={() => (staffFor.bulk ? assignServices(person, staffFor.services) : toggleStaffService(person, staffFor))}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left"
                      style={{ borderBottom: '1px solid var(--border)', opacity: allowed ? 1 : 0.55 }}
                    >
                      <span>
                        <span className="block text-[13px] font-medium text-fg">{person.fullName}</span>
                        <span className="block text-[12px] text-fg-muted">
                          {person.clientAudience === 'women' ? 'Women' : person.clientAudience === 'men' ? 'Men' : 'Both'}
                          {!allowed ? ' · Cannot take these services' : staffFor.bulk ? ` · ${bulkRows.length} service${bulkRows.length === 1 ? '' : 's'}` : ''}
                        </span>
                      </span>
                      <span
                        className="shrink-0 px-2.5 py-1 rounded-lg text-[12px] font-medium whitespace-nowrap"
                        style={assigned
                          ? { background: 'var(--surface)', color: 'var(--text-primary)', border: '1px solid var(--border)' }
                          : { background: '#1A1A1A', color: '#FFFFFF' }}
                      >
                        {busy ? 'Saving…' : assigned ? (staffFor.bulk ? 'Remove' : 'Added') : staffFor.bulk ? 'Assign all' : 'Add'}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
            </div>
            <div className="flex-none px-4 sm:px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]" style={{ borderTop: '1px solid var(--card-border)' }}>
              <button type="button" onClick={() => { setStaffFor(null); setStaffError('') }} className="btn-primary w-full px-3 py-2 rounded-xl text-sm">
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {categoryOpen && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center px-0 sm:px-4 pt-[env(safe-area-inset-top,0px)]" style={{ background: 'rgba(10,10,10,0.35)' }}>
          <form onSubmit={saveCategory} className="w-full max-w-md h-[100dvh] max-h-[100dvh] sm:h-auto sm:max-h-[min(90dvh,720px)] flex flex-col overflow-hidden rounded-none sm:rounded-2xl" style={{ background: 'var(--card-bg)' }}>
            <div className="flex-none px-4 sm:px-5 pt-4 sm:pt-5 pb-2">
              <p className="text-[16px] font-semibold text-fg">Add category</p>
              {formError && <p className="text-sm mt-1" style={{ color: 'var(--danger)' }}>{formError}</p>}
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5 pb-4">
              <Field label="Category name">
                <input className="input-field w-full" value={categoryName} onChange={e => setCategoryName(e.target.value)} />
              </Field>
            </div>
            <div className="flex-none flex gap-2 px-4 sm:px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]" style={{ borderTop: '1px solid var(--card-border)' }}>
              <button type="button" onClick={() => setCategoryOpen(false)} className="btn-ghost flex-1 px-3 py-2 rounded-xl text-sm">Cancel</button>
              <button type="submit" disabled={saving} className="btn-primary flex-1 px-3 py-2 rounded-xl text-sm">{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
