import { NavLink } from 'react-router-dom'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@renderer/components/ui/cn'
import logo from '../../assets/logo.png'

export interface AppNavItem {
  to: string
  label: string
  icon: LucideIcon
  hint?: string
}

export interface AppSidebarProps {
  collapsed: boolean
  onToggleCollapse: () => void
  items: readonly AppNavItem[]
}

/**
 * 左侧导航：232px 白底，右侧 1px 浅灰线。
 * 顶部 LCTERA + COOLING TOWER ENGINEERING；菜单只有 4 项，当前项浅蓝底蓝字。
 */
export function AppSidebar({ collapsed, onToggleCollapse, items }: AppSidebarProps): JSX.Element {
  return (
    <aside className={cn('v4-sidebar', collapsed && 'v4-sidebar-collapsed')} aria-label="主导航">
      <div className="v4-brand" title="LCTERA · 冷却塔智能选型与采购方案">
        <img src={logo} alt="LCTERA" className="v4-brand-logo" />
        {!collapsed ? (
          <div className="min-w-0">
            <div className="v4-brand-name">LCTERA</div>
            <div className="v4-brand-sub">COOLING TOWER ENGINEERING</div>
          </div>
        ) : null}
      </div>

      <nav className="v4-nav">
        {items.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            title={item.hint ?? item.label}
            aria-label={collapsed ? item.label : undefined}
            className={({ isActive }) => cn('v4-nav-item', isActive && 'v4-nav-item-active')}
          >
            <item.icon size={16} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
            {!collapsed ? <span className="truncate">{item.label}</span> : null}
          </NavLink>
        ))}
      </nav>

      <div className="v4-sidebar-foot">
        <button
          type="button"
          className="v4-collapse-btn"
          onClick={onToggleCollapse}
          title={collapsed ? '展开侧栏' : '收起侧栏'}
          aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
        >
          {collapsed ? (
            <PanelLeftOpen size={16} aria-hidden="true" />
          ) : (
            <>
              <PanelLeftClose size={16} aria-hidden="true" />
              <span>收起侧栏</span>
            </>
          )}
        </button>
      </div>
    </aside>
  )
}