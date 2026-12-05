import { useEffect, useState } from 'react'
import { Area, AreaChart, Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts'
import { get } from '../../lib/api'
import { useAuth } from '../../store/auth'
import { inr } from './useDeskSalon.jsx'

export default function ReportsPage() {
  const salonId = useAuth(s => s.salonId)
  const [days, setDays] = useState(30)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const params = new URLSearchParams({ days: String(days) })
    if (salonId) params.set('salonId', salonId)
    get(`/reports?${params}`).then(setData).catch(err => setError(err.message))
  }, [salonId, days])

  if (error) return <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>
  if (!data) return <div className="rounded-2xl h-40 animate-pulse" style={{ background: 'var(--surface)' }} />

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold text-fg tracking-tight">Reports</h1>
          <p className="text-[13px] text-fg-muted mt-0.5">Paid bills and stylist performance</p>
        </div>
        <div className="flex gap-1.5">
          {[[7, '7 days'], [30, '30 days'], [180, '6 months']].map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setDays(value)}
              className="px-3 py-1.5 rounded-full text-[12.5px] font-medium whitespace-nowrap"
              style={days === value
                ? { background: 'var(--brand)', color: 'var(--invert-text, #fff)' }
                : { background: 'var(--surface)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          ['Paid revenue', inr.format(data.revenue)],
          ['Paid bills', data.invoices],
          ['Customers', data.customers],
          ['Bookings in range', data.appointments],
        ].map(([label, value]) => (
          <div
            key={label}
            className="rounded-2xl p-4 transition-colors"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
          >
            <p className="text-[22px] font-semibold text-fg tracking-tight tabular-nums">{value}</p>
            <p className="text-[12.5px] text-fg-muted mt-1">{label}</p>
          </div>
        ))}
      </div>

      <div
        className="rounded-2xl p-5"
        style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
      >
        <p className="text-[15px] font-semibold text-fg mb-4">Paid revenue</p>
        <ResponsiveContainer width="100%" height={180}>
          <AreaChart data={data.revenueByDay}>
            <XAxis dataKey="day" tick={{ fill: 'var(--text-muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
            <Tooltip
              formatter={value => inr.format(value)}
              contentStyle={{
                background: 'var(--card-bg)',
                border: '1px solid var(--border)',
                borderRadius: 12,
                fontSize: 12,
              }}
            />
            <Area type="monotone" dataKey="revenue" stroke="var(--text-primary)" fill="rgba(138,138,135,0.2)" strokeWidth={1.75} />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      <div
        className="rounded-2xl p-5"
        style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
      >
        <div className="grid lg:grid-cols-3 gap-6 lg:gap-8">
          <div className="min-w-0 space-y-3">
            <p className="text-[15px] font-semibold text-fg">Services</p>
            {data.services.length === 0 ? (
              <p className="text-sm text-fg-muted py-8">No paid service bills in this range.</p>
            ) : (
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={data.services}>
                  <XAxis dataKey="name" tick={{ fill: 'var(--text-muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={value => inr.format(value)}
                    contentStyle={{
                      background: 'var(--card-bg)',
                      border: '1px solid var(--border)',
                      borderRadius: 12,
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="revenue" fill="var(--text-primary)" fillOpacity={0.72} radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="min-w-0 space-y-3 lg:border-l lg:pl-8" style={{ borderColor: 'var(--border)' }}>
            <p className="text-[15px] font-semibold text-fg">Staff on paid bills</p>
            {!data.staff.length ? (
              <p className="text-[13px] text-fg-muted py-6">No stylist is on a paid bill in this range.</p>
            ) : (
              <ul className="space-y-2">
                {data.staff.map(row => (
                  <li
                    key={row.name}
                    className="flex items-center justify-between gap-3 rounded-md px-3 py-2"
                    style={{ background: 'var(--bg-2)' }}
                  >
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-fg truncate leading-snug">{row.name}</p>
                      <p className="text-[11px] text-fg-muted mt-0.5 leading-snug">
                        {row.appointments} line{row.appointments === 1 ? '' : 's'}
                      </p>
                    </div>
                    <p className="text-[13px] font-semibold text-fg tabular-nums flex-shrink-0">
                      {inr.format(row.revenue)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="min-w-0 space-y-3 lg:border-l lg:pl-8" style={{ borderColor: 'var(--border)' }}>
            <p className="text-[15px] font-semibold text-fg">Payments</p>
            {!data.payments.length ? (
              <p className="text-[13px] text-fg-muted py-6">No payments.</p>
            ) : (
              <ul className="space-y-2">
                {data.payments.map(row => (
                  <li
                    key={row.name}
                    className="flex items-center justify-between gap-3 rounded-md px-3 py-2"
                    style={{ background: 'var(--bg-2)' }}
                  >
                    <p className="text-[13px] font-medium text-fg capitalize leading-snug">{row.name}</p>
                    <p className="text-[13px] font-semibold text-fg tabular-nums">
                      {inr.format(row.value)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
