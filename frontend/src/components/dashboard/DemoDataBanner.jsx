import { useEffect, useState } from 'react'
import { del, get } from '../../lib/api'
import { useAuth } from '../../store/auth'

export default function DemoDataBanner({ onRemoved } = {}) {
  const user = useAuth(s => s.user)
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (user?.role !== 'super_admin') return
    get('/onboarding/demo-data')
      .then(data => setVisible(Boolean(data?.hasDemoData)))
      .catch(() => setVisible(false))
  }, [user?.role, user?.id])

  if (!visible) return null

  const remove = async () => {
    setBusy(true)
    setError('')
    try {
      await del('/onboarding/demo-data')
      setVisible(false)
      onRemoved?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl px-4 py-3 mb-4 flex flex-wrap items-center justify-between gap-3" style={{ background: 'rgba(180,83,9,0.08)', border: '1px solid rgba(180,83,9,0.18)' }}>
      <div>
        <p className="text-[13px] font-semibold" style={{ color: '#B45309' }}>Demo data is on this salon</p>
        <p className="text-[12px] text-fg-muted">The sample customer and appointment from onboarding are marked Demo. Remove them when you are ready.</p>
        {error && <p className="text-[12px] mt-1" style={{ color: 'var(--danger)' }}>{error}</p>}
      </div>
      <button
        type="button"
        onClick={remove}
        disabled={busy}
        className="px-3 py-2 rounded-xl text-[13px] font-medium"
        style={{ background: '#FFFFFF', border: '1px solid rgba(10,10,10,0.12)', cursor: busy ? 'wait' : 'pointer' }}
      >
        Remove demo data
      </button>
    </div>
  )
}
