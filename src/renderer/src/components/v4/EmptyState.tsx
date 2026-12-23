import type { ReactNode } from 'react'
import { Inbox } from 'lucide-react'

export interface EmptyStateProps {
  icon?: ReactNode
  title: string
  description?: ReactNode
  action?: ReactNode
}

/** 空状态：40px 浅灰圆 + 图标，13px 次级标题，12px 辅助说明 */
export function EmptyState({ icon, title, description, action }: EmptyStateProps): JSX.Element {
  return (
    <div className="v4-empty">
      <span className="v4-empty-icon" aria-hidden="true">
        {icon ?? <Inbox size={20} />}
      </span>
      <div className="v4-empty-title">{title}</div>
      {description ? <div className="v4-empty-desc">{description}</div> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  )
}