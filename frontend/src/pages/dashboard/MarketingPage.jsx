import { useCallback, useEffect, useState } from 'react'
import { get, post, put } from '../../lib/api'
import DataTable from '../../components/ui/DataTable'
import SearchSelect from '../../components/ui/SearchSelect'
import { useAuth } from '../../store/auth'
import { SalonPicker, useDeskSalon } from './useDeskSalon.jsx'

const empty = { name: '', channel: 'whatsapp', audience: 'due', message: '' }
const audienceLabel = {
  due: 'Winback / repeat',
  all: 'Offers — all customers',
  birthday: 'Special days — birthday in 14 days',
  recent: 'Seen this week',
}
const toggles = [
  ['sendConfirmation', 'Confirmation', 'When a visit is booked'],
  ['sendReminder', 'Reminder', 'Before the appointment'],
  ['sendReschedule', 'Reschedule', 'When the time moves'],
  ['sendInvoice', 'Invoice', 'When the bill is paid'],
  ['sendFeedback', 'Feedback', 'After the visit'],
  ['sendReview', 'Google review', 'Asks for a review of the salon'],
  ['sendWinback', 'Winback / repeat', 'Customers who have not come back'],
  ['sendBirthday', 'Special days', 'On the customer’s birthday'],
]

export default function MarketingPage() {
  const role = useAuth(s => s.user?.role)
  const canKey = ['platform_admin', 'super_admin', 'admin'].includes(role)
  const desk = useDeskSalon()
  const [rows, setRows] = useState([])
  const [messages, setMessages] = useState([])
  const [settings, setSettings] = useState(null)
  const [form, setForm] = useState(empty)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [sendingId, setSendingId] = useState('')
  const [rowError, setRowError] = useState({})
  const [notice, setNotice] = useState('')

  const load = useCallback(() => {
    if (!desk.salonId) return
    Promise.all([
      get(`/campaigns?salonId=${desk.salonId}`),
      get(`/whatsapp/messages?salonId=${desk.salonId}`),
      get(`/whatsapp/settings?salonId=${desk.salonId}`),
    ]).then(([campaigns, log, messaging]) => {
      setRows(campaigns)
      setMessages(log)
      setSettings(prev => prev && prev.salonId === messaging.salonId ? { ...messaging, apiPassword: prev.apiPassword || '' } : { ...messaging, apiPassword: '' })
    }).catch(err => setError(err.message))
  }, [desk.salonId])
  useEffect(load, [load])

  const saveSettings = async (e) => {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      const body = {
        enabled: settings.enabled,
        googleReviewUrl: settings.googleReviewUrl || '',
        reminderHours: Number(settings.reminderHours),
        feedbackHours: Number(settings.feedbackHours),
        winbackDays: Number(settings.winbackDays),
        sendConfirmation: settings.sendConfirmation,
        sendReminder: settings.sendReminder,
        sendReschedule: settings.sendReschedule,
        sendInvoice: settings.sendInvoice,
        sendFeedback: settings.sendFeedback,
        sendReview: settings.sendReview,
        sendWinback: settings.sendWinback,
        sendBirthday: settings.sendBirthday,
      }
      if (canKey) {
        body.projectId = settings.projectId || ''
        if (settings.apiPassword) body.apiPassword = settings.apiPassword
      }
      const saved = await put(`/whatsapp/settings?salonId=${desk.salonId}`, body)
      setSettings({ ...saved, apiPassword: '' })
      setNotice('WhatsApp settings saved.')
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const save = async (e) => {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      await post('/campaigns', { ...form, salonId: desk.salonId, name: form.name.trim(), message: form.message.trim() })
      setForm(empty)
      load()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const send = async (row) => {
    setSendingId(row.id)
    setRowError(current => ({ ...current, [row.id]: '' }))
    setError('')
    try {
      const saved = await post(`/campaigns/${row.id}/send`)
      setNotice(row.channel === 'whatsapp' ? `WhatsApp sent to ${saved.recipientCount} customer${saved.recipientCount === 1 ? '' : 's'}.` : 'Campaign recorded.')
      load()
    } catch (err) {
      setRowError(current => ({ ...current, [row.id]: err.message }))
    } finally {
      setSendingId('')
    }
  }

  const runDue = async () => {
    setError('')
    try {
      const result = await post(`/whatsapp/dispatch?salonId=${desk.salonId}`)
      setNotice(result.sent ? `Sent ${result.sent} due message${result.sent === 1 ? '' : 's'}.` : 'Nothing was due.')
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  const set = (key, value) => setSettings(current => ({ ...current, [key]: value }))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <SalonPicker {...desk} />
        <button type="button" className="btn-ghost text-sm px-3 py-2 rounded-xl ml-auto" onClick={runDue}>Send due messages</button>
      </div>
      <p className="hidden sm:block text-[13px] text-fg-muted">
        WhatsApp comes with Keeng. A booking sends a confirmation, then a reminder, and after the visit a feedback note and a Google review ask.
        Winback and birthdays go out on their own. If a customer messages the salon, they can book again or move a visit.
      </p>
      {settings && (
        <p className="text-[13px] text-fg-2">
          {settings.mode === 'meta'
            ? 'Delivery is live through Meta WhatsApp.'
            : settings.mode === 'aisensy'
              ? 'Delivery is live through AiSensy.'
              : 'Messages are saved in the log until a WhatsApp provider is configured.'}
        </p>
      )}
      {error && <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}
      {notice && <p className="text-sm text-fg-2">{notice}</p>}

      {settings && (
        <form onSubmit={saveSettings} className="glass-card rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-fg font-semibold">WhatsApp for this salon</p>
            <label className="text-sm text-fg-2 inline-flex items-center gap-2 ml-auto">
              <input type="checkbox" checked={settings.enabled} onChange={e => set('enabled', e.target.checked)} />
              On
            </label>
          </div>
          <label className="block text-[12px] text-fg-muted">Google review link
            <input className="input-field text-sm mt-1" placeholder="https://g.page/r/..." value={settings.googleReviewUrl || ''} onChange={e => set('googleReviewUrl', e.target.value)} />
          </label>
          <div className="grid sm:grid-cols-3 gap-2">
            <label className="text-[12px] text-fg-muted">Remind (hours before)
              <input type="number" min="1" max="72" className="input-field text-sm mt-1" value={settings.reminderHours} onChange={e => set('reminderHours', e.target.value)} />
            </label>
            <label className="text-[12px] text-fg-muted">Feedback (hours after)
              <input type="number" min="1" max="72" className="input-field text-sm mt-1" value={settings.feedbackHours} onChange={e => set('feedbackHours', e.target.value)} />
            </label>
            <label className="text-[12px] text-fg-muted">Winback after (days)
              <input type="number" min="7" max="365" className="input-field text-sm mt-1" value={settings.winbackDays} onChange={e => set('winbackDays', e.target.value)} />
            </label>
          </div>
          <div className="grid sm:grid-cols-2 gap-2">
            {toggles.map(([key, label, desc]) => (
              <label key={key} className="glass rounded-xl px-3 py-2 text-sm flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={Boolean(settings[key])} onChange={e => set(key, e.target.checked)} />
                <span>
                  <span className="text-fg">{label}</span>
                  <span className="block text-[12px] text-fg-muted">{desc}</span>
                </span>
              </label>
            ))}
          </div>
          {canKey && (
            <div className="grid sm:grid-cols-2 gap-2">
              <label className="text-[12px] text-fg-muted">AiSensy project id (optional)
                <input className="input-field text-sm mt-1" value={settings.projectId || ''} onChange={e => set('projectId', e.target.value)} placeholder="Uses the Keeng account if blank" />
              </label>
              <label className="text-[12px] text-fg-muted">API password {settings.hasApiPassword ? '(saved)' : ''}
                <input type="password" className="input-field text-sm mt-1" value={settings.apiPassword || ''} onChange={e => set('apiPassword', e.target.value)} placeholder={settings.hasApiPassword ? 'Leave blank to keep' : 'Project API password'} />
              </label>
            </div>
          )}
          <p className="text-[12px] text-fg-muted break-all">Webhook: {settings.webhookUrl}</p>
          <p className="text-[12px] text-fg-muted">Templates: {settings.templates.join(', ')}.</p>
          <button disabled={saving} className="btn-primary px-3 py-2 rounded-xl text-sm">Save WhatsApp</button>
        </form>
      )}

      <form onSubmit={save} className="glass-card rounded-2xl p-4 space-y-3">
        <p className="text-fg font-semibold">Offer or retention campaign</p>
        <input required className="input-field text-sm" placeholder="Name" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
        <div className="grid sm:grid-cols-2 gap-2">
          <SearchSelect
            value={form.channel}
            onChange={channel => setForm(f => ({ ...f, channel }))}
            options={[{ value: 'whatsapp', label: 'WhatsApp' }, { value: 'sms', label: 'SMS (record only)' }, { value: 'email', label: 'Email (record only)' }]}
          />
          <SearchSelect
            value={form.audience}
            onChange={audience => setForm(f => ({ ...f, audience }))}
            options={Object.entries(audienceLabel).map(([value, label]) => ({ value, label }))}
          />
        </div>
        <textarea required className="input-field text-sm min-h-[80px]" placeholder="Message. {name} and {salon} are filled in." value={form.message} onChange={e => setForm(f => ({ ...f, message: e.target.value }))} />
        <button disabled={saving || !desk.salonId} className="btn-primary px-3 py-2 rounded-xl text-sm">Save draft</button>
      </form>

      <DataTable
        rows={rows}
        keyField="id"
        empty="No campaigns yet."
        columns={[
          { key: 'name', label: 'Name', render: row => <span className="text-fg font-semibold">{row.name}</span> },
          { key: 'channel', label: 'Channel', render: row => <span className="text-[11px] uppercase">{row.channel}</span> },
          { key: 'audience', label: 'Audience', render: row => audienceLabel[row.audience] || row.audience },
          { key: 'message', label: 'Message', render: row => <span className="text-fg-2 line-clamp-2">{row.message}</span> },
          { key: 'recipientCount', label: 'Recipients', align: 'right' },
          { key: 'status', label: 'Status', render: row => <span className="text-[11px] uppercase">{row.status}</span> },
          {
            key: 'actions',
            label: 'Actions',
            render: row => (
              <div onClick={e => e.stopPropagation()}>
                {row.status === 'draft' && (
                  <button type="button" disabled={sendingId === row.id} className="btn-ghost text-[12px] px-2 py-1 rounded-lg" onClick={() => send(row)}>
                    {sendingId === row.id ? 'Sending…' : row.channel === 'whatsapp' ? 'Send on WhatsApp' : 'Record send'}
                  </button>
                )}
                {row.status === 'draft' && row.recipientCount === 0 && !rowError[row.id] && (
                  <p className="text-[11px] mt-1 max-w-[200px]" style={{ color: 'var(--danger)' }}>
                    {row.audience === 'due'
                      ? 'No one is due yet.'
                      : 'No customers match this audience.'}
                  </p>
                )}
                {rowError[row.id] && <p className="text-[11px] mt-1" style={{ color: 'var(--danger)' }}>{rowError[row.id]}</p>}
              </div>
            ),
          },
        ]}
      />

      <p className="text-fg font-semibold">Recent WhatsApp</p>
      <DataTable
        rows={messages}
        keyField="id"
        empty="No WhatsApp messages yet."
        columns={[
          { key: 'direction', label: 'Dir.', render: row => row.direction === 'in' ? 'In' : 'Out' },
          { key: 'kind', label: 'Kind', render: row => row.kind.replaceAll('_', ' ') },
          { key: 'phone', label: 'Phone' },
          { key: 'status', label: 'Status' },
          { key: 'body', label: 'Message', render: row => <span className="text-fg-2 whitespace-pre-wrap line-clamp-3">{row.body}</span> },
        ]}
      />
    </div>
  )
}
