import type { ReactNode } from 'react'

interface EmptyStateProps {
  title: string
  description?: string
  action?: ReactNode
}

export default function EmptyState({ title, description, action }: EmptyStateProps): JSX.Element {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
      <svg width="40" height="40" viewBox="0 0 40 40" fill="none" className="text-slate-300">
        <rect x="6" y="9" width="28" height="22" rx="2" stroke="currentColor" strokeWidth="1.4" />
        <path d="M6 15h28" stroke="currentColor" strokeWidth="1.4" />
        <path d="M13 22h6" stroke="currentColor" strokeWidth="1.4" />
      </svg>
      <div className="mt-3 text-[13px] font-medium text-slate-500">{title}</div>
      {description ? <div className="mt-1 max-w-[420px] text-[12px] leading-5 text-slate-400">{description}</div> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}
