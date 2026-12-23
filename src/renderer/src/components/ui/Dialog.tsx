import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { IconButton } from './IconButton'
import { cn } from './cn'

export interface DialogProps {
  open: boolean
  title: string
  description?: string
  width?: number
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  tone?: 'default' | 'danger'
  className?: string
}

const FORM_CONTROL = 'input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
const FOCUSABLE = `${FORM_CONTROL}, button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])`

/** 统一弹窗：Esc 关闭、焦点进入与归还、头部/正文/底栏三段结构 */
export function Dialog({ open, title, description, width = 560, onClose, children, footer, tone = 'default', className }: DialogProps): JSX.Element | null {
  const titleId = useId()
  const descriptionId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  // onClose 多为内联箭头函数，每次渲染都是新引用；放 ref 里，避免输入时重渲染把焦点重置
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const bodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      // 焦点陷阱：Tab 只在弹窗内循环，避免跑到背后的页面
      const nodes = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter((node) => node.offsetParent !== null)
      if (nodes.length === 0) return
      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      const active = document.activeElement
      const inside = Boolean(active && panelRef.current?.contains(active))
      if (event.shiftKey && (!inside || active === first)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (!inside || active === last)) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    const timer = window.setTimeout(() => {
      // 优先落到第一个表单控件，没有表单再退回按钮（否则会落到右上角“关闭”按钮）
      const target =
        panelRef.current?.querySelector<HTMLElement>(FORM_CONTROL) ??
        panelRef.current?.querySelector<HTMLElement>(FOCUSABLE)
      target?.focus()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = bodyOverflow
      previous?.focus?.()
    }
  }, [open])

  if (!open) return null

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        className={cn(
          'modal-panel flex max-h-[88vh] flex-col rounded-dialog',
          tone === 'danger' ? 'border-critical/45' : 'border-line',
          className
        )}
        style={{ width, maxWidth: 'calc(100vw - 32px)' }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex min-h-[52px] shrink-0 items-center justify-between gap-3 border-b border-line bg-app-elevated px-5 py-2.5">
          <div className="min-w-0">
            <div id={titleId} className="truncate text-[14px] font-semibold tracking-[-0.1px] text-primary">
              {title}
            </div>
            {description ? (
              <div id={descriptionId} className="truncate text-[11px] text-tertiary">
                {description}
              </div>
            ) : null}
          </div>
          <IconButton icon={X} label="关闭" size="sm" onClick={onClose} />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer ? (
          <div className="flex shrink-0 items-center justify-end gap-2 rounded-b-dialog border-t border-line bg-app-elevated px-5 py-3">{footer}</div>
        ) : null}
      </div>
    </div>
  )
}