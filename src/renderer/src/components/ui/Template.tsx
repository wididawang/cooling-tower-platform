import type { ReactNode } from 'react'
import { PageHeader } from './PageHeader'
import { cn } from './cn'

export type PageTemplateVariant = 'dashboard' | 'list' | 'detail' | 'workflow'

export interface PageTemplateProps {
  variant?: PageTemplateVariant
  /** 页面标题区参数；已有自定义头时可用 header 覆盖 */
  eyebrow?: string
  title?: string
  description?: ReactNode
  badge?: ReactNode
  actions?: ReactNode
  meta?: ReactNode
  header?: ReactNode
  /** 筛选条/工具条：固定在滚动区上方，滚动时保持可见 */
  toolbar?: ReactNode
  stepper?: ReactNode
  /** 详情页右侧辅助栏（1280 宽自动收为上下布局） */
  aside?: ReactNode
  children: ReactNode
  className?: string
  contentClassName?: string
  /** 列表/工作流页需要占据剩余高度时开启 */
  fill?: boolean
}

/**
 * 四种页面模板：dashboard / list / detail / workflow。
 * 只统一页面骨架与间距，不接管业务状态和事件。
 */
export function PageTemplate({
  variant = 'list',
  eyebrow,
  title,
  description,
  badge,
  actions,
  meta,
  header,
  toolbar,
  stepper,
  aside,
  children,
  className,
  contentClassName,
  fill = false
}: PageTemplateProps): JSX.Element {
  const hasHeader = Boolean(header || title)
  return (
    <div
      data-page-template={variant}
      data-v3="page"
      className={cn('v3-page-shell min-w-0', fill ? 'flex h-full min-h-0 flex-col gap-4' : 'page-stack', className)}
    >
      {header ? header : hasHeader ? (
        <PageHeader eyebrow={eyebrow} title={title ?? ''} description={description} badge={badge} actions={actions} meta={meta} />
      ) : null}

      {stepper ? <div className="shrink-0 rounded-card border border-line bg-card px-4 py-3">{stepper}</div> : null}

      {toolbar ? <div className="toolbar-sticky shrink-0">{toolbar}</div> : null}

      <div className={cn('min-h-0 min-w-0', fill && 'flex flex-1 flex-col', contentClassName)}>
        {aside ? (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
            <div className="min-w-0">{children}</div>
            <aside className="min-w-0 space-y-4">{aside}</aside>
          </div>
        ) : (
          children
        )}
      </div>
    </div>
  )
}