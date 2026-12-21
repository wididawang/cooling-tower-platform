import type { ReactNode, TableHTMLAttributes } from 'react'
import { AlertTriangle, SearchX } from 'lucide-react'
import { Button } from './Button'
import { EmptyState } from './EmptyState'
import { SkeletonRows } from './Skeleton'
import { cn } from './cn'

export interface DataTableProps extends TableHTMLAttributes<HTMLTableElement> {
  loading?: boolean
  error?: string | null
  onRetry?: () => void
  empty?: boolean
  emptyTitle?: string
  emptyDescription?: string
  emptyAction?: ReactNode
  skeletonRows?: number
  footer?: ReactNode
  minWidth?: number
  maxHeight?: string
  children: ReactNode
}

/**
 * 统一数据区：加载骨架 / 错误与重试 / 空状态 / 可滚动数据表 / 底部统计栏。
 * 只包结构和状态，表格列与业务字段仍由页面自己决定。
 */
export function DataTable({
  loading = false,
  error = null,
  onRetry,
  empty = false,
  emptyTitle = '暂无数据',
  emptyDescription,
  emptyAction,
  skeletonRows = 5,
  footer,
  minWidth,
  maxHeight,
  className,
  children,
  ...rest
}: DataTableProps): JSX.Element {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" aria-busy={loading || undefined}>
      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-critical/25 bg-critical/10 px-3 py-2 text-[12px] text-critical">
          <span className="flex items-center gap-1.5">
            <AlertTriangle size={14} aria-hidden="true" />
            {error}
          </span>
          {onRetry ? (
            <Button size="sm" onClick={onRetry}>
              重试
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-auto" style={maxHeight ? { maxHeight } : undefined}>
        {loading ? (
          <SkeletonRows rows={skeletonRows} />
        ) : empty ? (
          <EmptyState icon={SearchX} title={emptyTitle} description={emptyDescription} action={emptyAction} />
        ) : (
          <table className={cn('data-table', className)} style={minWidth ? { minWidth } : undefined} data-v3="table" {...rest}>
            {children}
          </table>
        )}
      </div>

      {footer ? (
        <div className="flex items-center justify-between gap-2 border-t border-line/70 bg-app-elevated/50 px-4 py-2 text-[11px] text-tertiary">{footer}</div>
      ) : null}
    </div>
  )
}