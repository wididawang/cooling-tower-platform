import { forwardRef } from 'react'
import { LoaderCircle } from 'lucide-react'
import { cn } from '@renderer/components/ui/cn'
import type { V4ButtonProps } from './PrimaryButton'

/** 次按钮：白底 1px 线，悬浮浅灰底，按下再深；无投影 */
export const SecondaryButton = forwardRef<HTMLButtonElement, V4ButtonProps>(function SecondaryButton(
  { size = 'md', loading = false, icon, children, className, disabled, type = 'button', ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn('v4-btn v4-btn-secondary', size === 'sm' && 'v4-btn-sm', className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : icon}
      {children}
    </button>
  )
})