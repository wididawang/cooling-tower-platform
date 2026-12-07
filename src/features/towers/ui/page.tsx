import { useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { Material, MaterialCard, MaterialCardDeleted, MaterialExportProgress } from '@shared/types'
import EmptyState from '@renderer/components/EmptyState'
import Modal from '@renderer/components/Modal'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatDateTime } from '@renderer/utils/format'
import { flushAllRows, registerRowFlusher } from '@renderer/utils/rowFlush'
import { CATEGORY_ORDER, qtyProblem, unitOfCategory } from '@features/purchase/main/categories'

const UNIT_OPTIONS = ['张', '件', '套', '根', '台', '米', '个']

/** 列顺序：分类 / 规格 / 单台数量 / 单位 / 备注 / 状态 + 复制/删 */
const ROW_GRID =
  'grid-cols-[84px_minmax(96px,1.5fr)_56px_40px_minmax(54px,1fr)_56px]'

/** 搜索和查重统一口径：全角转半角、乘号统一成 *、去掉所有空白、转小写 */
function searchKey(text: string): string {
  return text
    .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\u3000\s]+/g, '')
    .replace(/[×✕✖]/g, '*')
    .toLowerCase()
}

/** 搜索框里的词：空格分隔，几个词要同时出现在卡片名（塔型）里 */
function parseTokens(keyword: string): string[] {
  return keyword
    .split(/[\s\u3000]+/)
    .map((item) => searchKey(item))
    .filter((item) => item !== '')
}

/** 卡片名（塔型）本身就带上了所有搜索词：这张卡算命中 */
function modelHitsAll(modelKey: string, tokens: string[]): boolean {
  return tokens.length > 0 && tokens.every((token) => modelKey.includes(token))
}

/** 按单位分别合计，避免把件和张加成一个假数 */
function unitSummary(rows: Material[]): { text: string; missing: number; unitCount: number } {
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
  return {
    text: [...byUnit.entries()].map(([unit, total]) => `${unit} ${Number(total.toFixed(2))}`).join(' / '),
    missing,
    unitCount: byUnit.size
  }
}

/** 停下来多久自动存一次；失焦会立刻存，所以这只是兜底 */
const AUTOSAVE_MS = 900

/** 关程序再打开也保持哪些卡是收起的 */
const COLLAPSED_KEY = 'cooling.towers.collapsedCards'

function readCollapsed(): Set<string> {
  try {
    const raw = window.localStorage.getItem(COLLAPSED_KEY)
    if (!raw) return new Set()
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((item): item is string => typeof item === 'string'))
  } catch {
    return new Set()
  }
}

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

/** 分类按卡自己的顺序排；没拖过就按模板默认顺序；同一分类里按规格排（数字按数值比，1220*2 不会跑到 1220*10 后面） */
function sortRows(rows: Material[], order: string[] = []): Material[] {
  return [...rows].sort(
    (a, b) =>
      rankOf(a.category, order) - rankOf(b.category, order) ||
      a.spec.localeCompare(b.spec, 'zh-CN', { numeric: true })
  )
}

const cellInput =
  'w-full min-w-0 rounded border border-transparent bg-transparent px-1 py-0.5 text-[12px] text-slate-700 outline-none hover:border-line focus:border-brand focus:bg-white'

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
  /** 复制这一行：弹出来预填，改个规格就是新行 */
  onCopy?: (row: Material) => void
}

/**
 * 一行物料：点哪个格子改哪个。
 * 改动停下来 0.9 秒自动存、失焦立刻存；保存期间继续输入会在这次存完后补存一次，不会丢字。
 * 改分类/规格走单条 UPDATE，行 id 不变，所以按 Tab 能顺着往下填。
 */
