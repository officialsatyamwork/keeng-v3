import { useEffect, useMemo, useState } from 'react'
import { Check, Search } from 'lucide-react'
import { categoryShortName } from '../../data/serviceCatalogue'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
const SELECT = 'var(--brand, #3B82F6)'
const SELECT_SOFT = 'color-mix(in srgb, var(--brand, #3B82F6) 12%, transparent)'

function groupServices(services, categories) {
  const list = (services || []).filter(s => s.isActive !== false)
  const catMap = new Map((categories || []).map(c => [String(c.id), c]))
  const order = new Map((categories || []).map((c, i) => [c.name, c.sortOrder ?? i]))
  const groups = new Map()

  for (const service of list) {
    const cat = service.categoryId ? catMap.get(String(service.categoryId)) : null
    const key = cat?.name || service.category || 'General'
    if (!groups.has(key)) {
      groups.set(key, {
        name: key,
        sortOrder: order.has(key) ? order.get(key) : 999,
        services: [],
      })
    }
    groups.get(key).services.push(service)
  }

  return [...groups.values()].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
    return a.name.localeCompare(b.name)
  })
}

export default function ServicePicker({
  services,
  categories = [],
  value,
  selectedIds,
  onChange,
  emptyHint,
  hidePrice = false,
  compact = false,
  fill = false,
}) {
  const dense = compact || fill
  const [query, setQuery] = useState('')
  const groups = useMemo(() => groupServices(services, categories), [services, categories])
  const multi = Array.isArray(selectedIds)
    ? new Set(selectedIds.map(id => String(id)))
    : null

  const [activeCategory, setActiveCategory] = useState(null)
  const q = query.trim().toLowerCase()

  const filteredGroups = useMemo(() => {
    if (!q) return groups
    return groups
      .map(group => ({
        ...group,
        services: group.services.filter(s =>
          s.name.toLowerCase().includes(q)
          || group.name.toLowerCase().includes(q)
          || categoryShortName(group.name).toLowerCase().includes(q)
        ),
      }))
      .filter(group => group.services.length > 0)
  }, [groups, q])

  useEffect(() => {
    if (!filteredGroups.length) {
      setActiveCategory(null)
      return
    }
    setActiveCategory(prev => (filteredGroups.some(g => g.name === prev) ? prev : filteredGroups[0].name))
  }, [filteredGroups])

  if (groups.length === 0) {
    return emptyHint
      ? <p className="text-[13px] text-fg-muted py-6 text-center">{emptyHint}</p>
      : null
  }

  const active = filteredGroups.find(g => g.name === activeCategory) || filteredGroups[0]
  const list = q
    ? filteredGroups.flatMap(group => group.services.map(s => ({ ...s, _group: group.name })))
    : (active?.services || []).map(s => ({ ...s, _group: active.name }))

  return (
    <div className={dense ? 'flex flex-col min-h-0 flex-1 gap-2' : 'space-y-3'}>
      <div className="relative flex-shrink-0">
        <Search size={compact ? 13 : 15} className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-muted pointer-events-none" />
        <input
          type="search"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search by service name"
          className={`input-field text-sm w-full pl-9 ${compact ? '!min-h-0 !h-8 !py-1' : ''}`}
          aria-label="Search service"
        />
      </div>

      {!q && (
        <div className={`flex flex-wrap items-center flex-shrink-0 ${compact ? 'gap-1' : 'gap-1.5'}`}>
          {groups.map(group => {
            const selected = active && group.name === active.name
            return (
              <button
                type="button"
                key={group.name}
                onClick={() => setActiveCategory(group.name)}
                className="px-2 py-1 rounded-md text-[11.5px] font-medium whitespace-nowrap transition-colors"
                style={selected
                  ? { background: SELECT, color: '#fff' }
                  : { background: 'var(--surface)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
              >
                {categoryShortName(group.name)}
              </button>
            )
          })}
        </div>
      )}

      <div
        className={`rounded-xl overflow-hidden ${dense ? 'flex flex-col min-h-0 flex-1' : ''}`}
        style={{ border: '1px solid var(--border)', background: 'var(--card-bg, #fff)' }}
      >
        <div
          className={`${compact ? 'px-2.5 py-1' : 'px-3 py-2'} grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 flex-shrink-0`}
          style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface)' }}
        >
          <p className="text-[12px] font-semibold text-fg truncate">
            {q ? `Results for “${query.trim()}”` : (active?.name || 'Services')}
          </p>
          <p className="text-[11px] text-fg-muted tabular-nums text-right">
            {list.length} {list.length === 1 ? 'service' : 'services'}
          </p>
        </div>

        {!list.length ? (
          <p className="text-[12.5px] text-fg-muted px-3 py-5 text-center">
            {q ? `No services match “${query.trim()}”.` : 'No services in this category.'}
          </p>
        ) : (
          <div className={`${fill ? 'max-h-[min(560px,calc(100dvh-18rem))] overflow-y-auto' : dense ? 'max-h-64 overflow-y-auto' : 'max-h-[348px] overflow-y-auto'} divide-y`} style={{ borderColor: 'var(--border)' }}>
            {list.map(service => {
              const selected = multi
                ? multi.has(String(service.id))
                : String(service.id) === String(value)
              return (
                <button
                  type="button"
                  key={service.id}
                  onClick={() => onChange(service.id)}
                  aria-pressed={selected}
                  className={`w-full text-left ${compact ? 'px-2.5 py-1' : 'px-3 py-2.5'} grid grid-cols-[16px_minmax(0,1fr)_auto] grid-rows-[auto_auto] items-center gap-x-3 transition-colors hover:opacity-95`}
                  style={selected ? { background: SELECT_SOFT } : undefined}
                >
                  <span
                    className="row-span-2 w-4 h-4 rounded flex-shrink-0 flex items-center justify-center self-center"
                    style={selected
                      ? { background: SELECT, color: '#fff' }
                      : { border: '1.5px solid var(--border)', background: 'transparent' }}
                  >
                    {selected && <Check size={10} strokeWidth={3} />}
                  </span>
                  <span className="col-start-2 row-start-1 min-w-0 text-[13px] font-medium text-fg truncate leading-5">
                    {service.name}
                  </span>
                  {q ? (
                    <span className="col-start-2 row-start-2 min-w-0 text-[11px] text-fg-muted truncate leading-4">
                      {categoryShortName(service._group || service.category || '')}
                    </span>
                  ) : (
                    <span className="col-start-2 row-start-2" aria-hidden="true" />
                  )}
                  <span className="col-start-3 row-start-1 text-right leading-5">
                    {service.priceLabel ? (
                      <span className="block text-[12px] font-semibold text-fg whitespace-nowrap">{service.priceLabel}</span>
                    ) : hidePrice ? (
                      <span className="block text-[11px] text-fg-muted whitespace-nowrap">Amount entered on the visit</span>
                    ) : (
                      <span className="block text-[13px] font-semibold text-fg tabular-nums whitespace-nowrap">{inr.format(service.price)}</span>
                    )}
                  </span>
                  <span className="col-start-3 row-start-2 text-right text-[11px] text-fg-muted tabular-nums leading-4 whitespace-nowrap">
                    {service.durationMinutes} min
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
