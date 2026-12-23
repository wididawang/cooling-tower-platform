import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { PrimaryButton } from './PrimaryButton'
import { SecondaryButton } from './SecondaryButton'

export interface ConfirmDialogProps {
  open: boolean
  title: string
  description?: ReactNode
  /** 影响范围：删除 / 覆盖前写清后果（可分行） */
  impact?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'default' | 'danger'
  busy?: boolean
  onConfirm: () => void | Promise<void>
  onCancel: () => void
}

/** 危险操作二次确认：单层弹窗、420px、圆角 14，Esc 取消 */
export function ConfirmDialog({
  open,
  title,
  description,
  impact,
  confirmLabel = '确认',
  cancelLabel = '取消',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel
}: ConfirmDialogProps): JSX.Element | null {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        if (!busy) onCancel()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, busy, onCancel])

  if (!open) return null

  return (
    <div
      className="v4-modal-backdrop"
      onMouseDown={() => {
        if (!busy) onCancel()
      }}
    >
      <div
        className="v4-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="v4-modal-title">{title}</div>
        {description ? <div className="v4-modal-desc">{description}</div> : null}
        {impact ? <div className="v4-modal-impact">{impact}</div> : null}
        <div className="v4-modal-actions">
          <SecondaryButton onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </SecondaryButton>
          <PrimaryButton tone={tone} loading={busy} onClick={() => void onConfirm()}>
            {confirmLabel}
          </PrimaryButton>
        </div>
      </div>
    </div>
  )
}