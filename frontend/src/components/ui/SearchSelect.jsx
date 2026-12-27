import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Search } from 'lucide-react'
import useDismiss from '../../hooks/useDismiss'

export default function SearchSelect({
  value,
  onChange,
  options,
  placeholder = 'Select',
  className = '',
  disabled = false,
  searchable = true,
  size = 'md',
}) {
  const compact = size === 'sm'
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [menuStyle, setMenuStyle] = useState(null)
  const rootRef = useRef(null)
  const menuRef = useRef(null)
  useDismiss(rootRef, open, () => setOpen(false), menuRef)
  const selected = options.find(option => String(option.value) === String(value))
  const needle = searchable ? query.trim().toLowerCase() : ''
  const pinned = options.filter(option => option.pin)
  const shown = options.filter(option => !option.pin && (!needle || option.label.toLowerCase().includes(needle)))

  const placeMenu = () => {
    const el = rootRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const gap = 4
    const spaceBelow = window.innerHeight - rect.bottom - gap
    const spaceAbove = rect.top - gap
    const openUp = spaceBelow < 260 && spaceAbove > spaceBelow
    const available = Math.max(160, openUp ? spaceAbove : spaceBelow)
    const contentH = menuRef.current?.scrollHeight
    const maxHeight = contentH ? Math.min(contentH, available) : available
    const contentW = menuRef.current?.scrollWidth || 0
    const width = Math.min(
      Math.max(rect.width, contentW, 220),
      Math.max(160, window.innerWidth - 16),
    )
    let left = rect.left
    if (left + width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - width - 8)
    setMenuStyle({
      position: 'fixed',
      left,
      width,
      zIndex: 80,
      ...(openUp
        ? { bottom: window.innerHeight - rect.top + gap, maxHeight }
        : { top: rect.bottom + gap, maxHeight }),
    })
  }

  useLayoutEffect(() => {
    if (!open) return
    placeMenu()
    const id = requestAnimationFrame(() => placeMenu())
    return () => cancelAnimationFrame(id)
  }, [open, shown.length, query, searchable])

  useEffect(() => {
    if (!open) return
    const onReposition = () => placeMenu()
    window.addEventListener('resize', onReposition)
    window.addEventListener('scroll', onReposition, true)
    return () => {
      window.removeEventListener('resize', onReposition)
      window.removeEventListener('scroll', onReposition, true)
    }
  }, [open])

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => { setOpen(current => !current); setQuery('') }}
        className={`input-field w-full text-left flex items-center justify-between disabled:opacity-60 ${
          compact
            ? 'text-[12px] !min-h-0 !h-8 !py-1 !px-2.5 !rounded-lg gap-1.5'
            : 'text-sm gap-2'
        }`}
      >
        <span className={`truncate ${selected ? 'text-fg' : 'text-fg-muted'}`}>{selected?.label || placeholder}</span>
        <ChevronDown size={compact ? 12 : 14} className={`text-fg-muted flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && !disabled && menuStyle && createPortal(
        <div
          ref={menuRef}
          className={`rounded-xl p-2 space-y-0.5 ${searchable ? 'overflow-y-auto' : 'overflow-hidden'}`}
          style={{
            ...menuStyle,
            height: 'auto',
            scrollbarWidth: searchable ? 'thin' : 'none',
            background: 'var(--panel)',
            border: '1px solid var(--border)',
            boxShadow: '0 12px 32px rgba(0,0,0,.18)',
          }}
        >
          {searchable && (
            <div className="flex gap-1.5 mb-1.5">
              <input
                autoFocus
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search"
                className="input-field text-sm py-2 min-h-0 flex-1"
              />
              <button type="button" className="btn-primary px-2.5 rounded-xl" aria-label="Search">
                <Search size={14} />
              </button>
            </div>
          )}
          {pinned.map(option => {
            const on = String(option.value) === String(value)
            return (
              <button
                type="button"
                key={String(option.value)}
                onClick={() => { onChange(option.value); setOpen(false); setQuery('') }}
                className={`w-full text-left px-2.5 py-2 rounded-lg text-sm whitespace-nowrap mb-1 ${on ? 'font-semibold' : 'text-fg-muted italic'}`}
                style={on
                  ? {
                      background: 'var(--brand)',
                      color: 'var(--invert-text, #fff)',
                    }
                  : { background: 'var(--surface)', borderBottom: '1px solid var(--border)' }}
              >
                {option.label}
              </button>
            )
          })}
          {shown.length === 0 && <p className="text-[12px] text-fg-muted px-2 py-2">No matches</p>}
          {shown.map(option => {
            const on = String(option.value) === String(value)
            return (
              <button
                type="button"
                key={String(option.value)}
                onClick={() => { onChange(option.value); setOpen(false); setQuery('') }}
                className={`w-full text-left px-2.5 py-2 rounded-lg text-sm ${option.hint ? '' : 'whitespace-nowrap'} ${on ? 'font-semibold' : 'text-fg'}`}
                style={on
                  ? {
                      background: 'var(--brand)',
                      color: 'var(--invert-text, #fff)',
                    }
                  : undefined}
              >
                {option.hint ? (
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block truncate">{option.label}</span>
                      {option.detail && (
                        <span
                          className={`block text-[11.5px] mt-0.5 truncate ${on ? 'opacity-80' : option.tone === 'soon' || option.tone === 'busy' ? 'font-medium' : 'text-fg-muted'}`}
                          style={!on && option.tone === 'soon'
                            ? { color: '#C2410C' }
                            : !on && option.tone === 'busy'
                              ? { color: 'var(--danger)' }
                              : undefined}
                        >
                          {option.detail}
                        </span>
                      )}
                    </span>
                    <span
                      className="text-[12px] font-semibold flex-shrink-0"
                      style={{ color: on ? 'inherit' : option.tone === 'busy' ? 'var(--danger)' : option.tone === 'soon' ? '#C2410C' : 'var(--success)' }}
                    >
                      {option.hint}
                    </span>
                  </span>
                ) : option.label}
              </button>
            )
          })}
        </div>,
        document.body,
      )}
    </div>
  )
}