function RowEditor({ row, onSaved, onDeleted, drag, onCopy }: RowEditorProps): JSX.Element {
  const [draft, setDraft] = useState<Draft>(() => draftOf(row))
  const [status, setStatus] = useState<RowStatus>('idle')
  const [errorText, setErrorText] = useState('')
  /** 删除要点两次：第一次只把按钮变成「确认删？」，两秒内再点才真删，防误触 */
  const [confirmDelete, setConfirmDelete] = useState(false)
  const confirmTimerRef = useRef<number | null>(null)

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

  const keyGuard = (event: ReactKeyboardEvent<HTMLInputElement>): boolean => {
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
  const emptyQty = draft.qty.trim() === ''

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
          className={`${cellInput} text-right ${
            status === 'error' ? 'border-red-400' : emptyQty ? '!border-amber-300 !bg-amber-50/30' : ''
          }`}
          placeholder="—"
          title={emptyQty ? '单台数量还没填' : undefined}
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
          onKeyDown={(event) => {
            if (!keyGuard(event)) return
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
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
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              status === 'idle' && emptyQty ? 'bg-amber-400' : statusDot[status]
            }`}
            title={
              status === 'error'
                ? errorText
                : status === 'saving'
                  ? '保存中…'
                  : status === 'dirty'
                    ? '还没保存'
                    : emptyQty
                      ? '单台数量还没填'
                      : ''
            }
          />
          <button
            type="button"
            tabIndex={-1}
            title="复制这一行（改个规格就是新行）"
            className="text-[11px] text-slate-300 opacity-0 hover:text-brand group-hover:opacity-100"
            onClick={() => onCopy?.(row)}
          >
            复制
          </button>
          <button
            type="button"
            tabIndex={-1}
            title={confirmDelete ? '再点一次就删掉这一行（还能撤销）' : '删除这一行（可撤销）'}
            className={`text-[11px] ${
              confirmDelete
                ? 'font-medium text-red-500'
                : 'text-slate-300 opacity-0 hover:text-red-500 group-hover:opacity-100'
            }`}
            onClick={() => {
              if (!confirmDelete) {
                setConfirmDelete(true)
                if (confirmTimerRef.current !== null) window.clearTimeout(confirmTimerRef.current)
                confirmTimerRef.current = window.setTimeout(() => setConfirmDelete(false), 2000)
                return
              }
              if (confirmTimerRef.current !== null) {
                window.clearTimeout(confirmTimerRef.current)
                confirmTimerRef.current = null
              }
              setConfirmDelete(false)
              deletingRef.current = true
              clearTimer()
              void onDeleted(row).then((done) => {
                if (!done) deletingRef.current = false
              })
            }}
          >
            {confirmDelete ? '确认删？' : '删'}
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
function AddRow({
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
      window.setTimeout(() => specRef.current?.focus(), 0)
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
          value={category}
          list="tower-category-options"
          className={cellInput}
          placeholder="分类"
          onChange={(event) => setCategory(event.target.value)}
          onKeyDown={submitOnEnter}
          onBlur={() => {
            const fixed = unitOfCategory(category.trim())
            if (fixed) setUnit(fixed)
          }}
        />
        <input
          ref={specRef}
          autoFocus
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

interface DuplicateRowProps {
  source: Material | null
  /** 本卡已有规格，和分组加行同一套查重口径 */
  existingSpecs: string[]
  onClose: () => void
  onAdded: (row: Material) => void
}

/** 复制一行：分类/单位/数量/备注原样带过来，规格改成不一样的再存 */
function DuplicateRowModal({ source, existingSpecs, onClose, onAdded }: DuplicateRowProps): JSX.Element {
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

export default function TowerCards(): JSX.Element {
  const [cards, setCards] = useState<MaterialCard[]>([])
  const [materials, setMaterials] = useState<Material[]>([])
  const [loading, setLoading] = useState(true)
  const [keyword, setKeyword] = useState('')
  /**
   * keyword 是搜索框里正在打的字（即时回显），query 是真正拿去筛选和重排的口径。
   * 中间隔 220ms：敲字时只更新输入框，等手停下来才筛一次。
   * 不这么做的话，每敲一个字符就会把全页卡片摊开、挂上百行，重渲染跟不上手速，
   * 输入框里的字会被状态回写盖掉，看上去像「卡住不动、得再点一下」。
   */
  const [query, setQuery] = useState('')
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
  /** 上次导出没写成的文件，点「看明细」才展开 */
  const [failedExports, setFailedExports] = useState<{ file: string; reason: string }[]>([])
  const [failedOpen, setFailedOpen] = useState(false)
  /** 导出后发现的旧文件：列给用户看，点「删除」才动手 */
  const [cleanupPrompt, setCleanupPrompt] = useState<{
    dir: string
    /** 本次写成的文件 + 没写成但目标路径不能删的占位，用来保护最新版本 */
    keepFiles: string[]
    /** 本次真正导出的文件数，弹窗里显示用 */
    exported: number
    previous: string[]
  } | null>(null)
  const [cleaning, setCleaning] = useState(false)
  const [collapsed, setCollapsed] = useState<Set<string>>(() => readCollapsed())

  // 手停下来 220ms 才把搜索词交给筛选；敲字期间界面不重排，输入才连贯
  useEffect(() => {
    if (keyword === query) return
    const timer = window.setTimeout(() => setQuery(keyword), 220)
    return () => window.clearTimeout(timer)
  }, [keyword, query])
  const [cardMenu, setCardMenu] = useState<string | null>(null)
  const [summaryCard, setSummaryCard] = useState<string | null>(null)
  const [categoryUndo, setCategoryUndo] = useState<{
    cardId: string
    towerModel: string
    previous: string[]
  } | null>(null)
  const [columnCount, setColumnCount] = useState<number>(() =>
    typeof window === 'undefined' ? 2 : window.innerWidth >= 1660 ? 3 : window.innerWidth >= 1200 ? 2 : 1
  )
  const [missingScope, setMissingScope] = useState<Set<string>>(new Set())
  /** 卡头「缺 N 项」只筛这一张卡；顶部按钮仍是全页 */
  const [missingCardId, setMissingCardId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [exportDir, setExportDir] = useState('')
  const [transfer, setTransfer] = useState<'all' | 'visible' | 'import' | 'dir' | null>(null)
  const [exportingModel, setExportingModel] = useState<string | null>(null)
  const [exportProgress, setExportProgress] = useState<MaterialExportProgress | null>(null)
  const [visibleProgress, setVisibleProgress] = useState<{ done: number; total: number } | null>(null)
  const [undoRow, setUndoRow] = useState<{ row: Material; towerModel: string } | null>(null)
  const [undoingDelete, setUndoingDelete] = useState(false)
  const undoRowRef = useRef<Material | null>(null)
  const [dragCategory, setDragCategory] = useState<{ cardId: string; category: string } | null>(null)
  const [overRow, setOverRow] = useState<{ cardId: string; category: string; after: boolean } | null>(null)
  const [missingOnly, setMissingOnly] = useState(false)
  const [inlineAdd, setInlineAdd] = useState<{ cardId: string; category: string } | null>(null)
  const [copyRow, setCopyRow] = useState<Material | null>(null)
  /** 新建/复制/改名/恢复后滚过去并闪一下，不然新卡可能落在榜单最下面 */
  const [focusCardId, setFocusCardId] = useState<string | null>(null)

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

  // 回收站的「彻底删除」点一次只是变成确认，3 秒不再点就自动复位，免得一直挂在那儿
  useEffect(() => {
    if (purgeConfirmId === null) return
    const timer = window.setTimeout(() => setPurgeConfirmId(null), 3000)
    return () => window.clearTimeout(timer)
  }, [purgeConfirmId])

  // 全部导出时主进程逐卡推进度，这里只负责显示
  useEffect(() => {
    const off = window.api.material.onExportProgress((progress) => {
      setExportProgress(progress.done < progress.total ? progress : null)
    })
    return off
  }, [])

  // 关窗前的落库由根组件统一处理（@renderer/App），这里不再重复注册

  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed]))
    } catch {
      // 本地存储不可用就只维持本次会话
    }
  }, [collapsed])

  // 老版本可能存了好几张同时展开；读库后把多出来的收起来，保证一屏只开一张
  const normalizedOpenRef = useRef(false)
  useEffect(() => {
    if (normalizedOpenRef.current || cards.length === 0) return
    normalizedOpenRef.current = true
    const openCards = cards.filter((card) => !collapsed.has(card.id))
    if (openCards.length <= 1) return
    setCollapsed((prev) => {
      const next = new Set(prev)
      for (const card of openCards.slice(1)) next.add(card.id)
      return next
    })
  }, [cards, collapsed])

  // 闭式/开式、缺数量这类筛选会让要看的行藏在收起态里，进筛选时先摊开，退出还原；
  // 搜索只筛卡片名，不动折叠状态
  const filterSig = `${kind}\u0001${missingOnly ? '1' : '0'}`
  const lastFilterSig = useRef(filterSig)
  const preFilterCollapsed = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (lastFilterSig.current === filterSig) return
    lastFilterSig.current = filterSig
    if (missingOnly || kind !== 'all') {
      setCollapsed((prev) => {
        if (preFilterCollapsed.current === null) preFilterCollapsed.current = new Set(prev)
        return prev.size === 0 ? prev : new Set<string>()
      })
      return
    }
    const back = preFilterCollapsed.current
    preFilterCollapsed.current = null
    if (back !== null) setCollapsed(back)
  }, [filterSig, missingOnly, kind])

  /**
   * 手风琴切换会连带收起别的卡，被点的那张会被顶上或顶下。
   * 这里把它钉回原来的屏幕高度，眼睛不用重新找。
   */
  const collapseAnchor = useRef<{ id: string; top: number } | null>(null)
  useEffect(() => {
    const anchor = collapseAnchor.current
    if (anchor === null) return
    collapseAnchor.current = null
    const frame = window.requestAnimationFrame(() => {
      const node = document.querySelector(`[data-card-id="${anchor.id}"]`)
      if (node === null) return
      const delta = node.getBoundingClientRect().top - anchor.top
      if (Math.abs(delta) <= 2) return
      // 页面滚动在 main 里，不是 window，往上一层找能滚的容器
      let scroller: HTMLElement | null = node.parentElement
      while (scroller !== null) {
        const overflowY = window.getComputedStyle(scroller).overflowY
        if ((overflowY === 'auto' || overflowY === 'scroll') && scroller.scrollHeight > scroller.clientHeight) break
        scroller = scroller.parentElement
      }
      if (scroller === null) return
      const max = scroller.scrollHeight - scroller.clientHeight
      scroller.scrollTop = Math.min(Math.max(scroller.scrollTop + delta, 0), max)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [collapsed])

  useEffect(() => {
    const updateColumns = (): void => {
      setColumnCount(window.innerWidth >= 1660 ? 3 : window.innerWidth >= 1200 ? 2 : 1)
    }
    updateColumns()
    window.addEventListener('resize', updateColumns)
    return () => window.removeEventListener('resize', updateColumns)
  }, [])

  // 卡头“更多”和单位明细都靠点击空白 / Esc 收起
  useEffect(() => {
    if (cardMenu === null && summaryCard === null) return
    const close = (event: MouseEvent): void => {
      if (!(event.target instanceof Element)) return
      if (event.target.closest('[data-card-menu], [data-summary-card]')) return
      setCardMenu(null)
      setSummaryCard(null)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setCardMenu(null)
        setSummaryCard(null)
      }
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [cardMenu, summaryCard])

  useEffect(() => {
    if (categoryUndo === null) return
    const timer = window.setTimeout(() => setCategoryUndo(null), 10000)
    return () => window.clearTimeout(timer)
  }, [categoryUndo])

  const rowsOf = useMemo(() => {
    const map = new Map<string, Material[]>()
    for (const row of materials) {
      map.set(row.towerModel, [...(map.get(row.towerModel) ?? []), row])
    }
    return map
  }, [materials])

  // 卡级「缺 N 项」筛完、数量补齐后按钮就没了，得自动退出，不然会卡在只剩一行
  useEffect(() => {
    if (missingCardId === null) return
    const card = cards.find((item) => item.id === missingCardId)
    if (!card) {
      setMissingCardId(null)
      return
    }
    const rows = rowsOf.get(card.towerModel) ?? []
    if (!rows.some((row) => row.qtyPerTower === null)) setMissingCardId(null)
  }, [missingCardId, cards, rowsOf])

  // 新卡落地后滚到它身上并高亮两秒，省得自己在长榜单里找
  useEffect(() => {
    if (focusCardId === null) return
    const scrollTimer = window.setTimeout(() => {
      document
        .querySelector(`[data-card-id="${focusCardId}"]`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }, 120)
    const clearTimer = window.setTimeout(() => setFocusCardId(null), 2400)
    return () => {
      window.clearTimeout(scrollTimer)
      window.clearTimeout(clearTimer)
    }
  }, [focusCardId])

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
    setCategoryUndo({ cardId: card.id, towerModel: card.towerModel, previous: [...card.categoryOrder] })
  }

  const undoCategoryOrder = async (): Promise<void> => {
    if (categoryUndo === null) return
    const result = await window.api.material.setCardCategoryOrder(
      categoryUndo.cardId,
      categoryUndo.previous
    )
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setCards((prev) => prev.map((item) => (item.id === categoryUndo.cardId ? result.data : item)))
    setCategoryUndo(null)
    toastSuccess('分类顺序已撤销')
  }

  const resetCategoryOrder = async (card: MaterialCard): Promise<void> => {
    if (card.categoryOrder.length === 0) return
    const result = await window.api.material.setCardCategoryOrder(card.id, [])
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setCards((prev) => prev.map((item) => (item.id === card.id ? result.data : item)))
    setCategoryUndo({ cardId: card.id, towerModel: card.towerModel, previous: [...card.categoryOrder] })
    setCardMenu(null)
    toastSuccess(`${card.towerModel} 分类顺序已恢复默认`)
  }

  const toggleMissing = (): void => {
    setMissingCardId(null)
    if (missingOnly) {
      setMissingOnly(false)
      return
    }
    setMissingScope(new Set(materials.filter((row) => row.qtyPerTower === null).map((row) => row.id)))
    setMissingOnly(true)
  }

  /** 卡头「缺 N 项」：只筛这一张卡，同时只让这张卡开着 */
  const toggleCardMissing = (cardId: string): void => {
    if (missingCardId === cardId) {
      setMissingCardId(null)
      return
    }
    setMissingOnly(false)
    setMissingScope(new Set(materials.filter((row) => row.qtyPerTower === null).map((row) => row.id)))
    setMissingCardId(cardId)
    setCollapsed((prev) => {
      const next = new Set(prev)
      for (const item of cards) next.add(item.id)
      next.delete(cardId)
      return next
    })
  }

  const clearSearch = (): void => {
    setKeyword('')
    setQuery('')
  }

  /** 新建/复制/改名/恢复后：先撤掉所有筛选，保证新卡一定看得见，再滚过去 */
  const revealCard = (id: string): void => {
    clearSearch()
    setKind('all')
    setMissingOnly(false)
    setMissingCardId(null)
    setMissingScope(new Set())
    setFocusCardId(id)
    // 新卡要直接摊开才看得见内容，其它卡跟着收起来
    setCollapsed((prev) => {
      const next = new Set(prev)
      for (const card of cards) next.add(card.id)
      next.delete(id)
      return next
    })
  }

  const tokens = useMemo(() => parseTokens(query), [query])

  const visibleCards = useMemo(() => {
    return cards.filter((card) => {
      // 和卡头显示同一口径：老卡 kind 为空时按型号兜底，不然会「显示闭式却筛不出来」
      const cardKind = kindOf(card)
      if (kind === 'closed' && cardKind !== 'closed') return false
      if (kind === 'open' && cardKind !== 'open') return false
      const rows = rowsOf.get(card.towerModel) ?? []
      if (missingOnly && !rows.some((row) => missingScope.has(row.id))) return false
      // 搜索只认卡片名（塔型），行里的分类 / 规格 / 备注不参与检索
      if (tokens.length === 0) return true
      return modelHitsAll(searchKey(card.towerModel), tokens)
    })
  }, [cards, kind, tokens, rowsOf, missingOnly, missingScope])

  const missingTotal = useMemo(
    () => materials.filter((row) => row.qtyPerTower === null).length,
    [materials]
  )

  const filtered = query.trim() !== '' || kind !== 'all' || missingOnly || missingCardId !== null

  /** 筛选时顶上不该还写全量行数——按当前真正摊在屏幕上的行数算 */
  const shownRowCount = useMemo(() => {
    if (!filtered) return materials.length
    let total = 0
    for (const card of visibleCards) {
      let rows = rowsOf.get(card.towerModel) ?? []
      if (missingOnly || missingCardId === card.id) rows = rows.filter((row) => missingScope.has(row.id))
      total += rows.length
    }
    return total
  }, [filtered, materials.length, visibleCards, rowsOf, missingOnly, missingCardId, missingScope])

  /** 行数变了就把卡片项数拉新，复制/删除弹窗里显示的才是真数 */
  const refreshCards = async (): Promise<void> => {
    const result = await window.api.material.cards()
    if (result.ok) setCards(result.data)
  }

  const handleSaved = (next: Material): void => {
    setMaterials((prev) => prev.map((row) => (row.id === next.id ? next : row)))
  }

  const handleAdded = (next: Material): void => {
    setMaterials((prev) => [...prev, next])
    void refreshCards()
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
    await refreshCards()
    return true
  }

  const undoDelete = async (): Promise<void> => {
    const row = undoRowRef.current
    if (!row || undoingDelete) return
    setUndoingDelete(true)
    try {
      const result = await window.api.material.upsert({
        category: row.category,
        towerModel: row.towerModel,
        spec: row.spec,
        unit: row.unit,
        qtyPerTower: row.qtyPerTower,
        note: row.note ?? undefined,
        strict: true
      })
      // 失败就保留浮条，别把唯一的撤销入口收掉
      if (!result.ok) {
        toastError(result.error)
        return
      }
      undoRowRef.current = null
      setUndoRow(null)
      setMaterials((prev) => [...prev, result.data])
      await refreshCards()
      toastSuccess('已撤销删除')
    } finally {
      setUndoingDelete(false)
    }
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
      revealCard(result.data.id)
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
      revealCard(result.data.id)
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
      revealCard(result.data.id)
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
      setRecycleOpen(false)
      revealCard(item.id)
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

  /**
   * 开合一张卡：点收起的就只开这一张（别的自动收起），点开着的就把它自己收起来。
   * 这样点开新卡时一屏只有一张摊开，点自己也不会牵连别的卡。
   */
  const toggleCollapse = async (card: MaterialCard): Promise<void> => {
    await flushAllRows()
    const node = document.querySelector(`[data-card-id="${card.id}"]`)
    if (node !== null) {
      collapseAnchor.current = { id: card.id, top: node.getBoundingClientRect().top }
    }
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (!prev.has(card.id)) {
        // 这张本来是开着的：只收它自己，不牵连别的卡
        next.add(card.id)
        return next
      }
      // 这张是收起的：展开它，其余全部收起
      for (const item of visibleCards) next.add(item.id)
      next.delete(card.id)
      return next
    })
  }

  const setAllCollapsed = async (expand: boolean): Promise<void> => {
    await flushAllRows()
    setCollapsed((prev) => {
      const next = new Set(prev)
      for (const card of visibleCards) {
        if (expand) next.delete(card.id)
        else next.add(card.id)
      }
      return next
    })
  }

  /** 导出后查一下目录里有没有旧版本；有就弹窗等用户决定删不删，不自动动手 */
  const checkOldExports = async (
    keepFiles: string[],
    models: string[] | null,
    exported: number
  ): Promise<boolean> => {
    const result = await window.api.material.oldExports({ keepFiles, models })
    if (!result.ok) {
      toastError(`查旧导出文件失败：${result.error}`)
      return false
    }
    if (result.data.files.length > 0) {
      setCleanupPrompt({ dir: result.data.dir, keepFiles, exported, previous: result.data.files })
      return true
    }
    return false
  }

  const cleanupOldExports = async (): Promise<void> => {
    if (!cleanupPrompt) return
    setCleaning(true)
    const result = await window.api.material.cleanupOldExports({
      keepFiles: cleanupPrompt.keepFiles,
      files: cleanupPrompt.previous
    })
    setCleaning(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    if (result.data.deleted > 0) {
      toastSuccess(`已删除 ${result.data.deleted} 个旧文件，只保留最新导出的单台用料 Excel`)
    }
    if (result.data.failed.length > 0) {
      toastError(
        `${result.data.failed.length} 个文件没删掉：${result.data.failed[0]?.file ?? ''}${
          result.data.failed[0]?.reason ? `（${result.data.failed[0].reason}）` : ''
        }`
      )
    }
    setCleanupPrompt(null)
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
      const hasOld = await checkOldExports(result.data.files, [card.towerModel], result.data.files.length)
      if (!hasOld) toastSuccess(`「${card.towerModel}」已导出 ${result.data.rows} 行到 ${result.data.dir}`)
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
      if (result.data.failed.length > 0) {
        setFailedExports(result.data.failed)
        setFailedOpen(false)
        const first = result.data.failed[0]
        toastSuccess(`已导出 ${result.data.files.length} 张卡，共 ${result.data.rows} 行`)
        toastError(
          `${result.data.failed.length} 个文件没写成：${result.data.failed
            .slice(0, 3)
            .map((item) => item.file)
            .join('、')}${first?.reason ? `（${first.reason}）` : ''}`
        )
      } else {
        setFailedExports([])
        setFailedOpen(false)
        // 导成功且没有失败卡时才查旧文件；有失败先让用户看清失败原因，别叠一个确认窗
        const hasOld =
          result.data.files.length > 0
            ? await checkOldExports(result.data.files, null, result.data.files.length)
            : false
        if (!hasOld) toastSuccess(`已导出 ${result.data.files.length} 张卡，共 ${result.data.rows} 行到 ${result.data.dir}`)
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

  const openExportDir = async (): Promise<void> => {
    if (!exportDir) return
    const result = await window.api.material.openExportDir()
    if (!result.ok) toastError(result.error)
  }

  /** 有筛选时只导出当前看得见的卡，避免「只想导 2 张却写了 16 个文件」 */
  const exportVisible = async (): Promise<void> => {
    const targets = [...visibleCards]
    if (targets.length === 0) return
    setTransfer('visible')
    setVisibleProgress({ done: 0, total: targets.length })
    try {
      await flushAllRows()
      let rows = 0
      const failed: string[] = []
      const keepFiles: string[] = []
      const okModels: string[] = []
      for (const [index, card] of targets.entries()) {
        setExportingModel(card.towerModel)
        const result = await window.api.material.exportCard(card.towerModel)
        if (result.ok) {
          rows += result.data.rows
          keepFiles.push(...result.data.files)
          okModels.push(card.towerModel)
          setExportDir(result.data.dir)
        } else {
          failed.push(card.towerModel)
        }
        setVisibleProgress({ done: index + 1, total: targets.length })
      }
      const okCount = targets.length - failed.length
      if (failed.length > 0) {
        if (okCount > 0) toastSuccess(`已导出当前 ${okCount} 张卡，共 ${rows} 行`)
        setFailedExports(failed.map((model) => ({ file: `${model}.xlsx`, reason: '这一张没写成，文件可能被占用' })))
        setFailedOpen(false)
        toastError(`${failed.length} 张卡没导成：${failed.slice(0, 3).join('、')}`)
      } else {
        setFailedExports([])
        setFailedOpen(false)
        // 只查这次导出成功的这几张卡的旧文件；没导成的卡不动
        const hasOld = keepFiles.length > 0 ? await checkOldExports(keepFiles, okModels, keepFiles.length) : false
        if (!hasOld && okCount > 0) toastSuccess(`已导出当前 ${okCount} 张卡，共 ${rows} 行`)
      }
    } finally {
      setVisibleProgress(null)
      setExportingModel(null)
      setTransfer(null)
    }
  }

  const exportLabel = exportDir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || exportDir
  const effectiveColumns = Math.min(columnCount, Math.max(visibleCards.length, 1))

  /**
   * 卡片按顺序切段分列，位置固定。
   * 展开 / 收起只让同一列下面的卡顺延，不会因为某张卡变高就换到别的列。
   */
  const cardColumns = useMemo(() => {
    const per = Math.max(Math.ceil(visibleCards.length / effectiveColumns), 1)
    const columns: MaterialCard[][] = []
    for (let index = 0; index < effectiveColumns; index += 1) {
      columns.push(visibleCards.slice(index * per, (index + 1) * per))
    }
    return columns.filter((column) => column.length > 0)
  }, [visibleCards, effectiveColumns])

  return (
    <div className="flex min-h-full flex-col">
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

      <div className="relative z-30 mb-2 flex flex-wrap items-center gap-2">
        <div className="page-title">单台用料</div>
        <span className="text-[12px] text-slate-400">
          一个塔型一张卡，只填这套塔单台要用的量；生成采购清单时按台数自动乘
        </span>
        <span className="ml-auto flex items-center gap-1.5 text-[12px] text-slate-400">
          {filtered ? `共 ${cards.length} 张 · 匹配 ${visibleCards.length} 张` : `共 ${cards.length} 张卡`}
          <span className="text-slate-300">·</span>
          <span title={filtered ? '当前筛出来的行数' : '全部单台用料行数'}>{shownRowCount} 项</span>
          <button
            type="button"
            disabled={missingTotal === 0 && !missingOnly}
            className={`rounded-full border px-1.5 py-[1px] text-[11px] transition-colors ${
              missingOnly
                ? 'border-amber-300 bg-amber-50 text-amber-700'
                : missingTotal > 0
                  ? 'border-line bg-white text-slate-500 hover:border-amber-300 hover:text-amber-700'
                  : 'border-line bg-white text-slate-400 opacity-60'
            }`}
            title={missingTotal > 0 ? '点一下只看缺数量的行' : '所有行都填了数量'}
            onClick={toggleMissing}
          >
            {missingOnly ? '退出缺数量' : `缺 ${missingTotal}`}
          </button>
        </span>
        <button type="button" className="btn" disabled={transfer !== null} onClick={() => void importFiles()}>
          {transfer === 'import' ? '导入中…' : '导入 Excel'}
        </button>
        <button
          type="button"
          className="btn"
          disabled={transfer !== null || (filtered && visibleCards.length === 0)}
          onClick={() => void (filtered ? exportVisible() : exportAll())}
        >
          {transfer === 'all'
            ? exportProgress
              ? `导出中 ${exportProgress.done}/${exportProgress.total}`
              : '导出中…'
            : transfer === 'visible'
              ? visibleProgress
                ? `导出中 ${visibleProgress.done}/${visibleProgress.total}`
                : '导出中…'
              : filtered
                ? `导出当前 ${visibleCards.length} 张`
                : '全部导出'}
        </button>
        <button type="button" className="btn" onClick={() => void openRecycle()}>
          回收站
        </button>
        <button type="button" className="btn-primary" onClick={() => setCreateOpen(true)}>
          ＋ 新建塔型
        </button>
      </div>

      {failedExports.length > 0 && (
        <div className="mb-2 overflow-hidden rounded-ctl border border-amber-200 bg-amber-50/70 text-[12px] text-amber-800">
          <div className="flex items-center gap-2 px-3 py-1.5">
            <span className="truncate">上次导出有 {failedExports.length} 个文件没写成</span>
            <button
              type="button"
              className="shrink-0 text-amber-800 underline decoration-amber-300 decoration-dotted underline-offset-2 hover:text-amber-900"
              onClick={() => setFailedOpen((prev) => !prev)}
            >
              {failedOpen ? '收起' : '看明细'}
            </button>
            <button
              type="button"
              className="ml-auto shrink-0 rounded px-1 text-[13px] leading-none text-amber-600 hover:bg-amber-100 hover:text-amber-800"
              title="不看了，关掉这条"
              onClick={() => {
                setFailedExports([])
                setFailedOpen(false)
              }}
            >
              ×
            </button>
          </div>
          {failedOpen && (
            <ul className="max-h-[150px] overflow-auto border-t border-amber-200/70 px-3 py-1.5">
              {failedExports.map((item) => (
                <li key={item.file} className="flex gap-2 py-0.5">
                  <span className="shrink-0 font-medium">{item.file}</span>
                  <span className="min-w-0 truncate text-amber-700/80">{item.reason || '没给出原因'}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="sticky top-0 z-20 -mx-1 mb-2 bg-[#f4f6f9]/95 px-1 pb-1 pt-1 backdrop-blur-sm before:pointer-events-none before:absolute before:-top-5 before:left-0 before:right-0 before:h-5 before:bg-[#f4f6f9] before:content-['']">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-[240px]">
            <input
              value={keyword}
              placeholder="搜塔型 / 卡片名"
              title="按卡片名（塔型）匹配；多个词用空格隔开，要同时对得上"
              className="input h-8 w-full pr-7"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  clearSearch()
                }
              }}
            />
            {keyword !== '' && (
              <button
                type="button"
                aria-label="清空搜索"
                className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-[13px] text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                onClick={clearSearch}
              >
                ×
              </button>
            )}
          </div>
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
          {(missingTotal > 0 || missingOnly) && (
            <button
              type="button"
              className={`rounded-full border px-2 py-[3px] text-[11px] transition-colors ${
                missingOnly
                  ? 'border-amber-300 bg-amber-50 text-amber-700'
                  : 'border-line bg-white text-slate-500 hover:border-amber-300 hover:text-amber-700'
              }`}
              onClick={toggleMissing}
            >
              {missingOnly ? '退出缺数量' : `缺数量 ${missingTotal}`}
            </button>
          )}
          <div className="ml-auto flex items-center gap-1.5 text-[11px] text-slate-500">
            <button
              type="button"
              className="flex max-w-[190px] items-center gap-1 truncate rounded bg-slate-100 px-2 py-1 hover:bg-slate-200/70 disabled:hover:bg-slate-100"
              title={exportDir ? `${exportDir}\n点一下在资源管理器里打开这个保存文件夹` : '还没读到保存目录'}
              disabled={!exportDir}
              onClick={() => void openExportDir()}
            >
              <span className="shrink-0 text-slate-400">保存到</span>
              <span className="truncate">{exportLabel || '读取中…'}</span>
              <span className="shrink-0 text-slate-400">↗</span>
            </button>
            <button
              type="button"
              className="rounded px-1.5 py-0.5 text-slate-500 hover:bg-white hover:text-brand disabled:cursor-not-allowed disabled:opacity-40"
              disabled={transfer !== null}
              onClick={() => void pickDir()}
            >
              {transfer === 'dir' ? '选择中…' : '改目录'}
            </button>
          </div>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-3 text-[10px] text-slate-400">
          <span title="每个分类第一行前的 ⠿ 可以按住拖动，整组会一起换位置">⠿ 按住分类首行可拖动排序</span>
          <span title="点卡片任意空白处开合，同一时间只留一张详细开着">点空白开合 · 一次一张</span>
          {visibleCards.length > 0 && (
            <>
              <span className="h-px w-px" />
              <button
                type="button"
                className="hover:text-brand disabled:cursor-not-allowed disabled:opacity-40"
                disabled={visibleCards.every((card) => collapsed.has(card.id))}
                onClick={() => void setAllCollapsed(false)}
              >
                全部收起
              </button>
              <button
                type="button"
                className="hover:text-brand disabled:cursor-not-allowed disabled:opacity-40"
                disabled={visibleCards.every((card) => !collapsed.has(card.id))}
                onClick={() => void setAllCollapsed(true)}
              >
                全部展开
              </button>
            </>
          )}
        </div>
      </div>

      {(undoRow !== null || categoryUndo !== null) && (
        <div className="pointer-events-none fixed bottom-4 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-[560px] -translate-x-1/2 flex-col gap-2">
          {undoRow !== null && (
            <div className="pointer-events-auto flex items-center gap-2 rounded-card border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800 shadow-[0_8px_28px_rgba(15,23,42,0.16)]">
              <span className="truncate">
                已删除 {undoRow.towerModel} · {undoRow.row.category} {undoRow.row.spec}
              </span>
              <button
                type="button"
                disabled={undoingDelete}
                className="ml-auto shrink-0 rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px] text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                onClick={() => void undoDelete()}
              >
                {undoingDelete ? '撤销中…' : '撤销'}
              </button>
            </div>
          )}
          {categoryUndo !== null && (
            <div className="pointer-events-auto flex items-center gap-2 rounded-card border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800 shadow-[0_8px_28px_rgba(15,23,42,0.16)]">
              <span className="truncate">已调整 {categoryUndo.towerModel} 的分类顺序</span>
              <button
                type="button"
                className="ml-auto shrink-0 rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px] text-amber-800 hover:bg-amber-100"
                onClick={() => void undoCategoryOrder()}
              >
                撤销
              </button>
            </div>
          )}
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
                  clearSearch()
                  setKind('all')
                  setMissingOnly(false)
                  setMissingCardId(null)
                  setMissingScope(new Set())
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
        <div
          className={`flex items-start gap-3 ${
            undoRow !== null || categoryUndo !== null ? 'pb-16' : ''
          }`}
        >
          {cardColumns.map((columnCards, column) => (
            <div key={column} className="flex min-w-0 flex-1 flex-col gap-3">
              {columnCards.map((card) => {
            const rows = sortRows(rowsOf.get(card.towerModel) ?? [], card.categoryOrder)
            const { text: unitText, missing, unitCount } = unitSummary(rows)
            const summary = [
              `${rows.length} 项`,
              unitCount > 1 ? `${unitCount} 种单位` : unitText
            ]
              .filter((item) => item !== '')
              .join(' · ')
            const summaryTip = [
              `${rows.length} 项`,
              unitText,
              missing > 0 ? `缺数量 ${missing} 项` : ''
            ]
              .filter((item) => item !== '')
              .join(' · ')
            const missingActive = missingOnly || missingCardId === card.id
            let displayRows = rows
            if (missingActive) displayRows = displayRows.filter((row) => missingScope.has(row.id))
            const rowFiltered = missingActive
            const folded = collapsed.has(card.id)
            // 收起时给一眼分类构成，扫榜单时不用挨个点开
            const categories = [...new Set(rows.map((row) => row.category))]
            const categoryText =
              categories.length === 0
                ? ''
                : categories.length <= 3
                  ? categories.join('、')
                  : `${categories.slice(0, 3).join('、')} 等 ${categories.length} 类`
            return (
              <section
                key={card.id}
                data-card-id={card.id}
                onClick={(event) => {
                  // 按钮、输入框、拖拽把手、行与加行表单、单位合计面板各管各的，点它们不算「点空白」
                  const target = event.target as HTMLElement
                  if (
                    target.closest(
                      'button, input, select, textarea, a, label, [draggable="true"], [data-no-fold], [data-summary-card]'
                    )
                  ) {
                    return
                  }
                  // 在卡里拖选文字（复制规格去搜）松手也会冒泡出 click，这种不算点空白
                  const selection = window.getSelection()
                  if (
                    selection !== null &&
                    !selection.isCollapsed &&
                    selection.toString().trim() !== '' &&
                    selection.anchorNode !== null &&
                    event.currentTarget.contains(selection.anchorNode)
                  ) {
                    return
                  }
                  void toggleCollapse(card)
                }}
                className={`rounded-card border bg-white p-3 shadow-card transition-shadow hover:shadow-pop ${
                  focusCardId === card.id ? 'border-brand/60 ring-2 ring-brand/30' : 'border-line'
                }`}
              >
                <div
                  className="relative mb-2 flex cursor-pointer items-center gap-2"
                  title={
                    folded
                      ? '点卡片任意空白处展开（其它卡会自动收起）'
                      : '点卡片空白处收起，整页只留一张开着'
                  }
                >
                  <button
                    type="button"
                    className="shrink-0 text-[11px] text-slate-400 transition-colors hover:text-brand"
                    title={folded ? '展开这张卡' : '收起这张卡'}
                    onClick={() => void toggleCollapse(card)}
                  >
                    {folded ? '▸' : '▾'}
                  </button>
                  <span className="shrink-0 whitespace-nowrap text-[14px] font-semibold tracking-[-0.2px] text-slate-800">
                    {card.towerModel}
                  </span>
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
                  {unitCount > 1 ? (
                    <button
                      type="button"
                      data-summary-card={card.id}
                      className="min-w-0 truncate rounded-full bg-slate-50 px-2 py-[2px] text-[11px] text-slate-500 underline decoration-slate-300 decoration-dotted underline-offset-2 hover:bg-slate-100"
                      title={`${summaryTip}；点开看每种单位合计`}
                      onClick={() => {
                        setCardMenu(null)
                        setSummaryCard((prev) => (prev === card.id ? null : card.id))
                      }}
                    >
                      {summary}
                    </button>
                  ) : (
                    <span
                      className="min-w-0 truncate rounded-full bg-slate-50 px-2 py-[2px] text-[11px] text-slate-500"
                      title={summaryTip}
                    >
                      {summary}
                    </span>
                  )}
                  {missing > 0 && (
                    <button
                      type="button"
                      className={`shrink-0 rounded-full border px-2 py-[2px] text-[11px] transition-colors ${
                        missingCardId === card.id
                          ? 'border-amber-300 bg-amber-50 text-amber-700'
                          : 'border-amber-200 bg-amber-50/60 text-amber-700 hover:bg-amber-100'
                      }`}
                      title="点一下只看这张卡缺数量的行"
                      onClick={() => toggleCardMissing(card.id)}
                    >
                      缺 {missing} 项
                    </button>
                  )}
                  <span className="relative ml-auto flex shrink-0 items-center gap-2 text-[11px]">
                    {/* 三列时每列 460 出头，卡头塞不下这么多，改名/复制收进 ⋯ 菜单 */}
                    {columnCount < 3 && (
                      <>
                        <button
                          type="button"
                          className="text-slate-400 hover:text-brand"
                          onClick={() => {
                            setCardMenu(null)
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
                            setCardMenu(null)
                            setCopyFrom(card)
                            setCopyTo(`${card.towerModel}-B`)
                          }}
                        >
                          复制
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      data-card-menu={card.id}
                      className="rounded px-1 text-[15px] leading-none text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      title="更多操作"
                      onClick={() => {
                        setSummaryCard(null)
                        setCardMenu((prev) => (prev === card.id ? null : card.id))
                      }}
                    >
                      ⋯
                    </button>
                    {cardMenu === card.id && (
                      <div
                        data-card-menu={card.id}
                        className="absolute right-0 top-6 z-30 w-[152px] overflow-hidden rounded-ctl border border-line bg-white py-1 text-[11px] shadow-pop"
                      >
                        <button
                          type="button"
                          className="flex w-full items-center px-3 py-1.5 text-left text-brand hover:bg-brand-50 disabled:opacity-50"
                          disabled={exportingModel !== null || transfer !== null}
                          onClick={() => {
                            setCardMenu(null)
                            void saveCard(card)
                          }}
                        >
                          {exportingModel === card.towerModel ? '导出中…' : '导出 Excel'}
                        </button>
                        <button
                          type="button"
                          className="flex w-full items-center px-3 py-1.5 text-left text-slate-600 hover:bg-slate-50"
                          onClick={() => {
                            setCardMenu(null)
                            setRenameTarget(card)
                            setRenameTo(card.towerModel)
                          }}
                        >
                          改名
                        </button>
                        <button
                          type="button"
                          className="flex w-full items-center px-3 py-1.5 text-left text-slate-600 hover:bg-slate-50"
                          onClick={() => {
                            setCardMenu(null)
                            setCopyFrom(card)
                            setCopyTo(`${card.towerModel}-B`)
                          }}
                        >
                          复制成新卡
                        </button>
                        {card.categoryOrder.length > 0 && (
                          <button
                            type="button"
                            className="flex w-full items-center px-3 py-1.5 text-left text-slate-600 hover:bg-slate-50"
                            onClick={() => void resetCategoryOrder(card)}
                          >
                            恢复默认顺序
                          </button>
                        )}
                        <button
                          type="button"
                          className="flex w-full items-center px-3 py-1.5 text-left text-red-500 hover:bg-red-50"
                          onClick={() => {
                            setCardMenu(null)
                            setRemoveTarget(card)
                          }}
                        >
                          删除这张卡
                        </button>
                      </div>
                    )}
                  </span>
                </div>

                {summaryCard === card.id && unitCount > 1 && (
                  <div
                    data-summary-card={card.id}
                    className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-ctl border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600"
                  >
                    <span className="font-medium text-slate-700">单位合计</span>
                    <span>{unitText}</span>
                    {missing > 0 && <span className="text-amber-600">其中 {missing} 项未填数量</span>}
                  </div>
                )}

                {folded ? (
                  <div className="flex flex-wrap items-center gap-x-2 border-t border-slate-100 pt-1.5 text-[11px] text-slate-400">
                    <span>已收起</span>
                    {categoryText ? (
                      <span className="min-w-0 truncate" title={categories.join('、')}>
                        {categoryText}
                      </span>
                    ) : null}
                    {unitCount > 1 && unitText ? (
                      <span className="text-amber-600" title={summaryTip}>
                        {unitText}
                      </span>
                    ) : null}
                    {missing > 0 ? <span className="text-amber-600">缺 {missing} 项</span> : null}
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
                      displayRows.map((row, index) => {
                        const first = index === 0 || displayRows[index - 1].category !== row.category
                        const last =
                          index === displayRows.length - 1 || displayRows[index + 1].category !== row.category
                        const dragging = dragCategory?.cardId === card.id && dragCategory.category === row.category
                        const drop = overRow?.cardId === card.id && overRow.category === row.category ? overRow.after : null
                        const fullGroupRows = rows.filter((item) => item.category === row.category)
                        const shownGroupRows = displayRows.filter((item) => item.category === row.category)
                        const group = unitSummary(fullGroupRows)
                        const addingHere =
                          inlineAdd?.cardId === card.id && inlineAdd.category === row.category
                        return (
                          <div key={row.id} data-no-fold>
                            <RowEditor
                              row={row}
                              onSaved={handleSaved}
                              onDeleted={handleDeleted}
                              onCopy={setCopyRow}
                              drag={rowFiltered ? undefined : {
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
                            {last && (
                              <>
                                <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 py-1 pl-1 pr-1 text-[10px] text-slate-400">
                                  <span className="truncate" title={`${row.category} 共 ${fullGroupRows.length} 项`}>
                                    {row.category} · {fullGroupRows.length} 项
                                    {group.text ? (
                                      <span
                                        className={group.unitCount > 1 ? 'text-amber-600' : ''}
                                        title={
                                          group.unitCount > 1
                                            ? '这个分类里有多种单位，检查一下是不是录错了'
                                            : undefined
                                        }
                                      >
                                        {group.unitCount > 1 ? ' ● ' : ' · '}
                                        {group.text}
                                      </span>
                                    ) : null}
                                    {group.missing > 0 ? ` · 缺 ${group.missing} 项` : ''}
                                    {shownGroupRows.length < fullGroupRows.length
                                      ? ` · 筛选中 ${shownGroupRows.length}/${fullGroupRows.length}`
                                      : ''}
                                  </span>
                                  {!rowFiltered && (
                                    <button
                                      type="button"
                                      className="ml-auto rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-brand-50 hover:text-brand"
                                      onClick={() =>
                                        setInlineAdd(
                                          addingHere ? null : { cardId: card.id, category: row.category }
                                        )
                                      }
                                    >
                                      {addingHere ? '收起' : '＋ 再加一行'}
                                    </button>
                                  )}
                                </div>
                                {!rowFiltered && addingHere && (
                                  <div className="px-1 pb-1" data-no-fold>
                                    <AddRow
                                      towerModel={card.towerModel}
                                      onAdded={handleAdded}
                                      existingSpecs={rows.map((item) => item.spec)}
                                      defaultCategory={row.category}
                                      defaultUnit={row.unit || '件'}
                                      compact
                                      initialOpen
                                      onClose={() => setInlineAdd(null)}
                                    />
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        )
                      })
                    )}

                    {rows.length === 0 && (
                      <div data-no-fold>
                        <AddRow
                          towerModel={card.towerModel}
                          onAdded={handleAdded}
                          existingSpecs={rows.map((item) => item.spec)}
                        />
                      </div>
                    )}
                  </>
                )}
              </section>
            )
          })}
            </div>
          ))}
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

      <Modal
        open={cleanupPrompt !== null}
        title="导出完成：要删掉旧版本吗？"
        width={560}
        onClose={() => {
          if (!cleaning) setCleanupPrompt(null)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={cleaning} onClick={() => setCleanupPrompt(null)}>
              保留旧版本
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={cleaning}
              onClick={() => void cleanupOldExports()}
            >
              {cleaning ? '删除中…' : '删除旧版本，只留最新'}
            </button>
          </>
        }
      >
        {cleanupPrompt && (
          <div className="grid gap-3 text-[12px] leading-relaxed text-slate-600">
            <div className="break-all">
              本次已导出 <b>{cleanupPrompt.exported}</b> 个文件，保存目录：
              <span className="font-mono text-slate-700">{cleanupPrompt.dir}</span>
            </div>
            <div>
              目录里还有 <b>{cleanupPrompt.previous.length}</b> 个之前导出的单台用料旧文件：
            </div>
            <div className="max-h-[220px] overflow-auto rounded border border-line bg-[#fafbfc] px-3 py-2 font-mono text-[11px] text-slate-500">
              {cleanupPrompt.previous.map((name) => (
                <div key={name} className="break-all">
                  {name}
                </div>
              ))}
            </div>
            <div>
              点「删除旧版本」只删这些本软件导出的单台用料 Excel（塔型改名、删卡或重复导出后留下的），你自己放进目录的其他文件不动。不想删就点「保留旧版本」。
            </div>
          </div>
        )}
      </Modal>

      <DuplicateRowModal
        source={copyRow}
        existingSpecs={copyRow ? (rowsOf.get(copyRow.towerModel) ?? []).map((row) => row.spec) : []}
        onClose={() => setCopyRow(null)}
        onAdded={handleAdded}
      />
    </div>
  )
}
