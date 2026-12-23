import type { ReactNode } from 'react'
import { cn } from '@renderer/components/ui/cn'

export interface DetailTab {
  key: string
  label: ReactNode
}

export interface DetailPanelProps {
  title?: ReactNode
  subtitle?: ReactNode
  badge?: ReactNode
  actions?: ReactNode
  tabs?: DetailTab[]
  activeTab?: string
  onTabChange?: (key: string) => void
  children: ReactNode
  className?: string
}

/** 详情面板：白底卡片，头部标题/徽标/操作 + 可选 tab 栏（2px 品牌下划线） */
export function DetailPanel({
  title,
  subtitle,
  badge,
  actions,
  tabs,
  activeTab,
  onTabChange,
  children,
  className
}: DetailPanelProps): JSX.Element {
  return (
    <section className={cn('v4-card flex min-h-0 flex-col', className)}>
      {title || actions || badge ? (
        <div className="flex flex-wrap items-start justify-between gap-2 px-5 pb-3 pt-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[15px] font-semibold leading-6 text-primary">{title}</span>
              {badge}
            </div>
            {subtitle ? <div className="mt-0.5 text-[12px] text-secondary">{subtitle}</div> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-1.5">{actions}</div> : null}
        </div>
      ) : null}
      {tabs && tabs.length > 0 ? (
        <div className="v4-tabs">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={cn('v4-tab', activeTab === tab.key && 'v4-tab-active')}
              onClick={() => onTabChange?.(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
    </section>
  )
}