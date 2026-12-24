import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Copy, Printer } from 'lucide-react'
import type {
  ConfigurationLibraryFile,
  EngineeringModel,
  LibraryFileUsageRef,
  ManualMaterialInput,
  OrderDetail,
  OrderFileCheck,
  OrderLibraryContext,
  OrderListQuery,
  OrderStatus,
  OrderSummary,
  ProcurementRow,
  SchemeAdjustments,
  SchemeEngineeringFile
} from '@shared/types'
import { applyAdjustments } from '@features/selector/domain/calculation'
import { ParseStatusBadge } from '@features/library/ui/FileListPanel'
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

/**
 * 客户订单（V4.0 极简商务风）：
 * - 列表：筛选（搜索 / 客户 / 日期 / 状态）+ 8 列资料表；客户订单没有编号（已确认口径）
 * - 详情：快照只读（配置、规格、采购清单含人工调整、计算过程、工程文件原始路径与丢失提示）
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
const FILE_TYPE_LABELS: Record<string, string> = {
  source_root: '原始资料根目录',
  cad_directory: 'CAD 图纸目录',
  cad_main: 'CAD 主图',
  inventor_directory: 'Inventor 模型目录',
  inventor_assembly: 'Inventor 装配主文件'
}
const ROLE_LABELS: Record<string, string> = {
  cad_main: 'CAD 主图',
  cad: 'CAD 图纸',
  iam: 'Inventor 装配',
  ipt: 'Inventor 零件',
  other: '其他'
}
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
  const base = row.origin === 'manual' ? '手动添加' : '配置用料'
  if (row.edited) return `人工调整 · ${base}${row.note ? ` · ${row.note}` : ''}`
  return row.note ? `${base} · ${row.note}` : base
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toastSuccess('已复制完整路径')
  } catch {
    toastError('复制失败：系统剪贴板不可用')
  }
}

function PathCell({ text }: { text: string }): JSX.Element {
  return (
    <div className="v4-path min-w-0">
      <span className="v4-path-text" title={text}>
        {text}
      </span>
      {text ? (
        <button type="button" className="v4-copy-btn v4-print-hide" title="复制完整路径" onClick={() => void copyText(text)}>
          <Copy size={12} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  )
}

function OrderFileTable({
  files
}: {
  files: OrderFileCheck[]
}): JSX.Element {
  const columns: DataTableColumn<OrderFileCheck>[] = [
    {
      key: 'fileType',
      title: '类型',
      width: 128,
      render: (file) => <span className="whitespace-nowrap text-secondary">{FILE_TYPE_LABELS[file.fileType] ?? file.fileType}</span>
    },
    {
      key: 'originalPath',
      title: '原始路径（历史快照，仅归档）',
      render: (file) => <PathCell text={file.originalFilePath ?? file.originalDirectory ?? ''} />
    },
    { key: 'revision', title: '版本', width: 64, render: (file) => <span className="text-secondary">{file.revision ?? '—'}</span> },
    {
      key: 'atOrder',
      title: '下单时',
      width: 96,
      render: (file) =>
        file.fileExistsAtOrderTime ? (
          <StatusBadge tone="success">存在</StatusBadge>
        ) : (
          <StatusBadge tone="warning">保存时已缺失</StatusBadge>
        )
    },
    {
      key: 'archived',
      title: '当前',
      width: 140,
      render: () => <StatusBadge tone="neutral">仅归档，不再访问</StatusBadge>
    }
  ]
  return (
    <div className="overflow-hidden rounded-[10px] border border-line">
      <DataTable columns={columns} rows={files} rowKey={(file) => file.id} density="compact" ariaLabel="历史工程文件归档快照" />
    </div>
  )
}

export default function OrdersPage(): JSX.Element {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const openId = searchParams.get('open') ?? ''

  const [models, setModels] = useState<EngineeringModel[]>([])
  const [orders, setOrders] = useState<OrderSummary[]>([])
  const [customerNames, setCustomerNames] = useState<string[]>([])
  const [listLoading, setListLoading] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [customerFilter, setCustomerFilter] = useState('')
  const [modelCode, setModelCode] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  const [detail, setDetail] = useState<OrderDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [libraryLive, setLibraryLive] = useState<OrderLibraryContext | null>(null)
  const [libraryLiveLoading, setLibraryLiveLoading] = useState(false)
  const [libraryLiveError, setLibraryLiveError] = useState<string | null>(null)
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
      toastError(res.error)
      return
    }
    setOrders(res.data)
  }, [keyword, modelCode, statusFilter, fromDate, toDate])

  const loadDetail = useCallback(async (orderId: string): Promise<void> => {
    setDetailLoading(true)
    setLibraryLiveLoading(true)
    setLibraryLiveError(null)
    const [res, liveRes] = await Promise.all([window.api.orders.detail(orderId), window.api.orders.libraryContext(orderId)])
    setDetailLoading(false)
    setLibraryLiveLoading(false)
    if (!res.ok) {
      toastError(res.error)
      setDetail(null)
      setLibraryLive(null)
      return
    }
    setDetail(res.data)
    if (liveRes.ok) {
      setLibraryLive(liveRes.data)
    } else {
      setLibraryLive(null)
      setLibraryLiveError(liveRes.error)
    }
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
    setLibraryLive(null)
    setLibraryLiveError(null)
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

  const saveDraftEdit = async (): Promise<void> => {
    if (!detail || acting) return
    setActing('save-draft')
    const res = await window.api.orders.updateDraft({ orderId: detail.order.id, adjustments: draftAdj })
    setActing(null)
    if (!res.ok) {
      toastError(res.error)
      return
    }
    setDetail(res.data)
    setEditMode(false)
    toastSuccess('草稿已保存，快照已更新')
    await loadList()
    await loadCustomerNames()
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
      title: `确认客户「${detail.order.customerName}」的这份订单？`,
      description: '确认后内容只读，如需修改请复制为新订单。',
      confirmLabel: '确认订单'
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

  const printOrder = (): void => {
    window.print()
  }

  const openManagedLibraryFile = (fileId: string): void => {
    void window.api.library.openWithSystem(fileId).then((res) => {
      if (!res.ok) toastError(res.error)
    })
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

    const cadFiles = detail ? detail.files.filter((file) => file.fileType === 'source_root' || file.fileType.startsWith('cad_')) : []
    const inventorFiles = detail ? detail.files.filter((file) => file.fileType.startsWith('inventor_')) : []
    const cadEntries = detail ? detail.engineering.entries.filter((entry) => entry.fileRole.startsWith('cad')) : []
    const inventorEntries = detail ? detail.engineering.entries.filter((entry) => !entry.fileRole.startsWith('cad')) : []

    const libraryRefColumns: DataTableColumn<LibraryFileUsageRef>[] = [
      {
        key: 'fileName',
        title: '文件名称（保存时引用）',
        className: 'min-w-[160px]',
        render: (ref) => (
          <div className="min-w-0">
            <div className="max-w-[200px] truncate font-medium text-primary" title={ref.fileName}>
              {ref.fileName}
            </div>
            <div className="mt-0.5 max-w-[200px] truncate text-[11px] text-tertiary" title={ref.folderPath ?? ''}>
              {ref.folderPath || '—'}
            </div>
          </div>
        )
      },
      {
        key: 'version',
        title: '版本',
        width: 68,
        render: (ref) => <span className="text-secondary">V{ref.versionNumber}</span>
      },
      {
        key: 'checksum',
        title: 'SHA-256（快照）',
        width: 150,
        render: (ref) => (
          <span className="font-mono text-[11px] text-secondary" title={ref.checksum}>
            {ref.checksum.slice(0, 14)}…
          </span>
        )
      },
      {
        key: 'parseStatus',
        title: '当时解析状态',
        width: 100,
        render: (ref) => <ParseStatusBadge status={ref.parseStatus} />
      },
      {
        key: 'contentUsed',
        title: '正文使用',
        width: 96,
        render: (ref) =>
          ref.contentUsed ? <StatusBadge tone="success">已使用文本</StatusBadge> : <StatusBadge tone="neutral">仅元数据</StatusBadge>
      },
      {
        key: 'usedAt',
        title: '使用时间',
        width: 130,
        render: (ref) => <span className="text-[11.5px] text-secondary">{shortTime(ref.usedAt)}</span>
      }
    ]

    const liveLibraryColumns: DataTableColumn<ConfigurationLibraryFile>[] = [
      {
        key: 'name',
        title: '文件名称',
        className: 'min-w-[170px]',
        render: (file) => (
          <div className="min-w-0">
            <div className="max-w-[220px] truncate font-medium text-primary" title={file.name}>
              {file.name}
            </div>
            <div className="mt-0.5 text-[11px] text-tertiary">
              {file.extension ? file.extension.toUpperCase() : '—'} · {Math.max(1, Math.round(file.fileSize / 1024))} KB · V
              {file.versionNumber}
            </div>
          </div>
        )
      },
      {
        key: 'folder',
        title: '所在文件夹',
        className: 'min-w-[150px]',
        render: (file) => (
          <span className="block max-w-[220px] truncate text-[12px] text-secondary" title={file.folderPath}>
            {file.folderPath}
          </span>
        )
      },
      {
        key: 'parse',
        title: '解析状态',
        width: 96,
        render: (file) => <ParseStatusBadge status={file.parseStatus} />
      },
      {
        key: 'actions',
        title: '操作',
        width: 140,
        render: (file) => (
          <span className="inline-flex items-center gap-2.5">
            <button type="button" className="v4-link" onClick={() => openManagedLibraryFile(file.fileId)}>
              打开
            </button>
            <button
              type="button"
              className="v4-link"
              onClick={() => navigate(`/library?folder=${encodeURIComponent(file.folderId)}`)}
            >
              资料库查看
            </button>
          </span>
        )
      }
    ]

    const entryList = (entries: SchemeEngineeringFile[]): JSX.Element | null => {
      if (entries.length === 0) return null
      return (
        <div className="mt-3">
          <div className="mb-1.5 text-[12px] text-secondary">保存时索引的文件（{entries.length} 个）</div>
          <div className="max-h-[180px] overflow-auto rounded-[10px] border border-line">
            <table className="w-full text-[12px]">
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.relativePath} className="border-b border-line last:border-b-0">
                    <td className="whitespace-nowrap px-3 py-1.5 text-secondary">{ROLE_LABELS[entry.fileRole] ?? entry.fileRole}</td>
                    <td className="break-all px-3 py-1.5 font-mono text-[11.5px] text-primary" title={entry.absolutePath}>
                      {entry.absolutePath}
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5">
                      {entry.existsStatus === 'exists' ? (
                        <StatusBadge tone="success">保存时存在</StatusBadge>
                      ) : (
                        <StatusBadge tone="danger">保存时缺失</StatusBadge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )
    }

    return (
      <PageContainer>
        <PageTitle
          title={detail ? `${detail.order.customerName} · ${detail.configuration.modelCode || '冷却塔'}` : '订单详情'}
          description={
            detail
              ? `创建 ${shortTime(detail.order.createdAt)} · 快照 ${shortTime(detail.snapshotCreatedAt)} · 资料库版本 ${detail.libraryVersion || '—'}`
              : '正在读取订单快照…'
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
              title="订单不存在或已被删除"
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
              <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-5">
                <div className="min-w-0">
                  <div className="text-[11.5px] text-tertiary">产品型号</div>
                  <div className="mt-1 truncate text-[14px] font-medium text-primary">{detail.configuration.modelCode || '—'}</div>
                </div>
                <div className="min-w-0">
                  <div className="text-[11.5px] text-tertiary">规格</div>
                  <div className="mt-1 truncate text-[14px] font-medium text-primary">{detail.configuration.configurationCode || '—'}</div>
                </div>
                <div className="min-w-0">
                  <div className="text-[11.5px] text-tertiary">配置</div>
                  <div className="mt-1 truncate text-[14px] font-medium text-primary" title={detail.configuration.configurationName}>
                    {detail.configuration.configurationName || '—'}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-[11.5px] text-tertiary">配置版本</div>
                  <div className="mt-1 text-[14px] font-medium text-primary">
                    {detail.revision?.revisionCode ?? detail.order.revisionCode ?? '—'}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-[11.5px] text-tertiary">数量</div>
                  <div className="mt-1 text-[14px] font-medium text-primary">{detail.order.towerQty} 台</div>
                </div>
              </div>
            </InfoCard>

            {/* 配置参数（快照） */}
            <InfoCard title={`配置参数（${detail.specs.length} 项，快照）`}>
              {detail.specs.length === 0 ? (
                <div className="text-[12.5px] text-tertiary">保存时该配置没有规格参数</div>
              ) : (
                <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2 xl:grid-cols-3">
                  {detail.specs.map((spec) => (
                    <div key={spec.attributeKey} className="flex gap-2 border-b border-line pb-1.5 text-[12.5px]">
                      <span className="w-[110px] shrink-0 truncate text-secondary" title={spec.attributeName}>
                        {spec.attributeName}
                      </span>
                      <span className="min-w-0 flex-1 break-all font-medium text-primary">
                        {spec.attributeValue}
                        {spec.unit ? ` ${spec.unit}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </InfoCard>

            {/* 异常 */}
            {issues.length > 0 ? (
              <div className="space-y-2">
                {errorIssues.length > 0 ? (
                  <div className="v4-notice v4-notice-error">
                    <div className="mb-1 font-medium">错误级异常（{errorIssues.length} 条）</div>
                    <ul className="space-y-0.5">
                      {errorIssues.map((issue, index) => (
                        <li key={`e-${issue.code}-${index}`}>
                          · {issue.message}
                          {issue.source === 'file' ? '（工程文件）' : issue.source === 'library' ? '（关联资料）' : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {warnIssues.length > 0 ? (
                  <div className="v4-notice v4-notice-warning">
                    <div className="mb-1 font-medium">提示（{warnIssues.length} 条）</div>
                    <ul className="space-y-0.5">
                      {warnIssues.map((issue, index) => (
                        <li key={`w-${issue.code}-${index}`}>
                          · {issue.message}
                          {issue.source === 'file' ? '（工程文件）' : issue.source === 'library' ? '（关联资料）' : ''}
                        </li>
                      ))}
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
                    <PrimaryButton size="sm" loading={acting === 'save-draft'} disabled={acting !== null} onClick={() => void saveDraftEdit()}>
                      保存草稿修改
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

            {/* CAD 文件 */}
            <InfoCard
              title="CAD 文件"
              description="历史订单只记录保存时的原始路径，不复制文件；文件现在找不到时只提示丢失，不替换成别的路径。"
            >
              {cadFiles.length === 0 && cadEntries.length === 0 ? (
                <div className="text-[12.5px] text-secondary">{detail.engineering.note}</div>
              ) : (
                <>
                  {cadFiles.length > 0 ? <OrderFileTable files={cadFiles} /> : null}
                  {entryList(cadEntries)}
                </>
              )}
            </InfoCard>

            {/* Inventor 模型 */}
            <InfoCard
              title="Inventor 模型"
              description="历史订单只记录保存时的原始路径，不复制文件；文件现在找不到时只提示丢失，不替换成别的路径。"
            >
              {inventorFiles.length === 0 && inventorEntries.length === 0 ? (
                <div className="text-[12.5px] text-secondary">{detail.engineering.note}</div>
              ) : (
                <>
                  {inventorFiles.length > 0 ? <OrderFileTable files={inventorFiles} /> : null}
                  {entryList(inventorEntries)}
                </>
              )}
            </InfoCard>

            {/* 配置关联资料（快照 + 当前关联配置实时校验） */}
            <InfoCard
              title={
                <>
                  配置关联资料
                  <StatusBadge tone={detail.libraryRefs.length > 0 ? 'success' : 'neutral'}>
                    快照 {detail.libraryRefs.length} 份
                  </StatusBadge>
                </>
              }
              description="订单保存时冻结资料文件版本与 SHA-256 引用（不复制解析正文）；下方同时按订单当前关联配置实时校验资料范围，历史快照不随资料更新而改变。"
              padding="none"
            >
              <div className="px-5 pb-5 pt-1">
                <div className="text-[12.5px] font-medium text-primary">
                  订单保存时使用的资料引用（{detail.libraryRefs.length} 份）
                </div>
                {detail.libraryRefs.length === 0 ? (
                  <div className="mt-2 rounded-[10px] border border-dashed border-line px-4 py-3 text-[12px] text-tertiary">
                    {detail.order.configurationId
                      ? '该订单保存时配置没有可引用的关联资料，未记录资料引用快照。'
                      : '该订单保存时没有关联配置，没有配置关联资料引用。'}
                  </div>
                ) : (
                  <div className="mt-2 overflow-hidden rounded-[10px] border border-line">
                    <DataTable
                      columns={libraryRefColumns}
                      rows={detail.libraryRefs}
                      rowKey={(ref) => ref.id}
                      density="compact"
                      ariaLabel="订单资料引用快照"
                    />
                  </div>
                )}

                <div className="mt-5 border-t border-line pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[12.5px] font-medium text-primary">当前配置关联资料（实时校验）</div>
                      <div className="mt-0.5 text-[11.5px] text-tertiary">
                        读取路径：订单 → 当前关联配置 ID → 配置关联资料库文件夹 → 当前有效文件；只读，不修改历史快照。
                      </div>
                    </div>
                    {libraryLive?.configurationId ? (
                      <span className="text-[11px] text-tertiary" title={libraryLive.configurationId}>
                        配置 ID：{libraryLive.configurationId.slice(0, 8)}…
                      </span>
                    ) : null}
                  </div>
                  {libraryLiveLoading ? (
                    <div className="mt-2 text-[12px] text-tertiary">正在校验当前配置关联资料…</div>
                  ) : libraryLiveError ? (
                    <div className="v4-notice v4-notice-error mt-2 text-[12px]">
                      读取当前配置关联资料失败：{libraryLiveError}
                    </div>
                  ) : !libraryLive ? (
                    <div className="mt-2 text-[12px] text-tertiary">暂无当前配置关联资料信息。</div>
                  ) : libraryLive.message ? (
                    <div className="v4-notice v4-notice-warning mt-2 text-[12px]">{libraryLive.message}</div>
                  ) : (
                    <div className="mt-2">
                      <div className="flex flex-wrap gap-1.5">
                        {libraryLive.bindings.map((binding) => (
                          <span
                            key={binding.id}
                            className="inline-flex max-w-full items-center gap-1 rounded-md border border-line bg-surface2/40 px-2 py-0.5 text-[11.5px] text-secondary"
                            title={binding.folderPath}
                          >
                            <span className="max-w-[220px] truncate">{binding.folderPath}</span>
                            <span className="text-tertiary">
                              · {binding.folderDeleted ? '目录已删除' : `${binding.activeFileCount} 个资料`}
                            </span>
                          </span>
                        ))}
                      </div>
                      {libraryLive.skippedFiles.length > 0 ? (
                        <div className="v4-notice v4-notice-warning mt-2 text-[12px]">
                          有 {libraryLive.skippedFiles.length} 个受管文件缺失或校验异常，未计入当前有效资料：
                          {libraryLive.skippedFiles.slice(0, 3).map((item) => item.name).join('、')}
                          {libraryLive.skippedFiles.length > 3 ? ' 等' : ''}
                        </div>
                      ) : null}
                      {libraryLive.files.length === 0 ? (
                        <div className="mt-2 rounded-[10px] border border-dashed border-line px-4 py-3 text-[12px] text-tertiary">
                          {libraryLive.bindings.length === 0
                            ? '该订单关联的配置尚未关联资料库文件夹。'
                            : '该订单关联配置当前没有有效资料。'}
                        </div>
                      ) : (
                        <div className="mt-2 overflow-hidden rounded-[10px] border border-line">
                          <DataTable
                            columns={liveLibraryColumns}
                            rows={libraryLive.files}
                            rowKey={(file) => file.fileId}
                            density="compact"
                            maxHeight={240}
                            ariaLabel="订单当前配置关联资料"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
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
                  <PrimaryButton loading={acting === 'confirm'} disabled={acting !== null || editMode} onClick={() => void confirmOrder()}>
                    确认订单
                  </PrimaryButton>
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
    { key: 'modelCode', title: '产品型号', width: 110, render: (order) => order.modelCode || '—' },
    {
      key: 'config',
      title: '规格配置',
      render: (order) => (
        <span className="text-secondary">
          {order.configurationCode || '—'} · {order.configurationName || '—'}
        </span>
      )
    },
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
              placeholder="客户 / 型号 / 配置 / 备注"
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
              title="还没有客户订单"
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