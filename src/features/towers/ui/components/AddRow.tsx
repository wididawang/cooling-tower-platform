import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { Material } from '@shared/types'
import { qtyProblem, unitOfCategory } from '@features/purchase/main/categories'
import { toastError } from '@renderer/store/toastStore'
import { ROW_GRID, cellInput, searchKey } from '../model/towersUi'

interface AddRowProps {
  towerModel: string
  onAdded: (row: Material) => void
  /** 本卡已有规格，用来在保存前就拦住完全重复的行 */
  existingSpecs?: string[]
  /** 分组里加行：分类直接带好 */
  defaultCategory?: string
  defaultUnit?: string
  /** 分组末尾的小按钮样式 */
  compact?: boolean
  /** 分组里直接展开，不要先显示折叠按钮 */
  initialOpen?: boolean
  onClose?: () => void
}

/** 卡片里新增一行：点保存才真正入库 */
export default function AddRow({
  towerModel,
  onAdded,
  existingSpecs = [],
  defaultCategory,
  defaultUnit,
  compact = false,
  initialOpen = false,
  onClose
}: AddRowProps): JSX.Element {
  const startCategory = defaultCategory ?? '板件'
  const [open, setOpen] = useState(initialOpen)
  const [category, setCategory] = useState<string>(startCategory)
  const [spec, setSpec] = useState('')
  const [unit, setUnit] = useState(defaultUnit || unitOfCategory(startCategory) || '张')
  const [qty, setQty] = useState('1')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const specRef = useRef<HTMLInputElement | null>(null)
  const categoryRef = useRef<HTMLInputElement | null>(null)

  // 只在首次展开时落一次焦点：分组加行已经带好分类，直接填规格；单独加行先填分类名字
  useEffect(() => {
    if (!open) return
    const target = defaultCategory ? specRef.current : categoryRef.current
    target?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const specKeyValue = searchKey(spec)
  const duplicate = specKeyValue !== '' && existingSpecs.some((item) => searchKey(item) === specKeyValue)

  const submitOnEnter = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      void save()
    }
  }

  const save = async (): Promise<void> => {
    const nextCategory = category.trim()
    if (!nextCategory) {
      toastError('先填分类')
      return
    }
    const nextSpec = spec.trim()
    if (!nextSpec) {
      toastError('先填规格')
      return
    }
    if (existingSpecs.some((item) => searchKey(item) === searchKey(nextSpec))) {
      toastError('本卡已有这个规格，换个规格再存')
      return
    }
    const nextQty = qty.trim() === '' ? null : Number(qty.trim())
    if (nextQty !== null && (Number.isNaN(nextQty) || nextQty < 0)) {
      toastError('单台数量要填 0 或正数')
      return
    }
    const nextUnit = unit.trim() || unitOfCategory(nextCategory) || '件'
    const qtyIssue = qtyProblem(nextUnit, nextQty)
    if (qtyIssue) {
      toastError(qtyIssue)
      return
    }
    setSaving(true)
    try {
      const result = await window.api.material.upsert({
        category: nextCategory,
        towerModel,
        spec: nextSpec,
        unit: nextUnit,
        qtyPerTower: nextQty,
        name: `${nextCategory} ${nextSpec}`,
        note: note.trim(),
        strict: true
      })
      if (!result.ok) {
        toastError(result.error)
        return
      }
      onAdded(result.data)
      setSpec('')
      setQty('1')
      setNote('')
    } finally {
      setSaving(false)
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        className={
          compact
            ? 'ml-auto rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-brand-50 hover:text-brand'
            : 'mt-1 w-full rounded border border-dashed border-line py-1 text-[12px] text-slate-400 hover:border-brand hover:text-brand'
        }
        onClick={() => setOpen(true)}
      >
        {compact ? '＋ 再加一行' : '+ 添加一行'}
      </button>
    )
  }

  return (
    <div className={`${compact ? 'mt-1 w-full' : 'mt-1'} rounded border border-line bg-slate-50 p-1.5`}>
      <div className={`grid ${ROW_GRID} items-center gap-1`}>
        <input
          ref={categoryRef}
          value={category}
          list="tower-category-options"
          className={cellInput}
          placeholder="分类"
          title={category}
          onChange={(event) => setCategory(event.target.value)}
          onKeyDown={submitOnEnter}
          onBlur={() => {
            const fixed = unitOfCategory(category.trim())
            if (fixed) setUnit(fixed)
          }}
        />
        <input
          ref={specRef}
          value={spec}
          className={`${cellInput} ${duplicate ? '!border-red-400 !bg-red-50/40' : ''}`}
          placeholder="规格，如 3000*1250*1.8"
          onChange={(event) => setSpec(event.target.value)}
          onKeyDown={submitOnEnter}
        />
        <input
          value={qty}
          inputMode="decimal"
          className={`${cellInput} text-right`}
          onChange={(event) => setQty(event.target.value)}
          onKeyDown={submitOnEnter}
        />
        <input
          value={unit}
          list="tower-unit-options"
          className={cellInput}
          placeholder="单位"
          onChange={(event) => setUnit(event.target.value)}
          onKeyDown={submitOnEnter}
        />
        <input
          value={note}
          className={cellInput}
          placeholder="备注"
          onChange={(event) => setNote(event.target.value)}
          onKeyDown={submitOnEnter}
        />
      </div>
      <div className="mt-1 flex items-center justify-end gap-2">
        <button
          type="button"
          className="rounded px-2 py-0.5 text-[12px] text-slate-500 hover:bg-white"
          onClick={() => {
            if (onClose) onClose()
            else setOpen(false)
          }}
        >
          取消
        </button>
        <button
          type="button"
          disabled={saving || duplicate}
          className="rounded bg-brand px-2.5 py-0.5 text-[12px] text-white disabled:cursor-not-allowed disabled:opacity-60"
          onClick={() => void save()}
        >
          {saving ? '保存中…' : '保存'}
        </button>
      </div>
      {duplicate ? (
        <p className="mt-1 text-[11px] text-red-500">本卡已经有这个规格，换个规格再保存。</p>
      ) : (
        <p className="mt-1 text-[11px] text-slate-400">
          分类可以直接输入新名字，输一次以后就出现在下拉候选里；任一格按 Enter 都能保存。
        </p>
      )}
    </div>
  )
}
