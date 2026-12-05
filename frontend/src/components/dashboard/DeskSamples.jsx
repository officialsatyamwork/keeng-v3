import DataTable from '../ui/DataTable'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

const STATUS_STYLE = {
  confirmed: { bg: 'var(--success-soft)', color: 'var(--success)', label: 'Confirmed' },
  booked: { bg: 'var(--success-soft)', color: 'var(--success)', label: 'Confirmed' },
  walk_in: { bg: 'var(--surface)', color: 'var(--text-primary)', label: 'Walk-in' },
  reminder: { bg: 'var(--warning-soft)', color: 'var(--warning)', label: 'Reminder sent' },
  checked_in: { bg: 'var(--info-soft, rgba(59,130,246,0.12))', color: 'var(--info)', label: 'Checked in' },
  in_service: { bg: 'var(--brand-soft)', color: 'var(--text-primary)', label: 'In service' },
  completed: { bg: 'var(--surface)', color: 'var(--text-muted)', label: 'Done' },
  billed: { bg: 'var(--surface)', color: 'var(--text-muted)', label: 'Billed' },
}

function statusMeta(row) {
  if (row.source === 'walk_in') return STATUS_STYLE.walk_in
  return STATUS_STYLE[row.status] || { bg: 'var(--surface)', color: 'var(--text-muted)', label: String(row.status || '').replace(/_/g, ' ') }
}

/** Today's appointments — same DataTable layout as the appointments page. */
export function TodayAppointmentsCard({ rows = [], title = "Today's appointments", emptyHint }) {
  const dateLabel = new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
  const list = rows.map((row, i) => ({ ...row, id: row.id || `${row.time}-${row.customer}-${i}` }))
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 px-0.5">
        <p className="text-[15px] font-semibold text-fg">{title}</p>
        <p className="text-[12.5px] text-fg-muted">{dateLabel}</p>
      </div>
      <DataTable
        rows={list}
        keyField="id"
        empty={emptyHint || 'New bookings show up here as soon as they are saved.'}
        columns={[
          { key: 'customer', label: 'Customer', render: row => row.customer || row.customerName || '—' },
          {
            key: 'service',
            label: 'Service',
            render: row => {
              const mins = row.durationMinutes || row.duration_minutes
              const name = row.service || row.serviceName || '—'
              return mins ? `${name} · ${mins} min` : name
            },
          },
          { key: 'time', label: 'When', render: row => row.time || '—' },
          { key: 'staff', label: 'Staff', render: row => row.staff || row.staffName || 'Unassigned' },
          {
            key: 'status',
            label: 'Status',
            render: row => {
              const st = statusMeta(row)
              return (
                <span
                  className="text-[11px] font-semibold px-2 py-1 rounded-md capitalize whitespace-nowrap"
                  style={{ background: st.bg, color: st.color }}
                >
                  {st.label}
                </span>
              )
            },
          },
        ]}
      />
    </div>
  )
}

