import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { Material } from '@shared/types'
import Modal from '@renderer/components/Modal'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { qtyProblem, unitOfCategory } from '@features/purchase/main/categories'
import { searchKey } from '../model/towersUi'

interface DuplicateRowProps {
  source: Material | null
  /** 本卡已有规格，和分组加行同一套查重口径 */
  existingSpecs: string[]
  onClose: () => void
  onAdded: (row: Material) => void
}

/** 复制一行：分类/单位/数量/备注原样带过来，规格改成不一样的再存 */
export default function DuplicateRowModal({ source, existingSpecs, onClose, onAdded }: DuplicateRowProps): JSX.Element {
  const [category, setCategory] = useState('')
  const [spec, setSpec] = useState('')
  const [unit, setUnit] = useState('')
  const [qty, setQty] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const specRef = useRef<HTMLInputElement | null>(null)

  const specKeyValue = searchKey(spec)
  const duplicate =
    specKeyValue !== '' && existingSpecs.some((item) => searchKey(item) === specKeyValue)

  useEffect(() => {
    if (!source) return
    setCategory(source.category)
    setSpec(source.spec)
    setUnit(source.unit)
    setQty(source.qtyPerTower === null ? '' : String(source.qtyPerTower))
    setNote(source.note ?? '')
    setSaving(false)
    // 等弹窗挂完再聚焦，直接把旧规格整段选中，敲一下就是新规格
    window.setTimeout(() => {
      specRef.current?.focus()
      specRef.current?.select()
    }, 0)
  }, [source])

  const submitOnEnter = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      void save()
    }
  }

  const save = async (): Promise<void> => {
    if (!source) return
    const nextCategory = category.trim()
    const nextSpec = spec.trim()
    if (!nextCategory || !nextSpec) {
      toastError(!nextCategory ? '分类不能为空' : '规格不能为空')
      return
    }
    if (existingSpecs.some((item) => searchKey(item) === searchKey(nextSpec))) {
      toastError('本卡已有这个规格，换个规格再存')
      return
    }
    const nextQty = qty.trim() === '' ? null : Number(qty.trim())
    if (nextQty !== null && (!Number.isFinite(nextQty) || nextQty < 0)) {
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
        towerModel: source.towerModel,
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
      toastSuccess(`已复制到 ${result.data.category} ${result.data.spec}`)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={source !== null}
      title={`复制一行 · ${source?.towerModel ?? ''}`}
      width={520}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" disabled={saving || duplicate} className="btn-primary" onClick={() => void save()}>
            {saving ? '保存中…' : '保存这一行'}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-[12px] text-slate-500">
          分类
          <input
            value={category}
            list="tower-category-options"
            className="mt-1 w-full rounded border border-line px-2.5 py-1.5 text-[12px] outline-none focus:border-brand"
            onChange={(event) => setCategory(event.target.value)}
            onKeyDown={submitOnEnter}
            onBlur={() => {
              const fixed = unitOfCategory(category.trim())
              if (fixed) setUnit(fixed)
            }}
          />
        </label>
        <label className="block text-[12px] text-slate-500">
          规格
          <input
            ref={specRef}
            value={spec}
            className={`mt-1 w-full rounded border px-2.5 py-1.5 text-[12px] outline-none focus:border-brand ${
              duplicate ? '!border-red-400 !bg-red-50/40' : 'border-line'
            }`}
            onChange={(event) => setSpec(event.target.value)}
            onKeyDown={submitOnEnter}
          />
        </label>
        <label className="block text-[12px] text-slate-500">
          单台数量
          <input
            value={qty}
            inputMode="decimal"
            className="mt-1 w-full rounded border border-line px-2.5 py-1.5 text-right text-[12px] outline-none focus:border-brand"
            onChange={(event) => setQty(event.target.value)}
            onKeyDown={submitOnEnter}
          />
        </label>
        <label className="block text-[12px] text-slate-500">
          单位
          <input
            value={unit}
            list="tower-unit-options"
            className="mt-1 w-full rounded border border-line px-2.5 py-1.5 text-[12px] outline-none focus:border-brand"
            onChange={(event) => setUnit(event.target.value)}
            onKeyDown={submitOnEnter}
          />
        </label>
      </div>
      <label className="mt-2 block text-[12px] text-slate-500">
        备注
        <input
          value={note}
          className="mt-1 w-full rounded border border-line px-2.5 py-1.5 text-[12px] outline-none focus:border-brand"
          onChange={(event) => setNote(event.target.value)}
          onKeyDown={submitOnEnter}
        />
      </label>
      {duplicate ? (
        <p className="mt-2 text-[11px] text-red-500">本卡已经有这个规格，改一下再保存。</p>
      ) : (
        <p className="mt-2 text-[11px] text-slate-400">规格改一下再保存；任一格按 Enter 都能存。</p>
      )}
    </Modal>
  )
}

