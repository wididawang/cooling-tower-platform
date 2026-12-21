import { forwardRef } from 'react'
import type { ButtonHTMLAttributes } from 'react'
import type { LucideIcon } from 'lucide-react'
import { LoaderCircle } from 'lucide-react'
import { Icon } from './Icon'
import { cn } from './cn'

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> {
  icon: LucideIcon
  label: string
  variant?: 'ghost' | 'secondary' | 'danger'
  size?: 'sm' | 'md'
  iconSize?: number
  loading?: boolean
}

const VARIANT_CLASS = {
  ghost: 'border-transparent bg-transparent text-secondary hover:bg-surface2 hover:text-primary',
  secondary: 'border-line bg-surface2 text-primary hover:border-brand/55 hover:bg-surface3',
  danger: 'border-transparent bg-transparent text-secondary hover:bg-critical/10 hover:text-critical'
} as const

/** 纯图标按钮：强制 aria-label，可访问名称不缺失 */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, variant = 'ghost', size = 'md', iconSize = 16, loading = false, className, disabled, type = 'button', ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-ctl border transition-all duration-150 active:translate-y-[0.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/55 focus-visible:ring-offset-1 focus-visible:ring-offset-app disabled:cursor-not-allowed disabled:opacity-45',
        size === 'sm' ? 'h-7 w-7' : 'h-8 w-8',
        VARIANT_CLASS[variant],
        className
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-variant={variant}
      {...rest}
    >
      {loading ? <LoaderCircle size={iconSize} className="animate-spin" aria-hidden="true" /> : <Icon icon={icon} size={iconSize} />}
    </button>
  )
})