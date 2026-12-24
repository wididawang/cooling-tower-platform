import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronDown, ChevronRight, FolderOpen } from 'lucide-react'
import type {
  ConfigurationLibraryFile,
  ManualMaterialInput,
  SchemeAdjustments,
  SchemeResult
} from '@shared/types'
import { applyAdjustments } from '@features/selector/domain/calculation'
import { ParseStatusBadge } from '@features/library/ui/FileListPanel'
import {
  DataTable,
  EmptyState,
  InfoCard,
  LoadingState,
  PageContainer,
  PageTitle,
  PrimaryButton,
  SecondaryButton,
  StatusBadge
} from '@renderer/components/v4'
import type { DataTableColumn } from '@renderer/components/v4'
import { formatBytes } from '@renderer/utils/format'
import { askConfirm } from '@renderer/store/confirmStore'
import { toastError, toastSuccess } from '@renderer/store/toastStore'

/**
 * 采购方案（V4.0）：
 * 由「智能选型」生成后进入（/scheme?configId=…&towerQty=…&customer=…&note=…）。
 * 展示 采购清单 / CAD 图纸 / Inventor 模型；可改数量、删行、手动添加、恢复系统计算；
 * 保存草稿 / 保存并确认走现有 orders.create，不改业务规则。
 */

const EMPTY_MANUAL = { category: '', name: '', spec: '', unit: '', qty: '', note: '' }
const EMPTY_ADJUSTMENTS: SchemeAdjustments = { qtyEdits: {}, removedRowIds: [], addedRows: [] }

const CATEGORY_HINT = '分类'

function InfoItem({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="min-w-0">
      <div className="text-[11.5px] text-tertiary">{label}</div>
      <div className="mt-1 truncate text-[14px] font-medium text-primary" title={value}>
        {value}
      </div>
    </div>
  )
}

