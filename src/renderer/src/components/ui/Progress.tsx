import { cn } from './cn'

export type ProgressTone = 'brand' | 'ok' | 'warn' | 'danger'

const TONE_CLASS: Record<ProgressTone, string> = {
  brand: 'bg-brand',
  ok: 'bg-ok',
  warn: 'bg-warn',
  danger: 'bg-danger'
}

export interface ProgressProps {
  value: number
  max?: number
  label?: string
  showValue?: boolean
  tone?: ProgressTone
  className?: string
}

export function Progress({ value, max = 100, label, showValue = false, tone = 'brand', className }: ProgressProps): JSX.Element {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0
  return (
    <div className={cn('w-full', className)}>
      {label || showValue ? (
        <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-tertiary">
          <span className="truncate">{label}</span>
          {showValue ? <span className="num">{Math.round(ratio * 100)}%</span> : null}
        </div>
      ) : null}
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.round(value)}
        aria-label={label ?? '进度'}
        className="h-1.5 w-full overflow-hidden rounded-full border border-line bg-app-elevated"
      >
        <div
          className={cn('h-full rounded-full transition-[width] duration-200 ease-out', TONE_CLASS[tone])}
          style={{ width: `${ratio * 100}%` }}
        />
      </div>
    </div>
  )
}