import type { ReactNode } from 'react'
import { Dialog } from './ui/Dialog'

interface ModalProps {
  open: boolean
  title: string
  width?: number
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}

/** 兼容旧调用方：统一委托给 P3 的 Dialog 组件 */
export default function Modal({ open, title, width = 560, onClose, children, footer }: ModalProps): JSX.Element | null {
  return (
    <Dialog open={open} title={title} width={width} onClose={onClose} footer={footer}>
      {children}
    </Dialog>
  )
}