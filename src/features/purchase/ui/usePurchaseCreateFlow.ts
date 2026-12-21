import { useEffect, useRef, useState } from 'react'
import type {
  AiSettings,
  AnalysisCandidate,
  DraftPreview,
  DraftPreviewRow,
  InventoryMatch,
  InventoryUse,
  Project
} from '@shared/types'
import { askConfirm } from '@renderer/store/confirmStore'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { groupListFor } from './model/purchaseUi'
import { useCadDialog } from './useCadDialog'
import { useDraftRows } from './useDraftRows'
import type { usePurchaseBase } from './usePurchaseBase'

type Base = ReturnType<typeof usePurchaseBase>

export function usePurchaseCreateFlow(base: Base) {
  const {
    detail,
    activeTower,
    generateDraft,
    generateTowerDraft,
    savePreview,
    exportToDir,
    analyzeFiles,
    analyzePaths,
    searchParams
  } = base
  const [analysis, setAnalysis] = useState<AnalysisCandidate | null>(null)
  const [analysisForm, setAnalysisForm] = useState({ model: '', towerQty: '1', customer: '', projectId: '' })
  const [savedOrderId, setSavedOrderId] = useState<string | null>(null)
  /** 清单预览：确认前只算不存 */
  const [preview, setPreview] = useState<DraftPreview | null>(null)
  const [savingPreview, setSavingPreview] = useState(false)
  const draft = useDraftRows({ analysis, analysisForm, setPreview, setSavedOrderId })
  const {
    rowDrafts,
    setRowDrafts,
    setMissingSpecLines,
    cardInfo,
    setCardInfo,
    setRowsLoadedFor,
    setGroupNotes,
    setRequirementUndo,
    setQtyAutoNote,
    loadRows
  } = draft

  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState({ model: '', customer: '', projectId: '', towerQty: '1' })
  const [projects, setProjects] = useState<Project[]>([])
  const deepProjectId = searchParams.get('projectId') ?? ''
  const deepProjectHandled = useRef('')
  /** 新建订单向导：先拖文件，识别完再弹确认窗 */
  const [wizardOpen, setWizardOpen] = useState(false)
  const [wizardBusy, setWizardBusy] = useState(false)
  const [wizardDrag, setWizardDrag] = useState(false)
  const [ai, setAi] = useState<AiSettings | null>(null)
  const [onlineAnalysis, setOnlineAnalysis] = useState(false)
  const [pageDrag, setPageDrag] = useState(false)
  const [cardHint, setCardHint] = useState<{ ok: boolean; text: string } | null>(null)
  /** 建单时读到的库存：有命中才弹窗，让用户自己决定用多少 */
  const [stockDialog, setStockDialog] = useState<{
    mode: 'create' | 'generate'
    orderId?: string
    matches: InventoryMatch[]
    baseRows: DraftPreviewRow[]
    plans: { key: string; checked: boolean; use: string }[]
  } | null>(null)
  const [filesOpen, setFilesOpen] = useState(false)
  const [exportDir, setExportDir] = useState('')

  // 拖放结束后统一收掉整页提示：无论文件落在弹窗、表格还是页面外，都不让「松手就识别」残留
  useEffect(() => {
    const clearDragHints = (): void => {
      setPageDrag(false)
      setWizardDrag(false)
    }
    window.addEventListener('drop', clearDragHints, true)
    window.addEventListener('dragend', clearDragHints, true)
    return () => {
      window.removeEventListener('drop', clearDragHints, true)
      window.removeEventListener('dragend', clearDragHints, true)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void window.api.project.list().then((result) => {
      if (!cancelled && result.ok) setProjects(result.data)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void window.api.ai.get().then((result) => {
      if (cancelled || !result.ok) return
      setAi(result.data)
      setOnlineAnalysis(result.data.enabled && result.data.hasKey)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // 从项目详情点「新建采购单」时带 ?projectId=... 进来，直接把项目选好
  // 只处理一次：界面里再切换订单不会反复弹新建窗
  useEffect(() => {
    if (!deepProjectId || deepProjectHandled.current === deepProjectId) return
    deepProjectHandled.current = deepProjectId
    setForm((prev) => ({ ...prev, projectId: deepProjectId }))
    setCreateOpen(true)
  }, [deepProjectId])

  // 保存目录取设置里的「采购清单库」；每次开确认窗都重读一遍，设置页刚改过也不会显示旧路径
  const refreshExportDir = async (): Promise<void> => {
    const res = await window.api.settings.get()
    if (res.ok) setExportDir(res.data.purchaseExportDir)
  }

  useEffect(() => {
    void refreshExportDir()
  }, [])

  // 型号一改就问一句「有没有这张卡、卡里有几行」，第 1 个确认窗就能拦住没卡的单
  useEffect(() => {
    if (!analysis) {
      setCardHint(null)
      return
    }
    const model = analysisForm.model.trim()
    if (!model) {
      setCardHint(null)
      return
    }
    let alive = true
    const timer = setTimeout(() => {
      void window.api.purchase.checkDraft(model.toUpperCase()).then((res) => {
        if (!alive) return
        setCardHint(
          res.ok
            ? { ok: true, text: `将使用单台用料卡 ${res.data.cardModel}（${res.data.rowCount} 行）` }
            : { ok: false, text: res.error }
        )
      })
    }, 300)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [analysis, analysisForm.model])

  // 预览里只铺有行的组件，空组件不占版面
  const previewGroups = preview
    ? preview.groups.filter((group) => preview.rows.some((row) => row.category === group.key))
    : []
  // 确认窗里的组件下拉：单台用料卡的顺序 + 手加行带出来的新组件
  const draftGroups = groupListFor(cardInfo?.groups ?? [], rowDrafts)

  const openConfirm = (candidate: AnalysisCandidate): void => {
    setPreview(null)
    setSavedOrderId(null)
    setFilesOpen(false)
    setMissingSpecLines(null)
    setQtyAutoNote(null)
    setGroupNotes(candidate.groupNotes ?? {})
    setRequirementUndo(null)
    setAnalysis(candidate)
    setAnalysisForm({
      model: candidate.model ?? '',
      towerQty: String(candidate.towerQty || 1),
      customer: candidate.customer ?? '',
      projectId: deepProjectId
    })
    void refreshExportDir()
    if ((candidate.towers?.length ?? 0) >= 2) {
      setRowDrafts([])
      setCardInfo(null)
      setRowsLoadedFor(null)
      return
    }
    void loadRows(candidate.model ?? '', candidate.towerQty || 1)
  }

  const startAnalysis = async (paths: string[]): Promise<void> => {
    setPageDrag(false)
    setWizardDrag(false)
    setWizardBusy(true)
    const candidate = await analyzePaths(paths, onlineAnalysis && ai?.enabled === true)
    setWizardBusy(false)
    setPageDrag(false)
    if (!candidate) return
    setWizardOpen(false)
    openConfirm(candidate)
  }

  /** 拖进来的文件：先换成真实路径（Electron 不给 file.path），再交给主进程识别 */
  const handleDroppedFiles = (files: File[]): void => {
    setPageDrag(false)
    if (files.length === 0) return
    const paths = window.api.purchase.pathsFromDrop(files)
    if (paths.length === 0) {
      toastError('系统没读出拖入文件的路径，请改用「选择文件」')
      return
    }
    void startAnalysis(paths)
  }

  const pickFromDialog = async (): Promise<void> => {
    setWizardBusy(true)
    const candidate = await analyzeFiles(onlineAnalysis && ai?.enabled === true)
    setWizardBusy(false)
    if (!candidate) return
    setWizardOpen(false)
    openConfirm(candidate)
  }

  const changeExportDir = async (): Promise<void> => {
    const picked = await window.api.settings.pickPurchaseDir()
    if (!picked.ok) {
      toastError(picked.error)
      return
    }
    if (!picked.data) return
    const saved = await window.api.settings.set({ purchaseExportDir: picked.data })
    if (!saved.ok) {
      toastError(saved.error)
      return
    }
    setExportDir(saved.data.purchaseExportDir)
    toastSuccess('采购清单保存目录已更改')
  }

  const openExportFolder = async (): Promise<void> => {
    const result = await window.api.purchase.openExportDir()
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setExportDir(result.data.dir)
  }

  /** 清单确认后真正落库并导出整包；成功返回 true，失败保留窗口让用户重试 */
  const performPreviewSave = async (
    rowsToSave: DraftPreviewRow[],
    inventoryUse: InventoryUse[],
    cadPaths: string[] = []
  ): Promise<boolean> => {
    if (!preview) return false
    setSavingPreview(true)
    let orderId = savedOrderId
    if (!orderId) {
      if (!analysis) {
        setSavingPreview(false)
        return false
      }
      const saved = await savePreview({
        model: preview.model.trim().toUpperCase(),
        customer: analysisForm.customer.trim() || undefined,
        projectId: analysisForm.projectId || null,
        towerQty: preview.towerQty,
        note: analysis.notes.join('；') || undefined,
        sourceFiles: analysis.files.map((file) => file.path),
        // 按确认窗里最终的行存：手改过的只属于这张单，不回写单台用料卡
        rows: rowsToSave.map((row) => ({
          category: row.category,
          name: row.name,
          spec: row.spec,
          unit: row.unit,
          qty: row.qty,
          note: row.note ?? undefined,
          evidence: row.evidence
        })),
        groups: preview.groups,
        inventoryUse: inventoryUse.length > 0 ? inventoryUse : undefined
      })
      if (!saved) {
        setSavingPreview(false)
        return false
      }
      orderId = saved.order.id
      setSavedOrderId(orderId)
      if (inventoryUse.length > 0) toastSuccess(`已扣减 ${inventoryUse.length} 项库存材料`)
    }
    const exported = await exportToDir(orderId, cadPaths)
    setSavingPreview(false)
    if (!exported) {
      // 清单已经存好，只是 Excel/整包没写出去：窗口留着，改目录或关掉被占用的文件后重试
      toastError('清单已保存，但整包没写出去：换个目录，或关掉正打开的那个文件，再点「重新导出」')
      return false
    }
    setPreview(null)
    setAnalysis(null)
    setSavedOrderId(null)
    return true
  }

  const cad = useCadDialog({ preview, savingPreview, performPreviewSave })
  const { openCadDialog } = cad

  /** 清单确认窗点「保存并导出」：先读库存，有能用的材料就让用户确认；不用的库存不动 */
  const savePreviewAndExport = async (): Promise<void> => {
    if (!preview) return
    // 已经落过库（只是重导）就不再读库存，避免同一张单重复扣
    if (savedOrderId) {
      await openCadDialog(preview.rows, [])
      return
    }
    const matched = await window.api.inventory.match(
      preview.rows.map((row, index) => ({
        key: String(index),
        name: row.name,
        spec: row.spec,
        unit: row.unit,
        qty: row.qty
      }))
    )
    if (!matched.ok) {
      toastError(matched.error)
      return
    }
    if (matched.data.length === 0) {
      await openCadDialog(preview.rows, [])
      return
    }
    setStockDialog({
      mode: 'create',
      matches: matched.data,
      baseRows: preview.rows,
      plans: matched.data.map((match) => ({
        key: match.key,
        checked: true,
        use: String(match.maxUse)
      }))
    })
  }

  /** 详情页「按单台用料生成草稿」：先算一遍行，有库存能用的也先弹窗让用户定 */
  const startGenerateDraft = async (): Promise<void> => {
    if (!detail) return
    const order = detail.order
    const cleanModel = order.model.trim().toUpperCase()
    if (!cleanModel) {
      toastError('型号还没填，填好后再按单台用料生成草稿')
      return
    }
    if (!Number.isInteger(order.towerQty) || order.towerQty < 1) {
      toastError('台数要填 1 以上的整数')
      return
    }
    const pre = await window.api.purchase.previewDraft(cleanModel, order.towerQty)
    if (!pre.ok) {
      toastError(pre.error)
      return
    }
    const matched = await window.api.inventory.match(
      pre.data.rows.map((row, index) => ({
        key: String(index),
        name: row.name,
        spec: row.spec,
        unit: row.unit,
        qty: row.qty
      }))
    )
    if (!matched.ok) {
      toastError(matched.error)
      return
    }
    if (matched.data.length === 0) {
      void generateDraft()
      return
    }
    setStockDialog({
      mode: 'generate',
      orderId: order.id,
      matches: matched.data,
      baseRows: pre.data.rows,
      plans: matched.data.map((match) => ({ key: match.key, checked: true, use: String(match.maxUse) }))
    })
  }

  /** 多塔型详情里只重算当前塔型；不弹库存，避免重算时又扣一次库存 */
  const startGenerateTowerDraft = async (): Promise<void> => {
    if (!detail || !activeTower) return
    if (!Number.isInteger(activeTower.qty) || activeTower.qty < 1) {
      toastError('台数要填 1 以上的整数')
      return
    }
    const go = await askConfirm({
      title: '按单台用料重算',
      description: `将按「${activeTower.model}」的单台用料 × ${activeTower.qty} 台重算这台塔的自动行。其他塔型和手工加的行不会被替换，算错了可以撤销。`
    })
    if (!go) return
    await generateTowerDraft(activeTower.model)
  }

  /** 库存弹窗点「不用库存」：建单照常走，库存一点不动 */
  const declineStock = (): void => {
    if (!stockDialog) return
    const current = stockDialog
    setStockDialog(null)
    if (current.mode === 'generate') {
      void generateDraft()
      return
    }
    void openCadDialog(current.baseRows, [])
  }

  /** 库存弹窗里点「使用并保存」：按填的用量扣行数量，清单里扣到 0 的行直接不给采购 */
  const confirmStockUse = async (): Promise<void> => {
    if (!stockDialog) return
    const useList: InventoryUse[] = []
    const usedByRow = new Map<string, number>()
    for (const plan of stockDialog.plans) {
      const match = stockDialog.matches.find((item) => item.key === plan.key)
      if (!match) continue
      if (!plan.checked) continue
      const value = Number(plan.use.trim())
      if (!Number.isFinite(value) || value <= 0) {
        toastError(`「${match.name} ${match.spec}」的使用数量要大于 0`)
        return
      }
      if (value > match.maxUse + 1e-9) {
        toastError(`「${match.name} ${match.spec}」最多只能用 ${match.maxUse}${match.stockUnit}`)
        return
      }
      useList.push({ itemId: match.itemId, qty: Math.round(value * 1000) / 1000 })
      usedByRow.set(plan.key, value)
    }
    if (useList.length === 0) {
      toastError('没有勾选要用的库存；不想用就点「不用库存，直接保存」')
      return
    }
    const adjustedRows = stockDialog.baseRows
      .map((row, index) => {
        const used = usedByRow.get(String(index))
        if (used === undefined) return row
        const stockNote = `库存抵扣 ${used}${row.unit || ''}`
        return {
          ...row,
          qty: Math.round((row.qty - used) * 1000) / 1000,
          note: [row.note?.trim(), stockNote].filter(Boolean).join('；')
        }
      })
      .filter((row) => row.qty > 0)
    if (adjustedRows.length === 0) {
      toastError('这次全用库存抵扣完了，清单里没有要采购的行；想继续采购就把使用数量改小一点')
      return
    }
    const mode = stockDialog.mode
    setStockDialog(null)
    if (mode === 'generate') {
      await generateDraft({
        rows: adjustedRows.map((row) => ({
          category: row.category,
          name: row.name,
          spec: row.spec,
          unit: row.unit,
          qty: row.qty,
          note: row.note ?? undefined,
          evidence: row.evidence
        })),
        inventoryUse: useList
      })
      return
    }
    await openCadDialog(adjustedRows, useList)
  }

  return {
    createOpen, setCreateOpen, form, setForm, projects, setProjects, deepProjectId, deepProjectHandled,
    wizardOpen, setWizardOpen, wizardBusy, setWizardBusy, wizardDrag, setWizardDrag,
    ai, setAi, onlineAnalysis, setOnlineAnalysis, pageDrag, setPageDrag, cardHint, setCardHint,
    preview, setPreview, savingPreview, setSavingPreview, stockDialog, setStockDialog, exportDir, setExportDir,
    savedOrderId, setSavedOrderId, filesOpen, setFilesOpen, analysis, setAnalysis, analysisForm, setAnalysisForm,
    previewGroups, draftGroups, refreshExportDir, openConfirm, startAnalysis, handleDroppedFiles, pickFromDialog,
    changeExportDir, openExportFolder, performPreviewSave, savePreviewAndExport, startGenerateDraft, startGenerateTowerDraft,
    declineStock, confirmStockUse, ...cad, ...draft
  }
}
