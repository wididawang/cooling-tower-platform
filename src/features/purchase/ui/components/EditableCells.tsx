import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PurchaseItem } from '@shared/types'
import { qtyProblem } from '@features/purchase/main/categories'
import { toastError } from '@renderer/store/toastStore'
import { registerRowFlusher } from '@renderer/utils/rowFlush'

/** 通用输入格：失焦或回车提交，值为空时按空串处理 */
export function EditableText({
  value,
  onCommit,
  placeholder = '未填',
  className = '',
  inputMode,
  suffix
}: {
  value: string | null
  onCommit: (value: string) => void
  placeholder?: string
  className?: string
  inputMode?: 'text' | 'numeric'
  /** 格子里跟在数字后面的单位，如「件」「米」，也可以放一个可点的小控件 */
  suffix?: ReactNode
}): JSX.Element {
  const [text, setText] = useState(value ?? '')
  const [editing, setEditing] = useState(false)
  // Esc 取消本次编辑：不进库，也不把临时文本留在格子里
  const cancelRef = useRef(false)
  useEffect(() => {
    if (!editing) setText(value ?? '')
  }, [value, editing])

  // 关窗前把正在编辑但还没失焦的值提交掉，别在关窗这一步丢刚敲的数
  const latest = useRef({ editing, text, value, onCommit })
  latest.current = { editing, text, value, onCommit }
  useEffect(
    () =>
      registerRowFlusher(async () => {
        const state = latest.current
        if (!state.editing) return
        const next = state.text.trim()
        if (next !== (state.value ?? '').trim()) state.onCommit(next)
      }),
    []
  )

  const inputClass = `${suffix ? 'min-w-0 flex-1' : 'w-full min-w-0'} border-b border-dashed border-slate-200 bg-transparent px-1 py-0.5 text-slate-700 outline-none transition-colors hover:border-slate-300 hover:bg-white focus:border-solid focus:border-brand focus:bg-white ${className}`
  const input = (
    <input
      className={inputClass}
      value={editing ? text : (value ?? '')}
      placeholder={placeholder}
      inputMode={inputMode}
      onFocus={() => {
        cancelRef.current = false
        setEditing(true)
        setText(value ?? '')
      }}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        setEditing(false)
        if (cancelRef.current) {
          cancelRef.current = false
          setText(value ?? '')
          return
        }
        const next = text.trim()
        if (next !== (value ?? '').trim()) onCommit(next)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          cancelRef.current = true
          event.currentTarget.blur()
        }
      }}
    />
  )
  if (!suffix) return input
  return (
    <span className="flex min-w-0 items-center justify-end gap-1">
      {input}
      <span className="shrink-0 text-[11px] font-normal text-slate-400">{suffix}</span>
    </span>
  )
}

/** 抬头字段：标签 + 可编辑值 + 可选单位 */
export function MetaField({
  label,
  value,
  onCommit,
  placeholder = '未填',
  suffix,
  inputMode
}: {
  label: string
  value: string | null
  onCommit: (value: string) => void
  placeholder?: string
  suffix?: string
  inputMode?: 'text' | 'numeric'
}): JSX.Element {
  return (
    <label className="flex min-w-0 items-center gap-0.5">
      <span className="shrink-0">{label}：</span>
      <EditableText
        value={value}
        onCommit={onCommit}
        placeholder={placeholder}
        inputMode={inputMode}
        className="min-w-0 flex-1"
      />
      {suffix ? <span className="shrink-0">{suffix}</span> : null}
    </label>
  )
}

/** 采购明细常用单位；选不到的直接改选「当前值」，历史里的怪单位也丢不了 */
export const PURCHASE_UNITS = [
  '件',
  '台',
  '套',
  '米',
  '千克',
  '吨',
  '张',
  '个',
  '组',
  '根',
  '块',
  '片',
  '支',
  '只',
  '把',
  '副',
  '座',
  '扇',
  '层',
  '条',
  '立方米',
  '平方米'
]

/** 单位尾巴：点一下变成下拉，选完立刻写库；当前数量和新单位对不上时由主进程拦下并说明原因 */
export function UnitSuffix({ item, onCommit }: { item: PurchaseItem; onCommit: (unit: string) => void }): JSX.Element {
  const current = item.unit?.trim() || '件'
  const options = PURCHASE_UNITS.includes(current) ? PURCHASE_UNITS : [current, ...PURCHASE_UNITS]
  return (
    <span className="relative shrink-0" onClick={(event) => event.stopPropagation()}>
      <select
        title="点一下改单位"
        className="cursor-pointer appearance-none rounded-[4px] py-0.5 pl-1 pr-3 text-[11px] font-normal text-slate-400 outline-none transition-colors hover:bg-brand-50 hover:text-brand focus:bg-brand-50 focus:text-brand"
        value={current}
        onChange={(event) => {
          const next = event.target.value
          if (next !== current) onCommit(next)
        }}
      >
        {options.map((unit) => (
          <option key={unit} value={unit}>
            {unit}
          </option>
        ))}
      </select>
      <svg
        viewBox="0 0 10 10"
        aria-hidden="true"
        className="pointer-events-none absolute right-0.5 top-1/2 h-2 w-2 -translate-y-1/2 text-slate-300"
      >
        <path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    </span>
  )
}

/** 数量格：数字提交；单位和数量对不上时（件/台带小数）直接拦下，规则和「单台用料」页一致 */
export function QtyCell({
  item,
  onCommit,
  onUnit
}: {
  item: PurchaseItem
  onCommit: (qty: number) => void
  onUnit: (unit: string) => void
}): JSX.Element {
  return (
    <EditableText
      value={String(item.qty)}
      inputMode="numeric"
      className="text-right font-semibold tabular-nums"
      suffix={<UnitSuffix item={item} onCommit={onUnit} />}
      onCommit={(value) => {
        const text = value.trim()
        if (text === '') return
        const qty = Number(text)
        if (!Number.isFinite(qty) || qty < 0) {
          toastError('数量要填 0 以上的数字')
          return
        }
        const problem = qtyProblem(item.unit?.trim() || '件', qty)
        if (problem) {
          toastError(problem)
          return
        }
        if (qty !== item.qty) onCommit(qty)
      }}
    />
  )
}
