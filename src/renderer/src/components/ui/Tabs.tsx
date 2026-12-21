import { useRef } from 'react'
import type { KeyboardEvent } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Icon } from './Icon'
import { cn } from './cn'

export interface TabItem<T extends string> {
  value: T
  label: string
  icon?: LucideIcon
  count?: number
}

export interface TabsProps<T extends string> {
  items: ReadonlyArray<TabItem<T>>
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  className?: string
}

/** 统一标签页切换：支持左右方向键 / Home / End，业务页仍用 URL 参数控制选中值 */
export function Tabs<T extends string>({ items, value, onChange, ariaLabel, className }: TabsProps<T>): JSX.Element {
  const refs = useRef<Array<HTMLButtonElement | null>>([])

  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    const count = items.length
    if (count === 0) return
    let next = index
    if (event.key === 'ArrowRight') next = (index + 1) % count
    else if (event.key === 'ArrowLeft') next = (index - 1 + count) % count
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = count - 1
    else return
    event.preventDefault()
    const target = items[next]
    if (!target) return
    onChange(target.value)
    refs.current[next]?.focus()
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn('inline-flex max-w-full flex-wrap items-center gap-1 rounded-ctl border border-line bg-app-elevated p-1', className)}
    >
      {items.map((item, index) => {
        const active = item.value === value
        return (
          <button
            key={item.value}
            ref={(node) => {
              refs.current[index] = node
            }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(item.value)}
            onKeyDown={(event) => move(event, index)}
            className={cn(
              'flex h-8 items-center gap-1.5 rounded-[6px] border px-3 text-[12.5px] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60',
              active
                ? 'border-brand/35 bg-surface3 font-medium text-primary shadow-sm'
                : 'border-transparent text-secondary hover:bg-surface2 hover:text-primary'
            )}
          >
            {item.icon ? <Icon icon={item.icon} size={14} /> : null}
            {item.label}
            {typeof item.count === 'number' ? (
              <span className={cn('num rounded-full px-1.5 text-[11px] leading-4', active ? 'bg-brand/15 text-brand' : 'bg-surface2 text-tertiary')}>
                {item.count}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}