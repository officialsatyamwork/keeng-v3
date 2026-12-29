import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts'
import {
  TrendingUp, Users, Calendar, CreditCard, Store, UserCheck, Wallet, CalendarDays,
  Footprints, History, RefreshCw,
} from 'lucide-react'
import DataTable from '../../components/ui/DataTable'
import { TodayAppointmentsCard } from '../../components/dashboard/DeskSamples'
import LiveDesk from '../../components/dashboard/LiveDesk'
import MobileToday from './MobileToday'
import { useNavigate } from 'react-router-dom'
import { get, patch, post } from '../../lib/api'
import useDeskPath from '../../hooks/useDeskPath'
import { useAuth } from '../../store/auth'
import SubscriptionBanner from '../../components/dashboard/SubscriptionBanner'

const MOBILE_DESK_ROLES = new Set(['super_admin', 'admin', 'manager', 'employee', 'staff'])

const cardStyle = {
  revenue_today: { icon: TrendingUp, bg: 'rgba(255,255,255,0.08)', color: 'var(--brand)' },
  revenue_month: { icon: Wallet, bg: 'rgba(16,185,129,0.15)', color: 'var(--success)' },
  appointments_today: { icon: Calendar, bg: 'rgba(59,130,246,0.15)', color: 'var(--info)' },
  customers: { icon: Users, bg: 'rgba(16,185,129,0.15)', color: 'var(--success)' },
  pending_payments: { icon: CreditCard, bg: 'rgba(147,80,10,0.14)', color: 'var(--warning)' },
  salons: { icon: Store, bg: 'rgba(138,138,135,0.15)', color: 'var(--gold-text)' },
  team: { icon: UserCheck, bg: 'rgba(236,72,153,0.15)', color: 'var(--brand)' },
  walk_ins: { icon: Footprints, bg: 'rgba(16,185,129,0.15)', color: 'var(--success)' },
  customers_today: { icon: Users, bg: 'rgba(245,158,11,0.15)', color: 'var(--warning)' },
  my_today: { icon: Calendar, bg: 'rgba(59,130,246,0.15)', color: 'var(--info)' },
  commission: { icon: Wallet, bg: 'rgba(255,255,255,0.08)', color: 'var(--brand)' },
  next7: { icon: CalendarDays, bg: 'rgba(16,185,129,0.15)', color: 'var(--success)' },
  upcoming: { icon: Calendar, bg: 'rgba(59,130,246,0.15)', color: 'var(--info)' },
  visits: { icon: History, bg: 'rgba(16,185,129,0.15)', color: 'var(--success)' },
}

const roleDesk = {
  platform_admin: { title: 'Platform admin', text: 'Invite Super Admins, watch the dashboard, send payment reminders, and enable login or password resets.', accent: 'var(--text-primary)' },
  super_admin: { title: 'Salon group', text: 'The salons assigned to you, with revenue and an All my salons view.', accent: 'var(--text-primary)' },
  admin: { title: 'Salon desk', text: 'This branch only. Bookings, customers, bills, and this salon’s revenue.', accent: 'var(--ink-subtle)' },
  manager: { title: 'Manager', text: 'Today’s bookings, walk-ins, and who is on shift. Revenue is not on this desk.', accent: 'var(--success)' },
  employee: { title: 'Front desk', text: 'Check people in, watch walk-ins, and see the next 7 days.', accent: 'var(--warning)' },
  staff: { title: 'Your chair', text: 'Your own bookings, commission earned, and the next 7 days.', accent: 'var(--ink-subtle)' },
  customer: { title: 'My visits', text: 'Request a salon or home visit. For home, enter the address. The salon types the charge when they accept it.', accent: 'var(--ink-muted)' },
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
const inrExact = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmt = (c) => c.value == null ? '—' : c.format === 'currency' ? inr.format(c.value) : Number(c.value).toLocaleString('en-IN')

function MoneyRow({ label, value, strong = false }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <p className={`text-[13px] ${strong ? 'font-semibold text-fg' : 'text-fg-2'}`}>{label}</p>
      <p className={`text-[13px] tabular-nums whitespace-nowrap ${strong ? 'font-semibold text-fg' : 'font-medium text-fg'}`}>{inrExact.format(Number(value) || 0)}</p>
    </div>
  )
}

