import { useState } from 'react'
import type { ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'
import { Button } from './Button'
import { Dialog } from './Dialog'
import { Icon } from './Icon'

export interface ConfirmDialogProps {
  open: boolean
  title: string
  children?: ReactNode
  /** 影响范围：删除/覆盖前明确写出会影响哪些数据 */
  impact?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  busy?: boolean
  onClose: () => void
  onConfirm: () => void | Promise<void>
}

/** 危险操作二次确认：确认前展示影响范围，确认按钮使用危险样式并带加载态 */
export function ConfirmDialog({
  open,
  title,
  children,
  impact,
  confirmLabel = '确认',
  cancelLabel = '取消',
  busy = false,
  onClose,
  onConfirm
}: ConfirmDialogProps): JSX.Element {
  const [pending, setPending] = useState(false)
  const working = busy || pending

  const handleConfirm = async (): Promise<void> => {
    setPending(true)
    try {
      await onConfirm()
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      title={title}
      width={520}
      tone="danger"
      onClose={() => {
        if (!working) onClose()
      }}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={working}>
            {cancelLabel}
          </Button>
          <Button variant="danger" loading={working} onClick={() => void handleConfirm()}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-[13px] leading-6 text-primary">
        {children}
        {impact ? (
          <div className="flex items-start gap-2 rounded-ctl border border-critical/40 bg-critical/10 px-3 py-2 text-[12px] leading-5 text-critical">
            <Icon icon={TriangleAlert} size={16} className="mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <span className="font-medium">影响范围：</span>
              {impact}
            </div>
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}