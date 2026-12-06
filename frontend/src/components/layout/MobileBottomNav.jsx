import { NavLink } from 'react-router-dom'
import { CalendarDays, LayoutDashboard, MoreHorizontal, Users } from 'lucide-react'

const ITEMS = [
  { to: '/dashboard', end: true, label: 'Today', icon: LayoutDashboard },
  { to: '/dashboard/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/dashboard/customers', label: 'Clients', icon: Users },
  { to: '/dashboard/settings', label: 'More', icon: MoreHorizontal },
]

export default function MobileBottomNav() {
  return (
    <nav
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 safe-bottom"
      style={{
        background: 'var(--nav-bg)',
        borderTop: '1px solid var(--border)',
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
      }}
      aria-label="Mobile"
    >
      <div className="grid grid-cols-4 h-16 max-w-lg mx-auto">
        {ITEMS.map(item => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-semibold transition-colors ${
                isActive ? 'text-fg' : 'text-fg-muted'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <item.icon size={20} strokeWidth={isActive ? 2.25 : 1.75} />
                <span>{item.label}</span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  )
}
