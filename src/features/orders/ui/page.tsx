import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Copy, Printer } from 'lucide-react'
import type {
  EngineeringModel,
  ManualMaterialInput,
  OrderDetail,
  OrderListQuery,
  OrderStatus,
  OrderSummary,
  ProcurementRow,
  SchemeAdjustments
} from '@shared/types'
import { applyAdjustments } from '@features/selector/domain/calculation'
import {
  DataTable,
  EmptyState,
  InfoCard,
  PageContainer,
  PageTitle,
  PrimaryButton,
  SecondaryButton,
  SelectInput,
  StatusBadge
} from '@renderer/components/v4'
import type { DataTableColumn, StatusTone } from '@renderer/components/v4'
import { askConfirm } from '@renderer/store/confirmStore'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { exportStatusLabel, issueFixRoute } from '@renderer/utils/uiGuards'

/**
 * 客户订单（V4.0 极简商务风）：
 * - 列表：筛选（搜索 / 客户 / 日期 / 状态）+ 资料表；客户订单没有编号（已确认口径）
 * - 详情：快照只读（型号、采购清单含人工调整、计算过程）
 * - 草稿可修改人工调整；确认 / 取消；复制为新订单（从当前资料库重算，不覆盖旧单）；导出 Excel；打印
 */

const STATUS_LABELS: Record<OrderStatus, string> = {
  draft: '草稿',
  confirmed: '已确认',
  cancelled: '已取消'
}
const STATUS_TONE: Record<OrderStatus, StatusTone> = {
  draft: 'warning',
  confirmed: 'success',
  cancelled: 'neutral'
}
const CATEGORY_LABELS: Record<string, string> = { closed: '闭式', open: '开式' }
const EMPTY_MANUAL = { category: '', name: '', spec: '', unit: '', qty: '', note: '' }
const EMPTY_ADJUSTMENTS: SchemeAdjustments = { qtyEdits: {}, removedRowIds: [], addedRows: [] }

