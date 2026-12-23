import { useId } from 'react'
import { cn } from '@renderer/components/ui/cn'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

export interface SelectInputProps {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  label?: string
  /** 传入时作为第一项占位（value 为空字符串） */
  placeholder?: string
  disabled?: boolean
  error?: string
  hint?: string
  required?: boolean
  className?: string
  selectClassName?: string
}

/** 下拉选择：12px 标签 + 34px 白底圆角框；错误态红边 + 红色说明 */
export function SelectInput({
  value,
  onChange,
  options,
  label,
  placeholder,
  disabled = false,
  error,
  hint,
  required = false,
  className,
  selectClassName
}: SelectInputProps): JSX.Element {
  const id = useId()
  return (
    <div className={className}>
      {label ? (
        <label htmlFor={id} className="v4-label">
          {label}
          {required ? <span className="text-critical"> *</span> : null}
        </label>
      ) : null}
      <select
        id={id}
        className={cn('v4-select', error && 'v4-input-error', selectClassName)}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </select>
      {error ? <div className="v4-error-text">{error}</div> : hint ? <div className="v4-hint">{hint}</div> : null}
    </div>
  )
}