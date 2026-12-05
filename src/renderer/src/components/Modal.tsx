import type { ReactNode } from 'react'

interface ModalProps {
  open: boolean
  title: string
  width?: number
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}

export default function Modal({ open, title, width = 560, onClose, children, footer }: ModalProps): JSX.Element | null {
  if (!open) return null

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30" onMouseDown={onClose}>
      <div
        className="card flex max-h-[88vh] flex-col"
        style={{ width }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-4">
          <span className="text-[13px] font-medium text-slate-800">{title}</span>
          <button
            type="button"
            aria-label="关闭"
            className="flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            onClick={onClose}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M1 1l10 10M11 1L1 11" stroke="currentColor" strokeWidth="1.4" />
            </svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>

        {footer ? (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-4 py-3">{footer}</div>
        ) : null}
      </div>
    </div>
  )
}
