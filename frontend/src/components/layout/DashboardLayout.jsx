import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Sidebar from './Sidebar'
import TopBar from './TopBar'
import MobileBottomNav from './MobileBottomNav'
import { useAuth } from '../../store/auth'

const titles = {
  '/dashboard': 'Dashboard',
  '/dashboard/appointments': 'Appointments',
  '/dashboard/customers': 'Customers',
  '/dashboard/billing': 'Bills',
  '/dashboard/staff': 'Staff & Commission',
  '/dashboard/calendar': 'Calendar',
  '/dashboard/services': 'Services',
  '/dashboard/inventory': 'Inventory',
  '/dashboard/membership': 'Membership & Loyalty',
  '/dashboard/marketing': 'Marketing',
  '/dashboard/reports': 'Reports & Analytics',
  '/dashboard/branches': 'Branches',
  '/dashboard/settings': 'Settings',
}

const MOBILE_DESK_ROLES = new Set(['super_admin', 'admin', 'manager', 'employee', 'staff'])

export default function DashboardLayout() {
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const location = useLocation()
  const role = useAuth(s => s.user?.role)
  const mobileDesk = MOBILE_DESK_ROLES.has(role)
  const hideChrome = mobileDesk && location.pathname === '/dashboard'

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)')
    const close = e => { if (e.matches) setMobileOpen(false) }
    desktop.addEventListener('change', close)
    return () => desktop.removeEventListener('change', close)
  }, [])

  return (
    <div className="dashboard flex flex-col h-screen overflow-hidden" style={{ background: 'var(--bg)' }}>
      <div className="flex flex-1 min-h-0">
        <Sidebar collapsed={collapsed} setCollapsed={setCollapsed}
          mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <div className={hideChrome ? 'hidden lg:block' : undefined}>
            <TopBar title={titles[location.pathname] || 'Dashboard'} onMenu={() => setMobileOpen(true)} />
          </div>
          <main
            className={`flex-1 overflow-y-auto overflow-x-hidden ${
              hideChrome
                ? 'p-0 lg:p-6'
                : `p-4 sm:p-5 lg:p-6 ${mobileDesk ? 'pb-24 lg:pb-6' : ''}`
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
