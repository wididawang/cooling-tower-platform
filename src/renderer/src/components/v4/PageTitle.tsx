import type { ReactNode } from 'react'

export interface PageTitleProps {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  meta?: ReactNode
}

/** 页面标题区：22/30/600 标题 + 13px 描述；右侧放页面级主操作 */
export function PageTitle({ title, description, actions, meta }: PageTitleProps): JSX.Element {
  return (
    <header className="v4-page-head">
      <div className="min-w-0">
        <h1 className="v4-page-title">{title}</h1>
        {description ? <p className="v4-page-desc">{description}</p> : null}
        {meta ? <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-tertiary">{meta}</div> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  )
}