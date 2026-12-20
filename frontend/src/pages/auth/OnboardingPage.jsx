import { useMemo, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import logoBlack from '../../assets/logo-blacks.png'
import CatalogueSetup from '../../components/catalogue/CatalogueSetup'
import { needsSalonOnboarding } from '../../lib/onboarding'
import { deskPath } from '../../lib/paths'
import { useAuth } from '../../store/auth'

export default function OnboardingPage() {
  const user = useAuth(s => s.user)
  const acceptTerms = useAuth(s => s.acceptTerms)
  const navigate = useNavigate()
  const salon = user?.salons?.[0]
  const [step, setStep] = useState(3)
  const [accepted, setAccepted] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const salonName = useMemo(() => salon?.name || 'your salon', [salon?.name])

  if (!needsSalonOnboarding(user)) {
    return <Navigate to={deskPath(user)} replace />
  }

  const finish = async () => {
    if (!accepted) {
      setError('Please accept the terms to continue')
      return
    }
    setBusy(true)
    setError('')
    try {
      const next = await acceptTerms()
      navigate(deskPath(next || useAuth.getState().user), { replace: true })
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-screen px-4 py-8 sm:px-6" style={{ background: '#F5F5F4' }}>
      <div className="max-w-5xl mx-auto">
        <img src={logoBlack} alt="Keeng" className="logo-img h-14 mb-6" />
        <div className="rounded-[20px] p-5 sm:p-7" style={{ background: '#FFFFFF', border: '1px solid rgba(10,10,10,0.08)', boxShadow: '0 12px 40px rgba(0,0,0,0.08)' }}>
          <p className="text-[12px] font-medium mb-2" style={{ color: '#5C5C5A' }}>Step {step} of 4</p>
          {step === 3 ? (
            <>
              <h1 className="type-h1 mb-1" style={{ color: '#0A0A0A' }}>Set up your catalogue</h1>
              <p className="type-body mb-5" style={{ color: '#5C5C5A' }}>
                Choose the categories {salonName} offers, then add the services you provide with your prices.
              </p>
              <CatalogueSetup salonId={salon?.id} canEdit compact />
              <div className="flex justify-end mt-6">
                <button
                  type="button"
                  onClick={() => { setError(''); setStep(4) }}
                  className="type-label px-5"
                  style={{ background: '#1A1A1A', color: '#FFFFFF', borderRadius: '10px', minHeight: '46px', border: 'none', cursor: 'pointer' }}
                >
                  Continue
                </button>
              </div>
            </>
          ) : (
            <>
              <h1 className="type-h1 mb-1" style={{ color: '#0A0A0A' }}>Terms and conditions</h1>
              <p className="type-body mb-5" style={{ color: '#5C5C5A' }}>
                Please read and accept the Keeng terms before opening your dashboard.
              </p>
              <div className="rounded-2xl p-4 mb-4 text-[13px] leading-relaxed" style={{ background: '#FAFAF9', color: '#3F3F3D', border: '1px solid rgba(10,10,10,0.08)' }}>
                <p className="mb-2">By using Keeng you confirm that {salonName} is authorised to offer the services in this catalogue, that prices and GST details are accurate, and that customer bookings will be honoured as listed.</p>
                <p>You agree to keep login details private, use the platform for salon operations only, and follow applicable tax and consumer rules for the services you sell.</p>
              </div>
              {error && (
                <p className="text-[13px] rounded-xl px-3 py-2.5 mb-3" style={{ color: '#B42318', background: 'rgba(180,35,24,0.08)' }}>{error}</p>
              )}
              <label className="flex items-start gap-2.5 cursor-pointer mb-5">
                <input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} className="mt-1" />
                <span className="text-[13px] leading-snug" style={{ color: '#3F3F3D' }}>
                  I accept the Keeng terms of use and confirm the salon catalogue is ready.
                </span>
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => { setError(''); setStep(3) }}
                  className="type-label flex-1"
                  style={{ background: '#F5F5F4', color: '#0A0A0A', borderRadius: '10px', minHeight: '46px', border: '1px solid rgba(10,10,10,0.12)', cursor: 'pointer' }}
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={finish}
                  disabled={busy}
                  className="type-label flex-[1.4] flex items-center justify-center gap-2"
                  style={{ background: '#1A1A1A', color: '#FFFFFF', borderRadius: '10px', minHeight: '46px', border: 'none', cursor: busy ? 'wait' : 'pointer', opacity: busy ? 0.7 : 1 }}
                >
                  {busy && <Loader2 size={15} className="animate-spin" />}
                  Open dashboard
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
