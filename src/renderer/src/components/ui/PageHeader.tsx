import type { ReactNode } from 'react'

export interface PageHeaderProps {
  eyebrow?: string
  title: string
  description?: ReactNode
  badge?: ReactNode
  actions?: ReactNode
  /** 标题下的元信息行：数据更新时间、口径说明等 */
  meta?: ReactNode
}

/** 统一页面标题区：眉标、标题、说明、元信息、操作按钮 */
export function PageHeader({ eyebrow, title, description, badge, actions, meta }: PageHeaderProps): JSX.Element {
  return (
    <header className="v3-page-header flex flex-wrap items-end justify-between gap-3 border-b border-line/70 pb-3.5" data-v3="page-header">
      <div className="flex min-w-0 items-start gap-3">
        <span
          aria-hidden="true"
          className="mt-1.5 hidden h-10 w-[2px] shrink-0 rounded-full bg-gradient-to-b from-brand to-brand/0 sm:block"
        />
        <div className="min-w-0">
          {eyebrow ? <div className="page-eyebrow">{eyebrow}</div> : null}
          <div className="mt-0.5 flex flex-wrap items-center gap-2">
            <h1 className="page-title">{title}</h1>
            {badge}
          </div>
          {description ? <div className="mt-1 max-w-[920px] text-[12px] leading-5 text-secondary">{description}</div> : null}
          {meta ? <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-tertiary">{meta}</div> : null}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  )
}