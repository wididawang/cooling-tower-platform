import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { DragEvent, ReactNode } from 'react'
import type {
  AiSettings,
  AnalysisCandidate,
  CadFileOption,
  DraftPreview,
  DraftPreviewRow,
  InventoryMatch,
  InventoryOrderUsage,
  InventoryUse,
  ItemSource,
  Project,
  PurchaseDeletedEntry,
  PurchaseGroup,
  PurchaseItem
} from '@shared/types'
import EmptyState from '@renderer/components/EmptyState'
import Modal from '@renderer/components/Modal'
import MultiTowerConfirm from '@features/purchase/ui/MultiTowerConfirm'
import { usePurchaseStore } from '@features/purchase/ui/store'
import { parseQtyInput, qtyProblem, unitOfCategory } from '@features/purchase/main/categories'
import { formatUnitTotals } from '@features/purchase/main/units'
import { formatBytes, formatDateTime, PURCHASE_STATUS_BADGE } from '@renderer/utils/format'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { registerRowFlusher } from '@renderer/utils/rowFlush'

/** 物料库里旧的分类写法，只用于物料表显示 */
const MATERIAL_ALIAS: Record<string, string> = { 冷却器管: '冷却器', 水泵: '循环水泵', 其他: '五金件' }

function aliasCategory(category: string): string {
  return MATERIAL_ALIAS[category] ?? category
}

const SOURCE_LABEL: Record<ItemSource, string> = {
  template: '模板',
  history: '历史',
  library: '资料库',
  contract: '合同',
  ai: '智能分析',
  manual: '手工'
}

interface NewItemForm {
  category: string
  spec: string
  qty: string
  note: string
}

const EMPTY_FORM: NewItemForm = { category: '板件', spec: '', qty: '1', note: '' }

/** 确认窗里可编辑的一行：数量先用文本收着，进清单确认窗时再统一校验成数字 */
interface DraftRowEdit {
  key: string
  category: string
  spec: string
  name: string
  unit: string
  qty: string
  note: string
  materialId: string
  evidence: string
  /** 和单台用料算出来的原值对比，保存时用来标「本单手工调整」 */
  baseline: string
}

let draftRowSeed = 0
function nextRowKey(): string {
  draftRowSeed += 1
  return `row-${draftRowSeed}`
}

function rowSignature(row: { spec: string; name: string; unit: string; qty: string }): string {
  return [row.spec, row.name, row.unit, row.qty].join('\u0001')
}

function toRowEdit(row: DraftPreviewRow): DraftRowEdit {
  const edit: DraftRowEdit = {
    key: nextRowKey(),
    category: row.category,
    spec: row.spec,
    name: row.name,
    unit: row.unit,
    qty: String(row.qty),
    note: row.note ?? '',
    materialId: row.materialId ?? '',
    evidence: row.evidence,
    baseline: ''
  }
  edit.baseline = rowSignature(edit)
  return edit
}

/** 组件分组：先铺单台用料卡里的顺序，手加的新组件补在后面 */
function groupListFor(groups: PurchaseGroup[], rows: { category: string }[]): PurchaseGroup[] {
  const list = groups.map((group) => ({ ...group }))
  const known = new Set(list.map((group) => group.key))
  for (const row of rows) {
    if (known.has(row.category)) continue
    known.add(row.category)
    list.push({ key: row.category, name: row.category })
  }
  return list
}

