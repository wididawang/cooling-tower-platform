import type { SVGProps } from 'react'
import type { LucideIcon } from 'lucide-react'

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'ref'> {
  icon: LucideIcon
  size?: number
  /** 提供文字标签时作为 img 暴露给读屏；纯装饰图标不传 */
  label?: string
}

/** 统一图标出口：所有页面与组件只用 Lucide，保持线宽、尺寸与语义一致 */
export function Icon({ icon: IconComponent, size = 18, className, label, ...rest }: IconProps): JSX.Element {
  return (
    <IconComponent
      size={size}
      strokeWidth={1.6}
      className={className}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? 'img' : undefined}
      focusable="false"
      {...rest}
    />
  )
}