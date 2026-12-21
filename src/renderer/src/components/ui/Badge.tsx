import type { HTMLAttributes } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Icon } from './Icon'
import { cn } from './cn'

export type BadgeTone = 'cyan' | 'blue' | 'purple' | 'ok' | 'warn' | 'danger' | 'muted'

const TONE_CLASS: Record<BadgeTone, string> = {
  cyan: 'chip chip-cyan',
  blue: 'chip chip-blue',
  purple: 'chip chip-purple',
  ok: 'chip chip-ok',
  warn: 'chip chip-warn',
  danger: 'chip chip-danger',
  muted: 'chip chip-muted'
}

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone
  icon?: LucideIcon
  dot?: boolean
}

/** 状态徽章：颜色必须搭配文字或图标，不能只靠颜色区分 */
export function Badge({ tone = 'muted', icon, dot = false, className, children, ...rest }: BadgeProps): JSX.Element {
  return (
    <span className={cn(TONE_CLASS[tone], className)} data-tone={tone} data-v3="badge" {...rest}>
      {icon ? (
        <Icon icon={icon} size={12} />
      ) : dot ? (
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
      ) : null}
      {children}
    </span>
  )
}