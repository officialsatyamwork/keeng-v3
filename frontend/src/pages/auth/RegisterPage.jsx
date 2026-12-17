import { motion } from 'framer-motion'
import { Link } from 'react-router-dom'
import logoBlack from '../../assets/logo-blacks.png'

export default function RegisterPage() {
  return (
    <div
      className="min-h-screen flex items-center justify-center px-5 py-12 relative"
      style={{ background: '#F5F5F4' }}
    >
      <div className="absolute top-5 left-5 sm:top-6 sm:left-6 z-20">
        <img src={logoBlack} alt="Keeng" className="logo-img h-16" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 w-full max-w-[420px]"
      >
        <div
          className="rounded-[20px] overflow-hidden"
          style={{
            background: '#FFFFFF',
            border: '1px solid rgba(10,10,10,0.08)',
            boxShadow: '0 12px 40px rgba(0,0,0,0.08)',
          }}
        >
          <div className="px-7 pt-8 pb-7">
            <div className="mb-7">
              <p
                className="text-[11px] font-semibold uppercase tracking-[0.14em] mb-2"
                style={{ color: '#8A8A87' }}
              >
                Coming soon
              </p>
              <h1 className="type-h1 mb-1" style={{ color: '#0A0A0A' }}>
                Building something
              </h1>
              <p className="type-body" style={{ color: '#5C5C5A' }}>
                Self sign-up is paused for now. If you already have an account, log in instead.
              </p>
            </div>

            <Link
              to="/login"
              className="type-label w-full flex items-center justify-center gap-2 transition-opacity"
              style={{
                background: '#1A1A1A',
                color: '#FFFFFF',
                borderRadius: '10px',
                minHeight: '46px',
                border: 'none',
              }}
            >
              Back to log in
            </Link>

            <div className="flex items-center gap-3 my-6">
              <div className="flex-1 h-px" style={{ background: 'rgba(10,10,10,0.10)' }} />
              <span className="text-[13px]" style={{ color: '#8A8A87' }}>or</span>
              <div className="flex-1 h-px" style={{ background: 'rgba(10,10,10,0.10)' }} />
            </div>

            <p className="type-body" style={{ color: '#5C5C5A' }}>
              Already on Keeng?{' '}
              <Link
                to="/login"
                className="type-label inline-flex items-center gap-1"
                style={{ color: '#0A0A0A' }}
              >
                Log in →
              </Link>
            </p>
          </div>
        </div>
      </motion.div>
    </div>
  )
}
