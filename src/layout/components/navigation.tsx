import { NavLink, useLocation } from 'react-router-dom'
import clsx from 'clsx'
import { navigationItems } from './navigationItems'
import { getAuthSession } from '@/utils/billingApi'

export default function Navigation({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean
  onNavigate?: () => void
}) {
  const location = useLocation()
  const session = getAuthSession()
  const userRole = session?.user?.role

  return (
    <nav aria-label="Navigasi utama" className="flex flex-col gap-6">
      {navigationItems
        .filter((item) => !item.adminOnly || userRole === 'ADMIN')
        .map(({ label, to, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={onNavigate}
            title={collapsed ? label : undefined}
            className={({ isActive }) => {
              const active = isActive || (to === '/invoice' && location.pathname.startsWith('/bukti-bayar'))
              return clsx(
                'group flex min-h-[4.4rem] min-w-0 items-center gap-12 rounded-xl px-14 py-10 text-[1.45rem] leading-[1.4] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0000FF]',
                collapsed && 'justify-center px-8',
                active
                  ? 'border border-[#E2E8F0] bg-[#F8FAFC] font-semibold text-[#0000FF]'
                  : 'font-normal text-[#000000] hover:bg-[#F8FAFC] hover:text-[#0000FF]',
              )
            }}
          >
            <Icon aria-hidden="true" className="h-[2rem] w-[2rem] shrink-0" />
            {!collapsed && <span className="min-w-0 truncate">{label}</span>}
            {collapsed && <span className="sr-only">{label}</span>}
          </NavLink>
        ))}
    </nav>
  )
}
