import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { PrimaryButton } from './PrimaryButton'
import { SecondaryButton } from './SecondaryButton'
import { confirmLevelMeta, type ConfirmLevel } from '@renderer/utils/uiGuards'

export interface ConfirmDialogProps {
  open: boolean
  title: string
  description?: ReactNode
  /** 影响范围：删除 / 覆盖前写清后果（可分行） */
  impact?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  /** 三级分级：normal 可逆 / caution 影响草稿 / danger 删除取消难恢复 */
  level?: ConfirmLevel
  /** 旧调用兼容：显式 tone 时优先于 level 推导 */
  tone?: 'default' | 'danger'
  busy?: boolean
  onConfirm: () => void | Promise<void>
  onCancel: () => void
}

/**
 * 确认框：按等级分色与初始焦点（危险/谨慎落在「取消」，防回车误触），
 * 焦点陷阱困在框内，关闭后焦点回到打开前的元素，Esc 取消。
 */
export function ConfirmDialog({
  open,
  title,
  description,
  impact,
  confirmLabel = '确认',
  cancelLabel = '取消',
  level,
  tone,
  busy = false,
  onConfirm,
  onCancel
}: ConfirmDialogProps): JSX.Element | null {
  const meta = confirmLevelMeta(level)
  const effectiveTone = tone ?? meta.tone
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const previouslyFocused = document.activeElement as HTMLElement | null
    const target = meta.initialFocus === 'cancel' ? cancelRef.current : confirmRef.current
    target?.focus()
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        if (!busy) onCancel()
        return
      }
      if (event.key !== 'Tab' || !dialogRef.current) return
      const focusables = dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled])')
      if (focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      previouslyFocused?.focus?.()
    }
    // meta.initialFocus 只在打开时决定落点，不随渲染变化重跑
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
        ref={dialogRef}
        className="v4-modal"
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="v4-modal-title">
          {title}
          {meta.badge ? (
            <span className={effectiveTone === 'danger' ? 'ml-2 text-[11px] font-medium text-critical' : 'ml-2 text-[11px] font-medium text-warning'}>
              {meta.badge}
            </span>
          ) : null}
        </div>
        {description ? <div className="v4-modal-desc">{description}</div> : null}
        {impact ? <div className="v4-modal-impact">{impact}</div> : null}
        <div className="v4-modal-actions">
          <SecondaryButton ref={cancelRef} onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </SecondaryButton>
          <PrimaryButton ref={confirmRef} tone={effectiveTone} loading={busy} onClick={() => void onConfirm()}>
            {confirmLabel}
          </PrimaryButton>
        </div>
      </div>
    </div>
  )
}