export default function SchemePage(): JSX.Element {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const configId = searchParams.get('configId') ?? ''
  const towerQtyRaw = searchParams.get('towerQty') ?? ''
  const customer = searchParams.get('customer') ?? ''
  const note = searchParams.get('note') ?? ''
  const towerQty = Number(towerQtyRaw)

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [scheme, setScheme] = useState<SchemeResult | null>(null)
  const [adjustments, setAdjustments] = useState<SchemeAdjustments>(EMPTY_ADJUSTMENTS)
  const [editingRowId, setEditingRowId] = useState<string | null>(null)
  const [editingQty, setEditingQty] = useState('')
  const [showManual, setShowManual] = useState(false)
  const [manualForm, setManualForm] = useState(EMPTY_MANUAL)
  const [showSteps, setShowSteps] = useState(false)
  const [saving, setSaving] = useState<'draft' | 'confirm' | null>(null)
  const [textPreview, setTextPreview] = useState<{
    fileId: string
    name: string
    status: string
    text: string | null
    message: string | null
    versionNumber: number
    checksum: string
  } | null>(null)
  const [textLoadingId, setTextLoadingId] = useState<string | null>(null)

  /** 只有从智能选型「生成采购方案」跳转并在主进程正式生成的结果才作为正式方案展示；普通打开/刷新/改参数一律走只读预览 */
  const formalScheme = useMemo(() => {
    const state = location.state as { formalScheme?: SchemeResult } | null
    const candidate = state?.formalScheme
    if (!candidate || !candidate.library?.schemeId) return null
    if (candidate.config.id !== configId || candidate.towerQty !== towerQty) return null
    if (candidate.customer.name !== customer || (candidate.customer.note ?? '') !== note) return null
    return candidate
  }, [location.state, configId, towerQty, customer, note])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setLoadError(null)
    setScheme(null)
    setTextPreview(null)
    setAdjustments(EMPTY_ADJUSTMENTS)
    setEditingRowId(null)

    if (!configId || !Number.isInteger(towerQty) || towerQty < 1) {
      setLoadError('缺少选型参数，请回到「智能选型」重新生成采购方案。')
      setLoading(false)
      return
    }
    if (formalScheme) {
      setLoading(false)
      setScheme(formalScheme)
      return
    }
    // 页面初始化/刷新/自动预览：只预览计算，不创建 scheme_generations 或 scheme 类型资料引用
    void (async () => {
      const res = await window.api.selector.buildScheme({
        configurationId: configId,
        towerQty,
        customerName: customer,
        note: note || undefined
      })
      if (cancelled) return
      setLoading(false)
      if (!res.ok) {
        setLoadError(res.error)
        return
      }
      setScheme(res.data)
    })()
    return () => {
      cancelled = true
    }
  }, [configId, towerQty, customer, note, formalScheme])

  const finalResult = useMemo(() => {
    if (!scheme) return null
    return applyAdjustments(
      { rows: scheme.rows, steps: scheme.steps, totalsByUnit: scheme.totalsByUnit, issues: scheme.issues },
      adjustments
    )
  }, [scheme, adjustments])

  const errorIssues = finalResult ? finalResult.issues.filter((issue) => issue.level === 'error') : []
  const warnIssues = finalResult ? finalResult.issues.filter((issue) => issue.level === 'warn') : []
  const adjusted =
    Object.keys(adjustments.qtyEdits).length > 0 ||
    adjustments.removedRowIds.length > 0 ||
    adjustments.addedRows.length > 0

  const saveQtyEdit = (rowId: string, unit: string): void => {
    const value = Number(editingQty.trim())
    if (editingQty.trim() === '' || !Number.isFinite(value) || value <= 0) {
      toastError(`数量要填大于 0 的数字（单位：${unit}）`)
      return
    }
    setAdjustments((prev) => ({ ...prev, qtyEdits: { ...prev.qtyEdits, [rowId]: value } }))
    setEditingRowId(null)
  }

  const removeRow = async (rowId: string, label: string): Promise<void> => {
    const ok = await askConfirm({
      title: `从采购清单删掉「${label}」？`,
      description: '只是这份方案里不采购这一行，不会改动工程资料库里的单台用料。'
    })
    if (!ok) return
    setAdjustments((prev) => ({
      ...prev,
      removedRowIds: prev.removedRowIds.includes(rowId) ? prev.removedRowIds : [...prev.removedRowIds, rowId]
    }))
  }

  const addManualRow = (): void => {
    const category = manualForm.category.trim()
    const spec = manualForm.spec.trim()
    const unit = manualForm.unit.trim()
    const qty = Number(manualForm.qty.trim())
    if (!category || !spec || !unit) {
      toastError('手动添加物料时，分类、规格、单位都要填')
      return
    }
    if (manualForm.qty.trim() === '' || !Number.isFinite(qty) || qty <= 0) {
      toastError('手动添加物料的数量要填大于 0 的数字')
      return
    }
    const row: ManualMaterialInput = {
      id: crypto.randomUUID(),
      category,
      name: manualForm.name.trim() || undefined,
      spec,
      unit,
      qty,
      note: manualForm.note.trim() || undefined
    }
    setAdjustments((prev) => ({ ...prev, addedRows: [...prev.addedRows, row] }))
    setManualForm(EMPTY_MANUAL)
    toastSuccess('已手动添加一行')
  }

  const resetAdjustments = async (): Promise<void> => {
    const ok = await askConfirm({
      title: '恢复系统计算？',
      description: '会放弃所有人工调整（改数量、删除行、手动添加），恢复为按单台用料计算的结果。'
    })
    if (!ok) return
    setAdjustments(EMPTY_ADJUSTMENTS)
    setEditingRowId(null)
  }

  const openLibraryFile = async (fileId: string): Promise<void> => {
    const res = await window.api.library.openWithSystem(fileId)
    if (!res.ok) toastError(res.error)
  }

  const readLibraryText = async (file: ConfigurationLibraryFile): Promise<void> => {
    if (!scheme || textLoadingId) return
    setTextLoadingId(file.fileId)
    try {
      const res = await window.api.library.readConfigurationFileText({
        configurationId: scheme.config.id,
        fileId: file.fileId
      })
      if (!res.ok) {
        toastError(res.error)
        return
      }
      setTextPreview({
        fileId: file.fileId,
        name: file.name,
        status: res.data.status,
        text: res.data.text,
        message: res.data.message,
        versionNumber: res.data.versionNumber,
        checksum: res.data.checksum
      })
    } finally {
      setTextLoadingId(null)
    }
  }

  const saveOrder = async (confirm: boolean): Promise<void> => {
    if (!scheme || saving) return
    if (!scheme.customer.name.trim()) {
      toastError('先回智能选型填客户名称，才能保存为客户订单')
      return
    }
    if (confirm && errorIssues.length > 0) {
      toastError(`当前有 ${errorIssues.length} 条错误级异常，不能确认订单`)
      return
    }
    if (!confirm && errorIssues.length > 0) {
      const ok = await askConfirm({
        title: `当前方案有 ${errorIssues.length} 条错误级异常，仍要保存为草稿吗？`,
        description: '草稿可以保留异常，但确认订单前需要先把错误级异常处理掉。',
        confirmLabel: '保存草稿'
      })
      if (!ok) return
    }
    setSaving(confirm ? 'confirm' : 'draft')
    try {
      const res = await window.api.orders.create({
        customerName: scheme.customer.name.trim(),
        note: scheme.customer.note ?? undefined,
        configurationId: scheme.config.id,
        towerQty: scheme.towerQty,
        adjustments,
        confirm
      })
      if (!res.ok) {
        toastError(res.error)
        return
      }
      toastSuccess(confirm ? '订单已保存并确认' : '草稿订单已保存，可在「客户订单」查看')
      navigate(`/orders?open=${encodeURIComponent(res.data.order.id)}`)
    } finally {
      setSaving(null)
    }
  }

  if (loading) {
    return (
      <PageContainer>
        <PageTitle title="采购方案" description="正在按当前工程资料库生成采购方案…" />
        <InfoCard>
          <LoadingState label="正在读取配置与单台用料…" />
        </InfoCard>
      </PageContainer>
    )
  }

  if (loadError || !scheme || !finalResult) {
    return (
      <PageContainer>
        <PageTitle title="采购方案" />
        <InfoCard>
          <EmptyState
            title="没有可展示的采购方案"
            description={loadError ?? '方案生成失败，请回到智能选型重新生成。'}
            action={<PrimaryButton onClick={() => navigate('/selector')}>返回智能选型</PrimaryButton>}
          />
        </InfoCard>
      </PageContainer>
    )
  }

  const libraryContext = scheme.library.context
  const libraryFiles = libraryContext.files
  const libraryBindings = libraryContext.bindings
  const librarySkipped = libraryContext.skippedFiles
  const cadLibFiles = libraryFiles.filter((file) => ['dwg', 'dxf'].includes((file.extension ?? '').toLowerCase()))
  const invLibFiles = libraryFiles.filter((file) => ['iam', 'ipt', 'idw', 'ipn'].includes((file.extension ?? '').toLowerCase()))
  const libraryRefByFileId = new Map(scheme.library.refs.map((ref) => [ref.fileId, ref]))
  const libraryTextCount = scheme.library.refs.filter((ref) => ref.contentUsed).length
  const libraryColumns: DataTableColumn<ConfigurationLibraryFile>[] = [
    {
      key: 'name',
      title: '文件名称',
      className: 'min-w-[160px]',
      render: (file) => {
        const ref = libraryRefByFileId.get(file.fileId)
        return (
          <div className="min-w-0">
            <div className="max-w-[220px] truncate font-medium text-primary" title={file.name}>
              {file.name}
            </div>
            <div className="mt-0.5 text-[11px] text-tertiary">
              {file.extension ? file.extension.toUpperCase() : '—'} · {formatBytes(file.fileSize)} · V{file.versionNumber}
              {ref ? ` · ${ref.checksum.slice(0, 10)}…` : ''}
            </div>
          </div>
        )
      }
    },
    {
      key: 'folder',
      title: '所在文件夹',
      className: 'min-w-[140px]',
      render: (file) => (
        <span className="block max-w-[200px] truncate text-[12px] text-secondary" title={file.folderPath}>
          {file.folderPath}
        </span>
      )
    },
    {
      key: 'parseStatus',
      title: '解析状态',
      width: 96,
      render: (file) => (
        <span title={file.parseError ?? (file.contentAvailable ? '当前版本解析文本可用' : undefined)}>
          <ParseStatusBadge status={file.parseStatus} />
        </span>
      )
    },
    {
      key: 'usage',
      title: '本次使用',
      width: 108,
      render: (file) => {
        const ref = libraryRefByFileId.get(file.fileId)
        if (ref?.contentUsed) return <StatusBadge tone="success">已读取文本</StatusBadge>
        if (file.parseStatus === 'completed') return <StatusBadge tone="warning">仅元数据</StatusBadge>
        if (file.parseStatus === 'failed') return <StatusBadge tone="danger">仅元数据</StatusBadge>
        return <StatusBadge tone="neutral">仅元数据</StatusBadge>
      }
    },
    {
      key: 'actions',
      title: '操作',
      width: 132,
      render: (file) => (
        <span className="inline-flex items-center gap-2.5">
          {file.contentAvailable ? (
            <button
              type="button"
              className="v4-link"
              disabled={textLoadingId === file.fileId}
              onClick={() => void readLibraryText(file)}
            >
              {textLoadingId === file.fileId ? '读取中…' : '查看文本'}
            </button>
          ) : null}
          <button type="button" className="v4-link" onClick={() => void openLibraryFile(file.fileId)}>
            打开
          </button>
        </span>
      )
    }
  ]

  const columns: DataTableColumn<(typeof finalResult.rows)[number]>[] = [
    { key: 'index', title: '#', width: 44, render: (_row, index) => <span className="text-secondary">{index + 1}</span> },
    {
      key: 'name',
      title: '物料名称',
      className: 'min-w-[150px]',
      render: (row) => (
        <div className="min-w-0">
          <div className="font-medium text-primary">{row.name || '—'}</div>
          {row.category ? <div className="text-[11.5px] text-tertiary">{row.category}</div> : null}
        </div>
      )
    },
    { key: 'spec', title: '规格型号', className: 'min-w-[140px]', render: (row) => row.spec || '—' },
    { key: 'unit', title: '单位', width: 72, render: (row) => row.unit },
    {
      key: 'perTowerQty',
      title: '单台用量',
      align: 'right',
      width: 96,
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
      width: 150,
      render: (row) => {
        const isEditing = editingRowId === row.rowId
        if (isEditing) {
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
        return (
          <span
            className={row.edited ? 'font-semibold text-warning' : 'font-semibold text-primary'}
            title={row.edited && row.perTowerQty !== null ? `系统计算：${row.perTowerQty} × ${row.towerQty} 台` : undefined}
          >
            {row.qty}
            {row.edited ? <span className="ml-1 text-[11px] font-medium">人工</span> : null}
          </span>
        )
      }
    },
    {
      key: 'source',
      title: '资料来源',
      className: 'min-w-[150px]',
      render: (row) =>
        row.origin === 'manual' ? (
          <span className="text-secondary">手动添加</span>
        ) : row.merged ? (
          <span className="text-secondary">
            合并 {row.sources.length} 条{row.mergeBasis === 'same_attrs_no_code' ? '（按属性）' : ''}
          </span>
        ) : (
          <span className="text-secondary">
            {row.sources[0]?.configurationName ?? '配置用料'} {row.sources[0]?.revisionCode ?? ''}
          </span>
        )
    },
    {
      key: 'note',
      title: '备注',
      className: 'min-w-[100px]',
      render: (row) => <span className="text-secondary">{row.note || '—'}</span>
    },
    {
      key: 'actions',
      title: '操作',
      width: 120,
      render: (row) => {
        const label = `${row.category} ${row.name} ${row.spec}`.trim()
        return (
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
            <button type="button" className="v4-link v4-link-danger" onClick={() => void removeRow(row.rowId, label)}>
              删除
            </button>
          </span>
        )
      }
    }
  ]

  return (
    <PageContainer>
      <PageTitle
        title="采购方案"
        description="核对采购清单、CAD 图纸与 Inventor 模型；改数量、删行会保留修改记录与来源。"
        meta={
          <>
            <span>生成时间：{scheme.generatedAt.replace('T', ' ').slice(0, 19)}</span>
            <span>配置版本：{scheme.revision?.revisionCode ?? '无'}</span>
            <span>按当前工程资料库实时计算</span>
          </>
        }
      />

      {/* 顶部信息条 */}
      <InfoCard>
        <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-5">
          <InfoItem label="客户" value={scheme.customer.name || '未填'} />
          <InfoItem label="产品型号" value={scheme.config.modelCode} />
          <InfoItem label="规格" value={scheme.config.configurationCode || '—'} />
          <InfoItem label="配置" value={scheme.config.configurationName} />
          <InfoItem label="塔数量" value={`${scheme.towerQty} 台`} />
        </div>
        {scheme.customer.note ? <div className="mt-3 border-t border-line pt-3 text-[12.5px] text-secondary">备注：{scheme.customer.note}</div> : null}
      </InfoCard>

      {/* 异常提示 */}
      {errorIssues.length > 0 || warnIssues.length > 0 ? (
        <div className="space-y-2">
          {errorIssues.length > 0 ? (
            <div className="v4-notice v4-notice-error">
              <div className="mb-1 font-medium">错误级异常（{errorIssues.length} 条，处理前不能确认订单）</div>
              <ul className="space-y-0.5">
                {errorIssues.map((issue, index) => (
                  <li key={`e-${issue.code}-${index}`}>· {issue.message}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {warnIssues.length > 0 ? (
            <div className="v4-notice v4-notice-warning">
              <div className="mb-1 font-medium">提醒（{warnIssues.length} 条）</div>
              <ul className="space-y-0.5">
                {warnIssues.map((issue, index) => (
                  <li key={`w-${issue.code}-${index}`}>· {issue.message}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="v4-notice v4-notice-success">资料完整，没有发现异常。</div>
      )}

      {/* 配置关联资料 */}
      <InfoCard
        title={
          <>
            配置关联资料
            <StatusBadge tone={libraryFiles.length > 0 ? 'success' : 'neutral'}>
              {libraryFiles.length} 个有效文件
            </StatusBadge>
          </>
        }
        description="通过统一资料读取服务读取当前配置（configurationId）关联的资料库文件夹；资料只作为方案参考，不自动修改选型参数或计算公式。"
        padding="none"
        actions={
          scheme.library.schemeId ? (
            <span className="text-[11px] text-tertiary" title={scheme.library.schemeId}>
              方案资料快照：{scheme.library.schemeId.slice(0, 8)}… · {scheme.library.generatedAt.replace('T', ' ').slice(0, 19)}
            </span>
          ) : (
            <span className="text-[11px] text-tertiary">当前为方案预览，不创建正式方案记录</span>
          )
        }
      >
        <div className="px-5 pb-4 pt-1">
          {libraryBindings.length === 0 ? (
            <div className="rounded-[10px] border border-dashed border-line px-4 py-4 text-[12.5px] text-tertiary">
              当前配置尚未关联资料库文件夹，本方案未使用配置关联资料。可在「工程资料库 → 配置详情 → 关联资料库」中关联。
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-1.5">
                {libraryBindings.map((binding) => (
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
              <div className="mt-2 text-[12px] text-secondary">
                本次生成引用 {scheme.library.refs.length} 个有效资料，其中读取当前版本解析文本 {libraryTextCount} 个；其余资料仅按元数据引用。
              </div>
              {librarySkipped.length > 0 ? (
                <div className="v4-notice v4-notice-warning mt-2 text-[12px]">
                  有 {librarySkipped.length} 个受管文件缺失或校验异常，未纳入本次方案：
                  {librarySkipped.slice(0, 3).map((item) => item.name).join('、')}
                  {librarySkipped.length > 3 ? ' 等' : ''}
                </div>
              ) : null}
              {libraryFiles.length === 0 ? (
                <div className="mt-3 rounded-[10px] border border-dashed border-line px-4 py-4 text-[12.5px] text-tertiary">
                  当前配置关联范围内暂无有效资料。
                </div>
              ) : (
                <div className="mt-3 overflow-hidden rounded-[10px] border border-line">
                  <DataTable
                    columns={libraryColumns}
                    rows={libraryFiles}
                    rowKey={(file) => file.fileId}
                    density="compact"
                    maxHeight={280}
                    ariaLabel="方案配置关联资料"
                  />
                </div>
              )}
              {textPreview ? (
                <div className="mt-3 rounded-[10px] border border-line bg-surface2/30 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-[12.5px] font-medium text-primary" title={textPreview.name}>
                        {textPreview.name} · V{textPreview.versionNumber} · {textPreview.status}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-tertiary" title={textPreview.checksum}>
                        SHA-256 {textPreview.checksum}
                      </div>
                    </div>
                    <SecondaryButton size="sm" onClick={() => setTextPreview(null)}>
                      关闭
                    </SecondaryButton>
                  </div>
                  {textPreview.text !== null ? (
                    <pre className="mt-2 max-h-[240px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-surface1/50 p-3 font-sans text-[12px] leading-5 text-primary">
                      {textPreview.text || '（解析结果为空文本）'}
                    </pre>
                  ) : (
                    <div className="mt-2 text-[12px] text-secondary">
                      {textPreview.message ?? '当前版本暂无可读取的解析文本'}
                    </div>
                  )}
                </div>
              ) : null}
            </>
          )}
        </div>
      </InfoCard>

      {/* 采购清单 */}
      <InfoCard
        title={`采购清单（${finalResult.rows.length} 行）`}
        description="单台用量来自工程资料库；总数量 = 单台用量 × 台数，人工修改的行会标注「人工」并保留计算原值。"
        padding="none"
        actions={
          <>
            {adjusted ? (
              <SecondaryButton size="sm" onClick={() => void resetAdjustments()}>
                恢复系统计算
              </SecondaryButton>
            ) : null}
            <SecondaryButton size="sm" onClick={() => setShowManual((value) => !value)}>
              {showManual ? '收起手动添加' : '+ 手动添加一行'}
            </SecondaryButton>
          </>
        }
      >
        <DataTable
          columns={columns}
          rows={finalResult.rows}
          rowKey={(row) => row.rowId}
          ariaLabel="采购清单"
          empty={<EmptyState title="没有可用的采购行" description="检查这套配置的单台用料是否已维护，或看上面的异常提示。" />}
          footer={
            <>
              <span>合计</span>
              <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-primary">
                {finalResult.totalsByUnit.length === 0
                  ? '—'
                  : finalResult.totalsByUnit.map((total) => (
                      <span key={total.unit} className="v4-num">
                        {total.unit} <span className="font-semibold">{Math.round(total.qty * 1000) / 1000}</span>
                      </span>
                    ))}
              </span>
            </>
          }
        />

        {showManual ? (
          <div className="border-t border-line bg-surface3 px-5 py-4">
            <div className="mb-2 text-[12.5px] font-medium text-primary">手动添加一行（只加进这份方案，不改资料库）</div>
            <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
              <div>
                <label className="v4-label">分类</label>
                <input
                  className="v4-input"
                  value={manualForm.category}
                  placeholder={CATEGORY_HINT}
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
                <label className="v4-label">规格</label>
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
                  placeholder="如 件"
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
            <div className="mt-3 flex justify-end gap-2">
              <SecondaryButton size="sm" onClick={() => setManualForm(EMPTY_MANUAL)}>
                清空
              </SecondaryButton>
              <PrimaryButton size="sm" onClick={addManualRow}>
                添加这一行
              </PrimaryButton>
            </div>
          </div>
        ) : null}
      </InfoCard>

      {/* 计算过程 */}
      <InfoCard
        padding="sm"
        actions={
          <button type="button" className="v4-link inline-flex items-center gap-1" onClick={() => setShowSteps((value) => !value)}>
            {showSteps ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
            {showSteps ? '收起计算过程' : `查看计算过程（${finalResult.steps.length} 条）`}
          </button>
        }
      >
        <div className="text-[13px] font-medium text-primary">计算过程（逐行可追溯）</div>
        {showSteps ? (
          finalResult.steps.length === 0 ? (
            <div className="mt-2 text-[12.5px] text-tertiary">暂无计算步骤</div>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {finalResult.steps.map((step) => (
                <li key={step.rowId} className="flex flex-wrap gap-x-2 border-b border-line pb-1.5 text-[12.5px] last:border-b-0">
                  <span className="font-medium text-primary">{step.formula}</span>
                  <span className="text-secondary">← {step.detail}</span>
                </li>
              ))}
            </ul>
          )
        ) : null}
      </InfoCard>

      {/* CAD 图纸 + Inventor 模型：统一从内置资料库配置关联范围读取（fileId + 当前版本） */}
      <div className="grid gap-5 xl:grid-cols-2">
        <InfoCard
          title={
            <>
              CAD 图纸
              {libraryBindings.length === 0 ? (
                <StatusBadge tone="warning">未关联资料库</StatusBadge>
              ) : cadLibFiles.length === 0 ? (
                <StatusBadge tone="warning">暂无图纸</StatusBadge>
              ) : (
                <StatusBadge tone="success">资料库 · {cadLibFiles.length} 个文件</StatusBadge>
              )}
            </>
          }
          description="来自内置资料库（配置关联范围 / fileId / 当前版本），不访问本地路径。"
        >
          {cadLibFiles.length > 0 ? (
            <div className="max-h-[220px] space-y-0.5 overflow-auto rounded-lg border border-line px-3 py-1">
              {cadLibFiles.slice(0, 60).map((file) => (
                <div key={file.fileId} className="flex items-center gap-2 py-1">
                  <span className="min-w-0 flex-1 truncate text-[12px] text-primary" title={`${file.folderPath} / ${file.name}`}>
                    {file.name}
                    <span className="ml-1 text-[11px] text-tertiary">
                      V{file.versionNumber} · {formatBytes(file.fileSize)}
                    </span>
                  </span>
                  <button type="button" className="v4-link" onClick={() => void openLibraryFile(file.fileId)}>
                    打开
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-start gap-2 text-[12.5px] text-secondary">
              <FolderOpen size={15} className="mt-0.5 shrink-0 text-tertiary" aria-hidden="true" />
              <span>
                {libraryBindings.length === 0
                  ? '当前配置尚未关联资料库文件夹。到「工程资料库 → 关联资料库」关联包含 DWG/DXF 的文件夹。'
                  : '已关联资料库，但当前范围内暂无 DWG/DXF 受管文件。'}
              </span>
            </div>
          )}
        </InfoCard>

        <InfoCard
          title={
            <>
              Inventor 模型
              {libraryBindings.length === 0 ? (
                <StatusBadge tone="warning">未关联资料库</StatusBadge>
              ) : invLibFiles.length === 0 ? (
                <StatusBadge tone="warning">暂无模型</StatusBadge>
              ) : (
                <StatusBadge tone="success">资料库 · {invLibFiles.length} 个文件</StatusBadge>
              )}
            </>
          }
          description="来自内置资料库（配置关联范围 / fileId / 当前版本），不访问本地路径。"
        >
          {invLibFiles.length > 0 ? (
            <div className="max-h-[220px] space-y-0.5 overflow-auto rounded-lg border border-line px-3 py-1">
              {invLibFiles.slice(0, 60).map((file) => (
                <div key={file.fileId} className="flex items-center gap-2 py-1">
                  <span className="min-w-0 flex-1 truncate text-[12px] text-primary" title={`${file.folderPath} / ${file.name}`}>
                    {file.name}
                    <span className="ml-1 text-[11px] text-tertiary">
                      V{file.versionNumber} · {formatBytes(file.fileSize)}
                    </span>
                  </span>
                  <button type="button" className="v4-link" onClick={() => void openLibraryFile(file.fileId)}>
                    打开
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-start gap-2 text-[12.5px] text-secondary">
              <FolderOpen size={15} className="mt-0.5 shrink-0 text-tertiary" aria-hidden="true" />
              <span>
                {libraryBindings.length === 0
                  ? '当前配置尚未关联资料库文件夹。到「工程资料库 → 关联资料库」关联包含 IAM/IPT 的文件夹。'
                  : '已关联资料库，但当前范围内暂无 IAM/IPT 受管文件。'}
              </span>
            </div>
          )}
        </InfoCard>
      </div>

      {/* 底部操作条 */}
      <div className="v4-actionbar">
        <div className="text-[12px] text-secondary">
          {errorIssues.length > 0
            ? `当前有 ${errorIssues.length} 条错误级异常，不能确认订单；可以先保存为草稿，处理后再确认。`
            : '当前没有错误级异常，可以直接保存并确认；保存时冻结配置、清单、资料库引用快照与异常。'}
        </div>
        <div className="flex items-center gap-2">
          <SecondaryButton onClick={() => navigate('/selector')}>返回修改</SecondaryButton>
          <SecondaryButton disabled={saving !== null} onClick={() => void saveOrder(false)}>
            {saving === 'draft' ? '保存中…' : '保存草稿'}
          </SecondaryButton>
          <PrimaryButton
            disabled={saving !== null || errorIssues.length > 0}
            loading={saving === 'confirm'}
            onClick={() => void saveOrder(true)}
          >
            保存并确认
          </PrimaryButton>
        </div>
      </div>
    </PageContainer>
  )
}