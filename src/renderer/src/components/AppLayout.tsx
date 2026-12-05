import { NavLink, Outlet } from 'react-router-dom'
import { APP_NAME, APP_VERSION } from '../../../shared/constants'

interface NavItem {
  to: string
  label: string
  end?: boolean
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: '仪表盘', end: true },
  { to: '/projects', label: '项目台账' },
  { to: '/library', label: '资料库' },
  { to: '/workspace', label: '冷却塔项目文件' },
  { to: '/parts', label: '板件清单' },
  { to: '/cut-batches', label: '切割批次' },
  { to: '/bom', label: '采购清单' },
  { to: '/assembly', label: '组装核对' },
  { to: '/settings', label: '设置' }
]

export default function AppLayout(): JSX.Element {
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center border-b border-line bg-white px-4">
        <span className="text-[14px] font-semibold text-slate-800">{APP_NAME}</span>
        <span className="ml-2 text-[12px] text-slate-400">v{APP_VERSION}</span>
        <span className="ml-auto text-[12px] text-slate-400">单机版 · 数据留在本机</span>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav className="w-[180px] shrink-0 overflow-y-auto border-r border-line bg-white py-1">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `block border-l-2 px-4 py-2 text-[13px] ${
                  isActive
                    ? 'border-brand bg-[#eef4fb] font-medium text-brand'
                    : 'border-transparent text-slate-600 hover:bg-slate-50'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <main className="min-w-0 flex-1 overflow-y-auto p-4">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