function MoneySummary({ money }) {
  if (!money) return null
  const topUp = (Number(money.walletTopUpCash) || 0) + (Number(money.walletTopUpBank) || 0)
  const unexplained = Number(money.unexplained) || 0
  const matched = Math.abs(unexplained) < 0.02
  return (
    <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.12 }}
      className="glass-card rounded-2xl p-5">
      <p className="text-[15px] font-semibold text-fg">Today&apos;s money summary</p>
      <p className="text-[12.5px] text-fg-muted mt-0.5 mb-4">Where every rupee on today&apos;s paid bills went.</p>
      <p className="text-[28px] font-bold text-fg tracking-tight leading-none tabular-nums">{inrExact.format(Number(money.billValue) || 0)}</p>
      <p className="text-[12.5px] text-fg-muted mt-1 mb-3">Total bill value</p>
      <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
        <MoneyRow label="Cash collected" value={money.cash} />
        <MoneyRow label="Bank / UPI collected" value={money.bank} />
        <MoneyRow label="Wallet redeemed" value={money.wallet} />
        <MoneyRow label="Package / membership redeemed" value={money.packageMembership} />
        {Number(money.points) > 0 && <MoneyRow label="Points redeemed" value={money.points} />}
        <MoneyRow label="Total bill value accounted for" value={money.accounted} strong />
      </div>
      <div className="mt-4 rounded-xl px-3.5 py-3" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
        <p className="text-[12.5px] text-fg-muted">Actual money received today</p>
        <p className="text-[22px] font-bold text-fg tracking-tight tabular-nums mt-0.5">{inrExact.format(Number(money.received) || 0)}</p>
        <p className="text-[12px] text-fg-muted mt-1">Cash + Bank/UPI. Wallet and package redemptions are not new cash receipts.</p>
        {topUp > 0 && (
          <p className="text-[12px] text-fg-2 mt-1">Includes wallet top-up received {inrExact.format(topUp)}.</p>
        )}
      </div>
      <p className="text-[12.5px] font-semibold mt-3" style={{ color: matched ? 'var(--success)' : 'var(--warning)' }}>
        {matched ? 'Reconciled · ₹0.00 unexplained' : `Unexplained ${inrExact.format(unexplained)}`}
      </p>
    </motion.div>
  )
}

function RevenueUses({ card }) {
  const rows = [
    ['Member', card.membership, 'var(--perk-member)', 'Membership discount used on paid bills'],
    ['Package', card.package, 'var(--perk-pack)', 'Prepaid package visits used on paid bills'],
    ['Wallet', card.wallet, 'var(--success)', 'Real wallet paid on paid bills'],
    ['Bonus', card.bonus, 'var(--warning)', 'Bonus wallet used, not cash received'],
  ]
  if (Number(card.points) > 0) {
    rows.push(['Points', card.points, 'var(--text-secondary)', 'Loyalty points used on paid bills'])
  }
  return (
    <div className="mt-2 space-y-0.5">
      {rows.map(([label, amount, color, title]) => (
        <p key={label} className="flex items-center justify-between gap-2 text-[11.5px] leading-tight tabular-nums" title={title}>
          <span className="text-fg-muted">{label}</span>
          <span className="font-semibold whitespace-nowrap" style={{ color }}>{inrExact.format(Number(amount) || 0)}</span>
        </p>
      ))}
    </div>
  )
}

function CustomTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-xl px-3 py-2" style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}>
      <p className="text-[12px] text-fg-muted">{label}</p>
      <p className="text-[14px] font-bold text-fg">{inr.format(payload[0].value)}</p>
    </div>
  )
}

