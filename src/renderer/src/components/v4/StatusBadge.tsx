import type { ReactNode } from 'react'
import { cn } from '@renderer/components/ui/cn'

export type StatusTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger'

export interface StatusBadgeProps {
  tone?: StatusTone
  dot?: boolean
  children: ReactNode
  className?: string
}

const TONE_CLASS: Record<StatusTone, string> = {
  neutral: 'v4-badge-neutral',
  brand: 'v4-badge-brand',
  success: 'v4-badge-success',
  warning: 'v4-badge-warning',
  danger: 'v4-badge-danger'
}

/** 状态徽标：浅底深字 + 可选圆点，必须带文字（不能只靠颜色） */
export function StatusBadge({ tone = 'neutral', dot = false, children, className }: StatusBadgeProps): JSX.Element {
  return (
    <span className={cn('v4-badge', TONE_CLASS[tone], className)}>
      {dot ? <span className="v4-badge-dot" aria-hidden="true" /> : null}
      {children}
    </span>
  )
}