import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Inbox } from 'lucide-react'
import { Icon } from './Icon'
import { cn } from './cn'

export interface EmptyStateProps {
  title: string
  description?: string
  action?: ReactNode
  icon?: LucideIcon
  size?: 'default' | 'compact'
}

/** 统一空状态：图标 + 标题 + 说明 + 可选操作；空状态必须说明下一步 */
export function EmptyState({ title, description, action, icon = Inbox, size = 'default' }: EmptyStateProps): JSX.Element {
  const compact = size === 'compact'
  return (
    <div className={cn('flex flex-col items-center justify-center text-center', compact ? 'px-4 py-6' : 'px-4 py-10')}>
      <div
        className={cn(
          'relative flex items-center justify-center rounded-card border border-line bg-app-elevated text-tertiary',
          compact ? 'h-11 w-11' : 'h-14 w-14'
        )}
      >
        <Icon icon={icon} size={compact ? 20 : 24} />
      </div>
      <div className={cn('font-medium text-primary', compact ? 'mt-2.5 text-[13px]' : 'mt-3.5 text-[14px]')}>{title}</div>
      {description ? <div className="mt-1 max-w-[460px] text-[12px] leading-5 text-secondary">{description}</div> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}