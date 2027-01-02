import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Clock, Copy, Download, ExternalLink, FileText, Image, ImagePlus, Pencil, X } from 'lucide-react'
import { get, patch, post } from '../../lib/api'
import CatalogueSetup from '../../components/catalogue/CatalogueSetup'
import { CATALOGUE_BACKGROUNDS, catalogueBackground } from '../../data/catalogueBackgrounds'
import { buildCatalogueQrImage, downloadCatalogueQrPoster } from '../../lib/catalogueQrPoster'
import { catalogueOpenUrl, cataloguePublicUrl } from '../../lib/paths'
import { useAuth } from '../../store/auth'
import useOverlayLock from '../../hooks/useOverlayLock'
import { SalonPicker, useDeskSalon } from './useDeskSalon.jsx'

const REPORT_KINDS = {
  scan: 'QR scan',
  service_view: 'Opened a service',
  booking: 'Booked',
}

const chartTip = {
  background: 'var(--card-bg)',
  border: '1px solid var(--border)',
  borderRadius: 12,
  fontSize: 12,
}

function shareTargets(url, title) {
  const encoded = encodeURIComponent(url)
  const text = encodeURIComponent(`${title} ${url}`.trim())
  return [
    { id: 'whatsapp', label: 'WhatsApp', href: `https://wa.me/?text=${text}`, background: '#25D366', icon: 'whatsapp' },
    { id: 'facebook', label: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${encoded}`, background: '#1877F2', icon: 'facebook' },
    { id: 'x', label: 'X', href: `https://twitter.com/intent/tweet?url=${encoded}&text=${encodeURIComponent(title)}`, background: '#111111', icon: 'x' },
    { id: 'messages', label: 'Messages', href: `sms:?body=${text}`, background: '#3B82F6', icon: 'messages' },
    { id: 'email', label: 'Email', href: `mailto:?subject=${encodeURIComponent(title)}&body=${text}`, background: '#6B7280', icon: 'email' },
  ]
}

function ShareMark({ kind }) {
  if (kind === 'whatsapp') {
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12.04 2C6.5 2 2 6.37 2 11.76c0 1.72.46 3.4 1.34 4.88L2 22l5.52-1.44a10.2 10.2 0 0 0 4.52 1.08h.01C17.5 21.64 22 17.27 22 11.88 22 6.5 17.5 2 12.04 2Zm5.9 14.2c-.25.7-1.45 1.28-2.02 1.36-.52.07-1.18.1-1.9-.12-.44-.13-1-.32-1.72-.63-3.03-1.31-5-4.37-5.16-4.57-.15-.2-1.26-1.67-1.26-3.19 0-1.51.8-2.26 1.08-2.57.28-.3.61-.38.82-.38h.59c.19 0 .44-.07.69.53.25.6.86 2.08.93 2.23.08.15.13.33.02.53-.1.2-.16.33-.31.5-.16.18-.33.4-.47.53-.16.15-.32.32-.14.62.19.3.83 1.37 1.78 2.22 1.23 1.1 2.26 1.44 2.58 1.6.32.16.5.13.69-.08.19-.2.8-.93 1.01-1.25.21-.32.43-.27.72-.16.3.1 1.87.88 2.19 1.04.32.16.53.24.61.37.08.14.08.78-.17 1.48Z" />
      </svg>
    )
  }
  if (kind === 'facebook') {
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M14.5 8.5V6.8c0-.7.5-1.3 1.3-1.3H17V3h-2.2C12.6 3 11 4.6 11 6.8v1.7H9v2.7h2V21h3.5v-9.8h2.3l.4-2.7h-2.7Z" />
      </svg>
    )
  }
  if (kind === 'x') {
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M18.9 2H22l-6.8 7.77L23.2 22h-6.5l-5.1-6.66L5.8 22H2.7l7.27-8.3L1 2h6.66l4.6 6.1L18.9 2Zm-1.14 18.06h1.8L6.33 3.84H4.4l13.36 16.22Z" />
      </svg>
    )
  }
  if (kind === 'messages') {
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M21 12a8 8 0 0 1-8 8H7l-4 3V12a8 8 0 1 1 18 0Z" />
      </svg>
    )
  }
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </svg>
  )
}

