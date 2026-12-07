import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { APP_NAME, APP_VERSION } from '@shared/constants'
import logo from '../assets/logo.png'
import ErrorBoundary from '@renderer/components/ErrorBoundary'

interface NavItem {
  to: string
  label: string
  end?: boolean
  /** 侧栏分组标题，切换时插一条小标题，十项菜单不至于糊成一片 */
  section: string
  /** 侧栏图标名，图形在本文件里画，不引第三方图标库 */
  icon: NavIconName
}

type NavIconName =
  | 'dashboard'
  | 'project'
  | 'bom'
  | 'layers'
  | 'library'
  | 'tower'
  | 'parts'
  | 'cut'
  | 'check'
  | 'stock'
  | 'settings'

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: '仪表盘', end: true, section: '概览', icon: 'dashboard' },
  { to: '/projects', label: '项目台账', section: '业务', icon: 'project' },
  { to: '/bom', label: '采购清单', section: '业务', icon: 'bom' },
  { to: '/unit-materials', label: '单台用料', section: '业务', icon: 'layers' },
  { to: '/inventory', label: '库存材料', section: '业务', icon: 'stock' },
  { to: '/library', label: '资料库', section: '资料', icon: 'library' },
  { to: '/workspace', label: '冷却塔项目文件', section: '资料', icon: 'tower' },
  { to: '/parts', label: '板件清单', section: '生产', icon: 'parts' },
  { to: '/cut-batches', label: '切割批次', section: '生产', icon: 'cut' },
  { to: '/assembly', label: '组装核对', section: '生产', icon: 'check' },
  { to: '/settings', label: '设置', section: '系统', icon: 'settings' }
]

/** 线条图标：16px 描边，颜色跟着 nav-link 的 currentColor 走 */
function NavIcon({ name }: { name: NavIconName }): JSX.Element {
  const paths: Record<NavIconName, JSX.Element> = {
    dashboard: (
      <>
        <rect x="3.5" y="3.5" width="7" height="7" rx="1.2" />
        <rect x="13.5" y="3.5" width="7" height="7" rx="1.2" />
        <rect x="3.5" y="13.5" width="7" height="7" rx="1.2" />
        <rect x="13.5" y="13.5" width="7" height="7" rx="1.2" />
      </>
    ),
    project: (
      <>
        <path d="M3.5 7.2h6l1.8 2h9.2v10.3H3.5z" />
        <path d="M3.5 7.2V5.5h6.5l1.8 1.7" />
      </>
    ),
    bom: (
      <>
        <rect x="5" y="4.5" width="14" height="16" rx="1.8" />
        <path d="M9 3.2h6v3H9z" />
        <path d="M8.5 11h7M8.5 14.5h7M8.5 18h4.5" />
      </>
    ),
    layers: (
      <>
        <path d="M12 3.5l8.5 4.7L12 13 3.5 8.2z" />
        <path d="M3.5 13l8.5 4.7 8.5-4.7" />
        <path d="M3.5 17.2l8.5 4.7 8.5-4.7" />
      </>
    ),
    library: (
      <>
        <rect x="3.5" y="4.5" width="5" height="16" rx="1" />
        <rect x="10" y="3.5" width="4.6" height="17" rx="1" />
        <path d="M15.8 6.2l3.6 1 2.2 13.2-3.6-1z" />
      </>
    ),
    tower: (
      <>
        <path d="M8 4.5h8l2.4 15.5H5.6z" />
        <path d="M7.2 8.5h9.6M6.4 12.5h11.2M5.8 16.2h12.4" />
      </>
    ),
    parts: (
      <>
        <rect x="3.5" y="4.5" width="8" height="15" rx="1.2" />
        <rect x="14" y="4.5" width="6.5" height="7" rx="1.2" />
        <path d="M16.5 15h5.5M16.5 18.5h3.5" />
      </>
    ),
    cut: (
      <>
        <rect x="4.2" y="4.2" width="15.6" height="15.6" rx="2" />
        <path d="M12 4.2v15.6" strokeDasharray="3.2 2.4" />
      </>
    ),
    check: (
      <>
        <circle cx="12" cy="12" r="8.6" />
        <path d="M8.2 12.4l2.6 2.7 5-6.2" />
      </>
    ),
    stock: (
      <>
        <path d="M4 8.2l8-4 8 4v9.6l-8 4-8-4z" />
        <path d="M4 8.2l8 4 8-4M12 12.2v9.4" />
        <path d="M8 6.2l8 4" />
      </>
    ),
    settings: (
      <>
        <circle cx="12" cy="12" r="3.3" />
        <path d="M12 3.2v2.6M12 18.2v2.6M3.2 12h2.6M18.2 12h2.6M5.8 5.8l1.8 1.8M16.4 16.4l1.8 1.8M18.2 5.8l-1.8 1.8M7.6 16.4l-1.8 1.8" />
      </>
    )
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      {paths[name]}
    </svg>
  )
}

export default function AppLayout(): JSX.Element {
  const location = useLocation()
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-[52px] shrink-0 items-center gap-2.5 border-b border-line bg-white px-5">
        <img src={logo} alt="" className="h-6 w-6 rounded-[7px] object-contain" />
        <span className="text-[14px] font-semibold tracking-[-0.2px] text-slate-800">{APP_NAME}</span>
        <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">v{APP_VERSION}</span>
        <span className="ml-auto flex items-center gap-1.5 text-[12px] text-slate-400">
          <span className="h-1.5 w-1.5 rounded-full bg-[#2fa46b]" />
          单机版 · 数据留在本机
        </span>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav className="w-[188px] shrink-0 overflow-y-auto border-r border-line bg-white px-2 py-2">
          {NAV_ITEMS.map((item, index) => (
            <div key={item.to}>
              {index === 0 || NAV_ITEMS[index - 1]?.section !== item.section ? (
                <div
                  className={`px-3 pb-1 text-[11px] font-medium tracking-wide text-slate-400 ${
                    index === 0 ? 'pt-1' : 'pt-3'
                  }`}
                >
                  {item.section}
                </div>
              ) : null}
              <NavLink
                to={item.to}
                end={item.end}
                className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`}
              >
                <NavIcon name={item.icon} />
                {item.label}
              </NavLink>
            </div>
          ))}
        </nav>

        <main className="min-w-0 flex-1 overflow-y-auto p-4 md:p-5">
          <ErrorBoundary key={location.pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  )
}
