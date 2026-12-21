import type { ReactNode } from 'react'
import { cn } from './cn'

export interface TooltipProps {
  content: ReactNode
  children: ReactNode
  side?: 'top' | 'bottom'
  className?: string
}

/** 轻量悬停/聚焦提示：内容同时保留在可见的 title 之外，键盘聚焦也能看到 */
export function Tooltip({ content, children, side = 'top', className }: TooltipProps): JSX.Element {
  return (
    <span className={cn('group relative inline-flex', className)}>
      {children}
      <span
        role="tooltip"
        className={cn(
          'pointer-events-none absolute left-1/2 z-dropdown hidden w-max max-w-[280px] -translate-x-1/2 whitespace-normal rounded-ctl border border-line bg-app-elevated px-2 py-1 text-[11px] leading-4 text-primary shadow-pop group-hover:block group-focus-within:block',
          side === 'bottom' ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
        )}
      >
        {content}
      </span>
    </span>
  )
}