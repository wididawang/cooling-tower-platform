import { useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent } from 'react'
import type { Material, MaterialCard, MaterialCardDeleted, MaterialExportProgress } from '@shared/types'
import EmptyState from '@renderer/components/EmptyState'
import Modal from '@renderer/components/Modal'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatDateTime } from '@renderer/utils/format'
import { flushAllRows, registerRowFlusher } from '@renderer/utils/rowFlush'
import { CATEGORY_ORDER, qtyProblem, unitOfCategory } from '@features/purchase/main/categories'

const UNIT_OPTIONS = ['张', '件', '套', '根', '台', '米', '个']

/** 列顺序：分类 / 规格 / 单台数量 / 单位 / 备注 / 状态 + 删 */
const ROW_GRID = 'grid-cols-[88px_minmax(88px,1fr)_74px_46px_minmax(60px,1fr)_40px]'

/** 停下来多久自动存一次；失焦会立刻存，所以这只是兜底 */
const AUTOSAVE_MS = 900

/**
 * 每一行把自己的「立刻保存」注册进来（登记表在 @renderer/utils/rowFlush）。
 * 导出/导入/关窗前先全部落库，否则刚敲的数字还没写进库。
 */

function isClosed(model: string): boolean {
  return model.toUpperCase().includes('KBL')
}

/** 老卡没有 kind 时按型号猜一个，避免界面空着 */
function kindOf(card: MaterialCard): 'open' | 'closed' {
  return card.kind === 'closed' || card.kind === 'open' ? card.kind : isClosed(card.towerModel) ? 'closed' : 'open'
}

function rankOf(category: string, order: string[]): number {
  const custom = order.indexOf(category)
  if (custom >= 0) return custom
  const index = CATEGORY_ORDER.indexOf(category as (typeof CATEGORY_ORDER)[number])
  return order.length + (index === -1 ? CATEGORY_ORDER.length : index)
}

/** 分类按卡自己的顺序排；没拖过就按模板默认顺序，同一分类里按规格排 */
function sortRows(rows: Material[], order: string[] = []): Material[] {
  return [...rows].sort(
    (a, b) => rankOf(a.category, order) - rankOf(b.category, order) || a.spec.localeCompare(b.spec, 'zh-CN')
  )
}

const cellInput =
  'w-full rounded border border-transparent bg-transparent px-1 py-0.5 text-[12px] text-slate-700 outline-none hover:border-line focus:border-brand focus:bg-white'

interface Draft {
  category: string
  spec: string
  unit: string
  qty: string
  note: string
}

function draftOf(row: Material): Draft {
  return {
    category: row.category,
    spec: row.spec,
    unit: row.unit,
    qty: row.qtyPerTower === null ? '' : String(row.qtyPerTower),
    note: row.note ?? ''
  }
}

function sameDraft(left: Draft, right: Draft): boolean {
  return (
    left.category === right.category &&
    left.spec === right.spec &&
    left.unit === right.unit &&
    left.qty === right.qty &&
    left.note === right.note
  )
}

type RowStatus = 'idle' | 'dirty' | 'saving' | 'error'

interface RowDragProps {
  /** 这一行是不是某个分类的第一行：只有第一行显示拖拽把手 */
  handle: boolean
  onStart: (event: DragEvent<HTMLSpanElement>) => void
  onEnd: () => void
  onOver: (event: DragEvent<HTMLDivElement>) => void
  onLeave: () => void
  onDrop: (event: DragEvent<HTMLDivElement>) => void
  /** 拖到这一行上时的落点提示：插到这一行上面还是下面 */
  highlight: 'none' | 'before' | 'after'
}

interface RowEditorProps {
  row: Material
  /** 保存成功：把新值替换回列表，不再整页刷新 */
  onSaved: (next: Material) => void
  /** 点了删除；返回 false 表示没删成，行还在，可以继续编辑 */
  onDeleted: (row: Material) => Promise<boolean>
  /** 拖动分类时由卡片传进来的把手与落点处理 */
  drag?: RowDragProps
}

/**
 * 一行物料：点哪个格子改哪个。
 * 改动停下来 0.9 秒自动存、失焦立刻存；保存期间继续输入会在这次存完后补存一次，不会丢字。
 * 改分类/规格走单条 UPDATE，行 id 不变，所以按 Tab 能顺着往下填。
 */
