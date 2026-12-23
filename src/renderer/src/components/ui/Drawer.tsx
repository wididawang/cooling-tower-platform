import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { IconButton } from './IconButton'

export interface DrawerProps {
  open: boolean
  title: string
  width?: number
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}

const FORM_CONTROL = 'input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
const FOCUSABLE = `${FORM_CONTROL}, button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])`

/** 统一右侧抽屉：与 Dialog 共用 Esc、焦点陷阱与焦点归还规则，宽度自适应小屏 */
export function Drawer({ open, title, width = 480, onClose, children, footer }: DrawerProps): JSX.Element | null {
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  // 同 Dialog：onClose 放 ref，避免输入重渲染时重复执行焦点迁移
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
    <div className="fixed inset-0 z-drawer flex justify-end bg-black/55" onMouseDown={onClose}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="drawer-panel flex h-full flex-col"
        style={{ width, maxWidth: '94vw' }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex min-h-[52px] shrink-0 items-center justify-between gap-3 border-b border-line bg-app-elevated px-4 py-2.5">
          <div id={titleId} className="truncate text-[14px] font-semibold text-primary">
            {title}
          </div>
          <IconButton icon={X} label="关闭" size="sm" onClick={onClose} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        {footer ? <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-app-elevated px-4 py-3">{footer}</div> : null}
      </div>
    </div>
  )
}