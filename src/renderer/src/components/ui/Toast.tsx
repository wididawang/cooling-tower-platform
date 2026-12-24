import { CircleAlert, CircleCheckBig, Info, TriangleAlert, X } from 'lucide-react'
import { Icon } from './Icon'
import { IconButton } from './IconButton'
import { cn } from './cn'

export interface ToastMessage {
  id: number
  type: 'success' | 'error' | 'warning'
  text: string
}

export interface ToastStackProps {
  items: ToastMessage[]
  onDismiss: (id: number) => void
}

/** 全局提示条：固定在顶栏右下，不遮挡页面主要操作；成功/错误都带图标与文字 */
export function ToastStack({ items, onDismiss }: ToastStackProps): JSX.Element {
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 top-[calc(var(--topbar-height)+12px)] z-toast flex max-h-[calc(100vh-96px)] w-[420px] max-w-[calc(100vw-32px)] flex-col gap-2 overflow-y-auto"
    >
      {items.map((item) => {
        const success = item.type === 'success'
        const warning = item.type === 'warning'
        const IconComponent = success ? CircleCheckBig : warning ? TriangleAlert : CircleAlert
        return (
          <div
            key={item.id}
            role="status"
            className={cn(
              'pointer-events-auto flex animate-toast-in items-start gap-2.5 rounded-card border border-l-[3px] bg-surface1/95 px-3.5 py-3 text-[13px] text-primary shadow-pop',
              success ? 'border-ok/35 border-l-ok' : warning ? 'border-warn/40 border-l-warn' : 'border-critical/40 border-l-critical'
            )}
          >
            <Icon
              icon={IconComponent}
              size={17}
              className={cn('mt-0.5 shrink-0', success ? 'text-success' : warning ? 'text-warning' : 'text-critical')}
            />
            <span className="flex-1 break-words leading-5">{item.text}</span>
            <IconButton
              icon={X}
              label="关闭提示"
              size="sm"
              iconSize={14}
              className="-mr-1 -mt-0.5 text-tertiary hover:bg-surface2 hover:text-primary"
              onClick={() => onDismiss(item.id)}
            />
          </div>
        )
      })}
    </div>
  )
}

/** 预留语义图标，供后续 Toast 扩展 warning / info 时使用 */
export const TOAST_ICONS = { success: CircleCheckBig, error: CircleAlert, warning: TriangleAlert, info: Info }