import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { qtyProblem, unitOfCategory } from '@features/purchase/main/categories'
import { registerRowFlusher } from '@renderer/utils/rowFlush'
import { AUTOSAVE_MS, ROW_GRID, cellInput, draftOf, sameDraft } from '../model/towersUi'
import type { Draft, RowEditorProps, RowStatus } from '../model/towersUi'

export default function RowEditor({ row, onSaved, onDeleted, drag, onCopy }: RowEditorProps): JSX.Element {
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
  const rootRef = useRef<HTMLDivElement>(null)

  const clearTimer = (): void => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  const flush = async (force = false): Promise<void> => {
    clearTimer()
    if (deletingRef.current) return
    const current = draftRef.current
    if (sameDraft(current, savedRef.current)) {
      setStatus((prev) => (prev === 'saving' ? prev : 'idle'))
      return
    }
    const category = current.category.trim()
    // 光标还在这行里时先不存分类改名，等离开这一行再存，避免保存后行重新归组把焦点弄丢
    const active = document.activeElement
    if (!force && category !== savedRef.current.category && active !== null && rootRef.current?.contains(active)) {
      setStatus((prev) => (prev === 'saving' ? prev : 'dirty'))
      return
    }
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
    const fn = (): Promise<void> => flushRef.current(true)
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
      ref={rootRef}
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
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null
        if (next !== null && event.currentTarget.contains(next)) return
        void flushRef.current(true)
      }}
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