export default function Purchase(): JSX.Element {
  const {
    orders,
    activeId,
    detail,
    materials,
    materialKeyword,
    loading,
    busy,
    select,
    createOrder,
    removeOrder,
    setStatus,
    updateMeta,
    generateDraft,
    exportXlsx,
    analyzeFiles,
    analyzePaths,
    savePreview,
    exportToDir,
    updateQty,
    updateItem,
    addItem,
    removeItem,
    moveItem,
    moveItemTo,
    renameGroup,
    moveGroup,
    reorderGroups,
    addGroup,
    removeGroup,
    saveGroupTemplate,
    undoLabels,
    undoDelete,
    redoDelete,
    listDeleted,
    restoreDeleted,
    purgeDeleted,
    clearUndo,
    showSource,
    toggleSource,
    loadOrders,
    loadMaterials,
    setMaterialKeyword
  } = usePurchaseStore()
  const [searchParams] = useSearchParams()

  useEffect(() => {
    void loadOrders()
  }, [loadOrders])

  const orderIdParam = searchParams.get('orderId') ?? ''
  useEffect(() => {
    if (orderIdParam) void select(orderIdParam)
  }, [orderIdParam, select])

  // Ctrl+Z 撤销删除，Ctrl+Shift+Z 重做；正在输入框里打字时不抢快捷键
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return
      // 弹窗开着时 Ctrl+Z 交给弹窗自己（比如输入框里的撤销），别顺手撤掉后台的删除
      if (document.querySelector('[role=dialog]')) return
      event.preventDefault()
      if (event.shiftKey) void redoDelete()
      else void undoDelete()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [undoDelete, redoDelete])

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
  /** 清单预览：确认前只算不存 */
  const [preview, setPreview] = useState<DraftPreview | null>(null)
  const [savingPreview, setSavingPreview] = useState(false)
  /** 建单时读到的库存：有命中才弹窗，让用户自己决定用多少 */
  const [stockDialog, setStockDialog] = useState<{
    mode: 'create' | 'generate'
    orderId?: string
    matches: InventoryMatch[]
    baseRows: DraftPreviewRow[]
    plans: { key: string; checked: boolean; use: string }[]
  } | null>(null)
  /** 保存前选 CAD：默认带出该塔型卡片里登记的 CAD，可全不选或手动挑别的 */
  const [cadDialog, setCadDialog] = useState<{
    model: string
    candidates: CadFileOption[]
    selected: string[]
    rows: DraftPreviewRow[]
    inventoryUse: InventoryUse[]
  } | null>(null)
  const [cadLoading, setCadLoading] = useState(false)
  const [exportDir, setExportDir] = useState('')
  /** 确认窗里可编辑的材料行：只属于这张订单，绝不写回单台用料卡 */
  const [rowDrafts, setRowDrafts] = useState<DraftRowEdit[]>([])
  const [cardInfo, setCardInfo] = useState<{ cardModel: string; groups: PurchaseGroup[] } | null>(null)
  const [rowsBusy, setRowsBusy] = useState(false)
  const [rowsError, setRowsError] = useState<string | null>(null)
  const [rowsLoadedFor, setRowsLoadedFor] = useState<{ model: string; qty: number; rowCount: number } | null>(null)
  /** 台数改完后自动重算材料的提示：绿色=已重算，黄色=有手改没覆盖 */
  const [qtyAutoNote, setQtyAutoNote] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)
  const [filesOpen, setFilesOpen] = useState(false)
  const [itemOpen, setItemOpen] = useState(false)
  const [itemForm, setItemForm] = useState<NewItemForm>(EMPTY_FORM)
  const [groupOpen, setGroupOpen] = useState(false)
  const [groupName, setGroupName] = useState('')
  const [groupToRemove, setGroupToRemove] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [deletedOpen, setDeletedOpen] = useState(false)
  const [deletedList, setDeletedList] = useState<PurchaseDeletedEntry[]>([])
  const [clearingDeleted, setClearingDeleted] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [stockUsage, setStockUsage] = useState<InventoryOrderUsage[]>([])
  const [stockReturnOpen, setStockReturnOpen] = useState(false)
  const [returningStock, setReturningStock] = useState(false)
  const [materialOpen, setMaterialOpen] = useState(false)
  const [analysis, setAnalysis] = useState<AnalysisCandidate | null>(null)
  const [analysisForm, setAnalysisForm] = useState({ model: '', towerQty: '1', customer: '', projectId: '' })
  const [detailTower, setDetailTower] = useState<string | null>(null)
  const [orderKeyword, setOrderKeyword] = useState('')

  const towerList = detail?.order.towers ?? []
  const activeTower =
    towerList.length > 1 ? towerList.find((tower) => tower.model === detailTower) ?? towerList[0] : null
  const items = detail
    ? activeTower
      ? detail.items.filter((item) => item.towerModel === activeTower.model)
      : detail.items
    : []
  const groups = detail?.groups ?? []
  const conflictCount = items.filter((item) => item.conflict).length
  const zeroQtyCount = items.filter((item) => item.qty === 0).length
  const unitTotals = formatUnitTotals(items)
  const detailId = detail?.order.id ?? null

  // 换订单时塔型页签回到第一台，不把上一张单的选中状态带过来
  useEffect(() => {
    setDetailTower(null)
  }, [detailId])

  // 合并订单切塔型时，右下角「单台用料」跟着当前塔型换
  const detailTowerModel = activeTower?.model
  useEffect(() => {
    if (detailTowerModel) void loadMaterials(detailTowerModel)
  }, [detailTowerModel, loadMaterials])

  // 这张单用过多少库存：删除前要提醒，详情页里也可以一键退回
  useEffect(() => {
    let cancelled = false
    setStockUsage([])
    if (!detailId) return
    void window.api.inventory.orderUsage(detailId).then((result) => {
      if (!cancelled && result.ok) setStockUsage(result.data)
    })
    return () => {
      cancelled = true
    }
  }, [detailId])

  // 最近删除的条数：入口和弹窗标题上都显示，订单/明细有增删时顺手刷新一次
  useEffect(() => {
    let cancelled = false
    void listDeleted().then((list) => {
      if (!cancelled) setDeletedList(list)
    })
    return () => {
      cancelled = true
    }
  }, [listDeleted, orders.length, items.length])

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

  const returnStock = async (): Promise<void> => {
    if (!detail) return
    setReturningStock(true)
    const result = await window.api.inventory.returnOrder(detail.order.id)
    setReturningStock(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`已把 ${result.data.returned} 种库存退回到仓库`)
    setStockUsage([])
    setStockReturnOpen(false)
  }
  // 抬头台数改了、但草稿还是按老台数算的：这种单子最危险，必须在界面上喊出来
  const staleDraftQty =
    detail && detail.order.draftTowerQty !== null && detail.order.draftTowerQty !== detail.order.towerQty
      ? detail.order.draftTowerQty
      : null
  const rowsOf = (key: string): PurchaseItem[] => items.filter((item) => item.category === key)
  const groupToRemoveName = groups.find((group) => group.key === groupToRemove)?.name ?? ''
  // 预览里只铺有行的组件，空组件不占版面
  const previewGroups = preview
    ? preview.groups.filter((group) => preview.rows.some((row) => row.category === group.key))
    : []
  // 确认窗里的组件下拉：单台用料卡的顺序 + 手加行带出来的新组件
  const draftGroups = groupListFor(cardInfo?.groups ?? [], rowDrafts)
  const hasRowEdits =
    rowDrafts.some((row) => rowSignature(row) !== row.baseline) ||
    (rowsLoadedFor !== null && rowDrafts.length !== rowsLoadedFor.rowCount)

  /** 清单已经存好、只是 Excel 没写出去时记住单号，重试只重导出，绝不重复建单 */
  const [savedOrderId, setSavedOrderId] = useState<string | null>(null)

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
    setRowsLoadedFor({ model: cleanModel, qty, rowCount: res.data.rows.length })
    return true
  }

  const openConfirm = (candidate: AnalysisCandidate): void => {
    setPreview(null)
    setSavedOrderId(null)
    setFilesOpen(false)
    setQtyAutoNote(null)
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

  const patchRow = (key: string, patch: Partial<DraftRowEdit>): void => {
    setRowDrafts((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  }

  const addDraftRow = (): void => {
    const category = cardInfo?.groups[0]?.key ?? '板件'
    setRowDrafts((prev) => [
      ...prev,
      {
        key: nextRowKey(),
        category,
        spec: '',
        name: '',
        unit: unitOfCategory(category) ?? '件',
        qty: '1',
        note: '',
        materialId: '',
        evidence: '本单手工录入',
        baseline: ''
      }
    ])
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
  const openListPreview = (): void => {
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
    const rows: DraftPreviewRow[] = []
    for (const [index, row] of rowDrafts.entries()) {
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
      const spec = row.spec.trim()
      if (!spec) {
        toastError(`第 ${index + 1} 行规格没填`)
        return
      }
      rows.push({
        category: row.category,
        name: row.name.trim() || row.category,
        spec,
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
    setSavedOrderId(null)
    setPreview({
      model,
      towerQty: qty,
      cardModel: cardInfo?.cardModel ?? '手工录入',
      groups: groupListFor(cardInfo?.groups ?? [], rows),
      rows,
      skippedRows: 0
    })
  }

  const startAnalysis = async (paths: string[]): Promise<void> => {
    setWizardBusy(true)
    const candidate = await analyzePaths(paths, onlineAnalysis && ai?.enabled === true)
    setWizardBusy(false)
    if (!candidate) return
    setWizardOpen(false)
    openConfirm(candidate)
  }

  /** 拖进来的文件：先换成真实路径（Electron 不给 file.path），再交给主进程识别 */
  const handleDroppedFiles = (files: File[]): void => {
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

  /** 打开「选择 CAD 图纸」：按塔型从冷却塔项目文件的卡片里带出 CAD，默认全选 */
  const openCadDialog = async (rowsToSave: DraftPreviewRow[], inventoryUse: InventoryUse[]): Promise<void> => {
    if (!preview) return
    setCadDialog({ model: preview.model, candidates: [], selected: [], rows: rowsToSave, inventoryUse })
    setCadLoading(true)
    const result = await window.api.purchase.cadCandidates(preview.model)
    setCadLoading(false)
    if (!result.ok) {
      // 读卡片失败不挡住导出：弹窗里仍可手动挑 CAD
      toastError(result.error)
      return
    }
    setCadDialog((prev) =>
      prev
        ? {
            ...prev,
            candidates: result.data,
            selected: result.data.map((file) => file.path)
          }
        : prev
    )
  }

  /** 手动挑卡片里没有的 CAD：只加路径，导出时才复制 */
  const pickMoreCad = async (): Promise<void> => {
    const result = await window.api.purchase.pickCadFiles()
    if (!result.ok) {
      toastError(result.error)
      return
    }
    if (result.data.length === 0) return
    setCadDialog((prev) => {
      if (!prev) return prev
      const candidates = [...prev.candidates]
      for (const file of result.data) {
        if (!candidates.some((item) => item.path === file.path)) candidates.push(file)
      }
      return {
        ...prev,
        candidates,
        selected: Array.from(new Set([...prev.selected, ...result.data.map((file) => file.path)]))
      }
    })
  }

  /** CAD 弹窗点确认：带着选中的 CAD 真正保存 + 导出整包 */
  const saveWithCad = async (): Promise<void> => {
    if (!cadDialog) return
    const saved = await performPreviewSave(cadDialog.rows, cadDialog.inventoryUse, cadDialog.selected)
    if (saved) setCadDialog(null)
  }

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

  /** 组头接收拖放：拖组=调顺序，拖行=把这行挪进本组 */
  const onGroupDrop = (event: DragEvent<HTMLTableCellElement>, key: string): void => {
    event.preventDefault()
    const raw = event.dataTransfer.getData('text/plain')
    if (raw.startsWith('group:')) void reorderGroups(raw.slice(6), key)
    else if (raw.startsWith('item:')) void updateItem(raw.slice(5), { category: key })
  }
  const filteredMaterials = useMemo(() => {
    const kw = materialKeyword.trim().toLowerCase()
    if (!kw) return materials
    return materials.filter(
      (item) =>
        item.category.includes(kw) || item.spec.toLowerCase().includes(kw) || item.name.toLowerCase().includes(kw)
    )
  }, [materials, materialKeyword])
  const visibleOrders = useMemo(() => {
    const kw = orderKeyword.trim().toLowerCase()
    if (!kw) return orders
    return orders.filter((order) => `${order.model} ${order.code} ${order.customer ?? ''}`.toLowerCase().includes(kw))
  }, [orders, orderKeyword])

  /** 一键清空「最近删除」：连订单带明细一起从库里清掉，不能恢复 */
  const purgeAllDeleted = async (): Promise<void> => {
    if (clearingDeleted || deletedList.length === 0) return
    const confirmed = window.confirm(
      `把「最近删除」里的 ${deletedList.length} 条记录全部彻底删除？删了不能恢复；硬盘上的合同和方案文件不受影响。`
    )
    if (!confirmed) return
    setClearingDeleted(true)
    try {
      const result = await window.api.purchase.purgeAllDeleted()
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setDeletedList(await listDeleted())
      toastSuccess(`已彻底删除 ${result.data.orders} 张订单、${result.data.items} 行明细`)
    } finally {
      setClearingDeleted(false)
    }
  }

  return (
    <div
      className="relative flex h-full min-h-0 gap-3"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setPageDrag(true)
      }}
      onDragLeave={(event) => {
        // 拖进子元素也会触发 dragleave，只有真正离开整页才收提示
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        setPageDrag(false)
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setPageDrag(false)
        handleDroppedFiles(Array.from(event.dataTransfer.files ?? []))
      }}
    >
      {pageDrag ? (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-card border-2 border-dashed border-brand bg-[#f5f9fe]/92">
          <div className="text-center">
            <div className="text-[15px] font-medium text-brand">松手就识别合同 / 技术方案</div>
            <div className="mt-1 text-[12px] text-slate-500">
              PDF / Word / Excel / 图片都行，多份一起拖、拖文件夹也可以
            </div>
          </div>
        </div>
      ) : null}
      <aside className="flex w-[288px] shrink-0 flex-col gap-3">
        <div className="card flex shrink-0 items-center justify-between px-3 py-2">
          <span className="text-[13px] font-medium text-slate-800">采购订单（{orders.length}）</span>
          <button
            type="button"
            className="btn-primary h-7 px-2 text-[12px]"
            onClick={() => {
              setAnalysis(null)
              setPreview(null)
              setSavedOrderId(null)
              setWizardOpen(true)
            }}
          >
            ＋ 新建订单
          </button>
        </div>

        <div className="card min-h-0 flex-1 overflow-y-auto p-2">
          {orders.length > 0 ? (
            <input
              className="input mb-2 h-7"
              placeholder="搜型号 / 编号 / 单位"
              value={orderKeyword}
              onChange={(event) => setOrderKeyword(event.target.value)}
            />
          ) : null}
          {loading ? (
            <div className="py-10 text-center text-[12px] text-slate-400">正在读取订单…</div>
          ) : orders.length === 0 ? (
            <div className="px-2 py-10 text-center text-[12px] text-slate-400">
              还没有订单。
              <br />
              新建一个订单，或把历史配置表导入成历史订单。
              <div className="mt-2">
                <button
                  type="button"
                  className="text-brand hover:underline"
                  onClick={() => {
                    setDeletedOpen(true)
                    void listDeleted().then(setDeletedList)
                  }}
                >
                  查看最近删除
                </button>
              </div>
            </div>
          ) : visibleOrders.length === 0 ? (
            <div className="px-2 py-10 text-center text-[12px] text-slate-400">没有匹配「{orderKeyword}」的订单</div>
          ) : (
            <ul className="space-y-1.5">
              {visibleOrders.map((order) => (
                <li key={order.id}>
                  <button
                    type="button"
                    data-order-id={order.id}
                    onClick={() => void select(order.id)}
                    className={`w-full rounded border px-2.5 py-2 text-left transition-colors ${
                      activeId === order.id ? 'border-brand bg-[#eef4fb]' : 'border-transparent hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-medium text-slate-800">{order.model}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] ${PURCHASE_STATUS_BADGE[order.status].className}`}
                      >
                        {PURCHASE_STATUS_BADGE[order.status].label}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-500">
                      {order.customer || '未填单位'} · {order.towerQty} 台 · {order.itemCount} 项
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">{order.code}</div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <button
          type="button"
          className="card flex shrink-0 items-center justify-between px-3 py-2 text-left hover:bg-slate-50"
          onClick={() => {
            setDeletedOpen(true)
            void listDeleted().then(setDeletedList)
          }}
        >
          <span className="text-[12px] text-slate-600">最近删除（{deletedList.length}）</span>
          <span className="text-[11px] text-slate-400">找回删掉的订单 / 明细 →</span>
        </button>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col gap-3">
        {!detail ? (
          <div className="card flex flex-1 items-center justify-center">
            <EmptyState
              title="左侧选一个订单"
              description="新建订单后，用资料库的标准用量生成采购草稿，再按合同核对数量。"
            />
          </div>
        ) : (
          <>
            <div className="card shrink-0 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <EditableText
                  value={detail.order.model}
                  onCommit={(value) => void updateMeta({ model: value })}
                  className="w-[168px] page-title"
                />
                <span
                  className={`rounded px-1.5 py-0.5 text-[11px] ${PURCHASE_STATUS_BADGE[detail.order.status].className}`}
                >
                  {PURCHASE_STATUS_BADGE[detail.order.status].label}
                </span>
                <span className="text-[12px] text-slate-400">{detail.order.code}</span>
                {conflictCount > 0 ? (
                  <span className="text-[11px] text-[#b03a2e]">· 数量待核对 {conflictCount} 行</span>
                ) : null}
              </div>
              {towerList.length > 1 ? (
                <div className="mt-2 flex flex-wrap items-center gap-1 rounded border border-line bg-[#fafbfc] px-2 py-1.5">
                  <span className="mr-1 text-[11px] text-slate-400">塔型（共 {detail.order.towerQty} 台）</span>
                  {towerList.map((tower) => (
                    <button
                      key={tower.model}
                      type="button"
                      className={`rounded border px-2 py-0.5 text-[12px] ${
                        activeTower?.model === tower.model
                          ? 'border-brand bg-[#f4f7ff] text-brand'
                          : 'border-line text-slate-500'
                      }`}
                      onClick={() => setDetailTower(tower.model)}
                    >
                      {tower.model} · {tower.qty} 台
                      <span className="ml-1 text-[11px] text-slate-400">
                        {detail.items.filter((item) => item.towerModel === tower.model).length} 行
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="mt-2 grid grid-cols-3 gap-x-5 gap-y-1 text-[12px] text-slate-500">
                <MetaField
                  label="单位名称"
                  value={detail.order.customer}
                  onCommit={(value) => void updateMeta({ customer: value })}
                />
                <MetaField
                  label={activeTower ? `${activeTower.model} 台数` : '数量'}
                  value={String(activeTower?.qty ?? detail.order.towerQty)}
                  suffix="台"
                  inputMode="numeric"
                  onCommit={(value) => {
                    const text = value.trim()
                    if (text === '') return
                    const next = Number(text)
                    if (!Number.isFinite(next) || !Number.isInteger(next)) {
                      toastError('台数只能填整数，比如 2')
                      return
                    }
                    if (next < 1) {
                      toastError('台数至少 1 台')
                      return
                    }
                    if (next > 1000) {
                      toastError('台数最多 1000 台')
                      return
                    }
                    if (activeTower) {
                      if (next === activeTower.qty) return
                      void updateMeta({
                        towers: towerList.map((tower) =>
                          tower.model === activeTower.model ? { ...tower, qty: next } : tower
                        )
                      })
                      return
                    }
                    if (next !== detail.order.towerQty) void updateMeta({ towerQty: next })
                  }}
                />
                <MetaField
                  label="发货日期"
                  value={detail.order.shipDate}
                  placeholder="未填"
                  onCommit={(value) => void updateMeta({ shipDate: value })}
                />
                <MetaField
                  label="发货地址"
                  value={detail.order.shipAddress}
                  onCommit={(value) => void updateMeta({ shipAddress: value })}
                />
                <MetaField
                  label="联系电话"
                  value={detail.order.contactPhone}
                  onCommit={(value) => void updateMeta({ contactPhone: value })}
                />
                <MetaField
                  label="下单日期"
                  value={detail.order.orderDate}
                  onCommit={(value) => void updateMeta({ orderDate: value })}
                />
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-slate-500">
                <span className="shrink-0">关联项目</span>
                <select
                  className="input h-7 w-[260px]"
                  value={detail.order.projectId ?? ''}
                  onChange={(event) => void updateMeta({ projectId: event.target.value || null })}
                >
                  <option value="">不关联项目（临时清单）</option>
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.code} · {project.name}
                    </option>
                  ))}
                </select>
                {detail.order.projectId ? (
                  <Link to={`/projects/${detail.order.projectId}`} className="text-brand hover:underline">
                    打开项目 ↗
                  </Link>
                ) : null}
              </div>
              {!activeTower && staleDraftQty !== null ? (
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded border border-[#e6c07b] bg-[#fff8e6] px-2.5 py-2 text-[12px] text-[#8a5a00]">
                  <span className="min-w-0 flex-1 leading-relaxed">
                    台数已改成 {detail.order.towerQty} 台，明细还是按 {staleDraftQty} 台算的，数量没跟着变。
                    重算会替换自动生成的行、保留你手工加的行，算错了还能撤销。
                  </span>
                  <button
                    type="button"
                    className="btn shrink-0"
                    disabled={busy}
                    onClick={() => void startGenerateDraft()}
                  >
                    按 {detail.order.towerQty} 台重算
                  </button>
                </div>
              ) : null}
              {detail.order.sourceFiles.length > 0 ? (
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
                  <span>来源文件：</span>
                  {detail.order.sourceFiles.map((file) => (
                    <button
                      key={file}
                      type="button"
                      title={file}
                      className="text-brand hover:underline"
                      onClick={() => void window.api.app.openPath(file)}
                    >
                      {file.split(/[\\/]/).pop()}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button type="button" className="btn-primary" disabled={busy} onClick={() => void exportXlsx()}>
                  {activeTower ? `导出 ${towerList.length} 份塔型 Excel` : '导出 Excel'}
                </button>
                {!activeTower ? (
                  <button type="button" className="btn" disabled={busy} onClick={() => void startGenerateDraft()}>
                    {busy ? '生成中…' : '按单台用料生成草稿'}
                  </button>
                ) : null}
                {stockUsage.length > 0 ? (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    title="把这张单用掉、还没退回的库存退回仓库"
                    onClick={() => setStockReturnOpen(true)}
                  >
                    退回库存（{stockUsage.length} 种）
                  </button>
                ) : null}
                {detail.order.status === 'confirmed' ? (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => void setStatus(detail.order.id, 'draft')}
                    title="点错了就退回草稿，继续改"
                  >
                    退回草稿
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => void setStatus(detail.order.id, 'confirmed')}
                  >
                    确认订单
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  disabled={busy || detail.order.status === 'history'}
                  onClick={() => void setStatus(detail.order.id, 'history')}
                >
                  存为历史
                </button>
                <button
                  type="button"
                  className="btn text-[#b1352a] hover:border-[#e2b3ad] hover:bg-[#fdf2f1] hover:text-[#9c2f26]"
                  onClick={() => setConfirmDelete(true)}
                >
                  删除
                </button>
              </div>
            </div>

            <div className="card flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2">
                <span className="shrink-0 whitespace-nowrap text-[13px] font-medium text-slate-800">
                  冷却塔订单配置表
                </span>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <span className="text-[11px] text-slate-400">回车存 · Esc 取消，点单位可换</span>
                  <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-400">
                    <input type="checkbox" checked={showSource} onChange={toggleSource} />
                    显示来源
                  </label>
                  <button
                    type="button"
                    className="btn h-7 px-2 text-[12px]"
                    onClick={() => {
                      setDeletedOpen(true)
                      void listDeleted().then(setDeletedList)
                    }}
                  >
                    最近删除
                  </button>
                  <button type="button" className="btn h-7 px-2 text-[12px]" onClick={() => void saveGroupTemplate()}>
                    存为默认组件
                  </button>
                  <button
                    type="button"
                    className="btn h-7 px-2 text-[12px]"
                    onClick={() => {
                      setGroupName('')
                      setGroupOpen(true)
                    }}
                  >
                    ＋ 组件
                  </button>
                  <button
                    type="button"
                    className="btn h-7 px-2 text-[12px]"
                    onClick={() => {
                      setItemForm({ ...EMPTY_FORM, category: groups[0]?.key ?? '' })
                      setItemOpen(true)
                    }}
                  >
                    ＋ 添加行
                  </button>
                </div>
              </div>

              {undoLabels.length > 0 ? (
                <div className="flex shrink-0 items-center justify-between border-b border-line bg-[#fffaf0] px-3 py-1.5 text-[12px] text-[#8a6d3b]">
                  <span>
                    {undoLabels[undoLabels.length - 1]}
                    {undoLabels.length > 1 ? `（还可撤销 ${undoLabels.length - 1} 步）` : ''}
                  </span>
                  <div className="flex items-center gap-3">
                    <button type="button" className="text-brand hover:underline" onClick={() => void undoDelete()}>
                      撤销 <span className="text-[11px] text-slate-400">Ctrl+Z</span>
                    </button>
                    <button type="button" className="text-brand hover:underline" onClick={() => void redoDelete()}>
                      重做 <span className="text-[11px] text-slate-400">Ctrl+Shift+Z</span>
                    </button>
                    <button type="button" className="text-slate-400 hover:underline" onClick={clearUndo}>
                      关闭
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full border-collapse">
                  <thead className="sticky top-0 z-10">
                    <tr>
                      <th className="th w-[48px] text-center">序号</th>
                      <th className="th w-[120px]">组件名称</th>
                      <th className="th">型号规格</th>
                      <th className="th w-[118px] text-center">数量 / 单位</th>
                      <th className="th">备注</th>
                      {showSource ? <th className="th w-[76px] text-center">来源</th> : null}
                      <th className="th w-[84px] text-center">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map((group, groupIndex) => {
                      const rows = rowsOf(group.key)
                      const head = (
                        <td
                          className={`td align-top text-slate-700 ${
                            dropTarget === `group:${group.key}` ? 'bg-[#eef4fb]' : ''
                          }`}
                          rowSpan={Math.max(rows.length, 1)}
                          onDragOver={(event) => {
                            if (!event.dataTransfer.types.includes('text/plain')) return
                            event.preventDefault()
                            setDropTarget(`group:${group.key}`)
                          }}
                          onDragLeave={(event) => {
                            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
                            setDropTarget((prev) => (prev === `group:${group.key}` ? null : prev))
                          }}
                          onDrop={(event) => {
                            setDropTarget(null)
                            onGroupDrop(event, group.key)
                          }}
                        >
                          <div className="flex items-start gap-1">
                            <span
                              draggable
                              title="拖动调整组顺序；也可把某一行拖到本组"
                              className="cursor-move select-none text-[11px] leading-5 text-slate-300"
                              onDragStart={(event) => {
                                event.dataTransfer.setData('text/plain', `group:${group.key}`)
                                event.dataTransfer.effectAllowed = 'move'
                              }}
                              onDragEnd={() => setDropTarget(null)}
                            >
                              ⠿
                            </span>
                            <EditableText
                              value={group.name}
                              className="text-[12px] font-medium"
                              onCommit={(value) => void renameGroup(group.key, value)}
                            />
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 text-[11px] leading-none text-slate-400">
                            <button
                              type="button"
                              title="上移本组"
                              disabled={groupIndex === 0}
                              className="hover:text-brand disabled:opacity-30"
                              onClick={() => void moveGroup(group.key, 'up')}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              title="下移本组"
                              disabled={groupIndex === groups.length - 1}
                              className="hover:text-brand disabled:opacity-30"
                              onClick={() => void moveGroup(group.key, 'down')}
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              title="在本组加一行"
                              className="text-brand"
                              onClick={() => {
                                setItemForm({ ...EMPTY_FORM, category: group.key })
                                setItemOpen(true)
                              }}
                            >
                              ＋
                            </button>
                            <button
                              type="button"
                              title="删除本组"
                              className="hover:text-[#c0392b]"
                              onClick={() => setGroupToRemove(group.key)}
                            >
                              ✕
                            </button>
                          </div>
                        </td>
                      )
                      if (rows.length === 0) {
                        return (
                          <tr key={group.key} className="group-row">
                            <td className="td text-center text-slate-400">{groupIndex + 1}</td>
                            {head}
                            <td className="td text-slate-400" colSpan={2}>
                              未填
                            </td>
                            <td className="td text-slate-400">—</td>
                            {showSource ? <td className="td" /> : null}
                            <td className="td text-center">
                              <button
                                type="button"
                                className="text-[11px] text-brand hover:underline"
                                onClick={() => {
                                  setItemForm({ ...EMPTY_FORM, category: group.key })
                                  setItemOpen(true)
                                }}
                              >
                                添加
                              </button>
                            </td>
                          </tr>
                        )
                      }
                      return rows.map((item, idx) => (
                        <tr
                          key={item.id}
                          className={`${idx === 0 ? 'group-row ' : ''}${item.conflict ? 'bg-[#fff7f6]' : ''} ${
                            dropTarget === `item:${item.id}` ? 'shadow-[inset_0_2px_0_0_#2f6fed]' : ''
                          }`}
                          onDragOver={(event) => {
                            if (!event.dataTransfer.types.includes('text/plain')) return
                            event.preventDefault()
                            setDropTarget(`item:${item.id}`)
                          }}
                          onDragLeave={(event) => {
                            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
                            setDropTarget((prev) => (prev === `item:${item.id}` ? null : prev))
                          }}
                          onDrop={(event) => {
                            setDropTarget(null)
                            const raw = event.dataTransfer.getData('text/plain')
                            if (!raw.startsWith('item:')) return
                            event.preventDefault()
                            event.stopPropagation()
                            void moveItemTo(raw.slice(5), item.id)
                          }}
                        >
                          {idx === 0 ? (
                            <>
                              <td className="td text-center text-slate-500" rowSpan={rows.length}>
                                {groupIndex + 1}
                              </td>
                              {head}
                            </>
                          ) : null}
                          <td className="td">
                            <EditableText
                              value={item.spec || item.name}
                              placeholder="未填"
                              onCommit={(value) =>
                                void updateItem(item.id, item.spec ? { spec: value } : { name: value })
                              }
                            />
                          </td>
                          <td className="td text-center">
                            <QtyCell
                              item={item}
                              onCommit={(qty) => void updateQty(item.id, qty)}
                              onUnit={(unit) => void updateItem(item.id, { unit })}
                            />
                          </td>
                          <td className="td">
                            {item.conflict ? (
                              <div className="mb-0.5 text-[11px] text-[#c0392b]">{item.conflict}</div>
                            ) : null}
                            <EditableText
                              value={item.note ?? ''}
                              placeholder="—"
                              className="text-[11px]"
                              onCommit={(value) => void updateItem(item.id, { note: value })}
                            />
                          </td>
                          {showSource ? (
                            <td className="td text-center">
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
                                {SOURCE_LABEL[item.sourceKind]}
                              </span>
                            </td>
                          ) : null}
                          <td className="td whitespace-nowrap text-center">
                            <span
                              draggable
                              title="拖动这行到别的位置"
                              className="mr-1 cursor-move select-none text-[11px] text-slate-300"
                              onDragStart={(event) => {
                                event.dataTransfer.setData('text/plain', `item:${item.id}`)
                                event.dataTransfer.effectAllowed = 'move'
                              }}
                              onDragEnd={() => setDropTarget(null)}
                            >
                              ⠿
                            </span>
                            <button
                              type="button"
                              title="本组内上移"
                              disabled={idx === 0}
                              className="text-[11px] text-slate-400 hover:text-brand disabled:opacity-30"
                              onClick={() => void moveItem(item.id, 'up')}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              title="本组内下移"
                              disabled={idx === rows.length - 1}
                              className="ml-1 text-[11px] text-slate-400 hover:text-brand disabled:opacity-30"
                              onClick={() => void moveItem(item.id, 'down')}
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              className="ml-1.5 text-[11px] text-slate-400 hover:text-[#c0392b]"
                              onClick={() => void removeItem(item.id)}
                            >
                              删除
                            </button>
                          </td>
                        </tr>
                      ))
                    })}
                    <tr className="bg-[#fafbfc]">
                      <td className="td" colSpan={2}>
                        合计
                      </td>
                      <td className="td text-slate-500" colSpan={3}>
                        {groups.length} 组 · {items.length} 行{unitTotals ? ` · 合计 ${unitTotals}` : ''}
                        {zeroQtyCount > 0 ? (
                          <span className="ml-2 text-[#a4670f]">（{zeroQtyCount} 行数量为 0，导出前再看一眼）</span>
                        ) : null}
                      </td>
                      <td className="td" colSpan={showSource ? 1 : 0} />
                    </tr>
                    <tr>
                      <td className="td text-center text-slate-500">备注</td>
                      <td className="td text-slate-700" colSpan={showSource ? 6 : 5}>
                        <EditableText
                          value={detail.order.note ?? ''}
                          placeholder="未填，点这里写订单备注"
                          onCommit={(value) => void updateMeta({ note: value })}
                        />
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card shrink-0 overflow-hidden">
              <button
                type="button"
                className="flex w-full items-center justify-between px-3 py-2 text-left"
                onClick={() => setMaterialOpen((prev) => !prev)}
              >
                <span className="text-[13px] font-medium text-slate-800">
                  单台用料 · {activeTower?.model ?? detail.order.model}（{materials.length} 项）
                </span>
                <span className="text-[11px] text-slate-400">{materialOpen ? '收起' : '展开'}</span>
              </button>
              {materialOpen ? (
                <div className="max-h-[200px] overflow-auto border-t border-line">
                  <div className="sticky top-0 z-10 border-b border-line bg-white px-3 py-2">
                    <input
                      className="input h-7"
                      placeholder="搜规格或名称，如 915*1648 / 11# / 弯头"
                      value={materialKeyword}
                      onChange={(event) => setMaterialKeyword(event.target.value)}
                    />
                  </div>
                  {filteredMaterials.length === 0 ? (
                    <div className="px-4 py-8 text-center text-[12px] text-slate-400">
                      资料库里还没有这个型号的物料，后续可在物料库补录。
                    </div>
                  ) : (
                    <table className="w-full border-collapse">
                      <thead>
                        <tr>
                          <th className="th w-[92px]">组件</th>
                          <th className="th w-[170px]">规格</th>
                          <th className="th">名称</th>
                          <th className="th w-[96px] text-center">单台用量</th>
                          <th className="th w-[110px]">来源</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredMaterials.map((material) => (
                          <tr key={material.id}>
                            <td className="td">{aliasCategory(material.category)}</td>
                            <td className="td">{material.spec}</td>
                            <td className="td">{material.name}</td>
                            <td className="td text-center">{material.qtyPerTower ?? '—'}</td>
                            <td className="td text-slate-400">{material.source || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              ) : null}
            </div>
          </>
        )}
      </section>

      <Modal
        open={analysis !== null && preview === null && (analysis.towers?.length ?? 0) < 2}
        title="确认新订单 · 识别结果与本单材料"
        width={880}
        onClose={() => setAnalysis(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setAnalysis(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={
                !analysisForm.model.trim() || rowsBusy || rowDrafts.length === 0 || (qtyOnlyMismatch && !hasRowEdits)
              }
              onClick={openListPreview}
            >
              确认，查看清单
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label">型号</label>
              <input
                className="input"
                value={analysisForm.model}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, model: event.target.value }))}
              />
              {analysis && analysis.modelOptions.length > 1 ? (
                <div className="mt-1 flex flex-wrap gap-1">
                  {analysis.modelOptions.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={`rounded border px-1.5 py-0.5 text-[11px] ${
                        analysisForm.model === option ? 'border-brand text-brand' : 'border-line text-slate-500'
                      }`}
                      onClick={() => setAnalysisForm((prev) => ({ ...prev, model: option }))}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <div>
              <label className="label">台数</label>
              <input
                className="input"
                inputMode="numeric"
                value={analysisForm.towerQty}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, towerQty: event.target.value }))}
              />
              {analysis && analysis.qtyOptions.length > 1 ? (
                <div className="mt-1 flex flex-wrap gap-1">
                  {analysis.qtyOptions.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={`rounded border px-1.5 py-0.5 text-[11px] ${
                        analysisForm.towerQty === String(option)
                          ? 'border-brand text-brand'
                          : 'border-line text-slate-500'
                      }`}
                      onClick={() => setAnalysisForm((prev) => ({ ...prev, towerQty: String(option) }))}
                    >
                      {option} 台
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <div>
              <label className="label">单位名称</label>
              <input
                className="input"
                value={analysisForm.customer}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, customer: event.target.value }))}
              />
            </div>
          </div>

          {cardHint ? (
            <div
              className={`rounded border px-3 py-2 text-[12px] ${
                cardHint.ok
                  ? 'border-[#cfe3d0] bg-[#f4faf5] text-[#2f6b3a]'
                  : 'border-[#eccfca] bg-[#fdf4f3] text-[#a8392c]'
              }`}
            >
              {cardHint.ok ? '✓ ' : '! '}
              {cardHint.text}
            </div>
          ) : null}

          {qtyAutoNote ? (
            <div
              className={`rounded border px-3 py-2 text-[12px] ${
                qtyAutoNote.tone === 'ok'
                  ? 'border-[#cfe3d0] bg-[#f4faf5] text-[#2f6b3a]'
                  : 'border-[#f0d9a8] bg-[#fffaf0] text-[#8a6d3b]'
              }`}
            >
              {qtyAutoNote.tone === 'ok' ? '✓ ' : '! '}
              {qtyAutoNote.text}
            </div>
          ) : null}

          <div className="rounded border border-line">
            <div className="flex items-center justify-between border-b border-line bg-[#f7f8fa] px-3 py-1.5">
              <span className="text-[12px] font-medium text-slate-700">本单材料（可逐行修改）</span>
              <span className="text-[11px] text-slate-400">
                {rowsBusy ? '正在按单台用料算…' : `共 ${rowDrafts.length} 行`}
              </span>
            </div>
            <div className="max-h-[36vh] overflow-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="th w-[92px]">组件</th>
                    <th className="th w-[150px]">规格</th>
                    <th className="th">名称</th>
                    <th className="th w-[76px] text-center">数量</th>
                    <th className="th w-[82px] text-center">单位</th>
                    <th className="th w-[46px]"></th>
                  </tr>
                </thead>
                <tbody>
                  {rowDrafts.length === 0 ? (
                    <tr>
                      <td className="td text-center text-[12px] text-slate-400" colSpan={6}>
                        {rowsBusy ? '正在读取单台用料…' : '还没有材料行，点下面「按单台用料重算」或「添加一行」'}
                      </td>
                    </tr>
                  ) : (
                    rowDrafts.map((row, index) => (
                      <tr key={row.key}>
                        <td className="p-1">
                          <select
                            className="input h-7 w-full px-1 text-[12px]"
                            value={row.category}
                            onChange={(event) => {
                              const category = event.target.value
                              patchRow(row.key, {
                                category,
                                unit: unitOfCategory(category) ?? row.unit
                              })
                            }}
                          >
                            {draftGroups.map((group) => (
                              <option key={group.key} value={group.key}>
                                {group.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-1">
                          <input
                            className="input h-7 w-full px-1 text-[12px]"
                            value={row.spec}
                            placeholder={`第 ${index + 1} 行规格`}
                            onChange={(event) => patchRow(row.key, { spec: event.target.value })}
                          />
                        </td>
                        <td className="p-1">
                          <input
                            className="input h-7 w-full px-1 text-[12px]"
                            value={row.name}
                            placeholder="可不填，默认跟组件同名"
                            onChange={(event) => patchRow(row.key, { name: event.target.value })}
                          />
                        </td>
                        <td className="p-1">
                          <input
                            className="input h-7 w-full px-1 text-center text-[12px]"
                            inputMode="decimal"
                            value={row.qty}
                            onChange={(event) => patchRow(row.key, { qty: event.target.value })}
                          />
                        </td>
                        <td className="p-1">
                          <select
                            className="input h-7 w-full px-1 text-[12px]"
                            value={PURCHASE_UNITS.includes(row.unit) ? row.unit : ''}
                            onChange={(event) => patchRow(row.key, { unit: event.target.value })}
                          >
                            {!PURCHASE_UNITS.includes(row.unit) ? <option value="">{row.unit || '未填'}</option> : null}
                            {PURCHASE_UNITS.map((unit) => (
                              <option key={unit} value={unit}>
                                {unit}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-1 text-center">
                          <button
                            type="button"
                            className="text-[11px] text-[#a8392c] hover:underline"
                            title="删掉这一行（只影响本单）"
                            onClick={() => removeDraftRow(row.key)}
                          >
                            删除
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2">
              <button type="button" className="btn h-7 px-2 text-[12px]" disabled={rowsBusy} onClick={addDraftRow}>
                ＋ 添加一行
              </button>
              <button
                type="button"
                className="btn h-7 px-2 text-[12px]"
                disabled={rowsBusy}
                onClick={() => {
                  if (hasRowEdits && !window.confirm('按单台用料重算会覆盖下面手改过的行，继续吗？')) return
                  const qty = Number(analysisForm.towerQty.trim() || '0')
                  void loadRows(analysisForm.model, Number.isInteger(qty) ? qty : 0)
                }}
              >
                按单台用料重算
              </button>
              {rowsNeedRefresh && rowDrafts.length > 0 ? (
                <span className="text-[11px] text-[#c0392b]">型号 / 台数改过了，材料还是老参数算的</span>
              ) : null}
              <span className="ml-auto text-[11px] text-slate-400">只改这张订单，不回写单台用料卡</span>
            </div>
          </div>

          {rowsError ? (
            <div className="rounded border border-[#eccfca] bg-[#fdf4f3] px-3 py-2 text-[12px] text-[#a8392c]">
              {rowsError}
            </div>
          ) : null}

          {analysis && (analysis.projectName || analysis.contractNo) ? (
            <div className="flex flex-wrap gap-x-5 gap-y-1 rounded border border-line bg-[#fafbfc] px-3 py-2 text-[12px] text-slate-600">
              {analysis.projectName ? (
                <span>
                  <span className="text-slate-400">项目：</span>
                  {analysis.projectName}
                </span>
              ) : null}
              {analysis.contractNo ? (
                <span>
                  <span className="text-slate-400">合同号：</span>
                  {analysis.contractNo}
                </span>
              ) : null}
              {(analysis.onlineFiles ?? 0) > 0 ? (
                <span className="text-[#2f7d4a]">在线识别 {analysis.onlineFiles} 份</span>
              ) : null}
            </div>
          ) : null}

          {analysis && analysis.notes.length > 0 ? (
            <div className="rounded border border-[#f0d9a8] bg-[#fffaf0] px-3 py-2 text-[12px] text-[#8a6d3b]">
              {analysis.notes.map((note) => (
                <div key={note}>· {note}</div>
              ))}
            </div>
          ) : null}

          <div className="rounded border border-line">
            <button
              type="button"
              className="flex w-full items-center justify-between px-3 py-2 text-left"
              onClick={() => setFilesOpen((prev) => !prev)}
            >
              <span className="text-[12px] text-slate-700">
                识别依据 · {analysis?.files.length ?? 0} 个文件
                {analysis && analysis.files.length > 0
                  ? ` · ${analysis.files.reduce((sum, file) => sum + file.charCount, 0)} 字`
                  : ''}
              </span>
              <span className="text-[11px] text-slate-400">{filesOpen ? '收起' : '展开'}</span>
            </button>
            {filesOpen ? (
              <div className="space-y-2 border-t border-line px-3 py-2">
                {analysis?.files.map((file) => (
                  <div key={file.path} className="rounded border border-line px-3 py-2">
                    <div className="flex items-center justify-between">
                      <span className="truncate text-[12px] font-medium text-slate-700">{file.name}</span>
                      <span className="ml-2 shrink-0 text-[11px] text-slate-400">
                        {file.online ? (
                          <span className="mr-1 rounded bg-[#ecf7ee] px-1 py-0.5 text-[#2f7d4a]">在线</span>
                        ) : null}
                        {file.textSource === 'ocr' ? (
                          <span className="mr-1 rounded bg-[#eef4ff] px-1 py-0.5 text-[#2f6fed]">OCR</span>
                        ) : null}
                        {file.ext.replace('.', '').toUpperCase()} · {file.charCount} 字
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      型号：{file.model ?? '未识别'} · 台数：{file.towerQty ?? '未识别'}
                      {file.circulation ? ` · 循环水量：${file.circulation}` : ''}
                      {file.online?.customer ?? file.customer ? ` · 甲方：${file.online?.customer ?? file.customer}` : ''}
                      {file.online?.contractNo ? ` · 合同号：${file.online.contractNo}` : ''}
                    </div>
                    {file.online?.summary ? (
                      <div className="mt-1 rounded bg-[#f7f9fb] px-2 py-1 text-[11px] leading-5 text-slate-600">
                        {file.online.summary}
                      </div>
                    ) : null}
                    {file.online && (file.online.keyTerms.length > 0 || file.online.risks.length > 0) ? (
                      <div className="mt-1 space-y-1 text-[11px] leading-5">
                        {file.online.keyTerms.length > 0 ? (
                          <div className="text-slate-500">
                            <span className="text-slate-400">关键条款：</span>
                            {file.online.keyTerms.join('；')}
                          </div>
                        ) : null}
                        {file.online.risks.length > 0 ? (
                          <div className="text-[#8a6d3b]">
                            <span className="text-slate-400">需核对：</span>
                            {file.online.risks.join('；')}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    {file.snippets.length > 0 ? (
                      <div className="mt-1 space-y-0.5 text-[11px] text-slate-400">
                        {file.snippets.map((snippet) => (
                          <div key={snippet} className="truncate">
                            「{snippet}」
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {file.textSource === 'ocr' ? (
                      <div className="mt-1 text-[11px] text-[#8a6d3b]">
                        扫描件 / 图片，已用本机 OCR 读取，型号和台数请核对
                      </div>
                    ) : null}
                    {file.warnings.length > 0 && !file.model && !file.towerQty ? (
                      <div className="mt-1 text-[11px] text-[#c0392b]">{file.warnings.join('；')}</div>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <p className="text-[11px] leading-5 text-slate-400">
            {(analysis?.onlineFiles ?? 0) > 0
              ? '文字在本机抽取，在线模型只接收文字、不上传原 PDF/Word；扫描件先走本机 OCR。在线结果仅作辅助，型号、台数、客户和条款请人工核对。'
              : '本机识别（不联网）：xlsx / docx / pdf 直读文字，扫描件和图片走 Windows 自带 OCR；老 .doc、字太小或拍糊了可能读不全。'}
          </p>
        </div>
      </Modal>

      {analysis && (analysis.towers?.length ?? 0) >= 2 ? (
        <MultiTowerConfirm
          analysis={analysis}
          projects={projects}
          initialCustomer={analysisForm.customer}
          initialProjectId={analysisForm.projectId}
          onClose={() => setAnalysis(null)}
        />
      ) : null}

      <Modal
        open={preview !== null}
        title="确认采购清单 · 保存后自动导出"
        width={780}
        onClose={() => {
          if (savingPreview) return
          // 单子已经存好了，关窗就是结束这次建单，别再把「确认新订单」翻出来重复建
          if (savedOrderId !== null) {
            setPreview(null)
            setAnalysis(null)
            setSavedOrderId(null)
            return
          }
          setPreview(null)
        }}
        footer={
          <>
            {savedOrderId === null ? (
              <button type="button" className="btn" disabled={savingPreview} onClick={() => setPreview(null)}>
                返回修改
              </button>
            ) : null}
            <button
              type="button"
              className="btn-primary"
              disabled={savingPreview}
              onClick={() => void savePreviewAndExport()}
            >
              {savingPreview ? '正在保存…' : savedOrderId !== null ? '重新导出 Excel' : '保存并导出 Excel'}
            </button>
          </>
        }
      >
        {preview ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-slate-600">
              <span className="rounded bg-[#eef4fb] px-2 py-0.5 text-[13px] font-medium text-brand">
                {preview.model}
              </span>
              <span>{preview.towerQty} 台</span>
              <span className="text-slate-400">单台用料卡 {preview.cardModel}</span>
              <span className="text-slate-400">
                共 {previewGroups.length} 组 · {preview.rows.length} 行
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="shrink-0 text-[11px] text-slate-500">单位名称</span>
              <input
                className="input h-7"
                value={analysisForm.customer}
                disabled={savedOrderId !== null}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, customer: event.target.value }))}
                placeholder="可不填，保存后还能在详情里改"
              />
            </div>

            <div className="flex items-center gap-2">
              <span className="shrink-0 text-[11px] text-slate-500">关联项目</span>
              <select
                className="input h-7"
                value={analysisForm.projectId}
                disabled={savedOrderId !== null}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, projectId: event.target.value }))}
              >
                <option value="">不关联项目</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.code} · {project.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="max-h-[44vh] overflow-auto rounded border border-line">
              <table className="w-full table-fixed">
                <thead>
                  <tr>
                    <th className="th w-[210px]">规格</th>
                    <th className="th">名称</th>
                    <th className="th w-[96px] text-center">数量</th>
                    <th className="th w-[64px] text-center">单位</th>
                  </tr>
                </thead>
                {previewGroups.map((group) => {
                  const rows = preview.rows.filter((row) => row.category === group.key)
                  return (
                    <tbody key={group.key}>
                      <tr className="bg-[#f7f8fa]">
                        <td className="td font-medium text-slate-700" colSpan={4}>
                          {group.name}
                          <span className="ml-2 text-[11px] font-normal text-slate-400">{rows.length} 行</span>
                        </td>
                      </tr>
                      {rows.map((row, index) => (
                        <tr key={`${group.key}-${index}`}>
                          <td className="td">{row.spec}</td>
                          <td className="td">{row.name}</td>
                          <td className="td text-center font-medium">{row.qty}</td>
                          <td className="td text-center">{row.unit}</td>
                        </tr>
                      ))}
                    </tbody>
                  )
                })}
              </table>
            </div>

            <div className="flex items-start gap-2 rounded border border-line bg-[#f9fafb] px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-slate-500">采购清单库（保存后新建「塔型-单位-台数-日期」文件夹，导出 Excel + 合同/方案 + CAD）</div>
                <div className="mt-0.5 break-all font-mono text-[12px] text-slate-700">{exportDir || '未设置'}</div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  className="btn h-7 px-2 text-[12px]"
                  title="在资源管理器里打开采购清单保存目录"
                  onClick={() => void openExportFolder()}
                >
                  打开文件夹 ↗
                </button>
                <button
                  type="button"
                  className="btn h-7 shrink-0 px-2 text-[12px]"
                  disabled={savingPreview}
                  onClick={() => void changeExportDir()}
                >
                  更改
                </button>
              </div>
            </div>

            <p className="text-[11px] leading-5 text-slate-400">
              材料行在上一步按「单台用量 × {preview.towerQty} 台」算出来，也可以逐行改；这里看到的就是保存后进库的内容。
              改数只写这张订单，单台用料卡不动。
              {preview.skippedRows > 0 ? `另有 ${preview.skippedRows} 行单台用量为 0，不参与采购。` : ''}
              {savedOrderId !== null
                ? '这张单已经存好了，这个窗口现在只负责把 Excel 写出去。'
                : '点「保存并导出」才会建单；关掉窗口不会留下任何单据。'}
            </p>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={stockDialog !== null}
        title="仓库里还有这些材料"
        width={760}
        onClose={() => {
          if (savingPreview) return
          // 关窗等于这次先不保存，回到清单确认窗；不会扣库存
          setStockDialog(null)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={savingPreview} onClick={declineStock}>
              不用库存，下一步
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={savingPreview}
              onClick={() => void confirmStockUse()}
            >
              {savingPreview ? '正在保存…' : '使用库存，下一步'}
            </button>
          </>
        }
      >
        {stockDialog ? (
          <div className="space-y-3">
            <p className="text-[12px] leading-relaxed text-slate-600">
              这次清单里有 <b>{stockDialog.matches.length}</b> 项仓库里还有的材料。勾上要用的，
              确认后库存按「本次使用」扣减，这张清单的采购数量也相应减少；
              <span className="text-slate-500">单台用料卡里的数量不动</span>。
            </p>
            <div className="max-h-[46vh] overflow-auto rounded border border-line">
              <table className="w-full min-w-[640px] border-collapse">
                <thead className="sticky top-0 z-10">
                  <tr>
                    <th className="th w-[46px] text-center">用</th>
                    <th className="th">材料</th>
                    <th className="th w-[92px] text-right">本单需要</th>
                    <th className="th w-[92px] text-right">仓库库存</th>
                    <th className="th w-[96px] text-right">本次使用</th>
                    <th className="th w-[100px] text-right">用后剩余</th>
                  </tr>
                </thead>
                <tbody>
                  {stockDialog.matches.map((match) => {
                    const plan = stockDialog.plans.find((item) => item.key === match.key)
                    const used = plan?.checked ? Number(plan.use.trim()) : 0
                    const remaining = Number.isFinite(used) ? match.stockQty - used : match.stockQty
                    return (
                      <tr key={match.key} className="even:bg-[#fafbfc]">
                        <td className="td text-center">
                          <input
                            type="checkbox"
                            className="h-3.5 w-3.5 accent-[#1d5db1]"
                            checked={plan?.checked ?? false}
                            disabled={savingPreview}
                            onChange={(event) =>
                              setStockDialog((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      plans: prev.plans.map((item) =>
                                        item.key === match.key ? { ...item, checked: event.target.checked } : item
                                      )
                                    }
                                  : prev
                              )
                            }
                          />
                        </td>
                        <td className="td">
                          <div className="font-medium text-slate-700">{match.name}</div>
                          <div className="text-[11px] text-slate-400">{match.spec}</div>
                        </td>
                        <td className="td whitespace-nowrap text-right tabular-nums text-slate-600">
                          {match.needQty}
                          {match.needUnit}
                        </td>
                        <td className="td whitespace-nowrap text-right tabular-nums text-[#1e7a3f]">
                          {match.stockQty}
                          {match.stockUnit}
                        </td>
                        <td className="td whitespace-nowrap text-right">
                          <input
                            className="input h-7 w-[72px] text-right tabular-nums"
                            value={plan?.use ?? ''}
                            disabled={savingPreview || !plan?.checked}
                            onChange={(event) =>
                              setStockDialog((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      plans: prev.plans.map((item) =>
                                        item.key === match.key ? { ...item, use: event.target.value } : item
                                      )
                                    }
                                  : prev
                              )
                            }
                          />
                        </td>
                        <td className="td whitespace-nowrap text-right tabular-nums text-slate-600">
                          {remaining >= 0 ? remaining : '—'}
                          {match.stockUnit}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] leading-5 text-slate-400">
              最多能用 min(本单需要, 仓库库存)。清单里某行用完库存后数量变 0，就不再有这一行要采购。
              点「不用库存」库存原样不动；两种方式都会正常保存清单，单台用料卡都不动。
            </p>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={cadDialog !== null}
        title="选择 CAD 图纸 · 和清单一起保存"
        width={820}
        onClose={() => {
          if (savingPreview) return
          // 关窗等于这次先不保存，回到清单确认窗
          setCadDialog(null)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={savingPreview} onClick={() => setCadDialog(null)}>
              取消，本次不保存
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={savingPreview || cadLoading}
              onClick={() => void saveWithCad()}
            >
              {savingPreview
                ? '正在保存…'
                : cadDialog && cadDialog.selected.length > 0
                  ? `保存并导出（含 ${cadDialog.selected.length} 个 CAD）`
                  : '不选 CAD，直接保存导出'}
            </button>
          </>
        }
      >
        {cadDialog ? (
          <div className="space-y-3">
            <div className="rounded border border-line bg-[#f9fafb] px-3 py-2 text-[12px] leading-5 text-slate-600">
              <div>
                本单塔型 <b className="text-brand">{cadDialog.model}</b> · {preview?.towerQty ?? 1} 台 ·{' '}
                {cadDialog.rows.length} 行
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                保存时会在采购清单库新建一个「塔型-单位名称-台数-日期」文件夹，里面放：
                Excel 1 份 · 合同/技术方案 {analysis?.files.length ?? 0} 份 · CAD {cadDialog.selected.length} 份
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-medium text-slate-700">
                该塔型卡片里的 CAD 图纸（{cadDialog.candidates.length} 个，已选 {cadDialog.selected.length} 个）
              </span>
              <button
                type="button"
                className="text-[11px] text-brand hover:underline"
                disabled={cadDialog.candidates.length === 0}
                onClick={() =>
                  setCadDialog((prev) => (prev ? { ...prev, selected: prev.candidates.map((file) => file.path) } : prev))
                }
              >
                全选
              </button>
              <button
                type="button"
                className="text-[11px] text-slate-500 hover:text-brand"
                disabled={cadDialog.selected.length === 0}
                onClick={() => setCadDialog((prev) => (prev ? { ...prev, selected: [] } : prev))}
              >
                全不选
              </button>
              <button
                type="button"
                className="btn ml-auto h-7 px-2 text-[11px]"
                disabled={cadLoading || savingPreview}
                onClick={() => void pickMoreCad()}
              >
                手动选择其他 CAD…
              </button>
            </div>

            {cadLoading ? (
              <div className="rounded border border-line px-4 py-6 text-center text-[12px] text-slate-400">
                正在从「冷却塔项目文件 → CAD 图纸」里按塔型找 CAD…
              </div>
            ) : cadDialog.candidates.length === 0 ? (
              <div className="rounded border border-dashed border-[#d9c38a] bg-[#fffaf0] px-4 py-4 text-[12px] leading-6 text-[#7a5c1f]">
                这张塔型卡片下还没有登记 CAD 图纸。可以先去
                <b>「冷却塔项目文件 → CAD 图纸」</b>
                给该塔型添加 dwg/dxf 文件；也可以现在手动选，或先不选 CAD 直接保存导出。
              </div>
            ) : (
              <div className="max-h-[42vh] overflow-auto rounded border border-line">
                {cadDialog.candidates.map((file) => {
                  const checked = cadDialog.selected.includes(file.path)
                  return (
                    <label
                      key={file.path}
                      className="flex cursor-pointer items-start gap-2 border-b border-line/70 px-3 py-2 last:border-b-0 hover:bg-[#f7f9fc]"
                      title={file.path}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#1d5db1]"
                        checked={checked}
                        disabled={savingPreview}
                        onChange={(event) =>
                          setCadDialog((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  selected: event.target.checked
                                    ? [...prev.selected, file.path]
                                    : prev.selected.filter((item) => item !== file.path)
                                }
                              : prev
                          )
                        }
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-slate-700">
                            {file.name}
                          </span>
                          <span className="shrink-0 rounded bg-[#f3eefb] px-1.5 py-0.5 text-[10px] text-[#5b3aa8]">
                            CAD
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-x-2 text-[10px] text-slate-400">
                          <span>{file.workspaceName}</span>
                          <span>{formatBytes(file.sizeBytes)}</span>
                          <span>{formatDateTime(file.modifiedAt)}</span>
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400">{file.path}</div>
                      </div>
                    </label>
                  )
                })}
              </div>
            )}

            <p className="text-[11px] leading-5 text-slate-400">
              CAD 是直接从原位置复制到新建的采购文件夹，原文件不动；不勾也能保存清单，之后再补登 CAD。
              每台塔要不同图纸时，就把这台塔的多份 CAD 都放在卡片里，这里默认全选、可逐个取消。
            </p>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={wizardOpen}
        title="新建采购订单 · 拖入合同或技术方案"
        width={560}
        onClose={() => {
          if (wizardBusy) return
          setWizardOpen(false)
          setWizardDrag(false)
        }}
        footer={
          <button
            type="button"
            className="btn"
            disabled={wizardBusy}
            onClick={() => {
              setWizardOpen(false)
              setWizardDrag(false)
            }}
          >
            取消
          </button>
        }
      >
        <div className="space-y-3">
          <div
            className={`flex h-[196px] flex-col items-center justify-center rounded-card border-2 border-dashed px-4 text-center transition-colors ${
              wizardBusy || wizardDrag ? 'border-brand bg-[#f5f9fe]' : 'border-line bg-[#fafbfc]'
            }`}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return
              event.preventDefault()
              setWizardDrag(true)
            }}
            onDragLeave={() => setWizardDrag(false)}
            onDrop={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return
              // 不 stopPropagation 会被整页的拖放再处理一次，同一份文件识别两遍
              event.preventDefault()
              event.stopPropagation()
              setWizardDrag(false)
              setPageDrag(false)
              handleDroppedFiles(Array.from(event.dataTransfer.files ?? []))
            }}
          >
            {wizardBusy ? (
              <>
                <div className="text-[14px] font-medium text-brand">
                  {onlineAnalysis ? '正在联网识别合同…' : '正在读取合同…'}
                </div>
                <div className="mt-1 text-[12px] text-slate-500">
                  {onlineAnalysis
                    ? '本机先抽文字，在线模型只接收文字；一般 5–20 秒'
                    : '文字直接读，扫描件 / 图片走本机 OCR，一般 2–6 秒'}
                </div>
              </>
            ) : (
              <>
                <div className="text-[14px] font-medium text-slate-700">把合同 / 技术方案拖到这里</div>
                <div className="mt-1 text-[12px] text-slate-500">
                  PDF / Word / Excel / 图片；可以多份一起拖，也可以拖文件夹
                </div>
                <button type="button" className="btn mt-3 h-7 px-3 text-[12px]" onClick={() => void pickFromDialog()}>
                  选择文件
                </button>
              </>
            )}
          </div>
          <label className="flex cursor-pointer items-start gap-2 text-[12px] text-slate-600">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={onlineAnalysis}
              disabled={!ai?.enabled || !ai.hasKey || wizardBusy}
              onChange={(event) => setOnlineAnalysis(event.target.checked)}
            />
            <span>
              在线识别（合同 / 技术方案）
              {!ai?.enabled || !ai.hasKey ? (
                <span className="ml-1 text-slate-400">未配置 · 到设置页「联网识别」填接口和 Key</span>
              ) : onlineAnalysis ? (
                <span className="ml-1 text-slate-400">只发文字，不上传原文件；失败自动回退本机规则</span>
              ) : (
                <span className="ml-1 text-slate-400">已关闭，这次按本机规则识别</span>
              )}
            </span>
          </label>
          <p className="text-[11px] leading-5 text-slate-400">
            {onlineAnalysis
              ? '文字在本机抽取后发给在线模型，用来识别型号、台数、客户、合同号、关键条款和风险；扫描件先走本机 OCR。确认后才算清单。'
              : '本机识别（不联网）：xlsx / docx / pdf 直读文字，扫描件和图片走 Windows 自带 OCR；老 .doc、字太小或拍糊了可能读不全。'}
          </p>
          <div className="border-t border-line pt-2 text-[12px] text-slate-500">
            没有合同？
            <button
              type="button"
              className="ml-1 text-brand hover:underline"
              onClick={() => {
                setWizardOpen(false)
                setCreateOpen(true)
              }}
            >
              手动填型号建单
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={createOpen}
        title="手动新建采购订单"
        width={460}
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setCreateOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!form.model.trim()}
              onClick={() => {
                const qtyText = form.towerQty.trim()
                const qty = Number(qtyText || '1')
                if (!Number.isInteger(qty) || qty < 1 || qty > 1000) {
                  toastError('台数要填 1–1000 的整数')
                  return
                }
                void createOrder({
                  model: form.model.trim().toUpperCase(),
                  customer: form.customer.trim() || undefined,
                  projectId: form.projectId || null,
                  towerQty: qty
                })
                setCreateOpen(false)
                setForm({ model: '', customer: '', projectId: '', towerQty: '1' })
              }}
            >
              创建
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">塔型型号（如 KBL-400T / 400K）</label>
            <input
              className="input"
              autoFocus
              placeholder="KBL-400T"
              value={form.model}
              onChange={(event) => setForm((prev) => ({ ...prev, model: event.target.value }))}
            />
            <p className="mt-1 text-[11px] text-slate-400">
              型号决定用资料库里哪一组标准用量；和「冷却塔项目文件」里的卡片同名时可直接对应。
            </p>
          </div>
          <div>
            <label className="label">单位名称</label>
            <input
              className="input"
              placeholder="聚利泰合国际贸易有限公司"
              value={form.customer}
              onChange={(event) => setForm((prev) => ({ ...prev, customer: event.target.value }))}
            />
          </div>
          <div>
            <label className="label">关联项目</label>
            <select
              className="input"
              value={form.projectId}
              onChange={(event) => setForm((prev) => ({ ...prev, projectId: event.target.value }))}
            >
              <option value="">不关联项目（临时清单）</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.code} · {project.name}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-slate-400">采购单会出现在项目详情的「采购」里，也可以留空。</p>
          </div>
          <div>
            <label className="label">数量（台）</label>
            <input
              className="input w-[120px]"
              inputMode="numeric"
              value={form.towerQty}
              onChange={(event) => setForm((prev) => ({ ...prev, towerQty: event.target.value }))}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={itemOpen}
        title="添加明细行"
        width={460}
        onClose={() => setItemOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setItemOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!itemForm.spec.trim()}
              onClick={() => {
                const spec = itemForm.spec.trim()
                const label = groups.find((group) => group.key === itemForm.category)?.name ?? itemForm.category
                const unit = unitOfCategory(itemForm.category) ?? '件'
                const parsed = parseQtyInput(unit, itemForm.qty)
                if (parsed.error) {
                  toastError(`${parsed.error}；这一行的单位是「${unit}」`)
                  return
                }
                void addItem({
                  category: itemForm.category,
                  name: `${label} ${spec}`,
                  spec,
                  unit,
                  qty: parsed.value,
                  sourceKind: 'manual',
                  towerModel: activeTower?.model,
                  note: itemForm.note.trim() || undefined
                })
                setItemOpen(false)
              }}
            >
              添加
            </button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">组件名称</label>
            <select
              className="input"
              value={itemForm.category}
              onChange={(event) => setItemForm((prev) => ({ ...prev, category: event.target.value }))}
            >
              {groups.map((group) => (
                <option key={group.key} value={group.key}>
                  {group.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">型号规格</label>
            <input
              className="input"
              placeholder="3000*1250*1.8"
              value={itemForm.spec}
              onChange={(event) => setItemForm((prev) => ({ ...prev, spec: event.target.value }))}
            />
          </div>
          <div>
            <label className="label">数量（{unitOfCategory(itemForm.category) ?? '件'}）</label>
            <input
              className="input"
              inputMode="numeric"
              value={itemForm.qty}
              onChange={(event) => setItemForm((prev) => ({ ...prev, qty: event.target.value }))}
            />
            <p className="mt-1 text-[11px] text-slate-400">件 / 台 / 张 这类单位只能填整数；米、千克可以填小数。</p>
          </div>
          <div>
            <label className="label">备注</label>
            <input
              className="input"
              value={itemForm.note}
              onChange={(event) => setItemForm((prev) => ({ ...prev, note: event.target.value }))}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={stockReturnOpen}
        title="把这单用掉的库存退回仓库"
        width={520}
        onClose={() => {
          if (!returningStock) setStockReturnOpen(false)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={returningStock} onClick={() => setStockReturnOpen(false)}>
              取消
            </button>
            <button type="button" className="btn-primary" disabled={returningStock} onClick={() => void returnStock()}>
              {returningStock ? '退回中…' : '确认退回库存'}
            </button>
          </>
        }
      >
        <div className="grid gap-2 text-[12px] text-slate-600">
          <p>这张单还没退回的库存如下，确认后会加回仓库，并记一条「退回」流水。</p>
          {stockUsage.length === 0 ? (
            <div className="py-3 text-center text-slate-400">没有可退回的库存。</div>
          ) : (
            <div className="max-h-[280px] overflow-auto rounded border border-line">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="th">材料名称</th>
                    <th className="th">规格</th>
                    <th className="th w-[110px] text-right">退回数量</th>
                  </tr>
                </thead>
                <tbody>
                  {stockUsage.map((item) => (
                    <tr key={item.itemId} className="even:bg-[#fafbfc]">
                      <td className="td text-slate-700">{item.name}</td>
                      <td className="td text-slate-600">{item.spec}</td>
                      <td className="td whitespace-nowrap text-right tabular-nums text-[#1e7a3f]">
                        +{item.qty.toLocaleString()}
                        {item.unit || ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[11px] text-slate-400">
            退回后如果再从「最近删除」恢复这张订单，库存不会自动重新扣减，需要重新确认用量。
          </p>
        </div>
      </Modal>

      <Modal
        open={confirmDelete}
        title="删除订单"
        width={400}
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn-danger"
              onClick={() => {
                if (detail) void removeOrder(detail.order.id)
                setConfirmDelete(false)
              }}
            >
              删除
            </button>
          </>
        }
      >
        <p className="text-[13px] text-slate-600">
          订单 {detail?.order.code} 和它的 {items.length}{' '}
          行明细会从列表里移除（不会删硬盘上的合同和方案文件）。删完可以在「最近删除」里找回，保留 30 天。
        </p>
        {stockUsage.length > 0 ? (
          <p className="mt-2 rounded border border-[#e6c07b] bg-[#fff8e6] px-2.5 py-2 text-[12px] leading-relaxed text-[#8a5a00]">
            这张单用过 {stockUsage.length}{' '}
            种库存，直接删除不会退回仓库。要退库请先关掉这个窗口，点详情页的「退回库存」。
          </p>
        ) : null}
      </Modal>

      <Modal
        open={groupOpen}
        title="新增组件"
        width={400}
        onClose={() => setGroupOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setGroupOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!groupName.trim()}
              onClick={() => {
                void addGroup(groupName)
                setGroupOpen(false)
              }}
            >
              添加
            </button>
          </>
        }
      >
        <div>
          <label className="label">组件名称（加到表格最后，之后可自行调顺序）</label>
          <input
            className="input"
            autoFocus
            placeholder="如：其他配件"
            value={groupName}
            onChange={(event) => setGroupName(event.target.value)}
          />
        </div>
      </Modal>

      <Modal
        open={groupToRemove !== null}
        title={`删除组件「${groupToRemoveName}」`}
        width={420}
        onClose={() => setGroupToRemove(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setGroupToRemove(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn-danger"
              onClick={() => {
                if (groupToRemove) void removeGroup(groupToRemove)
                setGroupToRemove(null)
              }}
            >
              删除
            </button>
          </>
        }
      >
        <p className="text-[13px] text-slate-600">
          这个组件和它下面的 {groupToRemove ? rowsOf(groupToRemove).length : 0}{' '}
          行明细会一起从订单里删掉，删完可以从上方提示条撤销。
        </p>
      </Modal>

      <Modal
        open={deletedOpen}
        title={`最近删除（${deletedList.length}）`}
        width={640}
        onClose={() => setDeletedOpen(false)}
        footer={
          <button type="button" className="btn" onClick={() => setDeletedOpen(false)}>
            关闭
          </button>
        }
      >
        <div className="mb-2 flex items-start justify-between gap-3">
          <p className="text-[11px] text-slate-400">
            删除的记录保留 30 天，30 天后自动清掉；「彻底删除」立刻清掉，不能恢复。
          </p>
          <button
            type="button"
            className="shrink-0 text-[12px] text-[#b1352a] hover:underline disabled:cursor-not-allowed disabled:text-slate-300"
            disabled={deletedList.length === 0 || clearingDeleted}
            onClick={() => void purgeAllDeleted()}
          >
            {clearingDeleted ? '正在删除…' : '一键删除（全部）'}
          </button>
        </div>
        {deletedList.length === 0 ? (
          <p className="py-6 text-center text-[12px] text-slate-400">没有删除记录</p>
        ) : (
          <ul className="divide-y divide-line">
            {deletedList.map((entry) => (
              <li key={`${entry.kind}-${entry.id}`} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-[12px] text-slate-700">{entry.label}</div>
                  <div className="text-[11px] text-slate-400">
                    {entry.detail} · {formatDateTime(entry.deletedAt)}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    className="btn h-7 px-2 text-[12px]"
                    onClick={() => {
                      void (async () => {
                        await restoreDeleted(entry.kind, entry.id)
                        setDeletedList(await listDeleted())
                      })()
                    }}
                  >
                    恢复
                  </button>
                  <button
                    type="button"
                    className="text-[12px] text-red-500 hover:underline"
                    onClick={() => {
                      if (!window.confirm(`彻底删除「${entry.label}」？删了不能恢复。`)) return
                      void (async () => {
                        await purgeDeleted(entry.kind, entry.id)
                        setDeletedList(await listDeleted())
                      })()
                    }}
                  >
                    彻底删除
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </div>
  )
}

/** 通用输入格：失焦或回车提交，值为空时按空串处理 */
function EditableText({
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
function MetaField({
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
const PURCHASE_UNITS = [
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
function UnitSuffix({ item, onCommit }: { item: PurchaseItem; onCommit: (unit: string) => void }): JSX.Element {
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
function QtyCell({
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