/** Bill breakdown — line items as a table. */
export function BillSampleCard({
  customer = 'Priya S.',
  sample = true,
  lines = [
    { name: 'Haircut & blow-dry', amount: 1200 },
    { name: 'Hair spa', amount: 1500 },
    { name: 'Shampoo (product)', amount: 650 },
  ],
  taxLabel = 'CGST 9% + SGST 9%',
  tax = 603,
  payments = [
    { method: 'UPI', amount: 2000 },
    { method: 'Cash', amount: 1953 },
  ],
  onWhatsApp,
}) {
  const sub = lines.reduce((s, l) => s + l.amount, 0)
  const total = sub + tax
  return (
    <div className="glass-card rounded-2xl p-5 space-y-3.5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[15px] font-semibold text-fg">Bill · {customer}</p>
        {sample && <span className="text-[12px] text-fg-muted">Sample</span>}
      </div>
      <DataTable
        rows={lines.map((line, i) => ({ ...line, id: `${line.name}-${i}` }))}
        keyField="id"
        empty="No line items."
        columns={[
          { key: 'name', label: 'Item' },
          { key: 'amount', label: 'Amount', align: 'right', render: row => inr.format(row.amount) },
        ]}
      />
      <div className="flex justify-between gap-3 text-[13px] text-fg-muted px-0.5">
        <span>{taxLabel}</span>
        <span className="tabular-nums">{inr.format(tax)}</span>
      </div>
      <div className="flex justify-between gap-3 items-baseline px-0.5">
        <span className="text-[14px] font-semibold text-fg">Total</span>
        <span className="text-[22px] font-bold text-fg tracking-tight tabular-nums">{inr.format(total)}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {payments.map(p => (
          <span
            key={p.method}
            className="text-[11.5px] font-medium px-2 py-1 rounded-md"
            style={{ background: 'var(--surface)', color: 'var(--text-primary)', border: '1px solid var(--border)' }}
          >
            {p.method} {inr.format(p.amount)}
          </span>
        ))}
      </div>
      <button
        type="button"
        onClick={onWhatsApp}
        className="w-full rounded-xl py-2.5 text-[13px] font-semibold text-center transition-opacity hover:opacity-90"
        style={{ background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }}
      >
        GST invoice on WhatsApp
      </button>
    </div>
  )
}

/** Customer profile spotlight — sample design. */
export function CustomerSpotlightCard({
  name = 'Priya Sharma',
  since = 'March 2024',
  prefers = 'Anjali',
  badge = 'Regular',
  visits = 14,
  spent = 28400,
  between = '6 weeks',
  allergy = 'sensitive scalp. Patch test before colour.',
  nudgeTitle = 'Colour due in 5 days',
  nudgeSub = 'Rebooking nudge goes out on WhatsApp',
  nudgeStatus = 'Scheduled',
  sample = true,
}) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]?.toUpperCase()).join('') || '?'
  return (
    <div className="glass-card rounded-2xl p-5 space-y-4">
      {sample && <p className="text-[11px] text-fg-muted -mt-1 mb-0">Sample client card</p>}
      <div className="flex items-start gap-3">
        <div
          className="w-11 h-11 rounded-full flex items-center justify-center text-[13px] font-bold flex-shrink-0"
          style={{ background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }}
        >
          {initials}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[15px] font-semibold text-fg truncate">{name}</p>
              <p className="text-[12px] text-fg-muted mt-0.5">
                Client since {since} · prefers {prefers}
              </p>
            </div>
            <span
              className="flex-shrink-0 text-[11px] font-semibold px-2 py-1 rounded-md"
              style={{ background: 'var(--success-soft)', color: 'var(--success)' }}
            >
              {badge}
            </span>
          </div>
        </div>
      </div>

      <DataTable
        rows={[
          { id: 'visits', metric: 'Visits', value: String(visits) },
          { id: 'spent', metric: 'Spent', value: inr.format(spent) },
          { id: 'between', metric: 'Between visits', value: between },
        ]}
        keyField="id"
        empty="—"
        columns={[
          { key: 'metric', label: 'Metric' },
          { key: 'value', label: 'Value', align: 'right' },
        ]}
      />

      {allergy && (
        <div
          className="rounded-xl px-3 py-2.5 text-[12.5px] font-medium"
          style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
        >
          Allergy note: {allergy}
        </div>
      )}

      <div className="flex items-end justify-between gap-3 pt-0.5">
        <div className="min-w-0">
          <p className="text-[13.5px] font-semibold text-fg">{nudgeTitle}</p>
          <p className="text-[12px] text-fg-muted mt-0.5">{nudgeSub}</p>
        </div>
        <span
          className="flex-shrink-0 text-[11px] font-semibold px-2 py-1 rounded-md"
          style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
        >
          {nudgeStatus}
        </span>
      </div>
    </div>
  )
}
