import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Icon } from './Icon'
import { AnimatedNumber } from './AnimatedNumber'
import { Skeleton } from './Skeleton'
import { cn } from './cn'

export type MetricTone = 'cyan' | 'blue' | 'purple' | 'ok' | 'warn' | 'danger' | 'muted'

const TONE_ICON: Record<MetricTone, string> = {
  cyan: 'border-brand/30 bg-brand/10 text-brand',
  blue: 'border-info/30 bg-info/10 text-info',
  purple: 'border-violet/35 bg-violet/10 text-violet',
  ok: 'border-success/30 bg-success/10 text-success',
  warn: 'border-warning/30 bg-warning/10 text-warning',
  danger: 'border-critical/35 bg-critical/10 text-critical',
  muted: 'border-line bg-surface2 text-tertiary'
}

export interface MetricCardProps {
  label: string
  value: ReactNode
  unit?: string
  icon?: LucideIcon
  tone?: MetricTone
  /** 真实口径说明或来源，仅在数据确实存在时展示；不编造历史趋势 */
  hint?: ReactNode
  footer?: ReactNode
  loading?: boolean
  active?: boolean
  /** 首页首屏等需要压缩高度的场景 */
  compact?: boolean
  onClick?: () => void
  className?: string
}

/** 指标卡：首页与各模块 KPI 共用，数值变化有克制的 count-in 反馈 */
export function MetricCard({
  label,
  value,
  unit,
  icon,
  tone = 'cyan',
  hint,
  footer,
  loading = false,
  active = false,
  compact = false,
  onClick,
  className
}: MetricCardProps): JSX.Element {
  const content = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="text-[11px] font-medium tracking-[0.1em] text-tertiary">{label}</div>
        {icon ? (
          <span
            className={cn(
              'flex shrink-0 items-center justify-center rounded-ctl border',
              compact ? 'h-7 w-7' : 'h-8 w-8',
              TONE_ICON[tone]
            )}
          >
            <Icon icon={icon} size={compact ? 14 : 16} />
          </span>
        ) : null}
      </div>
      <div className={cn('flex items-baseline gap-1.5', compact ? 'mt-1.5' : 'mt-2')}>
        {loading ? (
          <Skeleton className="h-8 w-24" />
        ) : (
          <span
            className={cn(
              'num animate-count-in font-semibold leading-none tracking-[-0.5px] text-primary',
              compact ? 'text-[25px]' : 'text-[28px]'
            )}
          >
            {typeof value === 'number' ? <AnimatedNumber value={value} /> : value}
          </span>
        )}
        {unit ? <span className="text-[12px] text-tertiary">{unit}</span> : null}
      </div>
      {hint ? (
        <div className={cn('line-clamp-2 text-secondary', compact ? 'mt-1.5 text-[11px] leading-4' : 'mt-2 text-[11.5px] leading-4')}>
          {hint}
        </div>
      ) : null}
      {footer ? <div className="mt-3 border-t border-line/70 pt-2 text-[11px] text-tertiary">{footer}</div> : null}
    </>
  )

  const baseClass = cn(
    'tech-panel kpi-card block w-full text-left',
    compact ? 'p-3.5' : 'p-4',
    active && 'border-brand/60 ring-1 ring-brand/20',
    onClick &&
      'cursor-pointer transition-all duration-150 hover:-translate-y-px hover:border-brand/50 hover:shadow-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/55',
    className
  )

  if (onClick) {
    return (
      <button
        type="button"
        className={baseClass}
        onClick={onClick}
        aria-pressed={active || undefined}
        data-v3="metric"
      >
        {content}
      </button>
    )
  }

  return (
    <div className={baseClass} data-metric-tone={tone} data-v3="metric">
      {content}
    </div>
  )
}