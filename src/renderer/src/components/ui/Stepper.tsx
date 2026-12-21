import { Check } from 'lucide-react'
import { Icon } from './Icon'
import { cn } from './cn'

export interface StepperProps {
  steps: readonly string[]
  current: number
  className?: string
}

/** 统一步骤条：已完成显示勾选，当前步高亮，未开始保持弱化 */
export function Stepper({ steps, current, className }: StepperProps): JSX.Element {
  return (
    <ol className={cn('flex items-center gap-2', className)} aria-label="步骤进度">
      {steps.map((label, index) => {
        const done = index < current
        const active = index === current
        return (
          <li key={label} className="flex min-w-0 flex-1 items-center gap-2" aria-current={active ? 'step' : undefined}>
            <span
              className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold',
                active
                  ? 'border-brand/70 bg-brand/15 text-brand'
                  : done
                    ? 'border-ok/50 bg-ok/10 text-success'
                    : 'border-line bg-app-elevated text-tertiary'
              )}
            >
              {done ? <Icon icon={Check} size={12} /> : index + 1}
            </span>
            <span className={cn('truncate text-[12px]', active ? 'font-medium text-primary' : 'text-secondary')}>{label}</span>
            {index < steps.length - 1 ? <span className="h-px min-w-[12px] flex-1 bg-line" aria-hidden="true" /> : null}
          </li>
        )
      })}
    </ol>
  )
}