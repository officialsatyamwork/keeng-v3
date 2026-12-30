import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Sidebar from './Sidebar'
import TopBar from './TopBar'
import MobileBottomNav from './MobileBottomNav'
import { stripGroupHex } from '../../lib/paths'
import { useAuth } from '../../store/auth'

const titles = {
  '/dashboard': 'Today',
  '/dashboard/appointments': 'Bookings',
  '/dashboard/customers': 'Clients',
  '/dashboard/billing': 'Bills',
  '/dashboard/staff': 'Staff & Commission',
  '/dashboard/calendar': 'Calendar',
  '/dashboard/catalogue': 'Catalogue',
  '/dashboard/inventory': 'Inventory',
  '/dashboard/suppliers': 'Supplier',
  '/dashboard/membership': 'Retention',
  '/dashboard/marketing': 'Marketing',
  '/dashboard/reports': 'Reports & Analytics',
  '/dashboard/branches': 'Branches',
  '/dashboard/settings': 'Settings',
  '/dashboard/plans': 'Plans and feature flags',
  '/dashboard/subscriptions': 'Subscription Management',
  '/dashboard/plan': 'Plan',
}

const MOBILE_DESK_ROLES = new Set(['super_admin', 'admin', 'manager', 'employee', 'staff'])

export default function DashboardLayout() {
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const location = useLocation()
  const role = useAuth(s => s.user?.role)
  const authed = useAuth(s => s.status === 'authed')
  const bootstrap = useAuth(s => s.bootstrap)
  const mobileDesk = MOBILE_DESK_ROLES.has(role)
  const deskPathname = stripGroupHex(location.pathname)
  const todayMobile = mobileDesk && deskPathname === '/dashboard'

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)')
    const close = e => { if (e.matches) setMobileOpen(false) }
    desktop.addEventListener('change', close)
    return () => desktop.removeEventListener('change', close)
  }, [])

  useEffect(() => {
    if (!authed) return
    const refresh = () => { bootstrap() }
    refresh()
    window.addEventListener('focus', refresh)
    const timer = setInterval(refresh, 30000)
    return () => {
      window.removeEventListener('focus', refresh)
      clearInterval(timer)
    }
  }, [authed, bootstrap])

  useEffect(() => {
    document.documentElement.classList.add('desk-lock')
    return () => document.documentElement.classList.remove('desk-lock')
  }, [])

  return (
    <div className="dashboard flex flex-col h-[100dvh] max-h-[100dvh] overflow-hidden" style={{ background: 'var(--bg)' }}>
      <div className="flex flex-1 min-h-0">
        <Sidebar collapsed={collapsed} setCollapsed={setCollapsed}
          mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <TopBar title={titles[deskPathname] || 'Dashboard'} onMenu={() => setMobileOpen(true)} />
          <main
            className={`flex-1 min-h-0 h-0 overflow-y-auto overflow-x-hidden overscroll-contain ${
              todayMobile
                ? 'p-0 lg:p-6 pb-[calc(6rem+env(safe-area-inset-bottom,0px))] lg:pb-6'
                : `p-4 sm:p-5 lg:p-6 ${mobileDesk ? 'pb-[calc(6rem+env(safe-area-inset-bottom,0px))] lg:pb-6' : ''}`
            }`}
          >
            <Outlet />
          </main>
        </div>
      </div>
      {mobileDesk && <MobileBottomNav />}
    </div>
  )
}