function Skeleton() {
  return (
    <div className="space-y-5" aria-busy="true">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map(i => <div key={i} className="stat-card h-[108px] animate-pulse" />)}
      </div>
      <div className="glass rounded-2xl h-64 animate-pulse" />
    </div>
  )
}

export default function DashboardHome() {
  const user = useAuth(s => s.user)
  const salonId = useAuth(s => s.salonId)
  const navigate = useNavigate()
  const deskTo = useDeskPath()
  const [data, setData] = useState(null)
  const [bills, setBills] = useState([])
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [finishingId, setFinishingId] = useState('')

  useEffect(() => {
    const ctrl = new AbortController()
    setData(null)
    setError('')
    const path = `/dashboard${salonId ? `?salonId=${salonId}` : ''}`
    get(path, { signal: ctrl.signal })
      .then(setData)
      .catch(e => { if (e.name !== 'AbortError') setError(e.message) })
    const timer = setInterval(() => {
      if (document.visibilityState === 'hidden') return
      get(path).then(setData).catch(() => {})
    }, 2000)
    return () => { ctrl.abort(); clearInterval(timer) }
  }, [salonId, reload])

  useEffect(() => {
    if (user?.role !== 'customer') return
    get('/me/bills').then(setBills).catch(() => setBills([]))
  }, [user?.role, reload])

  if (error) {
    return (
      <div className="glass rounded-2xl p-8 text-center max-w-md mx-auto">
        <p className="text-fg font-medium mb-1">Couldn't load your dashboard</p>
        <p className="text-fg-muted text-sm mb-4">{error}</p>
        <button onClick={() => setReload(n => n + 1)} className="btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm">
          <RefreshCw size={14} /> Try again
        </button>
      </div>
    )
  }
  if (!data) return <Skeleton />

  const firstName = user?.fullName?.split(' ')[0]
  const desk = roleDesk[user?.role] || roleDesk.platform_admin

  const deskHome = (
    <div className="space-y-5">
      <div
        className="rounded-xl px-4 py-3.5 flex items-end justify-between flex-wrap gap-2"
        style={{ background: `linear-gradient(135deg, ${desk.accent}18, transparent)`, border: `1px solid ${desk.accent}33` }}
      >
        <div>
          <p className="text-[24px] font-bold text-fg leading-tight">{user?.role === 'manager' ? 'Manager' : `${desk.title}${firstName ? ` · ${firstName}` : ''}`}</p>
          <p className="text-[12.5px] text-fg-2 mt-0.5 max-w-xl">{desk.text}</p>
        </div>
        <p className="text-[13px] font-medium text-fg-2">{data.scopeLabel} · {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      </div>

      <div className={`grid grid-cols-2 ${data.cards.length > 4 ? 'lg:grid-cols-3 xl:grid-cols-6' : data.cards.length === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-4'} gap-4`}>
        {data.cards.map((c, i) => {
          const st = cardStyle[c.key] || cardStyle.salons
          return (
            <motion.div key={c.key} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05, duration: 0.35 }} className="stat-card">
              <div className="w-9 h-9 rounded-xl flex items-center justify-center mb-4" style={{ background: st.bg }}>
                <st.icon size={17} style={{ color: st.color }} />
              </div>
              {c.bonus != null ? (
                <div className="mb-1">
                  <p className="text-[22px] font-bold text-fg tracking-tight leading-none tabular-nums whitespace-nowrap">
                    {inrExact.format(Number(c.value) || 0)}
                  </p>
                  <p className="text-[12.5px] text-fg-muted mt-1">{c.label}</p>
                  <RevenueUses card={c} />
                </div>
              ) : (
                <>
                  <p className="text-[22px] font-bold text-fg tracking-tight leading-none mb-1">{fmt(c)}</p>
                  <p className="text-[12.5px] text-fg-muted">{c.label}</p>
                </>
              )}
              {c.hint && <p className="text-[11px] text-fg-muted mt-1">{c.hint}</p>}
            </motion.div>
          )
        })}
      </div>

      <MoneySummary money={data.moneyToday} />

      {data.revenueTrend && (
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}
          className="glass-card rounded-2xl p-5">
          <p className="text-[15px] font-semibold text-fg">Last 7 days revenue</p>
          <p className="text-[12.5px] text-fg-muted mt-0.5 mb-5">
            {inrExact.format(data.revenueTrend.reduce((s, d) => s + d.revenue, 0))} · paid bills
          </p>
          <ResponsiveContainer width="100%" height={170}>
            <AreaChart data={data.revenueTrend} margin={{ top: 8, right: 18, left: 18, bottom: 0 }}>
              <defs>
                <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--text-primary)" stopOpacity={0.28} />
                  <stop offset="100%" stopColor="var(--text-primary)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="day" tick={{ fill: 'var(--text-muted)', fontSize: 11.5 }} axisLine={false} tickLine={false} interval={0} />
              <YAxis hide domain={[0, 'auto']} />
              <Tooltip content={<CustomTooltip />} />
              <Area type="monotone" dataKey="revenue" stroke="var(--text-primary)" strokeWidth={2} fill="url(#revGrad)" dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        </motion.div>
      )}

      {user?.role === 'customer' && bills.some(bill => bill.status === 'unpaid') && (
        <div className="glass-card rounded-2xl p-5 space-y-3">
          <p className="text-[15px] font-semibold text-fg">Bills to pay</p>
          <p className="text-[12.5px] text-fg-muted">UPI or card updates the bill straight away. Cash is paid at the salon.</p>
          <DataTable
            rows={bills.filter(bill => bill.status === 'unpaid')}
            keyField="id"
            empty="No unpaid bills."
            columns={[
              { key: 'number', label: 'Bill' },
              { key: 'total', label: 'Amount', align: 'right', render: bill => inr.format(bill.total) },
              {
                key: 'actions',
                label: 'Pay',
                render: bill => (
                  <div className="flex gap-1.5 flex-wrap" onClick={e => e.stopPropagation()}>
                    <button type="button" className="btn-primary px-2.5 py-1 rounded-lg text-[12px]" onClick={() => post(`/me/bills/${bill.id}/pay`, { payMethod: 'upi' }).then(() => setReload(n => n + 1)).catch(err => setError(err.message))}>UPI</button>
                    <button type="button" className="btn-ghost px-2.5 py-1 rounded-lg text-[12px]" onClick={() => post(`/me/bills/${bill.id}/pay`, { payMethod: 'card' }).then(() => setReload(n => n + 1)).catch(err => setError(err.message))}>Card</button>
                  </div>
                ),
              },
            ]}
          />
        </div>
      )}

      {user?.role !== 'platform_admin' && user?.role !== 'customer' && (
        <LiveDesk
          stylists={data.stylists || []}
          activeServices={data.activeServices || []}
          finishingId={finishingId}
          onFinish={async row => {
            if (finishingId) return
            setFinishingId(row.id)
            try {
              await patch(`/appointments/${row.id}`, { status: 'completed' })
              navigate(`${deskTo('/billing')}?appointmentId=${row.id}`)
              setReload(n => n + 1)
            } catch (err) {
              setError(err.message)
            } finally {
              setFinishingId('')
            }
          }}
        />
      )}

      {user?.role !== 'platform_admin' && (
        <TodayAppointmentsCard
          title={user?.role === 'customer' ? 'Your upcoming bookings' : "Today's bookings"}
          rows={data.todayAppointments || []}
          emptyHint={user?.role === 'customer' ? 'Your next bookings will show here.' : undefined}
        />
      )}
    </div>
  )

  if (MOBILE_DESK_ROLES.has(user?.role)) {
    return (
      <>
        <SubscriptionBanner />
        <div className="lg:hidden space-y-4">
          <MoneySummary money={data.moneyToday} />
          <MobileToday />
        </div>
        <div className="hidden lg:block">{deskHome}</div>
      </>
    )
  }

  return (
    <>
      <SubscriptionBanner />
      {deskHome}
    </>
  )
}