function CatalogueShareSheet({ url, title, copied, onCopy, onClose }) {
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: 'rgba(0,0,0,0.45)' }} onClick={onClose}>
      <div
        className="w-full max-w-md rounded-t-2xl sm:rounded-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] max-h-[min(92dvh,100%)] overflow-y-auto"
        style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-label="Share catalogue"
      >
        <div className="flex items-center justify-between mb-4">
          <p className="text-[16px] font-semibold text-fg">Share</p>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-full inline-flex items-center justify-center" style={{ color: 'var(--text-secondary)' }} aria-label="Close share">
            <X size={16} />
          </button>
        </div>
        <div className="flex gap-3 overflow-x-auto pb-1">
          {shareTargets(url, title).map(item => (
            <a
              key={item.id}
              href={item.href}
              target="_blank"
              rel="noreferrer"
              className="flex flex-col items-center gap-1.5 min-w-[64px]"
            >
              <span className="w-12 h-12 rounded-full inline-flex items-center justify-center text-white" style={{ background: item.background }}>
                <ShareMark kind={item.icon} />
              </span>
              <span className="text-[11px] text-fg-2">{item.label}</span>
            </a>
          ))}
        </div>
        <div className="mt-4 flex items-center gap-2 rounded-xl px-3 py-2" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
          <p className="min-w-0 flex-1 text-[12px] text-fg truncate">{url}</p>
          <button type="button" onClick={onCopy} className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] inline-flex items-center gap-1.5 flex-shrink-0">
            <Copy size={13} /> {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

const MAX_LOGO_BYTES = 1_500_000

function readLogoFile(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      resolve(null)
      return
    }
    if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
      reject(new Error('Please use a PNG, JPG, or WebP photo'))
      return
    }
    if (file.size > MAX_LOGO_BYTES) {
      reject(new Error('This photo is too big. Use one under 1.5 MB'))
      return
    }
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('Could not open that photo. Try another one'))
    reader.readAsDataURL(file)
  })
}

function lookFailText(err) {
  const offline = !err?.status || /cannot reach the server/i.test(err?.message || '')
  return offline ? 'Check internet and try again.' : (err?.message || 'Try again.')
}

function lookPop(ok, what, text) {
  return { ok, title: ok ? `${what} saved` : `${what} not saved`, text }
}

