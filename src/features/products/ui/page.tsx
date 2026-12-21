import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type {
  CoolingProduct,
  CoolingProductDetail,
  CoolingProductImportPreview,
  CoolingProductImportResult,
  CoolingProductSaveInput,
  ProductImportBatch,
  ProductImportStrategy
} from '@shared/types'
import { PRODUCT_FIELD_DEFS } from '@features/products/productFields'
import Modal from '@renderer/components/Modal'
import { Badge, Button, Card, ConfirmDialog, DataTable, FilterBar, MetricCard, PageTemplate } from '@renderer/components/ui'
import { Download, Plus, RefreshCw, Upload } from 'lucide-react'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatDateTime } from '@renderer/utils/format'
import ReferenceProductBoard from './ReferenceProductBoard'

type SaveKey = keyof CoolingProductSaveInput

const FIELD_LABEL: Record<SaveKey, string> = PRODUCT_FIELD_DEFS.reduce(
  (acc, def) => {
    acc[def.key as SaveKey] = def.label
    return acc
  },
  {} as Record<SaveKey, string>
)

const NUMBER_KEYS = new Set<SaveKey>(
  PRODUCT_FIELD_DEFS.filter((def) => def.kind === 'number').map((def) => def.key as SaveKey)
)

const FIELD_UNITS: Partial<Record<SaveKey, string>> = {
  nominalTonnage: 'T',
  coilGroupCount: '组',
  coilDiameterMm: 'mm',
  longPipeLengthMm: 'mm',
  shortPipeLengthMm: 'mm',
  coilPipeCount: '根',
  singleRowPipeCount: '根',
  elbowCount: '个',
  longHeatAreaM2: 'm²',
  shortHeatAreaM2: 'm²',
  elbowHeatAreaM2: 'm²',
  actualTotalHeatAreaM2: 'm²',
  actualAreaPerTonM2: 'm²/T',
  formulaHeatAreaM2: 'm²',
  fillerQuantity: '块',
  sprayHeadCount: '个',
  pvcBoardQuantity: '块'
}

const FIELD_GROUPS: { title: string; keys: SaveKey[] }[] = [
  { title: '基本信息', keys: ['productCode', 'modelLabel', 'category', 'series', 'productName', 'nominalTonnage', 'coolingCapacity'] },
  {
    title: '冷却器与散热面积',
    keys: [
      'coilGroupCount', 'coilDiameterMm', 'longPipeLengthMm', 'shortPipeLengthMm', 'coilPipeCount',
      'singleRowPipeCount', 'elbowSpec', 'elbowCount', 'longHeatAreaM2', 'shortHeatAreaM2',
      'elbowHeatAreaM2', 'actualTotalHeatAreaM2', 'actualAreaPerTonM2', 'formulaHeatAreaM2'
    ]
  },
  {
    title: '外形尺寸与标准配套',
    keys: [
      'outerDimensions', 'auxiliaryDimensions', 'sprayPump', 'fan', 'fillerDimensions', 'fillerQuantity',
      'sprayHeadCount', 'pvcBoardDimensions', 'pvcBoardQuantity', 'note'
    ]
  }
]

const STRATEGY_OPTIONS: { value: ProductImportStrategy; label: string; desc: string }[] = [
  { value: 'upsert', label: '新增并更新', desc: '编号不存在则新增；已存在则只把 Excel 中非空的单元格更新到现有参数' },
  { value: 'create', label: '仅新增', desc: '只导入数据库中不存在的型号，已存在的型号跳过' },
  { value: 'update', label: '仅更新', desc: '只更新数据库中已有的型号，不存在的不新增' }
]

function actionLabel(action: string): string {
  switch (action) {
    case 'create':
      return '新增'
    case 'manual':
      return '手工编辑'
    case 'import':
      return 'Excel 导入'
    case 'disable':
      return '停用'
    case 'enable':
      return '启用'
    case 'delete':
      return '删除'
    default:
      return action
  }
}

function actionChip(action: string): string {
  switch (action) {
    case 'create':
      return 'chip chip-ok'
    case 'manual':
      return 'chip chip-blue'
    case 'import':
      return 'chip chip-cyan'
    case 'disable':
      return 'chip chip-warn'
    case 'enable':
      return 'chip chip-ok'
    case 'delete':
      return 'chip chip-danger'
    default:
      return 'chip chip-muted'
  }
}

function productToForm(product: CoolingProduct): Record<SaveKey, string> {
  const form = {} as Record<SaveKey, string>
  for (const def of PRODUCT_FIELD_DEFS) {
    const key = def.key as SaveKey
    const value = (product as unknown as Record<string, unknown>)[key]
    form[key] = value === null || value === undefined ? '' : String(value)
  }
  form.productCode = product.productCode
  return form
}

function emptyForm(): Record<SaveKey, string> {
  const form = {} as Record<SaveKey, string>
  for (const def of PRODUCT_FIELD_DEFS) form[def.key as SaveKey] = ''
  form.productCode = ''
  form.category = '闭式横流塔'
  return form
}

function displayField(product: CoolingProduct, key: SaveKey): { text: string; empty: boolean } {
  if (key === 'productCode') return { text: product.productCode, empty: false }
  const value = (product as unknown as Record<string, unknown>)[key]
  if (value === null || value === undefined || value === '') return { text: '未填写', empty: true }
  const unit = FIELD_UNITS[key]
  return { text: `${String(value)}${unit ? ` ${unit}` : ''}`, empty: false }
}

