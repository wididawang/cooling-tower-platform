import { forwardRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { LoaderCircle } from 'lucide-react'
import { cn } from '@renderer/components/ui/cn'

export interface V4ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  size?: 'sm' | 'md'
  loading?: boolean
  icon?: ReactNode
}

export interface PrimaryButtonProps extends V4ButtonProps {
  /** 危险操作（删除 / 恢复备份）用红色实心 */
  tone?: 'default' | 'danger'
}

/** 主按钮：品牌蓝实心，悬浮加深、按下再深、禁用淡蓝；加载态转圈 */
export const PrimaryButton = forwardRef<HTMLButtonElement, PrimaryButtonProps>(function PrimaryButton(
  { size = 'md', tone = 'default', loading = false, icon, children, className, disabled, type = 'button', ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn('v4-btn', tone === 'danger' ? 'v4-btn-danger' : 'v4-btn-primary', size === 'sm' && 'v4-btn-sm', className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : icon}
      {children}
    </button>
  )
})