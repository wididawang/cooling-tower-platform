import type { ReactNode } from 'react'
import { cn } from '@renderer/components/ui/cn'

export interface InfoCardProps {
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  /** STEP 01 这类步骤标签 */
  step?: string
  padding?: 'none' | 'sm' | 'md'
  className?: string
  bodyClassName?: string
  children: ReactNode
}

/** 内容卡片：白底 + 1px 浅灰线 + 12px 圆角，极轻阴影；标题靠留白与字重分层 */
export function InfoCard({
  title,
  description,
  actions,
  step,
  padding = 'md',
  className,
  bodyClassName,
  children
}: InfoCardProps): JSX.Element {
  const hasHead = Boolean(title || step || actions || description)
  return (
    <section
      className={cn(
        'v4-card',
        padding === 'sm' && 'v4-card-pad-sm',
        padding === 'none' && 'v4-card-pad-none',
        className
      )}
    >
      {hasHead ? (
        <div className="v4-card-head">
          <div className="min-w-0">
            {title || step ? (
              <div className="v4-card-title">
                {step ? <span className="v4-step-tag">{step}</span> : null}
                {title}
              </div>
            ) : null}
            {description ? <div className="v4-card-desc">{description}</div> : null}
          </div>
          {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={cn('v4-card-body', bodyClassName)}>{children}</div>
    </section>
  )
}