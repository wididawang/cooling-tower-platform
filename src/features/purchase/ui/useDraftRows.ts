import { useEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { AnalysisCandidate, DraftPreview, DraftPreviewRow, PurchaseGroup } from '@shared/types'
import { parseQtyInput, unitOfCategory } from '@features/purchase/main/categories'
import { toastError } from '@renderer/store/toastStore'
import { CUSTOM_MATERIAL_CATEGORY, groupListFor, groupsWithNotes, nextRowKey, rowSignature, toRowEdit } from './model/purchaseUi'
import type { DraftRowEdit } from './model/purchaseUi'

interface DraftRowsDeps {
  analysis: AnalysisCandidate | null
  analysisForm: { model: string; towerQty: string; customer: string; projectId: string }
  setPreview: Dispatch<SetStateAction<DraftPreview | null>>
  setSavedOrderId: Dispatch<SetStateAction<string | null>>
}

export function useDraftRows({ analysis, analysisForm, setPreview, setSavedOrderId }: DraftRowsDeps) {
  /** 确认窗里可编辑的材料行：只属于这张订单，绝不写回单台用料卡 */
  const [rowDrafts, setRowDrafts] = useState<DraftRowEdit[]>([])
  /** 手工加行后滚到材料表底部，让用户能看到刚加的那一行 */
  const materialScrollRef = useRef<HTMLDivElement | null>(null)
  /** 规格没填的行号；确认前先弹窗让用户决定是否忽略，不静默拦下 */
  const [missingSpecLines, setMissingSpecLines] = useState<number[] | null>(null)
  const [cardInfo, setCardInfo] = useState<{ cardModel: string; groups: PurchaseGroup[] } | null>(null)
  const [rowsBusy, setRowsBusy] = useState(false)
  const [rowsError, setRowsError] = useState<string | null>(null)
  const [rowsLoadedFor, setRowsLoadedFor] = useState<{ model: string; qty: number; rowCount: number } | null>(null)
  /** 每个组件一条备注；只在当前订单确认窗里用，保存到 groups_json */
  const [groupNotes, setGroupNotes] = useState<Record<string, string>>({})
  /** 客户要求替换前的材料行快照，给用户一次撤销机会 */
  const [requirementUndo, setRequirementUndo] = useState<{ rows: DraftRowEdit[]; label: string } | null>(null)
  /** 台数改完后自动重算材料的提示：绿色=已重算，黄色=有手改没覆盖 */
  const [qtyAutoNote, setQtyAutoNote] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)
  const hasRowEdits =
    rowDrafts.some((row) => rowSignature(row) !== row.baseline) ||
    (rowsLoadedFor !== null && rowDrafts.length !== rowsLoadedFor.rowCount)

  /** 按型号 + 台数从单台用料算材料；算出来的行随后可以在这张单里随便改 */
  const loadRows = async (model: string, qty: number): Promise<boolean> => {
    const cleanModel = model.trim().toUpperCase()
    if (!cleanModel) {
      setRowsError('型号还没填，填好后再按单台用料算材料')
      setRowDrafts([])
      setCardInfo(null)
      setRowsLoadedFor(null)
      return false
    }
    if (!Number.isInteger(qty) || qty < 1) {
      setRowsError('台数要填 1 以上的整数')
      setRowDrafts([])
      setCardInfo(null)
      setRowsLoadedFor(null)
      return false
    }
    setRowsBusy(true)
    setRowsError(null)
    setQtyAutoNote(null)
    const res = await window.api.purchase.previewDraft(cleanModel, qty)
    setRowsBusy(false)
    if (!res.ok) {
      setRowsError(res.error)
      setRowDrafts([])
      setCardInfo(null)
      setRowsLoadedFor(null)
      return false
    }
    setRowDrafts(res.data.rows.map(toRowEdit))
    setCardInfo({ cardModel: res.data.cardModel, groups: res.data.groups })
    setGroupNotes((prev) => {
      const next: Record<string, string> = {}
      for (const group of res.data.groups) next[group.key] = prev[group.key] ?? group.note ?? ''
      return next
    })
    setRowsLoadedFor({ model: cleanModel, qty, rowCount: res.data.rows.length })
    return true
  }

  const applyRequirement = (payload: {
    rows: DraftPreviewRow[]
    categories: string[]
    mode: 'replace' | 'append'
    label: string
    targetModel: string
  }): void => {
    const additions = payload.rows.map(toRowEdit)
    setRequirementUndo({ rows: rowDrafts, label: payload.label })
    if (payload.mode === 'append' || payload.categories.length === 0) {
      if (payload.mode === 'replace' && payload.categories.length === 0) {
        setRowDrafts(additions)
      } else {
        setRowDrafts((prev) => [...prev, ...additions])
      }
      return
    }
    // 只替换点名的一个或多个组件行，其他组件的材料原样保留
    setRowDrafts((prev) => {
      const targets = new Set(payload.categories)
      const first = prev.findIndex((row) => targets.has(row.category))
      if (first < 0) return [...prev, ...additions]
      const before = prev.slice(0, first).filter((row) => !targets.has(row.category))
      const after = prev.slice(first + 1).filter((row) => !targets.has(row.category))
      return [...before, ...additions, ...after]
    })
  }
  const patchRow = (key: string, patch: Partial<DraftRowEdit>): void => {
    setRowDrafts((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  }

  const addDraftRow = (): void => {
    const category = CUSTOM_MATERIAL_CATEGORY
    setRowDrafts((prev) => [
      ...prev,
      {
        key: nextRowKey(),
        category,
        spec: '',
        name: '',
        unit: unitOfCategory(category) ?? '件',
        qty: '',
        note: '',
        materialId: '',
        evidence: '本单手工录入',
        baseline: ''
      }
    ])
    requestAnimationFrame(() => {
      const el = materialScrollRef.current
      if (el) el.scrollTop = el.scrollHeight
    })
  }

  const removeDraftRow = (key: string): void => {
    setRowDrafts((prev) => prev.filter((row) => row.key !== key))
  }
  // 型号 / 台数动过但材料还是按老参数算的：提醒一句，别拿旧数量建单
  const rowsNeedRefresh =
    rowsLoadedFor === null ||
    analysisForm.model.trim().toUpperCase() !== rowsLoadedFor.model ||
    Number(analysisForm.towerQty.trim() || '0') !== rowsLoadedFor.qty

  /** 只有台数变了、型号没变：确认前等自动重算完，免得拿着旧数量建单 */
  const qtyOnlyMismatch =
    rowsLoadedFor !== null &&
    analysisForm.model.trim().toUpperCase() === rowsLoadedFor.model &&
    Number(analysisForm.towerQty.trim() || '0') !== rowsLoadedFor.qty

  // 台数一改就自动按「单台用料 × 新台数」重算材料；手改过的行不静默覆盖
  useEffect(() => {
    if (!analysis) return
    const model = analysisForm.model.trim().toUpperCase()
    const qty = Number(analysisForm.towerQty.trim())
    if (!model || !Number.isInteger(qty) || qty < 1 || qty > 1000) {
      setQtyAutoNote(null)
      return
    }
    if (!rowsLoadedFor || rowsLoadedFor.model !== model) {
      setQtyAutoNote(null)
      return
    }
    if (qty === rowsLoadedFor.qty || rowsBusy) return
    const timer = setTimeout(() => {
      if (hasRowEdits) {
        setQtyAutoNote({
          tone: 'warn',
          text: `台数已改为 ${qty} 台；材料里有手工修改，没有自动覆盖，点「按单台用料重算」可按新台数重算`
        })
        return
      }
      void loadRows(model, qty).then((ok) => {
        if (ok) {
          setQtyAutoNote({ tone: 'ok', text: `台数已改为 ${qty} 台，材料数量已按对应台数自动修改` })
        }
      })
    }, 450)
    return () => clearTimeout(timer)
  }, [analysis, analysisForm.model, analysisForm.towerQty, rowsLoadedFor, rowsBusy, hasRowEdits])

  /** 材料行校验通过后进「清单确认窗」；这一步仍然不落库 */
  const openListPreview = (ignoreMissingSpec = false): void => {
    if (!analysis) return
    const model = analysisForm.model.trim().toUpperCase()
    if (!model) {
      toastError('型号还没填')
      return
    }
    const qty = Number(analysisForm.towerQty.trim() || '1')
    if (!Number.isInteger(qty) || qty < 1 || qty > 1000) {
      toastError('台数要填 1–1000 的整数')
      return
    }
    if (qtyOnlyMismatch && !hasRowEdits) {
      toastError('正在按新台数重算材料，稍等一下再确认')
      return
    }
    if (rowDrafts.length === 0) {
      toastError('清单里没有材料行：点「按单台用料重算」或「添加一行」')
      return
    }
    // 规格为空的行先明确问用户「忽略还是返回补」，不要用一闪而过的提示拦下确认
    const missingSpecEntries = rowDrafts.flatMap((row, index) => (row.spec.trim() ? [] : [{ index }]))
    if (missingSpecEntries.length > 0 && !ignoreMissingSpec) {
      setMissingSpecLines(missingSpecEntries.map(({ index }) => index + 1))
      return
    }
    const materialRowEntries = rowDrafts.flatMap((row, index) => (row.spec.trim() ? [{ row, index }] : []))
    if (materialRowEntries.length === 0) {
      toastError('清单里没有可保存的材料行：请补规格，或先按单台用料重算')
      return
    }
    const rows: DraftPreviewRow[] = []
    for (const { row, index } of materialRowEntries) {
      const unit = row.unit.trim() || '件'
      const parsed = parseQtyInput(unit, row.qty)
      if (parsed.error) {
        toastError(`第 ${index + 1} 行：${parsed.error}`)
        return
      }
      if (parsed.value <= 0) {
        toastError(`第 ${index + 1} 行数量要大于 0`)
        return
      }
      const category = row.category.trim() || CUSTOM_MATERIAL_CATEGORY
      rows.push({
        category,
        name: row.name.trim() || category,
        spec: row.spec.trim(),
        unit,
        qty: parsed.value,
        evidence:
          rowSignature(row) === row.baseline
            ? row.evidence
            : row.evidence === '本单手工录入'
              ? '本单手工录入'
              : '本单手工调整',
        note: row.note.trim() || null,
        materialId: row.materialId || null
      })
    }
    if (ignoreMissingSpec && materialRowEntries.length !== rowDrafts.length) {
      setRowDrafts(materialRowEntries.map(({ row }) => row))
    }
    setSavedOrderId(null)
    setPreview({
      model,
      towerQty: qty,
      cardModel: cardInfo?.cardModel ?? '手工录入',
      groups: groupsWithNotes(groupListFor(cardInfo?.groups ?? [], rows), groupNotes),
      rows,
      skippedRows: 0
    })
  }

  return {
    rowDrafts, setRowDrafts, materialScrollRef, missingSpecLines, setMissingSpecLines,
    cardInfo, setCardInfo, rowsBusy, setRowsBusy, rowsError, setRowsError,
    rowsLoadedFor, setRowsLoadedFor, groupNotes, setGroupNotes, requirementUndo, setRequirementUndo,
    qtyAutoNote, setQtyAutoNote, hasRowEdits, rowsNeedRefresh, qtyOnlyMismatch,
    loadRows, applyRequirement, patchRow, addDraftRow, removeDraftRow, openListPreview
  }
}