function slugifyModel(model: string): string {
  return model
    .toUpperCase()
    .replace(/#/g, '')
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function FieldValue({ product, fieldKey }: { product: CoolingProduct; fieldKey: SaveKey }): JSX.Element {
  const { text, empty } = displayField(product, fieldKey)
  return (
    <div className="min-w-0">
      <div className="text-[11px] text-slate-400">{FIELD_LABEL[fieldKey]}</div>
      <div
        className={`mt-0.5 break-words text-[13px] leading-5 ${empty ? 'text-slate-400' : 'num text-slate-800'} ${
          fieldKey === 'note' || fieldKey === 'outerDimensions' ? 'whitespace-pre-wrap' : ''
        }`}
      >
        {text}
      </div>
    </div>
  )
}

/* ------------------------------- 产品详情面板 ------------------------------- */

function ProductDetailPanel({
  detail,
  loading,
  onEdit,
  onToggleStatus,
  onDelete,
  onBack,
  onOpenDoc
}: {
  detail: CoolingProductDetail | null
  loading: boolean
  onEdit: () => void
  onToggleStatus: () => void
  onDelete: () => void
  onBack: () => void
  onOpenDoc: (id: number) => void
}): JSX.Element {
  if (loading) {
    return (
      <div className="tech-panel space-y-3 p-4">
        <div className="skeleton h-6 w-2/3" />
        <div className="skeleton h-4 w-1/2" />
        <div className="skeleton h-24 w-full" />
      </div>
    )
  }
  if (!detail) {
    return (
      <div className="tech-panel flex flex-col items-center justify-center gap-2 p-8 text-center">
        <div className="text-[13px] text-slate-600">未选择产品</div>
        <div className="text-[12px] text-slate-400">点击左侧列表中的型号，查看参数、关联资料与修改记录</div>
      </div>
    )
  }
  const { product, logs, documents } = detail
  return (
    <div className="space-y-4">
      <div className="tech-panel p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="section-label">ENGINEERING ARCHIVE · 产品档案</div>
            <div className="mt-1 break-words text-[17px] font-semibold leading-6 tracking-[-0.01em] text-primary">
              {product.productName ?? `${product.modelLabel} ${product.nominalTonnage}T`}
            </div>
            <div className="num mono mt-1 break-all text-[11px] text-tertiary">{product.productCode}</div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <span className={product.status === 'active' ? 'chip chip-ok' : 'chip chip-muted'}>
              <span className={`h-1.5 w-1.5 rounded-full ${product.status === 'active' ? 'bg-[#31c48d]' : 'bg-slate-400'}`} />
              {product.status === 'active' ? '在用' : '停用'}
            </span>
            <button type="button" className="text-[11px] text-tertiary hover:text-brand min-[1600px]:hidden" onClick={onBack}>
              取消选中
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          <span className="chip chip-cyan">系列 · {product.series || '未分类'}</span>
          <span className="chip chip-blue">塔型 · {product.modelLabel}</span>
          <span className="chip chip-muted">吨位 · {product.nominalTonnage}T</span>
          {product.coolingCapacity ? <span className="chip chip-muted">冷却量 · {product.coolingCapacity}</span> : null}
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="btn-primary h-8" onClick={onEdit}>
            编辑参数
          </button>
          <button type="button" className="btn h-8" onClick={onToggleStatus}>
            {product.status === 'active' ? '停用该型号' : '重新启用'}
          </button>
          <button type="button" className="btn-danger h-8" onClick={onDelete}>
            删除档案
          </button>
        </div>
      </div>

      {FIELD_GROUPS.map((group, groupIndex) => (
        <div key={group.title} className="tech-panel p-4">
          <div className="flex items-center gap-2">
            <span className="num flex h-5 w-5 items-center justify-center rounded border border-brand/30 bg-brand/10 text-[10px] font-semibold text-brand">
              {String(groupIndex + 1).padStart(2, '0')}
            </span>
            <div className="text-[13px] font-semibold text-slate-800">{group.title}</div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
            {group.keys.map((key) => (
              <FieldValue key={key} product={product} fieldKey={key} />
            ))}
          </div>
        </div>
      ))}

      <div className="tech-panel p-4">
        <div className="flex items-center justify-between">
          <div className="text-[13px] font-semibold text-slate-800">关联技术资料</div>
          <span className="chip chip-muted">{documents.length} 条</span>
        </div>
        {documents.length === 0 ? (
          <div className="mt-2 text-[12px] leading-5 text-slate-400">
            暂无关联文档。可在「技术资料管理」中归档图纸或手册，把“关联产品型号”填为 {product.modelLabel} 或 {product.productCode} 即可自动关联到这里。
          </div>
        ) : (
          <div className="mt-2 space-y-1.5">
            {documents.map((doc) => (
              <button
                key={doc.id}
                type="button"
                onClick={() => onOpenDoc(doc.id)}
                className="flex w-full items-center justify-between gap-2 rounded-ctl border border-line bg-[#0b1b2a] px-2.5 py-2 text-left transition-colors hover:border-brand/50"
              >
                <span className="min-w-0">
                  <span className="block truncate text-[12px] text-slate-800">{doc.title}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                    {doc.category} · {doc.version ? `版本 ${doc.version}` : '版本未填'}
                    {doc.status === 'void' ? ' · 已作废' : ''}
                  </span>
                </span>
                <span className="chip chip-muted shrink-0 uppercase">{doc.fileExt || '文件'}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="tech-panel p-4">
        <div className="flex items-center justify-between">
          <div className="text-[13px] font-semibold text-slate-800">修改记录</div>
          <span className="chip chip-muted">{logs.length} 条</span>
        </div>
        {logs.length === 0 ? (
          <div className="mt-2 text-[12px] text-slate-400">暂无修改记录。</div>
        ) : (
          <div className="mt-2 max-h-[320px] space-y-2 overflow-y-auto pr-1">
            {logs.map((log) => (
              <div key={log.id} className="rounded-ctl border border-line bg-[#0b1b2a] px-2.5 py-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={actionChip(log.action)}>{actionLabel(log.action)}</span>
                  {log.fieldLabel ? <span className="text-[12px] font-medium text-slate-700">{log.fieldLabel}</span> : null}
                  <span className="num ml-auto text-[11px] text-slate-400">{formatDateTime(log.createdAt)}</span>
                </div>
                {log.oldValue !== null || log.newValue !== null ? (
                  <div className="mt-1.5 break-words text-[12px] leading-5 text-slate-500">
                    <span className="text-slate-400">{log.oldValue ? log.oldValue : '（空）'}</span>
                    <span className="mx-1.5 text-slate-400">→</span>
                    <span className="text-slate-800">{log.newValue ? log.newValue : '（空）'}</span>
                  </div>
                ) : null}
                <div className="mt-1 truncate text-[11px] text-slate-400" title={log.source}>
                  {log.source} · {log.operator || '本机用户'}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="tech-panel p-4 text-[11px] leading-5 text-slate-400">
        <div>
          数据来源：
          {product.sourceFile ? (
            <span className="text-slate-600">
              {product.sourceFile}
              {product.sourceSheet ? ` / ${product.sourceSheet}` : ''}
              {product.sourceRow ? ` / 第 ${product.sourceRow} 行` : ''}
            </span>
          ) : (
            '手工录入或尚未记录来源文件'
          )}
        </div>
        <div className="num mt-1">创建 {formatDateTime(product.createdAt)} · 最近更新 {formatDateTime(product.updatedAt)}</div>
      </div>
    </div>
  )
}

/* ------------------------------- 新增/编辑弹窗 ------------------------------- */

function ProductEditModal({
  open,
  mode,
  initial,
  onClose,
  onSaved
}: {
  open: boolean
  mode: 'create' | 'edit'
  initial: CoolingProduct | null
  onClose: () => void
  onSaved: (saved: CoolingProduct) => void
}): JSX.Element {
  const [form, setForm] = useState<Record<SaveKey, string>>(emptyForm)
  const [codeTouched, setCodeTouched] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setError(null)
    setSaving(false)
    if (mode === 'edit' && initial) {
      setForm(productToForm(initial))
      setCodeTouched(true)
    } else {
      setForm(emptyForm())
      setCodeTouched(false)
    }
  }, [open, mode, initial])

  // 新建时根据塔型和吨位自动生成编号 / 系列 / 产品名称，用户手动改过的字段不覆盖
  useEffect(() => {
    if (mode !== 'create') return
    const model = form.modelLabel.trim()
    const tonnage = Number(form.nominalTonnage)
    setForm((prev) => {
      const next = { ...prev }
      if (!codeTouched && model && Number.isFinite(tonnage) && tonnage > 0) {
        next.productCode = `KLD-CCT-${slugifyModel(model) || 'MODEL'}-${Math.round(tonnage)}T`
      }
      if (!prev.series && prev.category) next.series = prev.category
      if (model && Number.isFinite(tonnage) && tonnage > 0 && !prev.productName) {
        next.productName = `${prev.category || '闭式横流塔'} ${model} ${Math.round(tonnage)}T`
      }
      return next
    })
  }, [mode, codeTouched, form.modelLabel, form.nominalTonnage, form.category])

  const setField = (key: SaveKey, value: string): void => {
    if (key === 'productCode') setCodeTouched(true)
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  const submit = async (): Promise<void> => {
    const payload = {} as CoolingProductSaveInput
    const errors: string[] = []
    for (const def of PRODUCT_FIELD_DEFS) {
      const key = def.key as SaveKey
      const raw = form[key]?.trim() ?? ''
      if (def.kind === 'number') {
        if (raw === '') {
          ;(payload as unknown as Record<string, unknown>)[key] = null
        } else {
          const num = Number(raw.replace(/[，,\s]/g, ''))
          if (!Number.isFinite(num)) errors.push(`${def.label}必须是数字`)
          ;(payload as unknown as Record<string, unknown>)[key] = Number.isFinite(num) ? num : null
        }
      } else {
        ;(payload as unknown as Record<string, unknown>)[key] = raw === '' ? null : raw
      }
    }
    payload.productCode = form.productCode.trim()
    payload.modelLabel = form.modelLabel.trim()
    payload.category = form.category.trim() || '闭式横流塔'
    payload.nominalTonnage = Number(form.nominalTonnage)
    if (!payload.productCode) errors.unshift('产品编号不能为空')
    if (!payload.modelLabel) errors.unshift('塔型不能为空')
    if (!Number.isFinite(payload.nominalTonnage) || payload.nominalTonnage <= 0) errors.unshift('名义吨位必须是大于 0 的数字')
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,78}[A-Za-z0-9]$/.test(payload.productCode)) {
      errors.push('产品编号只能使用字母、数字、点、短横线和下划线，长度 3–80 位')
    }
    if (errors.length > 0) {
      setError(errors[0])
      return
    }
    setSaving(true)
    setError(null)
    try {
      const response = await window.api.product.save(payload)
      if (response.ok) {
        toastSuccess(mode === 'create' ? `已新增产品：${response.data.productCode}` : '产品参数已保存')
        onSaved(response.data)
      } else {
        setError(response.error)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      title={mode === 'create' ? '新增产品档案' : `编辑产品：${initial?.modelLabel ?? ''} ${initial?.nominalTonnage ?? ''}T`}
      width={900}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={saving}>
            取消
          </button>
          <button type="button" className="btn-primary" onClick={() => void submit()} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {error ? (
          <div className="rounded-ctl border border-[rgba(240,107,120,0.5)] bg-[rgba(240,107,120,0.1)] px-3 py-2 text-[12px] text-[#ffb4bc]">
            {error}
          </div>
        ) : null}
        {FIELD_GROUPS.map((group) => (
          <div key={group.title}>
            <div className="mb-2 flex items-center gap-2 text-[12px] font-medium text-slate-600">
              <span className="h-3 w-[3px] rounded bg-brand" />
              {group.title}
            </div>
            <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
              {group.keys.map((key) => {
                const label = FIELD_LABEL[key]
                const unit = FIELD_UNITS[key]
                const isCode = key === 'productCode'
                return (
                  <label key={key} className={key === 'note' || key === 'outerDimensions' ? 'sm:col-span-2 lg:col-span-2' : ''}>
                    <span className="label">
                      {label}
                      {unit ? <span className="ml-1 text-slate-400">({unit})</span> : null}
                      {isCode && mode === 'edit' ? <span className="ml-1 text-slate-400">· 主键不可修改</span> : null}
                    </span>
                    <input
                      className="input num"
                      value={form[key] ?? ''}
                      disabled={isCode && mode === 'edit'}
                      inputMode={NUMBER_KEYS.has(key) ? 'decimal' : 'text'}
                      placeholder={key === 'coolingCapacity' ? '如 100m³/h 或留空' : `输入${label}`}
                      onChange={(event) => setField(key, event.target.value)}
                    />
                  </label>
                )
              })}
            </div>
          </div>
        ))}
        <div className="text-[11px] leading-5 text-slate-400">
          说明：空值会以 NULL 保存，不会补 0 或空字符串；同一塔型可存在不同吨位的独立型号（如 40# 400T 与 40# 450T）。保存后，变化的字段会逐条写入修改记录。
        </div>
      </div>
    </Modal>
  )
}

/* ------------------------------- 删除确认弹窗 ------------------------------- */

function DeleteConfirmModal({
  product,
  linkedDocs,
  onClose,
  onConfirm
}: {
  product: CoolingProduct | null
  linkedDocs: number
  onClose: () => void
  onConfirm: () => Promise<void>
}): JSX.Element | null {
  const [busy, setBusy] = useState(false)
  if (!product) return null
  return (
    <ConfirmDialog
      open
      title="删除产品档案（需二次确认）"
      confirmLabel={busy ? '删除中…' : '确认删除该型号'}
      busy={busy}
      onClose={onClose}
      onConfirm={async () => {
        setBusy(true)
        try {
          await onConfirm()
        } finally {
          setBusy(false)
        }
      }}
      impact={
        <>
          该型号会从产品技术数据库移除，不能撤销；历史项目里已经填写的塔型字段、已归档的技术资料
          {linkedDocs > 0 ? `（当前有 ${linkedDocs} 条关联文档，文档本身不会删除，只是解除关联）` : ''} 不受影响。
          如果只是暂时不再使用，建议改为「停用」，停用后档案与历史仍保留。
        </>
      }
    >
      <div>
        即将删除产品档案：<span className="font-semibold text-slate-900">{product.productName ?? product.modelLabel}</span>
        <span className="num ml-2 text-slate-500">{product.productCode}</span>
      </div>
    </ConfirmDialog>
  )
}

/* ------------------------------- Excel 导入向导 ------------------------------- */

function ImportWizardModal({
  open,
  onClose,
  onImported
}: {
  open: boolean
  onClose: () => void
  onImported: () => void
}): JSX.Element {
  const [file, setFile] = useState<string | null>(null)
  const [preview, setPreview] = useState<CoolingProductImportPreview | null>(null)
  const [strategy, setStrategy] = useState<ProductImportStrategy>('upsert')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<CoolingProductImportResult | null>(null)
  const [applying, setApplying] = useState(false)
  const [batches, setBatches] = useState<ProductImportBatch[]>([])
  const requestSeq = useRef(0)

  const loadBatches = useCallback(async (): Promise<void> => {
    const response = await window.api.product.importBatches()
    if (response.ok) setBatches(response.data)
  }, [])

  const reset = useCallback((): void => {
    setFile(null)
    setPreview(null)
    setStrategy('upsert')
    setError(null)
    setResult(null)
    setApplying(false)
    setLoading(false)
  }, [])

  useEffect(() => {
    if (!open) return
    reset()
    void loadBatches()
  }, [open, reset, loadBatches])

  const runPreview = useCallback(async (targetFile: string, sheetName: string | undefined, nextStrategy: ProductImportStrategy): Promise<void> => {
    const seq = ++requestSeq.current
    setLoading(true)
    setError(null)
    try {
      const response = await window.api.product.importPreview(targetFile, sheetName, nextStrategy)
      if (seq !== requestSeq.current) return
      if (response.ok) {
        setPreview(response.data)
      } else {
        setPreview(null)
        setError(response.error)
      }
    } finally {
      if (seq === requestSeq.current) setLoading(false)
    }
  }, [])

  const chooseFile = async (): Promise<void> => {
    const picked = await window.api.product.pickImportFile()
    if (!picked.ok) {
      setError(picked.error)
      return
    }
    if (!picked.data) return
    setFile(picked.data)
    setResult(null)
    await runPreview(picked.data, undefined, strategy)
  }

  const changeSheet = (name: string): void => {
    if (!file) return
    void runPreview(file, name, strategy)
  }

  const changeStrategy = (value: ProductImportStrategy): void => {
    setStrategy(value)
    if (file) void runPreview(file, preview?.sheetName, value)
  }

  const apply = async (): Promise<void> => {
    if (!file || !preview) return
    setApplying(true)
    setError(null)
    try {
      const response = await window.api.product.importApply({
        file,
        sheetName: preview.sheetName,
        strategy
      })
      if (response.ok) {
        setResult(response.data)
        toastSuccess(`导入完成：新增 ${response.data.created}，更新 ${response.data.updated}`)
        await loadBatches()
        onImported()
      } else {
        setError(response.error)
      }
    } finally {
      setApplying(false)
    }
  }

  const previewRows = preview?.rows ?? []

  return (
    <Modal
      open={open}
      title="从 Excel 导入产品参数"
      width={980}
      onClose={onClose}
      footer={
        result ? (
          <button type="button" className="btn-primary" onClick={onClose}>
            完成
          </button>
        ) : (
          <>
            <button type="button" className="btn" onClick={onClose} disabled={applying}>
              取消
            </button>
            <button type="button" className="btn" onClick={() => void chooseFile()} disabled={loading || applying}>
              {file ? '更换文件' : '选择 Excel 文件'}
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => void apply()}
              disabled={!preview || previewRows.length === 0 || loading || applying}
            >
              {applying ? '正在导入…' : `确认导入（${previewRows.length} 行）`}
            </button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <span className="chip chip-ok">导入完成</span>
            <span className="num text-[12px] text-slate-500">批次 #{result.batchId}</span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: '新增', value: result.created, tone: 'text-[#7ee2b8]' },
              { label: '更新', value: result.updated, tone: 'text-[#a9c6ff]' },
              { label: '跳过', value: result.skipped, tone: 'text-[#f8d48c]' },
              { label: '错误行', value: result.errors, tone: 'text-[#ffb4bc]' }
            ].map((item) => (
              <div key={item.label} className="rounded-ctl border border-line bg-[#0b1b2a] p-3">
                <div className="text-[11px] text-slate-400">{item.label}</div>
                <div className={`num mt-1 text-[24px] font-semibold ${item.tone}`}>{item.value}</div>
              </div>
            ))}
          </div>
          <div className="rounded-ctl border border-line bg-[#0b1b2a] p-3 text-[12px] leading-5 text-slate-500">
            <div>源文件：{preview?.file ?? ''} / 工作表：{preview?.sheetName ?? ''}</div>
            <div className="mt-1 break-all">
              导入前数据库快照：
              {result.backupFile ? (
                <span className="text-slate-700">{result.backupFile}</span>
              ) : (
                <span className="text-slate-400">未生成（当前运行环境不支持备份接口；数据变更已在事务中完成）</span>
              )}
            </div>
            <div className="mt-1">每行导入结果、变更字段都记录在「修改记录」和导入批次里，可在产品详情查看。</div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* 1. 选文件 */}
          <div className="rounded-ctl border border-dashed border-line bg-[#0b1b2a] px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] text-slate-400">第 1 步 · 选择工作簿（.xlsx）</div>
                <div className="mt-1 break-all text-[13px] text-slate-800" title={file ?? ''}>
                  {file ?? '尚未选择文件；表头需包含「塔型」和「名义吨位」两列，空单元格不会补 0'}
                </div>
              </div>
              <button type="button" className="btn shrink-0" onClick={() => void chooseFile()} disabled={loading}>
                {file ? '更换文件' : '选择 Excel 文件'}
              </button>
            </div>
          </div>

          {error ? (
            <div className="rounded-ctl border border-[rgba(240,107,120,0.5)] bg-[rgba(240,107,120,0.1)] px-3 py-2 text-[12px] leading-5 text-[#ffb4bc]">
              读取/预览失败：{error}
              <div className="mt-1 text-slate-400">可检查文件是否是 .xlsx 格式、是否被 Excel 占用，然后重新选择文件。</div>
            </div>
          ) : null}

          {loading && !preview ? (
            <div className="flex items-center gap-2 rounded-ctl border border-line bg-[#0b1b2a] px-3 py-3 text-[12px] text-slate-500">
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-brand border-t-transparent" />
              正在读取工作簿并识别表头…
            </div>
          ) : null}

          {preview ? (
            <>
              {/* 2. 工作表 + 策略 */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-ctl border border-line bg-[#0b1b2a] p-3">
                  <div className="text-[11px] text-slate-400">第 2 步 · 选择工作表</div>
                  <select
                    className="input mt-2"
                    value={preview.sheetName}
                    onChange={(event) => changeSheet(event.target.value)}
                    disabled={loading || applying}
                  >
                    {preview.sheets.map((sheet) => (
                      <option key={sheet.name} value={sheet.name}>
                        {sheet.name}（表头第 {sheet.headerRow} 行，约 {sheet.rowCount} 行数据）
                      </option>
                    ))}
                  </select>
                  <div className="mt-2 text-[11px] text-slate-400">
                    只读取所选工作表，不会修改 Excel 原文件。
                  </div>
                </div>
                <div className="rounded-ctl border border-line bg-[#0b1b2a] p-3">
                  <div className="text-[11px] text-slate-400">第 3 步 · 导入策略</div>
                  <div className="mt-2 space-y-1.5">
                    {STRATEGY_OPTIONS.map((option) => (
                      <label
                        key={option.value}
                        className={`flex cursor-pointer items-start gap-2 rounded-ctl border px-2.5 py-1.5 transition-colors ${
                          strategy === option.value ? 'border-brand/60 bg-[rgba(45,212,231,0.08)]' : 'border-line hover:bg-[#10263a]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="product-import-strategy"
                          className="mt-[3px] accent-[#2DD4E7]"
                          checked={strategy === option.value}
                          disabled={loading || applying}
                          onChange={() => changeStrategy(option.value)}
                        />
                        <span className="min-w-0">
                          <span className="block text-[12.5px] font-medium text-slate-800">{option.label}</span>
                          <span className="mt-0.5 block text-[11px] leading-4 text-slate-400">{option.desc}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              {/* 预览统计 */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  { label: '将新增', value: preview.creates, tone: 'text-[#7ee2b8]' },
                  { label: '将更新', value: preview.updates, tone: 'text-[#a9c6ff]' },
                  { label: '跳过', value: preview.skipped, tone: 'text-[#f8d48c]' },
                  { label: '错误行', value: preview.errors, tone: 'text-[#ffb4bc]' }
                ].map((item) => (
                  <div key={item.label} className="rounded-ctl border border-line bg-[#0b1b2a] p-3">
                    <div className="text-[11px] text-slate-400">{item.label}</div>
                    <div className={`num mt-1 text-[24px] font-semibold ${item.tone}`}>{item.value}</div>
                  </div>
                ))}
              </div>

              {preview.warnings.length > 0 ? (
                <div className="rounded-ctl border border-[rgba(242,184,75,0.35)] bg-[rgba(242,184,75,0.07)] px-3 py-2">
                  <div className="text-[12px] font-medium text-[#f8d48c]">校验提示（{preview.warnings.length} 条）</div>
                  <ul className="mt-1 max-h-[110px] list-disc space-y-0.5 overflow-y-auto pl-4 text-[11px] leading-4 text-slate-500">
                    {preview.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <div className="text-[12px] font-medium text-slate-600">逐行预览</div>
                  <div className="text-[11px] text-slate-400">
                    共 {previewRows.length} 行可导入{previewRows.length > 200 ? '，下表仅显示前 200 行' : ''}；空白单元格不会覆盖已有参数
                  </div>
                </div>
                <div className="max-h-[260px] overflow-auto rounded-ctl border border-line">
                  <table className="data-table min-w-[860px]">
                    <thead>
                      <tr>
                        <th className="w-[56px]">行号</th>
                        <th className="w-[68px]">动作</th>
                        <th className="w-[190px]">产品编号</th>
                        <th className="w-[120px]">塔型</th>
                        <th className="w-[70px]">吨位</th>
                        <th className="w-[120px]">冷却量</th>
                        <th className="w-[110px]">实际总散热面积</th>
                        <th>变更字段</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previewRows.slice(0, 200).map((row) => (
                        <tr key={`${row.rowNumber}-${row.productCode}`}>
                          <td className="num text-slate-400">{row.rowNumber}</td>
                          <td>
                            <span className={row.action === 'create' ? 'chip chip-ok' : 'chip chip-blue'}>
                              {row.action === 'create' ? '新增' : '更新'}
                            </span>
                          </td>
                          <td className="mono break-all text-slate-700">{row.productCode}</td>
                          <td className="text-slate-800">{row.modelLabel}</td>
                          <td className="num">{row.nominalTonnage}T</td>
                          <td className="text-slate-600">{row.coolingCapacity ?? <span className="text-slate-400">未填写</span>}</td>
                          <td className="num text-slate-600">
                            {row.actualTotalHeatAreaM2 !== null ? row.actualTotalHeatAreaM2 : <span className="text-slate-400">未填写</span>}
                          </td>
                          <td className="text-slate-500">
                            {row.action === 'create' ? (
                              <span className="text-slate-400">全新记录</span>
                            ) : row.changedFields.length > 0 ? (
                              <span className="text-[#a9c6ff]">{row.changedFields.join('、')}</span>
                            ) : (
                              <span className="text-slate-400">内容无变化</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : null}

          {/* 最近导入批次 */}
          <div>
            <div className="mb-1.5 text-[12px] font-medium text-slate-600">最近导入批次</div>
            {batches.length === 0 ? (
              <div className="rounded-ctl border border-line bg-[#0b1b2a] px-3 py-2.5 text-[12px] text-slate-400">
                还没有导入记录。导入前会自动为数据库生成一份快照（保留最近 5 份）。
              </div>
            ) : (
              <div className="max-h-[120px] overflow-auto rounded-ctl border border-line">
                <table className="data-table min-w-[720px]">
                  <thead>
                    <tr>
                      <th className="w-[56px]">批次</th>
                      <th>文件 / 工作表</th>
                      <th className="w-[110px]">策略</th>
                      <th className="w-[170px]">新增 / 更新 / 跳过 / 错误</th>
                      <th className="w-[130px]">时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batches.slice(0, 12).map((batch) => (
                      <tr key={batch.id}>
                        <td className="num text-slate-400">#{batch.id}</td>
                        <td className="max-w-[260px] truncate text-slate-700" title={`${batch.fileName} / ${batch.sheetName}`}>
                          {batch.fileName} <span className="text-slate-400">/ {batch.sheetName}</span>
                        </td>
                        <td className="text-slate-500">{STRATEGY_OPTIONS.find((item) => item.value === batch.strategy)?.label ?? batch.strategy}</td>
                        <td className="num">
                          <span className="text-[#7ee2b8]">{batch.createdCount}</span> / <span className="text-[#a9c6ff]">{batch.updatedCount}</span> /{' '}
                          <span className="text-[#f8d48c]">{batch.skippedCount}</span> / <span className="text-[#ffb4bc]">{batch.errorCount}</span>
                        </td>
                        <td className="num text-slate-500">{formatDateTime(batch.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}

/* ---------------------------------- 主页面 ---------------------------------- */

export default function ProductsPage(): JSX.Element {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [products, setProducts] = useState<CoolingProduct[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [keyword, setKeyword] = useState('')
  const [seriesFilter, setSeriesFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'disabled'>('all')
  const [tonnageMin, setTonnageMin] = useState('')
  const [tonnageMax, setTonnageMax] = useState('')
  const [selectedCode, setSelectedCode] = useState<string | null>(null)
  const [detail, setDetail] = useState<CoolingProductDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [editModal, setEditModal] = useState<{ open: boolean; mode: 'create' | 'edit'; initial: CoolingProduct | null }>({
    open: false,
    mode: 'create',
    initial: null
  })
  const [deleteTarget, setDeleteTarget] = useState<CoolingProduct | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [statusBusy, setStatusBusy] = useState(false)

  const loadProducts = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const response = await window.api.product.list({})
      if (response.ok) {
        setProducts(response.data)
        setError(null)
      } else {
        setError(response.error)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取产品列表失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadProducts()
  }, [loadProducts])

  const loadDetail = useCallback(async (code: string): Promise<void> => {
    setDetailLoading(true)
    try {
      const response = await window.api.product.detail(code)
      if (response.ok) setDetail(response.data)
      else {
        setDetail(null)
        toastError(response.error)
      }
    } finally {
      setDetailLoading(false)
    }
  }, [])

  // 列表加载后：优先选中 URL 中的 ?code=，否则默认选中第一个
  useEffect(() => {
    if (loading) return
    if (selectedCode && products.some((item) => item.productCode === selectedCode)) {
      if (!detail || detail.product.productCode !== selectedCode) void loadDetail(selectedCode)
      return
    }
    const fromUrl = searchParams.get('code')
    if (fromUrl && products.some((item) => item.productCode === fromUrl)) {
      setSelectedCode(fromUrl)
      void loadDetail(fromUrl)
      return
    }
    if (products.length > 0 && !selectedCode) {
      setSelectedCode(products[0].productCode)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, products])

  // 已在本页时 URL 上的 ?code= 发生变化（如顶部全局搜索跳转），同步切换选中型号
  useEffect(() => {
    if (loading) return
    const fromUrl = searchParams.get('code')
    if (!fromUrl || fromUrl === selectedCode) return
    if (!products.some((item) => item.productCode === fromUrl)) return
    setSelectedCode(fromUrl)
    void loadDetail(fromUrl)
  }, [searchParams, loading, products, selectedCode, loadDetail])

  const clearSelection = (): void => {
    setSelectedCode(null)
    setDetail(null)
    if (searchParams.has('code')) {
      const next = new URLSearchParams(searchParams)
      next.delete('code')
      setSearchParams(next, { replace: true })
    }
  }

  const openImport = searchParams.get('import') === '1'
  useEffect(() => {
    if (openImport) {
      setImportOpen(true)
      const next = new URLSearchParams(searchParams)
      next.delete('import')
      setSearchParams(next, { replace: true })
    }
  }, [openImport, searchParams, setSearchParams])

  const selectProduct = (code: string): void => {
    setSelectedCode(code)
    void loadDetail(code)
    const next = new URLSearchParams(searchParams)
    next.set('code', code)
    setSearchParams(next, { replace: true })
  }

  const seriesOptions = useMemo(() => {
    const set = new Set<string>()
    for (const item of products) if (item.series?.trim()) set.add(item.series.trim())
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }, [products])

  const seriesCounts = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of products) {
      const key = item.series?.trim() || '未分类'
      map.set(key, (map.get(key) ?? 0) + 1)
    }
    return [...map.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  }, [products])

  const stats = useMemo(() => {
    const active = products.filter((item) => item.status === 'active').length
    return {
      total: products.length,
      active,
      disabled: products.length - active,
      seriesCount: seriesOptions.length
    }
  }, [products, seriesOptions])

  const filtered = useMemo(() => {
    const terms = keyword
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter((term) => term.length > 0)
    const min = tonnageMin.trim() === '' ? null : Number(tonnageMin)
    const max = tonnageMax.trim() === '' ? null : Number(tonnageMax)
    return products.filter((item) => {
      if (seriesFilter !== 'all' && (item.series ?? '') !== seriesFilter) return false
      if (statusFilter !== 'all' && item.status !== statusFilter) return false
      if (min !== null && Number.isFinite(min) && item.nominalTonnage < min) return false
      if (max !== null && Number.isFinite(max) && item.nominalTonnage > max) return false
      if (terms.length > 0) {
        const haystack = [
          item.productCode, item.modelLabel, item.productName, item.series, item.category, item.coolingCapacity, item.note
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!terms.every((term) => haystack.includes(term))) return false
      }
      return true
    })
  }, [products, keyword, seriesFilter, statusFilter, tonnageMin, tonnageMax])

  const resetFilters = (): void => {
    setKeyword('')
    setSeriesFilter('all')
    setStatusFilter('all')
    setTonnageMin('')
    setTonnageMax('')
  }

  const refreshAfterChange = async (code?: string | null): Promise<void> => {
    await loadProducts()
    const target = code ?? selectedCode
    if (target) {
      setSelectedCode(target)
      await loadDetail(target)
    }
  }

  const toggleStatus = async (): Promise<void> => {
    if (!detail) return
    const next = detail.product.status === 'active' ? 'disabled' : 'active'
    setStatusBusy(true)
    try {
      const response = await window.api.product.setStatus(detail.product.productCode, next)
      if (response.ok) {
        toastSuccess(next === 'disabled' ? '已停用该型号：档案与历史保留，可随时重新启用' : '已重新启用该型号')
        await refreshAfterChange(detail.product.productCode)
      } else {
        toastError(response.error)
      }
    } finally {
      setStatusBusy(false)
    }
  }

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget) return
    const code = deleteTarget.productCode
    const response = await window.api.product.remove(code)
    if (response.ok) {
      toastSuccess(`已删除产品档案：${code}`)
      setDeleteTarget(null)
      setDetail(null)
      const remaining = products.filter((item) => item.productCode !== code)
      setProducts(remaining)
      const nextCode = selectedCode === code ? (remaining[0]?.productCode ?? null) : selectedCode
      setSelectedCode(nextCode)
      if (nextCode) {
        void loadDetail(nextCode)
        const next = new URLSearchParams(searchParams)
        next.set('code', nextCode)
        setSearchParams(next, { replace: true })
      } else {
        setSearchParams(new URLSearchParams(), { replace: true })
      }
      await loadProducts()
    } else {
      toastError(response.error)
      setDeleteTarget(null)
    }
  }

  const hasActiveFilter = keyword.trim() !== '' || seriesFilter !== 'all' || statusFilter !== 'all' || tonnageMin !== '' || tonnageMax !== ''

  const csvCell = (value: unknown): string => {
    const text = value === null || value === undefined ? '' : String(value)
    return `"${text.replace(/"/g, '""')}"`
  }

  const exportCsv = (): void => {
    if (filtered.length === 0) {
      toastError('当前没有可导出的型号')
      return
    }
    const header = ['产品编号', '产品名称', '塔型', '系列', '类别', '吨位', '冷却量', '实际总散热面积', '状态', '更新时间', '来源文件']
    const rows = filtered.map((item) => [
      item.productCode,
      item.productName ?? '',
      item.modelLabel,
      item.series ?? '',
      item.category,
      String(item.nominalTonnage),
      item.coolingCapacity ?? '',
      item.actualTotalHeatAreaM2 === null ? '' : String(item.actualTotalHeatAreaM2),
      item.status === 'active' ? '在用' : '停用',
      formatDateTime(item.updatedAt),
      item.sourceFile ?? ''
    ])
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `KELDE-products-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
    toastSuccess(`已导出 ${filtered.length} 个型号`)
  }

  return (
    <PageTemplate
      variant="list"
      eyebrow="ENGINEERING ARCHIVE · V3.0"
      title="产品技术数据库"
      description="冷却塔型号档案与参数 · 三栏工程档案：系列索引 / 型号列表 / 技术参数与关联资料 · 空值保持未填写（NULL）· 手工维护与 Excel 导入均记录修改历史"
      actions={
        <>
          <Button variant="secondary" loading={loading} icon={<RefreshCw size={14} aria-hidden="true" />} onClick={() => void loadProducts()}>
            {loading ? '刷新中…' : '刷新'}
          </Button>
          <Button variant="secondary" icon={<Download size={14} aria-hidden="true" />} onClick={exportCsv}>
            导出 CSV
          </Button>
          <Button variant="secondary" icon={<Upload size={14} aria-hidden="true" />} onClick={() => setImportOpen(true)}>
            从 Excel 导入
          </Button>
          <Button variant="primary" icon={<Plus size={14} aria-hidden="true" />} onClick={() => setEditModal({ open: true, mode: 'create', initial: null })}>
            新增产品
          </Button>
        </>
      }
    >

      <div className="v3-list-head">
        <span className="v3-list-head-title">产品档案</span>
        <span className="v3-list-head-note">系列索引 / 型号列表 / 技术参数与关联资料 · 点击型号查看完整档案</span>
      </div>

      <ReferenceProductBoard
        products={products}
        detail={detail}
        selectedCode={selectedCode}
        seriesFilter={seriesFilter}
        onSeriesChange={(value) => setSeriesFilter(value)}
        onSelect={selectProduct}
        onCreate={() => setEditModal({ open: true, mode: 'create', initial: null })}
        onEdit={() => { if (detail?.product) setEditModal({ open: true, mode: 'edit', initial: detail.product }) }}
        onToggleStatus={() => void toggleStatus()}
        onDelete={() => { if (detail?.product) setDeleteTarget(detail.product) }}
        onOpenDoc={(id) => navigate(`/library?tab=docs&doc=${id}`)}
      />

      {/* 统计条 */}
      <div className="kpi-grid">
        {[
          { label: '产品型号总数', value: stats.total, unit: '个', hint: '含停用型号', tone: 'cyan' as const },
          { label: '在用型号', value: stats.active, unit: '个', hint: '可被项目/资料引用', tone: 'ok' as const },
          { label: '停用型号', value: stats.disabled, unit: '个', hint: '保留档案与历史', tone: 'muted' as const },
          { label: '产品系列', value: stats.seriesCount, unit: '个', hint: '按系列分组', tone: 'blue' as const }
        ].map((item) => (
          <MetricCard key={item.label} label={item.label} value={item.value} unit={item.unit} hint={item.hint} tone={item.tone} />
        ))}
      </div>

      {/* 筛选：滚动时固定在内容区顶部 */}
      <div className="toolbar-sticky">
      <FilterBar result={`显示 ${filtered.length} / ${products.length} 个型号`}>
        <div className="relative min-w-[220px] flex-1">
          <input
            className="input h-8 pr-8"
            placeholder="搜索型号 / 编号 / 系列 / 冷却量 / 备注…"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            aria-label="搜索产品"
          />
          {keyword ? (
            <button
              type="button"
              aria-label="清空关键字"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[14px] text-slate-400 hover:text-slate-700"
              onClick={() => setKeyword('')}
            >
              ×
            </button>
          ) : null}
        </div>
        <select className="input h-8 w-[150px]" value={seriesFilter} onChange={(event) => setSeriesFilter(event.target.value)} aria-label="按系列筛选">
          <option value="all">全部系列</option>
          {seriesOptions.map((series) => (
            <option key={series} value={series}>
              {series}
            </option>
          ))}
        </select>
        <select
          className="input h-8 w-[110px]"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value as 'all' | 'active' | 'disabled')}
          aria-label="按状态筛选"
        >
          <option value="all">全部状态</option>
          <option value="active">在用</option>
          <option value="disabled">停用</option>
        </select>
        <div className="flex items-center gap-1.5 text-[12px] text-slate-500">
          <span>吨位</span>
          <input
            className="input num h-8 w-[70px]"
            placeholder="最小"
            inputMode="decimal"
            value={tonnageMin}
            onChange={(event) => setTonnageMin(event.target.value)}
            aria-label="最小吨位"
          />
          <span className="text-slate-400">–</span>
          <input
            className="input num h-8 w-[70px]"
            placeholder="最大"
            inputMode="decimal"
            value={tonnageMax}
            onChange={(event) => setTonnageMax(event.target.value)}
            aria-label="最大吨位"
          />
        </div>
        {hasActiveFilter ? (
          <Button variant="ghost" size="sm" onClick={resetFilters}>
            重置筛选
          </Button>
        ) : null}
      </FilterBar>
      </div>

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-critical/40 bg-critical/10 px-4 py-3">
          <div className="text-[12px] text-critical">读取产品列表失败：{error}</div>
          <Button variant="secondary" size="sm" icon={<RefreshCw size={13} aria-hidden="true" />} onClick={() => void loadProducts()}>
            重试
          </Button>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 min-[1600px]:grid-cols-[minmax(0,1fr)_390px] min-[1750px]:grid-cols-[168px_minmax(0,1fr)_390px]">
        {/* 左侧系列索引：仅在宽屏显示，窄屏仍可用上方系列下拉筛选 */}
        <aside className="tech-panel hidden min-h-0 flex-col overflow-hidden min-[1750px]:flex">
          <div className="panel-header">
            <div>
              <div className="section-label">SERIES INDEX</div>
              <div className="mt-0.5 text-[13px] font-semibold text-primary">系列索引</div>
            </div>
          </div>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
            <button
              type="button"
              className={`flex w-full items-center justify-between gap-2 rounded-ctl border px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                seriesFilter === 'all'
                  ? 'border-brand/55 bg-brand/10 text-brand'
                  : 'border-transparent text-secondary hover:border-line hover:bg-surface2'
              }`}
              onClick={() => setSeriesFilter('all')}
            >
              <span>全部系列</span>
              <span className="num text-[11px] text-tertiary">{products.length}</span>
            </button>
            {seriesCounts.map((entry) => {
              const active = seriesFilter === entry.name
              return (
                <button
                  key={entry.name}
                  type="button"
                  className={`flex w-full items-center justify-between gap-2 rounded-ctl border px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                    active
                      ? 'border-brand/55 bg-brand/10 text-brand'
                      : 'border-transparent text-secondary hover:border-line hover:bg-surface2'
                  }`}
                  onClick={() => setSeriesFilter(active ? 'all' : entry.name)}
                  title={entry.name}
                >
                  <span className="truncate">{entry.name}</span>
                  <span className="num text-[11px] text-tertiary">{entry.count}</span>
                </button>
              )
            })}
          </div>
          <div className="border-t border-line px-2.5 py-2 text-[10.5px] leading-4 text-tertiary">
            点击系列筛选型号列表；参数与来源见右侧档案。
          </div>
        </aside>

        {/* 左侧列表 */}
        <Card className="flex min-w-0 flex-col overflow-hidden">
          <DataTable
            loading={loading && products.length === 0}
            empty={filtered.length === 0}
            emptyTitle={products.length === 0 ? '还没有产品型号档案' : '没有符合筛选条件的产品'}
            emptyDescription={
              products.length === 0
                ? '可以点击「从 Excel 导入」导入典型产品参数工作簿（自动识别表头与工作表），也可以手工新增第一个型号。'
                : '可以放宽关键字或吨位范围、切换系列/状态，或点击「重置筛选」查看全部型号。'
            }
            emptyAction={
              products.length === 0 ? (
                <div className="flex gap-2">
                  <Button variant="primary" icon={<Upload size={14} aria-hidden="true" />} onClick={() => setImportOpen(true)}>
                    从 Excel 导入
                  </Button>
                  <Button
                    variant="secondary"
                    icon={<Plus size={14} aria-hidden="true" />}
                    onClick={() => setEditModal({ open: true, mode: 'create', initial: null })}
                  >
                    手工新增
                  </Button>
                </div>
              ) : (
                <Button variant="secondary" onClick={resetFilters}>
                  重置筛选
                </Button>
              )
            }
            skeletonRows={6}
            minWidth={1000}
            maxHeight="calc(100vh - 220px)"
            footer={
              <>
                <span>点击任意行查看详情；修改任何参数都会记录前后值与来源</span>
                <span className="num">共 {filtered.length} 行</span>
              </>
            }
          >
            <thead>
              <tr>
                <th className="w-[210px]">产品编号</th>
                <th className="min-w-[210px]">产品名称 / 塔型</th>
                <th className="w-[120px]">系列</th>
                <th className="w-[80px]">塔型</th>
                <th className="w-[76px]">吨位</th>
                <th className="w-[110px]">冷却量</th>
                <th className="w-[120px]">实际总散热面积</th>
                <th className="w-[76px]">状态</th>
                <th className="w-[136px]">更新时间</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => {
                const selected = item.productCode === selectedCode
                return (
                  <tr
                    key={item.productCode}
                    data-selected={selected}
                    className="cursor-pointer"
                    onClick={() => selectProduct(item.productCode)}
                  >
                    <td className="mono whitespace-nowrap text-[12px] text-slate-600">{item.productCode}</td>
                    <td>
                      <div className="max-w-[260px] truncate font-medium text-slate-800" title={item.productName ?? ''}>
                        {item.productName ?? `${item.category} ${item.modelLabel} ${item.nominalTonnage}T`}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-400">{item.category}</div>
                    </td>
                    <td>
                      <Badge tone="cyan" className="max-w-[120px] truncate">
                        {item.series || '未分类'}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap text-slate-800">{item.modelLabel}</td>
                    <td className="num whitespace-nowrap font-medium text-slate-800">{item.nominalTonnage}T</td>
                    <td className="num truncate text-slate-600" title={item.coolingCapacity ?? ''}>
                      {item.coolingCapacity ?? <span className="text-slate-400">未填写</span>}
                    </td>
                    <td className="num whitespace-nowrap text-slate-700">
                      {item.actualTotalHeatAreaM2 !== null ? (
                        `${item.actualTotalHeatAreaM2} m²`
                      ) : (
                        <span className="text-slate-400">未填写</span>
                      )}
                    </td>
                    <td>
                      <Badge tone={item.status === 'active' ? 'ok' : 'muted'} dot>
                        {item.status === 'active' ? '在用' : '停用'}
                      </Badge>
                    </td>
                    <td className="num whitespace-nowrap text-slate-500">{formatDateTime(item.updatedAt)}</td>
                  </tr>
                )
              })}
            </tbody>
          </DataTable>
        </Card>

        {/* 详情面板 */}
        <div className="min-w-0 min-[1600px]:sticky min-[1600px]:top-0 min-[1600px]:max-h-[calc(100vh-120px)] min-[1600px]:overflow-y-auto min-[1600px]:pr-0.5">
          <ProductDetailPanel
            detail={detail && detail.product.productCode === selectedCode ? detail : detail}
            loading={detailLoading}
            onEdit={() => {
              if (detail) setEditModal({ open: true, mode: 'edit', initial: detail.product })
            }}
            onToggleStatus={() => void toggleStatus()}
            onDelete={() => {
              if (detail) setDeleteTarget(detail.product)
            }}
            onBack={clearSelection}
            onOpenDoc={(id) => navigate(`/library?tab=docs&doc=${id}`)}
          />
          {statusBusy ? <div className="mt-2 text-center text-[11px] text-slate-400">正在更新状态…</div> : null}
        </div>
      </div>

      <ProductEditModal
        open={editModal.open}
        mode={editModal.mode}
        initial={editModal.initial}
        onClose={() => setEditModal({ open: false, mode: 'create', initial: null })}
        onSaved={(saved) => {
          const isNew = editModal.mode === 'create'
          setEditModal({ open: false, mode: 'create', initial: null })
          setSelectedCode(saved.productCode)
          const next = new URLSearchParams(searchParams)
          next.set('code', saved.productCode)
          setSearchParams(next, { replace: true })
          void refreshAfterChange(saved.productCode)
          if (isNew) toastSuccess(`已创建产品档案：${saved.productCode}`)
        }}
      />

      <DeleteConfirmModal
        product={deleteTarget}
        linkedDocs={detail && deleteTarget && detail.product.productCode === deleteTarget.productCode ? detail.documents.length : 0}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />

      <ImportWizardModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          void refreshAfterChange()
        }}
      />
    </PageTemplate>
  )
}