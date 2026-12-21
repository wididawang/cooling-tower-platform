import type { HTMLAttributes } from 'react'
import { cn } from './cn'

export type CardVariant = 'default' | 'interactive' | 'selected' | 'warning' | 'critical' | 'elevated'

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  interactive?: boolean
  padded?: boolean
  /** 语义变体：统一卡片在不同业务状态下的描边与表面层级 */
  variant?: CardVariant
}

const VARIANT_CLASS: Record<CardVariant, string> = {
  default: '',
  interactive:
    'transition-all duration-150 hover:-translate-y-px hover:border-brand/45 hover:shadow-elevated focus-within:border-brand/45',
  selected: 'border-brand/60 ring-1 ring-brand/25',
  warning: 'border-warning/45',
  critical: 'border-critical/50',
  elevated: 'bg-surface2 shadow-elevated'
}

/** 统一卡片容器：深色面板、描边与阴影走令牌 */
export function Card({ interactive = false, padded = false, variant = 'default', className, ...rest }: CardProps): JSX.Element {
  const resolved = interactive && variant === 'default' ? 'interactive' : variant
  return (
    <div
      className={cn('tech-panel', padded && 'p-4', VARIANT_CLASS[resolved], className)}
      data-variant={resolved}
      data-v3="card"
      {...rest}
    />
  )
}