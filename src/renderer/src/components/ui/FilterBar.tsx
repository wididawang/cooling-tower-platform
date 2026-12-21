import type { ReactNode } from 'react'
import { cn } from './cn'

export interface FilterBarProps {
  children: ReactNode
  actions?: ReactNode
  result?: ReactNode
  variant?: 'panel' | 'section'
  className?: string
}

/** 统一筛选区：输入框/下拉/操作/结果统计一组排列，窄屏自动换行 */
export function FilterBar({ children, actions, result, variant = 'panel', className }: FilterBarProps): JSX.Element {
  return (
    <div
      data-filter-bar={variant}
      data-v3="filter"
      className={cn(
        variant === 'panel'
          ? 'tech-panel flex flex-wrap items-center gap-2 px-3 py-2.5'
          : 'flex flex-wrap items-center gap-2 border-b border-line bg-surface2/50 px-3 py-2',
        className
      )}
    >
      {children}
      {actions}
      {result ? <span className="num ml-auto whitespace-nowrap text-[12px] text-tertiary">{result}</span> : null}
    </div>
  )
}