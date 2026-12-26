import type { HTMLAttributes } from 'react'
import { cn } from '@renderer/components/ui/cn'
import { EmptyState } from './EmptyState'
import { LoadingState } from './LoadingState'

export interface DataTableColumn<T> {
  key: string
  title: React.ReactNode
  width?: number | string
  align?: 'left' | 'right' | 'center'
  className?: string
  headerClassName?: string
  render?: (row: T, index: number) => React.ReactNode
}

export type DataTableRowProps = HTMLAttributes<HTMLTableRowElement> & { [key: `data-${string}`]: string | undefined }

export interface DataTableProps<T> {
  columns: DataTableColumn<T>[]
  rows: T[]
  rowKey: (row: T, index: number) => string
  loading?: boolean
  skeletonRows?: number
  empty?: React.ReactNode
  footer?: React.ReactNode
  rowClassName?: (row: T) => string | undefined
  rowProps?: (row: T, index: number) => DataTableRowProps
  onRowClick?: (row: T) => void
  selectedKey?: string | null
  density?: 'default' | 'compact'
  maxHeight?: number | string
  minWidth?: number
  className?: string
  wrapperClassName?: string
  ariaLabel?: string
}

function alignClass(align: DataTableColumn<unknown>['align']): string | undefined {
  if (align === 'right') return 'v4-num'
  if (align === 'center') return 'text-center'
  return undefined
}

/**
 * 统一数据表格：白底卡片 + 浅灰表头 + 44px 行高 + 悬浮/选中行 + 加载骨架 + 空态 + 底部统计栏。
 * 只负责结构与样式，列、排序与业务字段由页面决定。
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading = false,
  skeletonRows = 5,
  empty,
  footer,
  rowClassName,
  rowProps,
  onRowClick,
  selectedKey,
  density = 'default',
  maxHeight,
  minWidth,
  className,
  wrapperClassName,
  ariaLabel
}: DataTableProps<T>): JSX.Element {
  if (loading) {
    return (
      <div className={wrapperClassName}>
        <LoadingState variant="skeleton" rows={skeletonRows} />
      </div>
    )
  }
  if (rows.length === 0) {
    return <div className={wrapperClassName}>{empty ?? <EmptyState title="暂无数据" />}</div>
  }
  return (
    <div className={cn('flex min-w-0 flex-col', wrapperClassName)}>
      <div className="v4-table-wrap" style={maxHeight ? { maxHeight } : undefined}>
        <table
          className={cn('v4-table', density === 'compact' && 'v4-table-compact', className)}
          style={minWidth ? { minWidth } : undefined}
          aria-label={ariaLabel}
        >
          <thead>
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  className={cn(alignClass(column.align), column.headerClassName)}
                  style={column.width ? { width: column.width } : undefined}
                >
                  {column.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const key = rowKey(row, index)
              const extra = rowProps ? rowProps(row, index) : undefined
              return (
                <tr
                  key={key}
                  data-selected={selectedKey === key ? 'true' : undefined}
                  data-clickable={onRowClick ? 'true' : undefined}
                  className={rowClassName?.(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
                  aria-selected={selectedKey === key ? true : undefined}
                  onKeyDown={
                    onRowClick
                      ? (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            onRowClick(row)
                          }
                        }
                      : undefined
                  }
                  {...extra}
                >
                  {columns.map((column) => (
                    <td
                      key={column.key}
                      className={cn(alignClass(column.align), column.className)}
                      style={column.width ? { width: column.width } : undefined}
                    >
                      {column.render
                        ? column.render(row, index)
                        : String((row as Record<string, unknown>)[column.key] ?? '')}
                    </td>
                  ))}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {footer ? <div className="v4-table-foot">{footer}</div> : null}
    </div>
  )
}