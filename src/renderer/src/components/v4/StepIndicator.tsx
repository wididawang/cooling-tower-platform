import { Fragment } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@renderer/components/ui/cn'

export interface StepItem {
  key: string
  /** 显示的序号，如 01 / 02 */
  index: string
  title: string
  description?: string
}

export interface StepIndicatorProps {
  steps: StepItem[]
  /** 当前步骤 key */
  current: string
  /** 已完成的步骤 key */
  completed?: string[]
  className?: string
}

/** 步骤指示器：24px 序号圆 + 标题 + 说明；已完成浅蓝勾，当前品牌蓝实心，未到浅灰线 */
export function StepIndicator({ steps, current, completed = [], className }: StepIndicatorProps): JSX.Element {
  return (
    <div className={cn('v4-steps', className)} aria-label="步骤">
      {steps.map((step, index) => {
        const isCurrent = step.key === current
        const isDone = !isCurrent && completed.includes(step.key)
        return (
          <Fragment key={step.key}>
            {index > 0 ? (
              <span className={cn('v4-step-line', (isDone || isCurrent) && 'v4-step-line-done')} aria-hidden="true" />
            ) : null}
            <div className={cn('v4-step', isCurrent && 'v4-step-current', isDone && 'v4-step-done')}>
              <span className="v4-step-index">
                {isDone ? <Check size={13} strokeWidth={2.4} aria-hidden="true" /> : step.index}
              </span>
              <span className="min-w-0">
                <span className="v4-step-title block">{step.title}</span>
                {step.description ? <span className="v4-step-desc block">{step.description}</span> : null}
              </span>
            </div>
          </Fragment>
        )
      })}
    </div>
  )
}