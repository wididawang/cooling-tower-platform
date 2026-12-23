import type { ReactNode } from 'react'
import { cn } from '@renderer/components/ui/cn'

export interface PageContainerProps {
  children: ReactNode
  className?: string
}

/** V4 页面骨架：统一留白（24 / 32 / 32）与区块间距（20），最大宽度 1600 居中 */
export function PageContainer({ children, className }: PageContainerProps): JSX.Element {
  return <div className={cn('v4-page', className)}>{children}</div>
}