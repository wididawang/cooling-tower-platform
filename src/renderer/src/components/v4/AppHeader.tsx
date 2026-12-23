import type { ReactNode } from 'react'
import { Bell, CircleHelp, Settings } from 'lucide-react'
import { cn } from '@renderer/components/ui/cn'
import { Breadcrumb } from './Breadcrumb'
import type { BreadcrumbItem } from './Breadcrumb'

export type HeaderStatusTone = 'ok' | 'warn' | 'err' | 'idle'

export interface HeaderStatus {
  tone: HeaderStatusTone
  label: string
  title?: string
}

export interface AppHeaderProps {
  title: string
  breadcrumb: BreadcrumbItem[]
  /** 中部插槽：全局搜索 */
  children?: ReactNode
  /** 右侧插槽：主题切换等 */
  themeSlot?: ReactNode
  libraryStatus?: HeaderStatus
  dbStatus?: HeaderStatus
  unreadCount?: number
  onNotifications?: () => void
  onHelp?: () => void
  onSettings?: () => void
  userName?: string
  /** 顶栏时间（HH:mm / M月D日 周X） */
  clock?: { time: string; date: string }
}

const DOT_CLASS: Record<HeaderStatusTone, string> = {
  ok: 'v4-dot-ok',
  warn: 'v4-dot-warn',
  err: 'v4-dot-err',
  idle: 'v4-dot-idle'
}

/** 悬浮玻璃顶栏：左 面包屑 + 页面标题；中 全局搜索；右 状态 / 主题 / 通知 / 头像 / 帮助 / 设置 / 时间 */
export function AppHeader({
  title,
  breadcrumb,
  children,
  themeSlot,
  libraryStatus,
  dbStatus,
  unreadCount = 0,
  onNotifications,
  onHelp,
  onSettings,
  userName = '管理员',
  clock
}: AppHeaderProps): JSX.Element {
  return (
    <header className="v4-header">
      <div className="min-w-0 max-w-[320px] shrink-0">
        <Breadcrumb items={breadcrumb} />
        <div className="v4-header-title">{title}</div>
      </div>

      <div className="flex min-w-0 flex-1 justify-center px-2">{children}</div>

      <div className="flex shrink-0 items-center gap-2">
        {libraryStatus ? (
          <span className="v4-status" title={libraryStatus.title}>
            <span className={cn('v4-dot', DOT_CLASS[libraryStatus.tone])} aria-hidden="true" />
            {libraryStatus.label}
          </span>
        ) : null}
        {dbStatus ? (
          <span className="v4-status" title={dbStatus.title}>
            <span className={cn('v4-dot', DOT_CLASS[dbStatus.tone])} aria-hidden="true" />
            {dbStatus.label}
          </span>
        ) : null}
        <span className="v4-header-divider" aria-hidden="true" />
        {themeSlot}
        <button
          type="button"
          className="v4-iconbtn v4-bell"
          title={unreadCount > 0 ? `通知中心（${unreadCount} 条未读）` : '通知中心'}
          aria-label={unreadCount > 0 ? `通知中心，${unreadCount} 条未读` : '通知中心'}
          onClick={onNotifications}
        >
          <Bell size={16} aria-hidden="true" />
          {unreadCount > 0 ? <span className="v4-bell-count">{unreadCount > 99 ? '99+' : unreadCount}</span> : null}
        </button>
        <span className="v4-user" title="本地离线模式">
          <span className="v4-avatar" aria-hidden="true">
            {userName.slice(0, 1)}
          </span>
          {userName}
        </span>
        <button type="button" className="v4-iconbtn" title="本页帮助 (F1)" aria-label="本页帮助" onClick={onHelp}>
          <CircleHelp size={16} aria-hidden="true" />
        </button>
        <button type="button" className="v4-iconbtn" title="系统设置" aria-label="系统设置" onClick={onSettings}>
          <Settings size={16} aria-hidden="true" />
        </button>
        {clock ? (
          <>
            <span className="v4-header-divider" aria-hidden="true" />
            <span className="v4-clock" title={`${clock.date} ${clock.time}`}>
              <span className="v4-clock-time">{clock.time}</span>
              <span className="v4-clock-date">{clock.date}</span>
            </span>
          </>
        ) : null}
      </div>
    </header>
  )
}