function shortTime(iso: string | null): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso.replace('T', ' ').slice(0, 19)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes()
  )}`
}

function originText(row: { origin: string; edited: boolean; note: string | null }): string {
  const base = row.origin === 'manual' ? '手动添加' : '型号用料'
  if (row.edited) return `人工调整 · ${base}${row.note ? ` · ${row.note}` : ''}`
  return row.note ? `${base} · ${row.note}` : base
}

export default function OrdersPage(): JSX.Element {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const openId = searchParams.get('open') ?? ''

  const [models, setModels] = useState<EngineeringModel[]>([])
  const [orders, setOrders] = useState<OrderSummary[]>([])
  const [customerNames, setCustomerNames] = useState<string[]>([])
  const [listLoading, setListLoading] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [lastExport, setLastExport] = useState<{
    version: number
    folderPath: string
    drawingCount: number
    issueCount: number
    statusAtExport: string
  } | null>(null)
  const [currentFileNames, setCurrentFileNames] = useState<string[] | null>(null)
  const [keyword, setKeyword] = useState('')
  const [customerFilter, setCustomerFilter] = useState('')
  const [modelCode, setModelCode] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  const [detail, setDetail] = useState<OrderDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [acting, setActing] = useState<string | null>(null)

  // 草稿编辑
  const [editMode, setEditMode] = useState(false)
  const [draftAdj, setDraftAdj] = useState<SchemeAdjustments>(EMPTY_ADJUSTMENTS)
  const [editingRowId, setEditingRowId] = useState<string | null>(null)
  const [editingQty, setEditingQty] = useState('')
  const [manualForm, setManualForm] = useState(EMPTY_MANUAL)

  const selectedId = openId

  const loadModels = useCallback(async (): Promise<void> => {
    const res = await window.api.engineering.models()
    if (res.ok) setModels(res.data)
  }, [])

  // 客户筛选下拉的候选项：从全部订单里取不重复的客户名（不改后端查询）
  const loadCustomerNames = useCallback(async (): Promise<void> => {
    const res = await window.api.orders.list({})
    if (!res.ok) return
    const names = Array.from(new Set(res.data.map((order) => order.customerName).filter(Boolean))).sort((a, b) =>
      a.localeCompare(b, 'zh-Hans-CN')
    )
    setCustomerNames(names)
  }, [])

  const loadList = useCallback(async (): Promise<void> => {
    setListLoading(true)
    const query: OrderListQuery = {
      keyword: keyword.trim() || undefined,
      modelCode: modelCode || undefined,
      status: statusFilter,
      from: fromDate || undefined,
      to: toDate || undefined
    }
    const res = await window.api.orders.list(query)
    setListLoading(false)
    if (!res.ok) {
      // 加载失败不伪装成「还没有订单」
      setListError(res.error)
      toastError(res.error)
      return
    }
    setListError(null)
    setOrders(res.data)
  }, [keyword, modelCode, statusFilter, fromDate, toDate])

  const loadDetail = useCallback(async (orderId: string): Promise<void> => {
    setDetailLoading(true)
    const res = await window.api.orders.detail(orderId)
    setDetailLoading(false)
    if (!res.ok) {
      setDetailError(res.error)
      toastError(res.error)
      setDetail(null)
      return
    }
    setDetailError(null)
    setDetail(res.data)
    // 漂移提示：拿当前资料库同型号文件与订单锁定清单比对（只提示，不改快照）
    const filesRes = await window.api.library.modelFiles(res.data.model.modelCode)
    setCurrentFileNames(filesRes.ok ? filesRes.data.map((file) => file.name) : null)
  }, [])

  useEffect(() => {
    void loadModels()
    void loadCustomerNames()
  }, [loadModels, loadCustomerNames])

  useEffect(() => {
    void loadList()
  }, [loadList])

  useEffect(() => {
    setEditMode(false)
    setEditingRowId(null)
    setManualForm(EMPTY_MANUAL)
    if (!selectedId) {
      setDetail(null)
      return
    }
    void loadDetail(selectedId)
  }, [selectedId, loadDetail])

  const selectOrder = (orderId: string | null): void => {
    const next = new URLSearchParams(searchParams)
    if (orderId) next.set('open', orderId)
    else next.delete('open')
    setSearchParams(next)
  }

  const resetFilters = (): void => {
    setKeyword('')
    setCustomerFilter('')
    setModelCode('')
    setStatusFilter('all')
    setFromDate('')
    setToDate('')
  }

  const visibleOrders = useMemo(
    () => (customerFilter ? orders.filter((order) => order.customerName === customerFilter) : orders),
    [orders, customerFilter]
  )

  const preview = useMemo(() => {
    if (!detail || !editMode) return null
    const base = detail.calculation.base
    return applyAdjustments(
      { rows: base.rows, steps: base.steps, totalsByUnit: base.totalsByUnit, issues: base.issues },
      draftAdj
    )
  }, [detail, editMode, draftAdj])

  const startEdit = (): void => {
    if (!detail) return
    const adj = detail.calculation.adjustments
    setDraftAdj({
      qtyEdits: { ...adj.qtyEdits },
      removedRowIds: [...adj.removedRowIds],
      addedRows: adj.addedRows.map((row) => ({ ...row }))
    })
    setEditingRowId(null)
    setManualForm(EMPTY_MANUAL)
    setEditMode(true)
  }

  const saveDraftEdit = async (): Promise<boolean> => {
    if (!detail || acting) return false
    setActing('save-draft')
    const res = await window.api.orders.updateDraft({ orderId: detail.order.id, adjustments: draftAdj })
    setActing(null)
    if (!res.ok) {
      toastError(res.error)
      return false
    }
    setDetail(res.data)
    setEditMode(false)
    toastSuccess('草稿已保存，订单内容已更新')
    await loadList()
    await loadCustomerNames()
    return true
  }

  /** 保存并生成一步到位：先落草稿，再按保存后的内容生成交付文件夹 */
  const saveAndGenerate = async (): Promise<void> => {
    if (!detail) return
    const saved = await saveDraftEdit()
    if (saved) await exportFolder()
  }

  const saveQtyEdit = (rowId: string, unit: string): void => {
    const value = Number(editingQty.trim())
    if (editingQty.trim() === '' || !Number.isFinite(value) || value <= 0) {
      toastError(`数量要填大于 0 的数字（单位：${unit}）`)
      return
    }
    setDraftAdj((prev) => ({ ...prev, qtyEdits: { ...prev.qtyEdits, [rowId]: value } }))
    setEditingRowId(null)
  }

  const removeRow = async (row: { rowId: string; origin: string; category: string; name: string; spec: string }): Promise<void> => {
    const label = `${row.category || '未填分类'} ${row.spec || row.name}`
    const ok = await askConfirm({
      level: 'caution',
      title: `从这份采购清单删掉「${label}」？`,
      description: '只是这份草稿订单里不采购这一行，点「保存草稿修改」后才会写入快照。'
    })
    if (!ok) return
    setDraftAdj((prev) => {
      if (row.origin === 'manual') {
        return {
          ...prev,
          removedRowIds: prev.removedRowIds.filter((id) => id !== row.rowId),
          qtyEdits: Object.fromEntries(Object.entries(prev.qtyEdits).filter(([id]) => id !== row.rowId)),
          addedRows: prev.addedRows.filter((item) => item.id !== row.rowId)
        }
      }
      if (prev.removedRowIds.includes(row.rowId)) return prev
      const qtyEdits = { ...prev.qtyEdits }
      delete qtyEdits[row.rowId]
      return { ...prev, qtyEdits, removedRowIds: [...prev.removedRowIds, row.rowId] }
    })
  }

  const restoreRow = (rowId: string): void => {
    setDraftAdj((prev) => {
      const qtyEdits = { ...prev.qtyEdits }
      delete qtyEdits[rowId]
      return { ...prev, qtyEdits, removedRowIds: prev.removedRowIds.filter((id) => id !== rowId) }
    })
  }

  const addManualRow = (): void => {
    const qty = Number(manualForm.qty.trim())
    if (!manualForm.category.trim() || !manualForm.spec.trim() || !manualForm.unit.trim()) {
      toastError('手动添加要填分类、型号规格、单位')
      return
    }
    if (manualForm.qty.trim() === '' || !Number.isFinite(qty) || qty <= 0) {
      toastError('手动添加的数量要填大于 0 的数字')
      return
    }
    const row: ManualMaterialInput = {
      id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      category: manualForm.category.trim(),
      name: manualForm.name.trim() || undefined,
      spec: manualForm.spec.trim(),
      unit: manualForm.unit.trim(),
      qty,
      note: manualForm.note.trim() || undefined
    }
    setDraftAdj((prev) => ({ ...prev, addedRows: [...prev.addedRows, row] }))
    setManualForm(EMPTY_MANUAL)
    toastSuccess('已添加，记得点「保存草稿修改」')
  }

  const resetAdjustments = async (): Promise<void> => {
    const ok = await askConfirm({
      level: 'caution',
      title: '恢复为系统计算结果？',
      description: '会清除改数量、删除和手动添加，只影响当前草稿的编辑内容。'
    })
    if (!ok) return
    setDraftAdj(EMPTY_ADJUSTMENTS)
    setEditingRowId(null)
  }

  const confirmOrder = async (): Promise<void> => {
    if (!detail || acting) return
    const ok = await askConfirm({
      level: 'caution',
      title: `确认客户「${detail.order.customerName}」的这份订单？`,
      description: '确认后订单内容将被锁定，不能再修改；如需变更，只能复制为新订单。',
      impact: detail.issues.some((issue) => issue.level === 'warn')
        ? `仍有 ${detail.issues.filter((issue) => issue.level === 'warn').length} 条提示级异常会一并锁定进订单，确认前请核对。`
        : undefined,
      confirmLabel: '确认并锁定订单'
    })
    if (!ok) return
    setActing('confirm')
    const res = await window.api.orders.confirm(detail.order.id)
    setActing(null)
    if (!res.ok) {
      toastError(res.error)
      return
    }
    setDetail(res.data)
    toastSuccess('订单已确认')
    await loadList()
  }

  const cancelOrder = async (): Promise<void> => {
    if (!detail || acting) return
    const ok = await askConfirm({
      level: 'danger',
      title: '取消这份订单？',
      description: '取消后不能恢复；历史快照会保留。',
      confirmLabel: '取消订单'
    })
    if (!ok) return
    setActing('cancel')
    const res = await window.api.orders.cancel(detail.order.id)
    setActing(null)
    if (!res.ok) {
      toastError(res.error)
      return
    }
    setDetail(res.data)
    toastSuccess('订单已取消')
    await loadList()
  }

  const duplicateOrder = async (): Promise<void> => {
    if (!detail || acting) return
    setActing('duplicate')
    const res = await window.api.orders.duplicate(detail.order.id)
    setActing(null)
    if (!res.ok) {
      toastError(res.error)
      return
    }
    toastSuccess('已按当前资料库重新计算并生成新草稿订单，原订单未被改动')
    await loadList()
    selectOrder(res.data.order.id)
  }

  const exportExcel = async (): Promise<void> => {
    if (!detail || acting) return
    setActing('export')
    const res = await window.api.orders.exportExcel(detail.order.id)
    setActing(null)
    if (!res.ok) {
      toastError(res.error)
      return
    }
    if (res.data) toastSuccess(`已导出：${res.data}`)
  }

  const exportFolder = async (): Promise<void> => {
    if (!detail || acting) return
    setActing('export-folder')
    const res = await window.api.orders.exportFolder(detail.order.id)
    setActing(null)
    if (!res.ok) {
      toastError(res.error)
      return
    }
    if (res.data) {
      setLastExport({ ...res.data, statusAtExport: detail.order.status })
      toastSuccess(`订单文件夹已生成（v${res.data.version}），交付物清单见页面上方`)
    }
  }

  const printOrder = (): void => {
    window.print()
  }

  // ---------- 详情视图 ----------
  if (selectedId) {
    const rows = preview ? preview.rows : detail?.calculation.final.rows ?? []
    const steps = preview ? preview.steps : detail?.calculation.final.steps ?? []
    const totals = preview ? preview.totalsByUnit : detail?.calculation.final.totalsByUnit ?? []
    const issues = preview ? preview.issues : detail?.issues ?? []
    const status = detail?.order.status ?? 'draft'
    const errorIssues = issues.filter((issue) => issue.level === 'error')
    const warnIssues = issues.filter((issue) => issue.level === 'warn')

    const rowColumns: DataTableColumn<ProcurementRow>[] = [
      { key: 'index', title: '序号', width: 52, render: (_row, index) => <span className="text-secondary">{index + 1}</span> },
      {
        key: 'name',
        title: '物料名称',
        className: 'min-w-[140px]',
        render: (row) => (
          <div className="min-w-0">
            <div className="font-medium text-primary">{row.name || row.category || '—'}</div>
            {row.name && row.category ? <div className="text-[11.5px] text-tertiary">{row.category}</div> : null}
          </div>
        )
      },
      { key: 'spec', title: '规格型号', className: 'min-w-[130px]', render: (row) => row.spec || '—' },
      { key: 'unit', title: '单位', width: 64, render: (row) => row.unit },
      {
        key: 'perTowerQty',
        title: '单台用量',
        align: 'right',
        width: 86,
        render: (row) =>
          row.origin === 'manual' ? (
            <span className="text-tertiary">—</span>
          ) : row.perTowerQty === null ? (
            <span className="text-critical">缺失</span>
          ) : (
            row.perTowerQty
          )
      },
      {
        key: 'qty',
        title: '总数量',
        align: 'right',
        width: 140,
        render: (row) => {
          if (editMode && editingRowId === row.rowId) {
            return (
              <span className="inline-flex items-center justify-end gap-1.5">
                <input
                  className="v4-input v4-input-sm v4-input-num"
                  style={{ width: 76 }}
                  autoFocus
                  value={editingQty}
                  inputMode="decimal"
                  aria-label="总数量"
                  onChange={(event) => setEditingQty(event.target.value.replace(/[^\d.]/g, ''))}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') saveQtyEdit(row.rowId, row.unit)
                    if (event.key === 'Escape') setEditingRowId(null)
                  }}
                />
                <button type="button" className="v4-link" onClick={() => saveQtyEdit(row.rowId, row.unit)}>
                  保存
                </button>
              </span>
            )
          }
          if (row.qty === null) return <span className="font-medium text-critical">无法计算</span>
          return <span className="font-semibold text-primary">{row.qty}</span>
        }
      },
      {
        key: 'source',
        title: '资料来源',
        className: 'min-w-[150px]',
        render: (row) => <span className="text-secondary">{originText(row)}</span>
      },
      {
        key: 'note',
        title: '备注',
        className: 'min-w-[90px]',
        render: (row) => <span className="text-secondary">{row.note || '—'}</span>
      }
    ]
    if (editMode) {
      rowColumns.push({
        key: 'actions',
        title: '操作',
        width: 116,
        render: (row) => (
          <span className="inline-flex items-center gap-3">
            {editingRowId !== row.rowId ? (
              <button
                type="button"
                className="v4-link"
                onClick={() => {
                  setEditingRowId(row.rowId)
                  setEditingQty(row.qty === null ? '' : String(row.qty))
                }}
              >
                改数量
              </button>
            ) : null}
            <button type="button" className="v4-link v4-link-danger" onClick={() => void removeRow(row)}>
              删除
            </button>
          </span>
        )
      })
    }

    return (
      <PageContainer>
        <PageTitle
          title={detail ? `${detail.order.customerName} · ${detail.model.modelCode || '冷却塔'}` : '订单详情'}
          description={
            detail ? `创建 ${shortTime(detail.order.createdAt)} · 快照 ${shortTime(detail.snapshotCreatedAt)}` : '正在读取订单快照…'
          }
          actions={
            <SecondaryButton className="v4-print-hide" onClick={() => selectOrder(null)}>
              返回订单列表
            </SecondaryButton>
          }
        />

        {detailLoading && !detail ? (
          <InfoCard>
            <div className="py-8 text-center text-[13px] text-tertiary">正在读取订单快照…</div>
          </InfoCard>
        ) : !detail ? (
          <InfoCard>
            <EmptyState
              title={detailError ? `订单加载失败：${detailError}` : '订单不存在或已被删除'}
              description={detailError ? '当前不显示旧数据，请重新加载。' : undefined}
              action={<SecondaryButton onClick={() => selectOrder(null)}>返回订单列表</SecondaryButton>}
            />
          </InfoCard>
        ) : (
          <>
            {/* 顶部：订单编号、客户信息、创建时间 */}
            <InfoCard
              title="订单概览"
              actions={
                <>
                  <StatusBadge tone={STATUS_TONE[status]} dot>
                    {STATUS_LABELS[status]}
                  </StatusBadge>
                  <StatusBadge tone={editMode ? 'brand' : 'neutral'}>{editMode ? '实时预览 · 未保存' : status === 'draft' ? '可编辑' : '只读查看'}</StatusBadge>
                  {status !== 'draft' ? (
                    <span className="text-[11.5px] text-tertiary">
                      {status === 'confirmed' ? '已确认订单只读展示原始快照' : '已取消订单只读展示原始快照'}
                    </span>
                  ) : null}
                </>
              }
            >
              <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="min-w-0">
                  <div className="text-[11.5px] text-tertiary">订单编号</div>
                  <div className="mt-1 text-[14px] font-medium text-tertiary">—（客户订单不设编号）</div>
                </div>
                <div className="min-w-0">
                  <div className="text-[11.5px] text-tertiary">客户信息</div>
                  <div className="mt-1 truncate text-[14px] font-medium text-primary">{detail.order.customerName}</div>
                </div>
                <div className="min-w-0">
                  <div className="text-[11.5px] text-tertiary">创建时间</div>
                  <div className="mt-1 text-[14px] font-medium text-primary">{shortTime(detail.order.createdAt)}</div>
                </div>
                <div className="min-w-0">
                  <div className="text-[11.5px] text-tertiary">确认时间</div>
                  <div className="mt-1 text-[14px] font-medium text-primary">{shortTime(detail.order.confirmedAt)}</div>
                </div>
              </div>
              {detail.order.note ? (
                <div className="mt-3 border-t border-line pt-3 text-[12.5px] text-secondary">备注：{detail.order.note}</div>
              ) : null}
            </InfoCard>

            {/* 产品信息 */}
            <InfoCard title="产品信息">
              <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                <div className="min-w-0">
                  <div className="text-[11.5px] text-tertiary">产品型号</div>
                  <div className="mt-1 truncate text-[14px] font-medium text-primary">{detail.model.modelCode || '—'}</div>
                </div>
                <div className="min-w-0">
                  <div className="text-[11.5px] text-tertiary">产品类别</div>
                  <div className="mt-1 truncate text-[14px] font-medium text-primary">
                    {detail.model.productCategory
                      ? CATEGORY_LABELS[detail.model.productCategory] ?? detail.model.productCategory
                      : '—'}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-[11.5px] text-tertiary">数量</div>
                  <div className="mt-1 text-[14px] font-medium text-primary">{detail.order.towerQty} 台</div>
                </div>
              </div>
            </InfoCard>

                        {/* 交付物卡：生成结果常驻展示，不靠 3 秒 toast */}
            {lastExport ? (
              <InfoCard title={`订单文件夹已生成 · v${lastExport.version}`} description={exportStatusLabel(lastExport.statusAtExport)}>
                <ul className="space-y-1 text-[12.5px] text-secondary">
                  <li>01 采购清单.xlsx</li>
                  <li>02 计算过程.md</li>
                  <li>03 CAD图纸（{lastExport.drawingCount} 张）</li>
                  <li>04 异常与待确认.md（{lastExport.issueCount} 条）</li>
                  <li>05 订单快照.json</li>
                </ul>
                <div className="mt-2 break-all text-[12px] text-tertiary">{lastExport.folderPath}</div>
                {lastExport.statusAtExport !== 'confirmed' ? (
                  <div className="mt-1 text-[12px] text-warning">草稿导出仅供核对，不可作为采购或对外交付依据；确认订单后请重新生成。</div>
                ) : null}
              </InfoCard>
            ) : null}

            {/* 锁定图纸清单 + 漂移提示 */}
            <InfoCard
              title={`锁定图纸清单（${detail.libraryFiles.length} 个）`}
              description="保存订单时锁定的图纸版本，资料库之后变化不影响这张订单。"
            >
              {detail.libraryFiles.length === 0 ? (
                <div className="text-[12.5px] text-warning">这张订单没有锁定到图纸，生成订单文件夹时会缺图。</div>
              ) : (
                <ul className="space-y-1 text-[12.5px] text-secondary">
                  {detail.libraryFiles.map((file) => (
                    <li key={file.fileId} className="break-all">· {file.name}</li>
                  ))}
                </ul>
              )}
              {currentFileNames !== null &&
              (currentFileNames.length !== detail.libraryFiles.length ||
                detail.libraryFiles.some((file) => !currentFileNames.includes(file.name))) ? (
                <div className="mt-2 text-[12px] text-warning">
                  当前资料库同型号文件与订单锁定清单不一致（资料库 {currentFileNames.length} 个 / 锁定 {detail.libraryFiles.length} 个）。
                  订单内容不变；如需按新资料下单，请复制为新订单。
                </div>
              ) : null}
            </InfoCard>

            {/* 异常 */}
            {issues.length > 0 ? (
              <div className="space-y-2">
                {errorIssues.length > 0 ? (
                  <div className="v4-notice v4-notice-error">
                    <div className="mb-1 font-medium">错误级异常（{errorIssues.length} 条）</div>
                    <ul className="space-y-0.5">
                      {errorIssues.map((issue, index) => {
                        const fix = issueFixRoute(issue.code)
                        return (
                          <li key={`e-${issue.code}-${index}`}>
                            · {issue.message}
                            {fix ? (
                              <button type="button" className="v4-link ml-2" onClick={() => navigate(fix.to)}>
                                {fix.label} →
                              </button>
                            ) : null}
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                ) : null}
                {warnIssues.length > 0 ? (
                  <div className="v4-notice v4-notice-warning">
                    <div className="mb-1 font-medium">提示（{warnIssues.length} 条）</div>
                    <ul className="space-y-0.5">
                      {warnIssues.map((issue, index) => {
                        const fix = issueFixRoute(issue.code)
                        return (
                          <li key={`w-${issue.code}-${index}`}>
                            · {issue.message}
                            {fix ? (
                              <button type="button" className="v4-link ml-2" onClick={() => navigate(fix.to)}>
                                {fix.label} →
                              </button>
                            ) : null}
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                ) : null}
                {status === 'draft' && errorIssues.length > 0 ? (
                  <div className="text-[12px] text-secondary">草稿可以保留这些异常，但有错误级异常时不能确认订单。</div>
                ) : null}
              </div>
            ) : (
              <div className="v4-notice v4-notice-success">保存时快照里没有异常。</div>
            )}

            {/* 草稿编辑区 */}
            {editMode ? (
              <InfoCard
                title="修改草稿"
                description="只改人工调整（改数量 / 删除 / 手动添加），系统计算底稿不变；点「保存草稿修改」才写入快照。"
                actions={
                  <>
                    <SecondaryButton size="sm" onClick={() => void resetAdjustments()}>
                      恢复系统计算
                    </SecondaryButton>
                    <SecondaryButton
                      size="sm"
                      disabled={acting !== null}
                      onClick={() => {
                        setEditMode(false)
                        setEditingRowId(null)
                      }}
                    >
                      放弃修改
                    </SecondaryButton>
                    <SecondaryButton size="sm" loading={acting === 'save-draft'} disabled={acting !== null} onClick={() => void saveDraftEdit()}>
                      保存草稿修改
                    </SecondaryButton>
                    <PrimaryButton size="sm" loading={acting === 'export-folder'} disabled={acting !== null} onClick={() => void saveAndGenerate()}>
                      保存并生成交付文件夹
                    </PrimaryButton>
                  </>
                }
              >
                <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
                  <div>
                    <label className="v4-label">分类</label>
                    <input
                      className="v4-input"
                      value={manualForm.category}
                      onChange={(event) => setManualForm({ ...manualForm, category: event.target.value })}
                    />
                  </div>
                  <div>
                    <label className="v4-label">名称（可空）</label>
                    <input
                      className="v4-input"
                      value={manualForm.name}
                      onChange={(event) => setManualForm({ ...manualForm, name: event.target.value })}
                    />
                  </div>
                  <div>
                    <label className="v4-label">型号规格</label>
                    <input
                      className="v4-input"
                      value={manualForm.spec}
                      onChange={(event) => setManualForm({ ...manualForm, spec: event.target.value })}
                    />
                  </div>
                  <div>
                    <label className="v4-label">单位</label>
                    <input
                      className="v4-input"
                      value={manualForm.unit}
                      onChange={(event) => setManualForm({ ...manualForm, unit: event.target.value })}
                    />
                  </div>
                  <div>
                    <label className="v4-label">数量</label>
                    <input
                      className="v4-input v4-input-num"
                      value={manualForm.qty}
                      inputMode="decimal"
                      onChange={(event) => setManualForm({ ...manualForm, qty: event.target.value.replace(/[^\d.]/g, '') })}
                    />
                  </div>
                  <div>
                    <label className="v4-label">备注（可空）</label>
                    <input
                      className="v4-input"
                      value={manualForm.note}
                      onChange={(event) => setManualForm({ ...manualForm, note: event.target.value })}
                    />
                  </div>
                </div>
                <div className="mt-3 flex justify-end">
                  <SecondaryButton size="sm" onClick={addManualRow}>
                    + 手动添加一行
                  </SecondaryButton>
                </div>
              </InfoCard>
            ) : null}

            {/* 采购清单 */}
            <InfoCard
              title={`采购清单（${rows.length} 行${editMode ? '，实时预览' : '，历史快照只读'}）`}
              padding="none"
              actions={
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-secondary">
                  {totals.length === 0
                    ? null
                    : totals.map((item) => (
                        <span key={item.unit} className="v4-num">
                          {item.unit} <span className="font-semibold text-primary">{Math.round(item.qty * 1000) / 1000}</span>
                        </span>
                      ))}
                </div>
              }
            >
              <DataTable
                columns={rowColumns}
                rows={rows}
                rowKey={(row) => row.rowId}
                ariaLabel="订单采购清单"
                empty={<EmptyState title="清单为空" />}
              />
              {editMode && draftAdj.removedRowIds.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-line px-4 py-2.5 text-[12px] text-secondary">
                  <span>已删除的系统行：</span>
                  {draftAdj.removedRowIds.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="rounded-md border border-line px-2 py-0.5 text-[11.5px] hover:border-brand hover:text-brand"
                      onClick={() => restoreRow(id)}
                    >
                      恢复 {id.slice(0, 12)}…
                    </button>
                  ))}
                </div>
              ) : null}
            </InfoCard>

            {/* 计算过程 */}
            <InfoCard title="计算过程">
              {steps.length === 0 ? (
                <div className="text-[12.5px] text-tertiary">暂无计算步骤</div>
              ) : (
                <ul className="space-y-1.5">
                  {steps.map((step) => (
                    <li key={step.rowId} className="flex flex-wrap gap-x-2 border-b border-line pb-1.5 text-[12.5px] last:border-b-0">
                      <span className="font-medium text-primary">{step.formula}</span>
                      <span className="text-secondary">← {step.detail}</span>
                    </li>
                  ))}
                </ul>
              )}
            </InfoCard>

            {/* 底部操作条 */}
            <div className="v4-actionbar v4-print-hide">
              <div className="flex flex-wrap items-center gap-2">
                {status === 'draft' && !editMode ? (
                  <SecondaryButton disabled={acting !== null} onClick={startEdit}>
                    修改草稿
                  </SecondaryButton>
                ) : null}
                {status === 'draft' ? (
                  <PrimaryButton
                    loading={acting === 'confirm'}
                    disabled={acting !== null || editMode || errorIssues.length > 0}
                    title={errorIssues.length > 0 ? `还差 ${errorIssues.length} 项错误级异常，处理后才能确认订单` : undefined}
                    onClick={() => void confirmOrder()}
                  >
                    确认订单
                  </PrimaryButton>
                ) : null}
                {status === 'draft' && errorIssues.length > 0 ? (
                  <span className="text-[12px] text-critical">还差 {errorIssues.length} 项错误级异常，处理后才能确认订单</span>
                ) : null}
                {status !== 'cancelled' ? (
                  <SecondaryButton loading={acting === 'cancel'} disabled={acting !== null} onClick={() => void cancelOrder()}>
                    取消订单
                  </SecondaryButton>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <SecondaryButton loading={acting === 'export'} disabled={acting !== null} onClick={() => void exportExcel()}>
                  导出 Excel
                </SecondaryButton>
                <PrimaryButton
                  loading={acting === 'export-folder'}
                  disabled={acting !== null || editMode}
                  title={editMode ? '先保存草稿修改，再生成交付文件夹' : '生成采购清单/计算过程/CAD图纸/异常/快照五件套订单文件夹'}
                  onClick={() => void exportFolder()}
                >
                  生成订单文件夹
                </PrimaryButton>
                <SecondaryButton icon={<Printer size={14} aria-hidden="true" />} onClick={printOrder}>
                  打印
                </SecondaryButton>
                <SecondaryButton
                  disabled={acting !== null}
                  icon={<Copy size={14} aria-hidden="true" />}
                  title="按当前工程资料库重新计算生成新草稿订单，不覆盖这张订单"
                  onClick={() => void duplicateOrder()}
                >
                  {acting === 'duplicate' ? '处理中…' : '复制订单'}
                </SecondaryButton>
              </div>
            </div>
          </>
        )}
      </PageContainer>
    )
  }

  // ---------- 列表视图 ----------
  const listColumns: DataTableColumn<OrderSummary>[] = [
    {
      key: 'orderNo',
      title: '订单编号',
      width: 88,
      render: () => <span className="text-tertiary">—</span>
    },
    {
      key: 'customerName',
      title: '客户名称',
      render: (order) => (
        <div className="min-w-0">
          <div className="font-medium text-primary">{order.customerName}</div>
          {order.note ? <div className="max-w-[220px] truncate text-[11.5px] text-tertiary">{order.note}</div> : null}
        </div>
      )
    },
    { key: 'modelCode', title: '产品型号', width: 140, render: (order) => order.modelCode || '—' },
    { key: 'towerQty', title: '数量', align: 'right', width: 72, render: (order) => <span className="font-medium">{order.towerQty}</span> },
    { key: 'createdAt', title: '创建时间', width: 138, render: (order) => <span className="whitespace-nowrap text-secondary">{shortTime(order.createdAt)}</span> },
    {
      key: 'status',
      title: '状态',
      width: 130,
      render: (order) => (
        <span className="inline-flex items-center gap-1.5">
          <StatusBadge tone={STATUS_TONE[order.status]} dot>
            {STATUS_LABELS[order.status]}
          </StatusBadge>
          {order.errorCount > 0 ? <StatusBadge tone="danger">{order.errorCount} 错</StatusBadge> : null}
        </span>
      )
    },
    {
      key: 'actions',
      title: '操作',
      width: 76,
      render: (order) => (
        <button
          type="button"
          className="v4-link"
          onClick={(event) => {
            event.stopPropagation()
            selectOrder(order.id)
          }}
        >
          查看
        </button>
      )
    }
  ]

  return (
    <PageContainer>
      <PageTitle title="客户订单" description="查看和管理已经生成的客户采购方案。" />

      {/* 筛选条 */}
      <InfoCard padding="sm">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-[230px]">
            <label className="v4-label" htmlFor="ord-search">
              搜索订单
            </label>
            <input
              id="ord-search"
              className="v4-input"
              value={keyword}
              placeholder="客户 / 型号 / 备注"
              onChange={(event) => setKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void loadList()
              }}
            />
          </div>
          <SelectInput
            className="w-[170px]"
            label="客户筛选"
            value={customerFilter}
            onChange={setCustomerFilter}
            options={[{ value: '', label: '全部客户' }, ...customerNames.map((name) => ({ value: name, label: name }))]}
          />
          <div>
            <label className="v4-label" htmlFor="ord-from">
              创建日期从
            </label>
            <input id="ord-from" className="v4-input" type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} />
          </div>
          <div>
            <label className="v4-label" htmlFor="ord-to">
              到
            </label>
            <input id="ord-to" className="v4-input" type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} />
          </div>
          <SelectInput
            className="w-[126px]"
            label="订单状态"
            value={statusFilter}
            onChange={(value) => setStatusFilter(value as 'all' | OrderStatus)}
            options={[
              { value: 'all', label: '全部状态' },
              { value: 'draft', label: '草稿' },
              { value: 'confirmed', label: '已确认' },
              { value: 'cancelled', label: '已取消' }
            ]}
          />
          <SelectInput
            className="w-[126px]"
            label="塔型型号"
            value={modelCode}
            onChange={setModelCode}
            options={[{ value: '', label: '全部型号' }, ...models.map((model) => ({ value: model.modelCode, label: model.modelCode }))]}
          />
          <div className="flex items-center gap-2">
            <PrimaryButton loading={listLoading} onClick={() => void loadList()}>
              查询
            </PrimaryButton>
            <SecondaryButton onClick={resetFilters}>重置</SecondaryButton>
          </div>
          <span className="ml-auto pb-2 text-[12px] text-tertiary">共 {visibleOrders.length} 张订单</span>
        </div>
      </InfoCard>

      {/* 订单列表 */}
      <InfoCard padding="none" className="overflow-hidden">
        <DataTable
          columns={listColumns}
          rows={visibleOrders}
          rowKey={(order) => order.id}
          loading={listLoading && orders.length === 0}
          onRowClick={(order) => selectOrder(order.id)}
          ariaLabel="客户订单列表"
          minWidth={860}
          empty={
            <EmptyState
              title={listError ? `订单列表加载失败：${listError}` : '还没有客户订单'}
              description="到「智能选型」生成采购方案后保存为客户订单；没有订单编号，按客户名称和创建时间区分。"
              action={<PrimaryButton onClick={() => navigate('/selector')}>去智能选型</PrimaryButton>}
            />
          }
          footer={
            <>
              <span>共 {visibleOrders.length} 张订单</span>
              <span>点击订单行查看快照详情</span>
            </>
          }
        />
      </InfoCard>
    </PageContainer>
  )
}