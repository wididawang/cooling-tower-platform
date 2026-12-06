import type { ReactNode } from 'react'

interface EmptyStateProps {
  title: string
  description?: string
  action?: ReactNode
}

export default function EmptyState({ title, description, action }: EmptyStateProps): JSX.Element {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-50 ring-1 ring-[#edf0f5]">
        <svg width="34" height="34" viewBox="0 0 40 40" fill="none" className="text-slate-300">
          <rect x="6" y="9" width="28" height="22" rx="3" stroke="currentColor" strokeWidth="1.4" />
          <path d="M6 15h28" stroke="currentColor" strokeWidth="1.4" />
          <path d="M13 22h6" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      </div>
      <div className="mt-3.5 text-[14px] font-medium text-slate-600">{title}</div>
      {description ? <div className="mt-1 max-w-[420px] text-[12px] leading-5 text-slate-400">{description}</div> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}