function dayLabel(iso) {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

function whenLabel(iso) {
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

function CatalogueReport({ report, error, days, onDays }) {
  const [feed, setFeed] = useState('all')
  const chart = (report?.byDay || []).map(day => ({
    ...day,
    label: dayLabel(day.day),
  }))
  const activeDays = [...chart].reverse().filter(day => day.scans || day.views || day.bookings)
  const top = report?.topServices || []
  const topMax = Math.max(1, ...top.map(row => row.views))
  const recent = (report?.recent || []).filter(row => feed === 'all' || row.kind === feed)
  const counts = {
    all: report?.recent?.length || 0,
    scan: report?.recent?.filter(row => row.kind === 'scan').length || 0,
    service_view: report?.recent?.filter(row => row.kind === 'service_view').length || 0,
    booking: report?.recent?.filter(row => row.kind === 'booking').length || 0,
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-semibold text-fg tracking-tight">Catalogue report</h2>
          <p className="text-[13px] text-fg-muted mt-0.5">QR scans and the people behind them, then the services they opened and the visits they booked.</p>
        </div>
        <div className="flex gap-1.5">
          {[[7, '7 days'], [30, '30 days'], [90, '90 days']].map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => onDays(value)}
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

      {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
      {!report && !error && <div className="rounded-2xl h-40 animate-pulse" style={{ background: 'var(--surface)' }} />}

      {report && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ['QR scans', report.scans, 'Times the catalogue was opened'],
              ['People', report.people, 'Different visitors'],
              ['Services opened', report.serviceViews, 'Times a service was added'],
              ['Online bookings', report.bookings, report.people ? `${report.bookings} of ${report.people} people booked` : 'Booked from the catalogue'],
            ].map(([label, value, hint]) => (
              <div key={label} className="rounded-2xl p-4" style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}>
                <p className="text-[22px] font-semibold text-fg tracking-tight tabular-nums">{value}</p>
                <p className="text-[12.5px] text-fg mt-1">{label}</p>
                <p className="text-[11px] text-fg-muted mt-1">{hint}</p>
              </div>
            ))}
          </div>

          <div className="rounded-2xl p-5" style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}>
            <p className="text-[15px] font-semibold text-fg mb-4">Traffic by day</p>
            {report.scans + report.serviceViews + report.bookings === 0 ? (
              <p className="text-sm text-fg-muted py-8">No scans yet. A customer opening the QR shows up on this chart.</p>
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={chart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: 'var(--text-muted)', fontSize: 11 }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={28} />
                  <YAxis allowDecimals={false} tick={{ fill: 'var(--text-muted)', fontSize: 11 }} axisLine={false} tickLine={false} width={28} />
                  <Tooltip contentStyle={chartTip} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="scans" name="QR scans" fill="var(--text-primary)" radius={[4, 4, 0, 0]} maxBarSize={16} />
                  <Bar dataKey="views" name="Services opened" fill="var(--brand)" fillOpacity={0.55} radius={[4, 4, 0, 0]} maxBarSize={16} />
                  <Bar dataKey="bookings" name="Bookings" fill="var(--success)" radius={[4, 4, 0, 0]} maxBarSize={16} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <div className="rounded-2xl p-5 min-w-0" style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}>
              <p className="text-[15px] font-semibold text-fg">Services people opened</p>
              {top.length === 0 ? (
                <p className="text-sm text-fg-muted py-8">No service opens in this range.</p>
              ) : (
                <ul className="mt-4 space-y-3">
                  {top.map(row => (
                    <li key={row.name} className="min-w-0">
                      <div className="flex items-center justify-between gap-3 text-[13px] min-w-0">
                        <span className="text-fg truncate min-w-0">{row.name}</span>
                        <span className="text-fg-muted tabular-nums flex-shrink-0">{row.views}</span>
                      </div>
                      <div className="mt-1.5 h-1.5 rounded-full" style={{ background: 'var(--surface)' }}>
                        <div className="h-full rounded-full" style={{ width: `${(row.views / topMax) * 100}%`, background: 'var(--text-primary)' }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-2xl p-5 min-w-0" style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}>
              <div className="flex items-center justify-between gap-3">
                <p className="text-[15px] font-semibold text-fg">Activity</p>
                <p className="text-[12px] text-fg-muted tabular-nums">{recent.length}</p>
              </div>
              <div className="flex flex-wrap gap-1.5 mt-3">
                {[
                  ['all', 'All'],
                  ['scan', 'Scans'],
                  ['service_view', 'Opens'],
                  ['booking', 'Bookings'],
                ].map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setFeed(id)}
                    className="px-2.5 py-1 rounded-full text-[12px] font-medium"
                    style={feed === id
                      ? { background: 'var(--brand)', color: 'var(--invert-text, #fff)' }
                      : { background: 'var(--surface)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
                  >
                    {label} {counts[id]}
                  </button>
                ))}
              </div>
              {recent.length === 0 ? (
                <p className="text-sm text-fg-muted py-8">No activity in this range.</p>
              ) : (
                <ul className="mt-3 divide-y" style={{ borderColor: 'var(--border)' }}>
                  {recent.map((row, index) => (
                    <li key={`${row.at}-${index}`} className="flex items-baseline justify-between gap-3 py-2.5">
                      <p className="text-[13px] text-fg min-w-0 truncate">{REPORT_KINDS[row.kind] || row.kind}{row.serviceName ? ` · ${row.serviceName}` : ''}</p>
                      <p className="text-[11px] text-fg-muted whitespace-nowrap">{whenLabel(row.at)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="rounded-2xl p-5" style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}>
            <p className="text-[15px] font-semibold text-fg mb-3">Days with traffic</p>
            {activeDays.length === 0 ? (
              <p className="text-sm text-fg-muted py-6">Nothing recorded in this range.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead>
                    <tr className="text-[11px] text-fg-muted">
                      <th className="font-medium py-2 pr-3">Day</th>
                      <th className="font-medium py-2 pr-3">QR scans</th>
                      <th className="font-medium py-2 pr-3">Services opened</th>
                      <th className="font-medium py-2">Bookings</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeDays.map(day => (
                      <tr key={day.day} style={{ borderTop: '1px solid var(--border)' }}>
                        <td className="py-2 pr-3 text-fg">{day.label}</td>
                        <td className="py-2 pr-3 tabular-nums text-fg">{day.scans}</td>
                        <td className="py-2 pr-3 tabular-nums text-fg">{day.views}</td>
                        <td className="py-2 tabular-nums text-fg">{day.bookings}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

export default function ServicesPage() {
  const user = useAuth(s => s.user)
  const role = user?.role
  const desk = useDeskSalon()
  const salon = desk.salons.find(item => item.id === desk.salonId) || desk.salons[0]
  const publicUrl = cataloguePublicUrl(salon?.slug, salon)
  const openUrl = catalogueOpenUrl(salon?.slug, salon)
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [reportDays, setReportDays] = useState(30)
  const [report, setReport] = useState(null)
  const [reportError, setReportError] = useState('')
  const [bgOpen, setBgOpen] = useState(false)
  const [hoursOpen, setHoursOpen] = useState(false)
  const [phoneOpen, setPhoneOpen] = useState(false)
  const [logoOpen, setLogoOpen] = useState(false)
  const [logoBrokenFor, setLogoBrokenFor] = useState('')
  const [opensAt, setOpensAt] = useState('')
  const [closesAt, setClosesAt] = useState('')
  const [closedWeekdays, setClosedWeekdays] = useState([])
  const [phone, setPhone] = useState('')
  const [savingLook, setSavingLook] = useState(false)
  const [savePop, setSavePop] = useState(null)
  useOverlayLock(shareOpen || Boolean(savePop))
  const bootstrap = useAuth(s => s.bootstrap)
  const canEdit = role !== 'staff'
  const canEditLogo = role === 'platform_admin'
  const currentBg = catalogueBackground(salon?.catalogueBg)
  const logoKey = `${salon?.id || ''}:${salon?.logoUrl || ''}`
  const logoBroken = logoBrokenFor === logoKey

  useEffect(() => {
    setOpensAt(String(salon?.opensAt || '').slice(0, 5))
    setClosesAt(String(salon?.closesAt || '').slice(0, 5))
    setClosedWeekdays((salon?.closedWeekdays || []).map(String))
    setPhone(String(salon?.phone || '').replace(/\D/g, '').slice(0, 10))
  }, [salon?.id, salon?.opensAt, salon?.closesAt, salon?.closedWeekdays, salon?.phone])

  const saveSalonLogo = async (file) => {
    if (!desk.salonId) return
    setSavingLook(true)
    setSavePop(null)
    try {
      const logoDataUrl = await readLogoFile(file)
      if (!logoDataUrl) return
      await post(`/salons/${desk.salonId}/logo`, { logoDataUrl })
      await bootstrap()
      setLogoBrokenFor('')
      setSavePop(lookPop(true, 'Logo', 'Customers will see this logo.'))
    } catch (err) {
      setSavePop(lookPop(false, 'Logo', lookFailText(err)))
    } finally {
      setSavingLook(false)
    }
  }

  const saveSalonLook = async (payload) => {
    if (!desk.salonId) return
    setSavingLook(true)
    setSavePop(null)
    try {
      await patch(`/salons/${desk.salonId}`, payload)
      await bootstrap()
      if (payload.opensAt && payload.closesAt) {
        setSavePop(lookPop(true, 'Hours', 'Customers will see Open or Closed.'))
      }
      if (payload.catalogueBg) {
        setSavePop(lookPop(true, 'Background', 'Customers will see this photo.'))
      }
      if (payload.phone) {
        setSavePop(lookPop(true, 'Phone', 'Customers will see this number.'))
      }
    } catch (err) {
      const what = payload.opensAt ? 'Hours' : payload.catalogueBg ? 'Background' : payload.phone ? 'Phone' : 'Changes'
      setSavePop(lookPop(false, what, lookFailText(err)))
    } finally {
      setSavingLook(false)
    }
  }

  useEffect(() => {
    if (!publicUrl) { setQr(''); return }
    let live = true
    buildCatalogueQrImage({ url: publicUrl, salonName: salon?.name || 'Salon', size: 336 })
      .then(url => { if (live) setQr(url) })
      .catch(() => { if (live) setQr('') })
    return () => { live = false }
  }, [publicUrl, salon?.name])

  useEffect(() => {
    if (!reportOpen || !desk.salonId) return
    let live = true
    setReport(null)
    setReportError('')
    get(`/catalogue-report?salonId=${desk.salonId}&days=${reportDays}`)
      .then(data => { if (live) setReport(data) })
      .catch(err => { if (live) setReportError(err.message) })
    return () => { live = false }
  }, [reportOpen, reportDays, desk.salonId])

  return (
    <div className="space-y-4">
      {publicUrl && (
        <div className="rounded-2xl p-4 flex flex-wrap items-center gap-4" style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}>
          {qr ? <img src={qr} alt="Customer catalogue QR" className="w-[84px] h-[84px] rounded-xl" /> : <div className="w-[84px] h-[84px] rounded-xl" style={{ background: 'var(--surface)' }} />}
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-semibold text-fg">Customer catalogue</p>
            <p className="text-[12px] text-fg mt-1 break-all">{publicUrl}</p>
            <div className="flex flex-wrap gap-2 mt-2">
              <button
                type="button"
                className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] inline-flex items-center gap-1.5"
                onClick={() => setShareOpen(true)}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <circle cx="18" cy="5" r="3" />
                  <circle cx="6" cy="12" r="3" />
                  <circle cx="18" cy="19" r="3" />
                  <path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" />
                </svg>
                Share
              </button>
              <button
                type="button"
                className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] inline-flex items-center gap-1.5"
                disabled={downloading}
                onClick={async () => {
                  setDownloading(true)
                  setSavePop(null)
                  try {
                    const slug = String(salon?.slug || 'salon').trim() || 'salon'
                    await downloadCatalogueQrPoster({
                      url: publicUrl,
                      salonName: salon?.name || 'Salon',
                      fileName: `${slug}-catalogue-qr.png`,
                    })
                    setSavePop(lookPop(true, 'QR', 'The poster is downloaded.'))
                  } catch (err) {
                    setSavePop(lookPop(false, 'QR', lookFailText(err)))
                  } finally {
                    setDownloading(false)
                  }
                }}
              >
                <Download size={13} /> {downloading ? 'Preparing…' : 'Download QR'}
              </button>
              <a href={openUrl || publicUrl} target="_blank" rel="noreferrer" className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] inline-flex items-center gap-1.5">
                <ExternalLink size={13} /> Open catalogue
              </a>
              <button
                type="button"
                className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] inline-flex items-center gap-1.5"
                aria-expanded={reportOpen}
                onClick={() => setReportOpen(open => !open)}
                style={reportOpen ? { background: 'var(--danger)', borderColor: 'var(--danger)', color: '#fff' } : undefined}
              >
                <FileText size={13} /> {reportOpen ? 'Close report' : 'Catalogue report'}
              </button>
              {canEditLogo && (
                <button
                  type="button"
                  className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] inline-flex items-center gap-1.5"
                  aria-expanded={logoOpen}
                  onClick={() => { setLogoOpen(open => !open); setBgOpen(false); setHoursOpen(false); setPhoneOpen(false); setSavePop(null) }}
                  style={logoOpen ? { background: 'var(--text-primary)', borderColor: 'var(--text-primary)', color: '#fff' } : undefined}
                >
                  <ImagePlus size={13} /> {logoOpen ? 'Close logo' : 'Logo'}
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] inline-flex items-center gap-1.5"
                  aria-expanded={bgOpen}
                  onClick={() => { setBgOpen(open => !open); setLogoOpen(false); setHoursOpen(false); setPhoneOpen(false); setSavePop(null) }}
                  style={bgOpen ? { background: 'var(--text-primary)', borderColor: 'var(--text-primary)', color: '#fff' } : undefined}
                >
                  <Image size={13} /> {bgOpen ? 'Close background' : 'Background'}
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] inline-flex items-center gap-1.5"
                  aria-expanded={hoursOpen}
                  onClick={() => { setHoursOpen(open => !open); setLogoOpen(false); setBgOpen(false); setPhoneOpen(false); setSavePop(null) }}
                  style={hoursOpen ? { background: 'var(--text-primary)', borderColor: 'var(--text-primary)', color: '#fff' } : undefined}
                >
                  <Clock size={13} /> {hoursOpen ? 'Close hours' : 'Hours'}
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  className="btn-ghost px-3 py-1.5 rounded-lg text-[12px] inline-flex items-center gap-1.5"
                  aria-expanded={phoneOpen}
                  onClick={() => { setPhoneOpen(open => !open); setLogoOpen(false); setBgOpen(false); setHoursOpen(false); setSavePop(null) }}
                  style={phoneOpen ? { background: 'var(--text-primary)', borderColor: 'var(--text-primary)', color: '#fff' } : undefined}
                >
                  <Pencil size={13} /> {phoneOpen ? 'Close edit' : 'Edit'}
                </button>
              )}
            </div>
            {logoOpen && canEditLogo && (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <span
                  className="flex items-center justify-center overflow-hidden flex-shrink-0"
                  style={{ width: 56, height: 56, borderRadius: 14, background: 'var(--surface)', border: '1px solid var(--card-border)' }}
                >
                  {salon?.logoUrl && !logoBroken
                    ? <img src={salon.logoUrl} alt="" className="w-full h-full object-cover" onError={() => setLogoBrokenFor(logoKey)} />
                    : <ImagePlus size={18} />}
                </span>
                <label className="btn-primary px-3 py-1.5 rounded-lg text-[12px] cursor-pointer">
                  {savingLook ? 'Saving…' : (salon?.logoUrl && !logoBroken ? 'Replace logo' : 'Upload logo')}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    disabled={savingLook}
                    onChange={e => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file) saveSalonLogo(file)
                    }}
                  />
                </label>
                <p className="text-[12px] text-fg-muted w-full">
                  Use a PNG, JPG, or WebP photo under 1.5 MB.
                </p>
              </div>
            )}
            {hoursOpen && canEdit && (
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <label className="text-[12px] text-fg-muted">
                  Opening time
                  <input type="time" value={opensAt} onChange={e => setOpensAt(e.target.value)} className="input-field text-sm mt-1 block" />
                </label>
                <label className="text-[12px] text-fg-muted">
                  Closing time
                  <input type="time" value={closesAt} onChange={e => setClosesAt(e.target.value)} className="input-field text-sm mt-1 block" />
                </label>
                <button
                  type="button"
                  disabled={savingLook || !opensAt || !closesAt}
                  className="btn-primary px-3 py-1.5 rounded-lg text-[12px]"
                  onClick={() => saveSalonLook({ opensAt, closesAt, closedWeekdays: closedWeekdays.map(Number) })}
                >
                  Save hours
                </button>
                <div className="flex flex-wrap gap-1.5 w-full">
                  {[['0', 'Mon'], ['1', 'Tue'], ['2', 'Wed'], ['3', 'Thu'], ['4', 'Fri'], ['5', 'Sat'], ['6', 'Sun']].map(([id, label]) => {
                    const closed = closedWeekdays.includes(id)
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setClosedWeekdays(list => closed ? list.filter(day => day !== id) : [...list, id])}
                        className="px-2.5 h-7 rounded-full text-[11px] font-semibold"
                        style={closed
                          ? { background: 'var(--text-primary)', color: 'var(--invert-text, #fff)' }
                          : { background: 'var(--card-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                      >
                        {closed ? `${label} closed` : label}
                      </button>
                    )
                  })}
                </div>
                <p className="text-[12px] text-fg-muted w-full">
                  Customers will see Open or Closed. Bookings stop at closing time.
                </p>
              </div>
            )}
            {bgOpen && canEdit && (
              <div className="mt-3">
                <p className="text-[12px] text-fg-muted mb-2">
                  Tap a photo. Customers see it at the top of the catalogue.
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {CATALOGUE_BACKGROUNDS.map(item => {
                    const on = currentBg.id === item.id
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={savingLook}
                        onClick={() => saveSalonLook({ catalogueBg: item.id })}
                        className="rounded-xl overflow-hidden text-left"
                        style={{ border: on ? '2px solid var(--text-primary)' : '1px solid var(--card-border)' }}
                      >
                        <img src={item.image} alt="" className="w-full h-16 object-cover" />
                        <span className="block px-2 py-1.5 text-[11px] font-medium text-fg">{item.name}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
            {phoneOpen && canEdit && (
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <label className="text-[12px] text-fg-muted">
                  Catalogue phone
                  <input
                    inputMode="numeric"
                    value={phone}
                    onChange={e => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    className="input-field text-sm mt-1 block"
                    placeholder="10 digits"
                    maxLength={10}
                  />
                </label>
                <button
                  type="button"
                  disabled={savingLook || !/^\d{10}$/.test(phone)}
                  className="btn-primary px-3 py-1.5 rounded-lg text-[12px]"
                  onClick={() => saveSalonLook({ phone })}
                >
                  Save phone
                </button>
                <p className="text-[12px] text-fg-muted w-full">
                  Customers see this number. Call Now uses it.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
      {reportOpen ? (
        <CatalogueReport report={report} error={reportError} days={reportDays} onDays={setReportDays} />
      ) : (
        <div className="space-y-4">
          <SalonPicker {...desk} />
          <CatalogueSetup salonId={desk.salonId} canEdit={canEdit} />
        </div>
      )}
      {savePop && createPortal(
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setSavePop(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-pop-title"
            onClick={e => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl p-5 space-y-4"
            style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)' }}
          >
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center text-[13px] font-semibold"
              style={{
                background: savePop.ok ? 'var(--success-soft)' : 'var(--danger-soft)',
                color: savePop.ok ? 'var(--success)' : 'var(--danger)',
              }}
            >
              {savePop.ok ? '✓' : '!'}
            </div>
            <div>
              <h3 id="save-pop-title" className="text-[15px] font-semibold text-fg">{savePop.title}</h3>
              <p className="text-[13px] text-fg-2 mt-1.5">{savePop.text}</p>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                className="btn-primary px-4 py-2 rounded-lg text-[13px] font-medium"
                onClick={() => setSavePop(null)}
              >
                OK
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {shareOpen && publicUrl && (
        <CatalogueShareSheet
          url={publicUrl}
          title={salon?.name ? `${salon.name} catalogue` : 'Salon catalogue'}
          copied={copied}
          onClose={() => setShareOpen(false)}
          onCopy={async () => {
            try {
              await navigator.clipboard.writeText(publicUrl)
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            } catch { /* clipboard may be blocked */ }
          }}
        />
      )}
    </div>
  )
}
