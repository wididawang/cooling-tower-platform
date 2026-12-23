import { forwardRef } from 'react'
import type { InputHTMLAttributes } from 'react'
import { Search, X } from 'lucide-react'
import { cn } from '@renderer/components/ui/cn'

export interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'size'> {
  value: string
  onChange: (value: string) => void
  size?: 'sm' | 'md'
  shortcut?: string
}

/** 搜索输入框：前置放大镜、聚焦品牌环、有值时出现清除按钮 */
export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(function SearchInput(
  { value, onChange, size = 'md', shortcut, placeholder, className, ...rest },
  ref
) {
  return (
    <div className={cn('v4-search', size === 'sm' && 'v4-search-sm', className)}>
      <Search size={15} className="shrink-0 text-tertiary" aria-hidden="true" />
      <input ref={ref} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} {...rest} />
      {value ? (
        <button
          type="button"
          className="shrink-0 rounded p-0.5 text-tertiary hover:text-primary"
          aria-label="清空搜索"
          onClick={() => onChange('')}
        >
          <X size={13} aria-hidden="true" />
        </button>
      ) : shortcut ? (
        <span className="v4-kbd shrink-0">{shortcut}</span>
      ) : null}
    </div>
  )
})