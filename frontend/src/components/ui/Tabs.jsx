export default function Tabs({ tabs, value, onChange, label = 'Sections' }) {
  return (
    <div
      className="flex gap-1 p-1 rounded-xl w-fit max-w-full overflow-x-auto"
      role="tablist"
      aria-label={label}
      style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}
    >
      {tabs.map(item => {
        const on = value === item.id
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`tab-${item.id}`}
            aria-selected={on}
            aria-controls={`panel-${item.id}`}
            onClick={() => onChange(item.id)}
            className="px-3 py-1.5 rounded-lg text-[13px] font-medium whitespace-nowrap"
            style={on
              ? { background: 'var(--brand)', color: 'var(--invert-text, #fff)' }
              : { color: 'var(--text-secondary)' }}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}
