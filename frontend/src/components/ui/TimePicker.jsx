import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Clock } from 'lucide-react'

const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]

function parseTime(value) {
  const raw = String(value || '10:00').slice(0, 5)
  const [h, m] = raw.split(':').map(Number)
  const hour24 = Number.isFinite(h) ? h : 10
  const minute = Number.isFinite(m) ? m : 0
  return {
    hour: hour24 % 12 || 12,
    minute,
    ampm: hour24 >= 12 ? 'PM' : 'AM',
  }
}

function toValue({ hour, minute, ampm }) {
  let hour24 = hour % 12
  if (ampm === 'PM') hour24 += 12
  return `${String(hour24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function formatLabel(value) {
  const t = parseTime(value)
  return `${t.hour}:${String(t.minute).padStart(2, '0')} ${t.ampm}`
}

function placePopup(trigger) {
  const rect = trigger.getBoundingClientRect()
  const width = Math.min(292, window.innerWidth - 16)
  const height = 392
  let left = rect.left
  if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8
  if (left < 8) left = 8
  let top = rect.bottom + 8
  if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 8)
  return { top, left, width }
}

function ClockFace({ mode, hour, minute, onPickHour, onPickMinute }) {
  const marks = mode === 'hour' ? HOURS : MINUTES
  const selected = mode === 'hour' ? hour : minute
  const angleIndex = mode === 'hour'
    ? HOURS.indexOf(hour)
    : Math.round(minute / 5) % 12
  const angle = (angleIndex * 30 - 90) * (Math.PI / 180)
  const hx = 84 + 52 * Math.cos(angle)
  const hy = 84 + 52 * Math.sin(angle)

  return (
    <div className="relative mx-auto" style={{ width: 168, height: 168 }}>
      <div
        className="absolute inset-0 rounded-full"
        style={{ background: '#F5F5F4', border: '1px solid rgba(10,10,10,0.08)' }}
      />
      <svg className="absolute inset-0" width="168" height="168" aria-hidden="true">
        <line x1="84" y1="84" x2={hx} y2={hy} stroke="#0A0A0A" strokeWidth="2" strokeLinecap="round" />
        <circle cx="84" cy="84" r="3.5" fill="#0A0A0A" />
      </svg>
      {marks.map((mark, i) => {
        const a = (i * 30 - 90) * (Math.PI / 180)
        const x = 84 + 62 * Math.cos(a)
        const y = 84 + 62 * Math.sin(a)
        const active = mode === 'hour' ? mark === selected : mark === minute || (minute % 5 !== 0 && mark === MINUTES[angleIndex])
        return (
          <button
            key={`${mode}-${mark}`}
            type="button"
            onClick={() => (mode === 'hour' ? onPickHour(mark) : onPickMinute(mark))}
            className="absolute flex items-center justify-center"
            style={{
              width: 28,
              height: 28,
              left: x - 14,
              top: y - 14,
              borderRadius: 999,
              border: 'none',
              background: active ? '#0A0A0A' : 'transparent',
              color: active ? '#FFFFFF' : '#0A0A0A',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {mode === 'hour' ? mark : String(mark).padStart(2, '0')}
          </button>
        )
      })}
    </div>
  )
}

export default function TimePicker({ value, onChange, label }) {
  const triggerRef = useRef(null)
  const popupRef = useRef(null)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(() => parseTime(value))
  const [mode, setMode] = useState('hour')
  const [pos, setPos] = useState({ top: 0, left: 0, width: 292 })

  const close = () => setOpen(false)

  const openPicker = () => {
    setDraft(parseTime(value))
    setMode('hour')
    setOpen(true)
  }

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return
    const update = () => setPos(placePopup(triggerRef.current))
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e) => { if (e.key === 'Escape') close() }
    const onDown = (e) => {
      if (popupRef.current?.contains(e.target) || triggerRef.current?.contains(e.target)) return
      close()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [open])

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? close() : openPicker())}
        className="w-full flex items-center justify-between gap-2"
        style={{
          width: '100%',
          background: '#FFFFFF',
          border: open ? '1px solid #0A0A0A' : '1px solid rgba(10,10,10,0.18)',
          borderRadius: '10px',
          padding: '12px 14px',
          minHeight: '46px',
          color: '#0A0A0A',
          fontSize: '15px',
          fontWeight: 450,
          boxShadow: open ? '0 0 0 1px #0A0A0A' : 'none',
          cursor: 'pointer',
        }}
      >
        <span>{formatLabel(value)}</span>
        <Clock size={16} color="#5C5C5A" />
      </button>

      {open && createPortal(
        <div
          ref={popupRef}
          role="dialog"
          aria-label={label || 'Select time'}
          style={{
            position: 'fixed',
            top: pos.top,
            left: pos.left,
            width: pos.width,
            zIndex: 80,
            background: '#FFFFFF',
            border: '1px solid rgba(10,10,10,0.10)',
            borderRadius: 16,
            boxShadow: '0 16px 40px rgba(0,0,0,0.14)',
            padding: 14,
          }}
        >
          <div className="flex items-end justify-between gap-3 mb-3">
            <div className="flex items-baseline gap-1">
              <button
                type="button"
                onClick={() => setMode('hour')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  fontSize: 28,
                  lineHeight: '32px',
                  fontWeight: 700,
                  color: mode === 'hour' ? '#0A0A0A' : '#8A8A87',
                  cursor: 'pointer',
                }}
              >
                {draft.hour}
              </button>
              <span style={{ fontSize: 28, lineHeight: '32px', fontWeight: 700, color: '#0A0A0A' }}>:</span>
              <button
                type="button"
                onClick={() => setMode('minute')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  fontSize: 28,
                  lineHeight: '32px',
                  fontWeight: 700,
                  color: mode === 'minute' ? '#0A0A0A' : '#8A8A87',
                  cursor: 'pointer',
                }}
              >
                {String(draft.minute).padStart(2, '0')}
              </button>
            </div>
            <div className="flex rounded-[10px] overflow-hidden" style={{ border: '1px solid rgba(10,10,10,0.12)' }}>
              {['AM', 'PM'].map(period => (
                <button
                  key={period}
                  type="button"
                  onClick={() => setDraft(d => ({ ...d, ampm: period }))}
                  style={{
                    minWidth: 42,
                    minHeight: 32,
                    border: 'none',
                    background: draft.ampm === period ? '#0A0A0A' : '#FFFFFF',
                    color: draft.ampm === period ? '#FFFFFF' : '#0A0A0A',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {period}
                </button>
              ))}
            </div>
          </div>

          <p className="text-[11px] font-medium mb-2" style={{ color: '#5C5C5A' }}>
            {mode === 'hour' ? 'Select hour' : 'Select minute'}
          </p>
          <ClockFace
            mode={mode}
            hour={draft.hour}
            minute={draft.minute}
            onPickHour={(hour) => { setDraft(d => ({ ...d, hour })); setMode('minute') }}
            onPickMinute={(minute) => setDraft(d => ({ ...d, minute }))}
          />

          <div className="flex gap-2 mt-3">
            <button
              type="button"
              onClick={close}
              className="flex-1"
              style={{
                minHeight: 38,
                borderRadius: 10,
                border: '1px solid rgba(10,10,10,0.12)',
                background: '#F5F5F4',
                color: '#0A0A0A',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => { onChange(toValue(draft)); close() }}
              className="flex-[1.3]"
              style={{
                minHeight: 38,
                borderRadius: 10,
                border: 'none',
                background: '#1A1A1A',
                color: '#FFFFFF',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Apply
            </button>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