function RowEditor({ row, onSaved, onDeleted, drag }: RowEditorProps): JSX.Element {
  const [draft, setDraft] = useState<Draft>(() => draftOf(row))
  const [status, setStatus] = useState<RowStatus>('idle')
  const [errorText, setErrorText] = useState('')

  const draftRef = useRef<Draft>(draft)
  const savedRef = useRef<Draft>(draftOf(row))
  const timerRef = useRef<number | null>(null)
  const savingRef = useRef(false)
  const queuedRef = useRef(false)
  // 正在删这一行：挂起的自动保存不能再把旧值写回去
  const deletingRef = useRef(false)
  const rowIdRef = useRef(row.id)

  const clearTimer = (): void => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  const flush = async (): Promise<void> => {
    clearTimer()
    if (deletingRef.current) return
    const current = draftRef.current
    if (sameDraft(current, savedRef.current)) {
      setStatus((prev) => (prev === 'saving' ? prev : 'idle'))
      return
    }
    const category = current.category.trim()
    const spec = current.spec.trim()
    if (!category || !spec) {
      setStatus('error')
      setErrorText(!category ? '分类不能为空' : '规格不能为空')
      return
    }
    const qtyText = current.qty.trim()
    const qty = qtyText === '' ? null : Number(qtyText)
    const unitText = current.unit.trim() || unitOfCategory(category) || '件'
    if (qty !== null && (!Number.isFinite(qty) || qty < 0)) {
      setStatus('error')
      setErrorText('单台数量要填 0 或正数')
      return
    }
    // 件/张/台这种按件计的单位不能填小数，先说清楚再存
    const qtyIssue = qtyProblem(unitText, qty)
    if (qtyIssue) {
      setStatus('error')
      setErrorText(qtyIssue)
      return
    }
    if (savingRef.current) {
      queuedRef.current = true
      return
    }
    savingRef.current = true
    setStatus('saving')
    setErrorText('')
    try {
      const result = await window.api.material.update({
        id: row.id,
        category,
        spec,
        unit: unitText,
        qtyPerTower: qty,
        note: current.note.trim()
      })
      if (!result.ok) {
        setStatus('error')
        setErrorText(result.error)
        return
      }
      savedRef.current = draftOf(result.data)
      onSaved(result.data)
      setStatus(sameDraft(draftRef.current, savedRef.current) ? 'idle' : 'dirty')
    } finally {
      savingRef.current = false
      if (queuedRef.current) {
        queuedRef.current = false
        void flush()
      }
    }
  }

  const flushRef = useRef(flush)
  flushRef.current = flush

  useEffect(() => {
    const fn = (): Promise<void> => flushRef.current()
    const off = registerRowFlusher(fn)
    return () => {
      off()
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  // 库里的值变了（导入、别人改）：本地没改动就跟着走，正在编辑的草稿不覆盖
  useEffect(() => {
    if (rowIdRef.current !== row.id) {
      rowIdRef.current = row.id
      const fresh = draftOf(row)
      savedRef.current = fresh
      draftRef.current = fresh
      setDraft(fresh)
      setStatus('idle')
      return
    }
    if (savingRef.current || status === 'dirty' || status === 'saving') return
    const fresh = draftOf(row)
    if (sameDraft(fresh, savedRef.current)) return
    savedRef.current = fresh
    draftRef.current = fresh
    setDraft(fresh)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row.id, row.updatedAt])

  const update = (patch: Partial<Draft>): void => {
    const next = { ...draftRef.current, ...patch }
    draftRef.current = next
    setDraft(next)
    setStatus('dirty')
    clearTimer()
    timerRef.current = window.setTimeout(() => void flushRef.current(), AUTOSAVE_MS)
  }

  const revert = (): void => {
    clearTimer()
    const back = savedRef.current
    draftRef.current = back
    setDraft(back)
    setStatus('idle')
    setErrorText('')
  }

  /** 改分类且单位还是旧分类的默认单位时，顺手换成新分类的默认单位 */
  const categoryChanged = (text: string): void => {
    const patch: Partial<Draft> = { category: text }
    const oldDefault = unitOfCategory(draftRef.current.category.trim())
    const nextDefault = unitOfCategory(text.trim())
    if (nextDefault && (!draftRef.current.unit.trim() || draftRef.current.unit.trim() === oldDefault)) {
      patch.unit = nextDefault
    }
    update(patch)
  }

  const keyGuard = (event: KeyboardEvent<HTMLInputElement>): boolean => {
    if (event.nativeEvent.isComposing) return false
    if (event.key === 'Escape') {
      event.preventDefault()
      revert()
      return false
    }
    return true
  }

  const statusDot: Record<RowStatus, string> = {
    idle: 'bg-transparent',
    dirty: 'bg-amber-400',
    saving: 'bg-sky-500 animate-pulse',
    error: 'bg-red-500'
  }

  return (
    <div
      className={`border-t border-slate-100 ${
        drag?.highlight === 'before'
          ? 'shadow-[inset_0_2px_0_0_#1d5db1]'
          : drag?.highlight === 'after'
            ? 'shadow-[inset_0_-2px_0_0_#1d5db1]'
            : ''
      }`}
      onDragOver={drag?.onOver}
      onDragLeave={drag?.onLeave}
      onDrop={drag?.onDrop}
    >
      <div className={`group grid ${ROW_GRID} items-center gap-1 py-0.5 hover:bg-slate-50/70`}>
        <div className="flex min-w-0 items-center gap-0.5">
          {drag ? (
            drag.handle ? (
              <span
                draggable
                title="按住拖动这个分类，整组会一起换位置"
                className="shrink-0 cursor-grab select-none text-[10px] leading-none text-slate-300 hover:text-brand active:cursor-grabbing"
                onDragStart={drag.onStart}
                onDragEnd={drag.onEnd}
              >
                ⠿
              </span>
            ) : (
              <span className="w-[10px] shrink-0" />
            )
          ) : null}
          <input
            value={draft.category}
            list="tower-category-options"
            className={`${cellInput} min-w-0 flex-1`}
            placeholder="分类"
            title={draft.category}
            onChange={(event) => categoryChanged(event.target.value)}
            onBlur={() => void flushRef.current()}
            onKeyDown={(event) => {
              if (!keyGuard(event)) return
              if (event.key === 'Enter') event.currentTarget.blur()
            }}
          />
        </div>
        <input
          value={draft.spec}
          className={cellInput}
          placeholder="规格"
          title={draft.spec}
          onChange={(event) => update({ spec: event.target.value })}
          onBlur={() => void flushRef.current()}
          onKeyDown={(event) => {
            if (!keyGuard(event)) return
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
        />
        <input
          value={draft.qty}
          inputMode="decimal"
          className={`${cellInput} text-right ${status === 'error' ? 'border-red-400' : ''}`}
          placeholder="0"
          onChange={(event) => update({ qty: event.target.value })}
          onBlur={() => void flushRef.current()}
          onKeyDown={(event) => {
            if (!keyGuard(event)) return
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
        />
        <input
          value={draft.unit}
          list="tower-unit-options"
          className={`${cellInput} ${status === 'error' ? 'border-red-400' : ''}`}
          placeholder="单位"
          onChange={(event) => update({ unit: event.target.value })}
          onBlur={() => void flushRef.current()}
          onKeyDown={(event) => keyGuard(event)}
        />
        <input
          value={draft.note}
          className={cellInput}
          placeholder="—"
          title={draft.note}
          onChange={(event) => update({ note: event.target.value })}
          onBlur={() => void flushRef.current()}
          onKeyDown={(event) => {
            if (!keyGuard(event)) return
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
        />
        <div className="flex items-center justify-end gap-1">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDot[status]}`}
            title={
              status === 'error'
                ? errorText
                : status === 'saving'
                  ? '保存中…'
                  : status === 'dirty'
                    ? '还没保存'
                    : ''
            }
          />
          <button
            type="button"
            tabIndex={-1}
            title="删除这一行（可撤销）"
            className="text-[11px] text-slate-300 opacity-0 hover:text-red-500 group-hover:opacity-100"
            onClick={() => {
              deletingRef.current = true
              clearTimer()
              void onDeleted(row).then((done) => {
                if (!done) deletingRef.current = false
              })
            }}
          >
            删
          </button>
        </div>
      </div>
      {status === 'error' && errorText ? (
        <div className="pb-1 pl-1 text-[11px] leading-tight text-red-500">{errorText}</div>
      ) : null}
    </div>
  )
}

interface AddRowProps {
  towerModel: string
  onAdded: (row: Material) => void
}

/** 卡片底部新增一行：点保存才真正入库 */
function AddRow({ towerModel, onAdded }: AddRowProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState<string>('板件')
  const [spec, setSpec] = useState('')
  const [unit, setUnit] = useState('张')
  const [qty, setQty] = useState('1')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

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
        className="mt-1 w-full rounded border border-dashed border-line py-1 text-[12px] text-slate-400 hover:border-brand hover:text-brand"
        onClick={() => setOpen(true)}
      >
        + 添加一行
      </button>
    )
  }

  return (
    <div className="mt-1 rounded border border-line bg-slate-50 p-1.5">
      <div className={`grid ${ROW_GRID} items-center gap-1`}>
        <input
          value={category}
          list="tower-category-options"
          className={cellInput}
          placeholder="分类"
          onChange={(event) => setCategory(event.target.value)}
          onBlur={() => {
            const fixed = unitOfCategory(category.trim())
            if (fixed) setUnit(fixed)
          }}
        />
        <input
          autoFocus
          value={spec}
          className={cellInput}
          placeholder="规格，如 3000*1250*1.8"
          onChange={(event) => setSpec(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') void save()
          }}
        />
        <input
          value={qty}
          inputMode="decimal"
          className={`${cellInput} text-right`}
          onChange={(event) => setQty(event.target.value)}
        />
        <input
          value={unit}
          list="tower-unit-options"
          className={cellInput}
          placeholder="单位"
          onChange={(event) => setUnit(event.target.value)}
        />
        <input
          value={note}
          className={cellInput}
          placeholder="备注"
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      <div className="mt-1 flex items-center justify-end gap-2">
        <button
          type="button"
          className="rounded px-2 py-0.5 text-[12px] text-slate-500 hover:bg-white"
          onClick={() => setOpen(false)}
        >
          取消
        </button>
        <button
          type="button"
          disabled={saving}
          className="rounded bg-brand px-2.5 py-0.5 text-[12px] text-white disabled:opacity-60"
          onClick={() => void save()}
        >
          {saving ? '保存中…' : '保存'}
        </button>
      </div>
      <p className="mt-1 text-[11px] text-slate-400">分类可以直接输入新名字，输一次以后就出现在下拉候选里。</p>
    </div>
  )
}

export default function TowerCards(): JSX.Element {
  const [cards, setCards] = useState<MaterialCard[]>([])
  const [materials, setMaterials] = useState<Material[]>([])
  const [loading, setLoading] = useState(true)
  const [keyword, setKeyword] = useState('')
  const [kind, setKind] = useState<'all' | 'closed' | 'open'>('all')
  const [createOpen, setCreateOpen] = useState(false)
  const [newModel, setNewModel] = useState('')
  const [copyFrom, setCopyFrom] = useState<MaterialCard | null>(null)
  const [copyTo, setCopyTo] = useState('')
  const [removeTarget, setRemoveTarget] = useState<MaterialCard | null>(null)
  const [renameTarget, setRenameTarget] = useState<MaterialCard | null>(null)
  const [renameTo, setRenameTo] = useState('')
  const [recycleOpen, setRecycleOpen] = useState(false)
  const [deletedCards, setDeletedCards] = useState<MaterialCardDeleted[]>([])
  const [purgeConfirmId, setPurgeConfirmId] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [exportDir, setExportDir] = useState('')
  const [transfer, setTransfer] = useState<'all' | 'import' | 'dir' | null>(null)
  const [exportingModel, setExportingModel] = useState<string | null>(null)
  const [exportProgress, setExportProgress] = useState<MaterialExportProgress | null>(null)
  const [undoRow, setUndoRow] = useState<{ row: Material; towerModel: string } | null>(null)
  const undoRowRef = useRef<Material | null>(null)
  const [dragCategory, setDragCategory] = useState<{ cardId: string; category: string } | null>(null)
  const [overRow, setOverRow] = useState<{ cardId: string; category: string; after: boolean } | null>(null)

  const reload = async (): Promise<void> => {
    const [cardResult, materialResult] = await Promise.all([
      window.api.material.cards(),
      window.api.material.list()
    ])
    if (!cardResult.ok) toastError(cardResult.error)
    else setCards(cardResult.data)
    if (!materialResult.ok) toastError(materialResult.error)
    else setMaterials(materialResult.data)
  }

  const loadInitial = async (): Promise<void> => {
    const [cardResult, materialResult, dirResult] = await Promise.all([
      window.api.material.cards(),
      window.api.material.list(),
      window.api.material.exportDir()
    ])
    if (cardResult.ok) setCards(cardResult.data)
    else toastError(cardResult.error)
    if (materialResult.ok) {
      // 只在整页读库时排一次序，之后编辑不动顺序
      const grouped = new Map<string, Material[]>()
      for (const row of materialResult.data) {
        grouped.set(row.towerModel, [...(grouped.get(row.towerModel) ?? []), row])
      }
      const ordered: Material[] = []
      for (const list of grouped.values()) ordered.push(...sortRows(list))
      setMaterials(ordered)
    } else {
      toastError(materialResult.error)
    }
    if (dirResult.ok) setExportDir(dirResult.data)
  }

  useEffect(() => {
    void (async () => {
      setLoading(true)
      await loadInitial()
      setLoading(false)
    })()
  }, [])

  // 全部导出时主进程逐卡推进度，这里只负责显示
  useEffect(() => {
    const off = window.api.material.onExportProgress((progress) => {
      setExportProgress(progress.done < progress.total ? progress : null)
    })
    return off
  }, [])

  // 关窗前的落库由根组件统一处理（@renderer/App），这里不再重复注册

  const rowsOf = useMemo(() => {
    const map = new Map<string, Material[]>()
    for (const row of materials) {
      map.set(row.towerModel, [...(map.get(row.towerModel) ?? []), row])
    }
    return map
  }, [materials])

  /** 分类候选：模板 13 类 + 库里已经用过的自定义分类 */
  const categoryOptions = useMemo(() => {
    const list: string[] = [...CATEGORY_ORDER]
    for (const row of materials) {
      if (!list.includes(row.category)) list.push(row.category)
    }
    return list
  }, [materials])

  /** 把整组分类拖到另一组前面/后面：顺序存到卡片上，下次打开还是这个顺序 */
  const moveCategory = async (
    card: MaterialCard,
    from: string,
    to: string,
    after: boolean
  ): Promise<void> => {
    if (from === to) return
    const rows = sortRows(rowsOf.get(card.towerModel) ?? [], card.categoryOrder)
    const categories = [...new Set(rows.map((row) => row.category))]
    if (!categories.includes(from) || !categories.includes(to)) return
    const next = categories.filter((category) => category !== from)
    const target = next.indexOf(to)
    if (target < 0) return
    next.splice(target + (after ? 1 : 0), 0, from)
    const result = await window.api.material.setCardCategoryOrder(card.id, next)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setCards((prev) => prev.map((item) => (item.id === card.id ? result.data : item)))
  }

  const visibleCards = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    return cards.filter((card) => {
      if (kind === 'closed' && card.kind !== 'closed') return false
      if (kind === 'open' && card.kind !== 'open') return false
      if (!kw) return true
      if (card.towerModel.toLowerCase().includes(kw)) return true
      const rows = rowsOf.get(card.towerModel) ?? []
      return rows.some(
        (row) =>
          row.spec.toLowerCase().includes(kw) ||
          row.category.toLowerCase().includes(kw) ||
          (row.note ?? '').toLowerCase().includes(kw)
      )
    })
  }, [cards, kind, keyword, rowsOf])

  const filtered = keyword.trim() !== '' || kind !== 'all'

  const handleSaved = (next: Material): void => {
    setMaterials((prev) => prev.map((row) => (row.id === next.id ? next : row)))
  }

  const handleAdded = (next: Material): void => {
    setMaterials((prev) => [...prev, next])
    void window.api.material.cards().then((result) => {
      if (result.ok) setCards(result.data)
    })
  }

  const handleDeleted = async (row: Material): Promise<boolean> => {
    const result = await window.api.material.remove(row.id)
    if (!result.ok) {
      toastError(result.error)
      return false
    }
    setMaterials((prev) => prev.filter((item) => item.id !== row.id))
    undoRowRef.current = row
    setUndoRow({ row, towerModel: row.towerModel })
    window.setTimeout(() => {
      if (undoRowRef.current?.id === row.id) {
        undoRowRef.current = null
        setUndoRow(null)
      }
    }, 10000)
    return true
  }

  const undoDelete = async (): Promise<void> => {
    const row = undoRowRef.current
    if (!row) return
    undoRowRef.current = null
    setUndoRow(null)
    const result = await window.api.material.upsert({
      category: row.category,
      towerModel: row.towerModel,
      spec: row.spec,
      unit: row.unit,
      qtyPerTower: row.qtyPerTower,
      note: row.note ?? undefined,
      strict: true
    })
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setMaterials((prev) => [...prev, result.data])
    toastSuccess('已撤销删除')
  }

  const createCard = async (): Promise<void> => {
    const model = newModel.trim()
    if (!model) {
      toastError('先填塔型，如 KBL-500T')
      return
    }
    setBusy(true)
    try {
      const result = await window.api.material.createCard({
        towerModel: model,
        // 先按型号给个初值，建完在卡上一点就能改
        kind: isClosed(model) ? 'closed' : 'open'
      })
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setCreateOpen(false)
      setNewModel('')
      await reload()
      toastSuccess(`已建卡 ${model}`)
    } finally {
      setBusy(false)
    }
  }

  const copyCard = async (): Promise<void> => {
    if (!copyFrom) return
    setBusy(true)
    try {
      const result = await window.api.material.copyCard({ fromModel: copyFrom.towerModel, toModel: copyTo.trim() })
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setCopyFrom(null)
      await reload()
      toastSuccess(`已复制成 ${copyTo.trim()}`)
    } finally {
      setBusy(false)
    }
  }

  const removeCard = async (): Promise<void> => {
    if (!removeTarget) return
    setBusy(true)
    try {
      await flushAllRows()
      const result = await window.api.material.removeCard(removeTarget.id)
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setRemoveTarget(null)
      await reload()
      toastSuccess(`「${removeTarget.towerModel}」已放进回收站，30 天内可以恢复`)
    } finally {
      setBusy(false)
    }
  }

  const renameCard = async (): Promise<void> => {
    if (!renameTarget) return
    const next = renameTo.trim()
    if (!next) {
      toastError('塔型名字不能为空')
      return
    }
    setBusy(true)
    try {
      await flushAllRows()
      const result = await window.api.material.renameCard(renameTarget.id, next)
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setRenameTarget(null)
      await reload()
      toastSuccess(`已改名成 ${next}`)
    } finally {
      setBusy(false)
    }
  }

  const openRecycle = async (): Promise<void> => {
    const result = await window.api.material.deletedCards()
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setDeletedCards(result.data)
    setPurgeConfirmId(null)
    setRecycleOpen(true)
  }

  const restoreCard = async (item: MaterialCardDeleted): Promise<void> => {
    setBusy(true)
    try {
      const result = await window.api.material.restoreCard(item.id)
      if (!result.ok) {
        toastError(result.error)
        return
      }
      const list = await window.api.material.deletedCards()
      if (list.ok) setDeletedCards(list.data)
      await reload()
      toastSuccess(`已恢复「${item.towerModel}」`)
    } finally {
      setBusy(false)
    }
  }

  const purgeCard = async (item: MaterialCardDeleted): Promise<void> => {
    // 彻底删除不可恢复：第一次点只是让按钮变成"确认"，第二次才真删
    if (purgeConfirmId !== item.id) {
      setPurgeConfirmId(item.id)
      return
    }
    setPurgeConfirmId(null)
    setBusy(true)
    try {
      const result = await window.api.material.purgeCard(item.id)
      if (!result.ok) {
        toastError(result.error)
        return
      }
      const list = await window.api.material.deletedCards()
      if (list.ok) setDeletedCards(list.data)
      toastSuccess(`已彻底删除「${item.towerModel}」`)
    } finally {
      setBusy(false)
    }
  }

  /** 开式 / 闭式点一下就切，不再靠型号里有没有 KBL 猜 */
  const toggleKind = async (card: MaterialCard): Promise<void> => {
    const next: 'open' | 'closed' = kindOf(card) === 'closed' ? 'open' : 'closed'
    setBusy(true)
    try {
      const result = await window.api.material.setCardKind(card.id, next)
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setCards((prev) => prev.map((item) => (item.id === card.id ? result.data : item)))
    } finally {
      setBusy(false)
    }
  }

  /** 折叠前先把正在编辑的行落库，不然输入框一卸载，刚敲的内容就没了 */
  const toggleCollapse = async (card: MaterialCard): Promise<void> => {
    await flushAllRows()
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(card.id)) next.delete(card.id)
      else next.add(card.id)
      return next
    })
  }

  const collapseAll = async (): Promise<void> => {
    await flushAllRows()
    if (collapsed.size >= visibleCards.length) setCollapsed(new Set())
    else setCollapsed(new Set(visibleCards.map((card) => card.id)))
  }

  /** 单张卡导出成一个 Excel：先把在编辑的行全部落库，再写文件 */
  const saveCard = async (card: MaterialCard): Promise<void> => {
    setExportingModel(card.towerModel)
    try {
      await flushAllRows()
      const result = await window.api.material.exportCard(card.towerModel)
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setExportDir(result.data.dir)
      toastSuccess(`「${card.towerModel}」已导出 ${result.data.rows} 行到 ${result.data.dir}`)
    } finally {
      setExportingModel(null)
    }
  }

  const exportAll = async (): Promise<void> => {
    setTransfer('all')
    setExportProgress(null)
    try {
      await flushAllRows()
      const result = await window.api.material.exportAll()
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setExportDir(result.data.dir)
      toastSuccess(`已导出 ${result.data.files.length} 张卡，共 ${result.data.rows} 行到 ${result.data.dir}`)
      if (result.data.failed.length > 0) {
        const first = result.data.failed[0]
        toastError(
          `${result.data.failed.length} 个文件没写成：${result.data.failed
            .slice(0, 3)
            .map((item) => item.file)
            .join('、')}${first?.reason ? `（${first.reason}）` : ''}`
        )
      }
    } finally {
      setExportProgress(null)
      setTransfer(null)
    }
  }

  const importFiles = async (): Promise<void> => {
    setTransfer('import')
    try {
      await flushAllRows()
      const result = await window.api.material.importFiles()
      if (!result.ok) {
        toastError(result.error)
        return
      }
      if (!result.data) return
      const data = result.data
      await reload()
      if (data.importedFiles === 0) {
        toastSuccess('已取消导入')
        return
      }
      const summary = data.cards
        .map((item) => `${item.towerModel} ${item.rows} 行${item.created ? '（新建）' : ''}`)
        .join('、')
      toastSuccess(`已导入 ${data.importedFiles} 个文件：${summary}`)
      if (data.warnings.length > 0) toastError(`${data.warnings.length} 处需要看一眼：${data.warnings[0]}`)
      if (data.skipped.length > 0) toastError(`跳过 ${data.skipped.length} 个：${data.skipped[0]?.reason ?? ''}`)
    } finally {
      setTransfer(null)
    }
  }

  const pickDir = async (): Promise<void> => {
    setTransfer('dir')
    try {
      const result = await window.api.material.pickExportDir()
      if (!result.ok) {
        toastError(result.error)
        return
      }
      if (result.data) {
        setExportDir(result.data)
        toastSuccess(`保存目录已切到 ${result.data}`)
      }
    } finally {
      setTransfer(null)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <datalist id="tower-unit-options">
        {UNIT_OPTIONS.map((item) => (
          <option key={item} value={item} />
        ))}
      </datalist>
      <datalist id="tower-category-options">
        {categoryOptions.map((item) => (
          <option key={item} value={item} />
        ))}
      </datalist>

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="page-title">单台用料</div>
        <span className="text-[12px] text-slate-400">
          一个塔型一张卡，只填这套塔单台要用的量；生成采购清单时按台数自动乘
        </span>
        <span className="ml-auto text-[12px] text-slate-400">共 {cards.length} 张卡</span>
        <button type="button" className="btn" disabled={transfer !== null} onClick={() => void importFiles()}>
          {transfer === 'import' ? '导入中…' : '导入 Excel'}
        </button>
        <button type="button" className="btn" disabled={transfer !== null} onClick={() => void exportAll()}>
          {transfer === 'all'
            ? exportProgress
              ? `导出中 ${exportProgress.done}/${exportProgress.total}`
              : '导出中…'
            : '全部导出'}
        </button>
        <button type="button" className="btn" onClick={() => void openRecycle()}>
          回收站
        </button>
        <button type="button" className="btn-primary" onClick={() => setCreateOpen(true)}>
          ＋ 新建塔型
        </button>
      </div>

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <input
          value={keyword}
          placeholder="搜塔型 / 规格 / 分类"
          className="input h-8 w-[240px]"
          onChange={(event) => setKeyword(event.target.value)}
        />
        <div className="flex overflow-hidden rounded-ctl border border-line bg-white text-[12px]">
          {(
            [
              ['all', '全部'],
              ['closed', '闭式'],
              ['open', '开式']
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`px-3 py-[7px] transition-colors ${
                kind === value ? 'bg-brand text-white' : 'text-slate-600 hover:bg-brand-50 hover:text-brand'
              }`}
              onClick={() => setKind(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <span
          className="max-w-[420px] truncate rounded bg-slate-100 px-2 py-1 text-[11px] text-slate-500"
          title={exportDir}
        >
          保存到：{exportDir || '读取中…'}
        </span>
        <button
          type="button"
          className="text-[11px] text-slate-500 hover:text-brand"
          disabled={transfer !== null}
          onClick={() => void pickDir()}
        >
          {transfer === 'dir' ? '选择中…' : '改目录'}
        </button>
        {visibleCards.length > 0 && (
          <button
            type="button"
            className="text-[11px] text-slate-500 hover:text-brand"
            onClick={() => void collapseAll()}
          >
            {collapsed.size >= visibleCards.length ? '全部展开' : '全部折叠'}
          </button>
        )}
        <span className="text-[11px] text-slate-400" title="每个分类第一行前的 ⠿ 可以按住拖动，整组会一起换位置">
          行首 ⠿ 拖动可调分类顺序
        </span>
      </div>

      {undoRow !== null && (
        <div className="mb-2 flex items-center gap-2 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-800">
          <span className="truncate">
            已删除 {undoRow.towerModel} · {undoRow.row.category} {undoRow.row.spec}
          </span>
          <button
            type="button"
            className="ml-auto shrink-0 rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px] text-amber-800 hover:bg-amber-100"
            onClick={() => void undoDelete()}
          >
            撤销
          </button>
        </div>
      )}

      {loading ? (
        <div className="py-10 text-center text-[12px] text-slate-400">正在读卡片…</div>
      ) : visibleCards.length === 0 ? (
        filtered ? (
          <EmptyState
            title="没有找到匹配的卡片"
            description="换个关键词，或者把筛选切回「全部」再看看"
            action={
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setKeyword('')
                  setKind('all')
                }}
              >
                清空搜索和筛选
              </button>
            }
          />
        ) : (
          <EmptyState
            title="还没有单台用料卡"
            description="点右上角「+ 新建塔型」建一张，然后把这套塔单台要用的板件、风机、填料、冷却器一行行填进去"
          />
        )
      ) : (
        <div className="grid items-start gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {visibleCards.map((card) => {
            const rows = sortRows(rowsOf.get(card.towerModel) ?? [], card.categoryOrder)
            const byUnit = new Map<string, number>()
            let missing = 0
            for (const row of rows) {
              if (row.qtyPerTower === null) {
                missing += 1
                continue
              }
              const unit = row.unit || '件'
              byUnit.set(unit, (byUnit.get(unit) ?? 0) + row.qtyPerTower)
            }
            const unitText = [...byUnit.entries()]
              .map(([unit, total]) => `${unit} ${Number(total.toFixed(2))}`)
              .join(' / ')
            const summary = [
              `${rows.length} 项`,
              unitText || '',
              missing > 0 ? `缺数量 ${missing} 项` : ''
            ]
              .filter((item) => item !== '')
              .join(' · ')
            const folded = collapsed.has(card.id)
            return (
              <section
                key={card.id}
                className="rounded-card border border-line bg-white p-3 shadow-card transition-shadow hover:shadow-pop"
              >
                <div className="mb-2 flex items-center gap-2">
                  <button
                    type="button"
                    className="shrink-0 text-[11px] text-slate-400 transition-colors hover:text-brand"
                    title={folded ? '展开这张卡' : '收起这张卡'}
                    onClick={() => void toggleCollapse(card)}
                  >
                    {folded ? '▸' : '▾'}
                  </button>
                  <span className="text-[14px] font-semibold tracking-[-0.2px] text-slate-800">{card.towerModel}</span>
                  <button
                    type="button"
                    className={`rounded-full border px-2 py-[1px] text-[11px] transition-colors ${
                      kindOf(card) === 'closed'
                        ? 'border-brand/20 bg-brand-50 text-brand hover:bg-brand-100'
                        : 'border-[#bfe6cf] bg-[#eef9f2] text-[#1e7a3f] hover:bg-[#e2f4ea]'
                    }`}
                    title="点一下切换开式 / 闭式"
                    onClick={() => void toggleKind(card)}
                  >
                    {kindOf(card) === 'closed' ? '闭式' : '开式'}
                  </button>
                  <span
                    className="max-w-[300px] truncate rounded-full bg-slate-50 px-2 py-[2px] text-[11px] text-slate-500"
                    title={summary}
                  >
                    {summary}
                  </span>
                  <span className="ml-auto flex shrink-0 items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      className="text-slate-400 hover:text-brand"
                      onClick={() => {
                        setRenameTarget(card)
                        setRenameTo(card.towerModel)
                      }}
                    >
                      改名
                    </button>
                    <button
                      type="button"
                      className="text-slate-400 hover:text-brand"
                      onClick={() => {
                        setCopyFrom(card)
                        setCopyTo(`${card.towerModel}-B`)
                      }}
                    >
                      复制
                    </button>
                    <button
                      type="button"
                      className="text-brand hover:underline disabled:opacity-50"
                      title="把这张卡导出成一个 Excel（每种塔型一个文件）"
                      disabled={exportingModel !== null || transfer !== null}
                      onClick={() => void saveCard(card)}
                    >
                      {exportingModel === card.towerModel ? '导出中…' : '导出 Excel'}
                    </button>
                    <button
                      type="button"
                      className="text-slate-400 hover:text-red-500"
                      onClick={() => setRemoveTarget(card)}
                    >
                      删除
                    </button>
                  </span>
                </div>

                {folded ? (
                  <div className="border-t border-slate-100 pt-1.5 text-[11px] text-slate-400">
                    已收起 · {rows.length} 项
                  </div>
                ) : (
                  <>
                    <div className={`grid ${ROW_GRID} gap-1 border-b border-slate-200 pb-1 text-[11px] text-slate-400`}>
                      <span>分类</span>
                      <span>规格</span>
                      <span className="text-right">单台数量</span>
                      <span>单位</span>
                      <span>备注</span>
                      <span />
                    </div>

                    {rows.length === 0 ? (
                      <div className="py-3 text-center text-[12px] text-slate-400">卡里还没物料，点下面加一行</div>
                    ) : (
                      rows.map((row, index) => {
                        const first = index === 0 || rows[index - 1].category !== row.category
                        const dragging = dragCategory?.cardId === card.id && dragCategory.category === row.category
                        const drop = overRow?.cardId === card.id && overRow.category === row.category ? overRow.after : null
                        return (
                          <RowEditor
                            key={row.id}
                            row={row}
                            onSaved={handleSaved}
                            onDeleted={handleDeleted}
                            drag={{
                              handle: first,
                              onStart: (event) => {
                                event.dataTransfer.effectAllowed = 'move'
                                event.dataTransfer.setData('text/plain', row.category)
                                setDragCategory({ cardId: card.id, category: row.category })
                              },
                              onEnd: () => {
                                setDragCategory(null)
                                setOverRow(null)
                              },
                              onOver: (event) => {
                                if (!dragCategory || dragCategory.cardId !== card.id) return
                                event.preventDefault()
                                const rect = event.currentTarget.getBoundingClientRect()
                                const after = event.clientY > rect.top + rect.height / 2
                                setOverRow({ cardId: card.id, category: row.category, after })
                              },
                              onLeave: () => setOverRow(null),
                              onDrop: (event) => {
                                if (!dragCategory || dragCategory.cardId !== card.id) return
                                event.preventDefault()
                                const rect = event.currentTarget.getBoundingClientRect()
                                const after = event.clientY > rect.top + rect.height / 2
                                const from = dragCategory.category
                                setDragCategory(null)
                                setOverRow(null)
                                void moveCategory(card, from, row.category, after)
                              },
                              highlight: drop === null || dragging ? 'none' : drop ? 'after' : 'before'
                            }}
                          />
                        )
                      })
                    )}

                    <AddRow towerModel={card.towerModel} onAdded={handleAdded} />
                  </>
                )}
              </section>
            )
          })}
        </div>
      )}

      <Modal
        open={createOpen}
        title="新建单台用料卡"
        width={420}
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button
              type="button"
              className="btn"
              onClick={() => setCreateOpen(false)}
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              className="btn-primary"
              onClick={() => void createCard()}
            >
              建卡
            </button>
          </>
        }
      >
        <label className="block text-[12px] text-slate-500">塔型</label>
        <input
          autoFocus
          value={newModel}
          placeholder="如 KBL-500T、400K-C"
          className="mt-1 w-full rounded border border-line px-2.5 py-1.5 text-[12px] outline-none focus:border-brand"
          onChange={(event) => setNewModel(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') void createCard()
          }}
        />
        <p className="mt-2 text-[11px] leading-5 text-slate-400">
          名字要和合同里识别出来的型号对得上，生成草稿时按这个名字找卡；同一吨位不同配置就起成不同名字。
        </p>
      </Modal>

      <Modal
        open={copyFrom !== null}
        title="复制这张卡"
        width={420}
        onClose={() => setCopyFrom(null)}
        footer={
          <>
            <button
              type="button"
              className="btn"
              onClick={() => setCopyFrom(null)}
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              className="btn-primary"
              onClick={() => void copyCard()}
            >
              复制
            </button>
          </>
        }
      >
        <p className="text-[12px] text-slate-500">
          把「{copyFrom?.towerModel}」的 {copyFrom?.itemCount ?? 0} 项物料复制成一张新卡，数量原样带过去。
        </p>
        <input
          autoFocus
          value={copyTo}
          className="mt-2 w-full rounded border border-line px-2.5 py-1.5 text-[12px] outline-none focus:border-brand"
          onChange={(event) => setCopyTo(event.target.value)}
        />
      </Modal>

      <Modal
        open={renameTarget !== null}
        title="改这张卡的名字"
        width={420}
        onClose={() => setRenameTarget(null)}
        footer={
          <>
            <button
              type="button"
              className="btn"
              onClick={() => setRenameTarget(null)}
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              className="btn-primary"
              onClick={() => void renameCard()}
            >
              改名
            </button>
          </>
        }
      >
        <p className="text-[12px] text-slate-500">
          卡里的 {renameTarget?.itemCount ?? 0} 项物料跟着一起改到新名字，数量不变。已经生成的订单明细不受影响。
        </p>
        <input
          autoFocus
          value={renameTo}
          className="mt-2 w-full rounded border border-line px-2.5 py-1.5 text-[12px] outline-none focus:border-brand"
          onChange={(event) => setRenameTo(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') void renameCard()
          }}
        />
        <p className="mt-2 text-[11px] leading-5 text-slate-400">
          已导出的 Excel 文件名不会自动改，需要重新导出一次。
        </p>
      </Modal>

      <Modal
        open={removeTarget !== null}
        title="删除这张卡"
        width={420}
        onClose={() => setRemoveTarget(null)}
        footer={
          <>
            <button
              type="button"
              className="btn"
              onClick={() => setRemoveTarget(null)}
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              className="rounded bg-red-500 px-3 py-1.5 text-[12px] text-white disabled:opacity-60"
              onClick={() => void removeCard()}
            >
              放进回收站
            </button>
          </>
        }
      >
        <p className="text-[12px] leading-6 text-slate-600">
          删除「{removeTarget?.towerModel}」这张卡，卡里的 {removeTarget?.itemCount ?? 0} 项单台用料会一起停用。
          30 天内在「回收站」里可以恢复；已经生成的订单明细不受影响。
        </p>
      </Modal>

      <Modal
        open={recycleOpen}
        title="回收站"
        width={560}
        onClose={() => setRecycleOpen(false)}
        footer={
          <button
            type="button"
            className="rounded border border-line px-3 py-1.5 text-[12px] text-slate-600 hover:bg-slate-50"
            onClick={() => setRecycleOpen(false)}
          >
            关闭
          </button>
        }
      >
        {deletedCards.length === 0 ? (
          <p className="py-6 text-center text-[12px] text-slate-400">回收站是空的。删掉的卡片会在这里留 30 天。</p>
        ) : (
          <div className="max-h-[420px] overflow-auto">
            <table className="w-full text-[12px]">
              <thead className="text-[11px] text-slate-400">
                <tr className="border-b border-slate-200">
                  <th className="py-1 text-left font-normal">塔型</th>
                  <th className="py-1 text-right font-normal">行数</th>
                  <th className="py-1 text-left font-normal">删除时间</th>
                  <th className="py-1 text-right font-normal">操作</th>
                </tr>
              </thead>
              <tbody>
                {deletedCards.map((item) => (
                  <tr key={item.id} className="border-b border-slate-100">
                    <td className="py-1.5 text-slate-700">{item.towerModel}</td>
                    <td className="py-1.5 text-right text-slate-500">{item.itemCount}</td>
                    <td className="py-1.5 text-slate-500">{formatDateTime(item.deletedAt)}</td>
                    <td className="py-1.5 text-right">
                      <button
                        type="button"
                        disabled={busy}
                        className="text-brand hover:underline disabled:opacity-50"
                        onClick={() => void restoreCard(item)}
                      >
                        恢复
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className={
                          purgeConfirmId === item.id
                            ? 'ml-3 font-medium text-red-600 hover:underline disabled:opacity-50'
                            : 'ml-3 text-slate-400 hover:text-red-500 disabled:opacity-50'
                        }
                        title="彻底删除后不可恢复，卡里的用料也一起删掉"
                        onClick={() => void purgeCard(item)}
                      >
                        {purgeConfirmId === item.id ? '再点一次彻底删除' : '彻底删除'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </div>
  )
}
