import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Database, FileCheck2, Minus, Plus, ShieldCheck } from 'lucide-react'
import type {
  ConfigDetail,
  ConfigSummary,
  ConfigurationLibraryContext,
  EngineeringModel
} from '@shared/types'
import { validateTowerQty } from '@features/selector/domain/calculation'
import {
  InfoCard,
  PageContainer,
  PageTitle,
  PrimaryButton,
  SecondaryButton,
  SelectInput,
  StatusBadge,
  StepIndicator
} from '@renderer/components/v4'
import type { StepItem, StatusTone } from '@renderer/components/v4'
import { askConfirm } from '@renderer/store/confirmStore'
import { toastError, toastSuccess } from '@renderer/store/toastStore'

/**
 * 智能选型（V4.0 极简商务风）：
 * STEP 01 客户信息 → STEP 02 产品选择 → STEP 03 数量设置 → STEP 04 资料匹配 → 生成采购方案
 * 规则保持：配置必须明确选择，不做名称模糊匹配；不确定的型号/配置显示「待确认」，不自动猜。
 */

const CATEGORY_OPTIONS = [
  { value: 'all', label: '全部类别' },
  { value: 'closed', label: '闭式' },
  { value: 'open', label: '开式' }
]
const CATEGORY_LABELS: Record<string, string> = { closed: '闭式', open: '开式' }

const DRAFT_KEY = 'kelde:selector-draft/v1'

interface SelectorDraft {
  customerName: string
  projectName: string
  contactName: string
  note: string
  categoryFilter: string
  modelId: string
  configId: string
  towerQty: string
  savedAt: string
}

function readDraft(): SelectorDraft | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SelectorDraft>
    return {
      customerName: typeof parsed.customerName === 'string' ? parsed.customerName : '',
      projectName: typeof parsed.projectName === 'string' ? parsed.projectName : '',
      contactName: typeof parsed.contactName === 'string' ? parsed.contactName : '',
      note: typeof parsed.note === 'string' ? parsed.note : '',
      categoryFilter: typeof parsed.categoryFilter === 'string' ? parsed.categoryFilter : 'all',
      modelId: typeof parsed.modelId === 'string' ? parsed.modelId : '',
      configId: typeof parsed.configId === 'string' ? parsed.configId : '',
      towerQty: typeof parsed.towerQty === 'string' ? parsed.towerQty : '1',
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : ''
    }
  } catch {
    return null
  }
}

/** 项目名称 / 日期在订单表里没有独立字段，按确认口径并入备注（随订单快照一起保存） */
function composeNote(projectName: string, contactName: string, note: string): string | undefined {
  const parts: string[] = []
  if (projectName.trim()) parts.push(`项目：${projectName.trim()}`)
  if (contactName.trim()) parts.push(`日期：${contactName.trim()}`)
  if (note.trim()) parts.push(note.trim())
  if (parts.length === 0) return undefined
  return parts.join('；').slice(0, 300)
}

const STEPS: StepItem[] = [
  { key: 'customer', index: '01', title: '客户信息' },
  { key: 'product', index: '02', title: '产品选择' },
  { key: 'qty', index: '03', title: '数量设置' },
  { key: 'match', index: '04', title: '资料匹配' }
]

type MatchTone = 'loading' | 'pending' | 'ok' | 'warn' | 'err'

interface MatchRow {
  label: string
  tone: MatchTone
  text: string
  detail?: string
}

function toneToBadge(tone: MatchTone): { tone: StatusTone; text: string } {
  switch (tone) {
    case 'ok':
      return { tone: 'success', text: '正常' }
    default:
      return { tone: 'neutral', text: '待确认' }
  }
}

export default function SelectorPage(): JSX.Element {
  const navigate = useNavigate()
  const draftRef = useRef<SelectorDraft | null>(readDraft())
  const restoredRef = useRef(false)

  const [models, setModels] = useState<EngineeringModel[]>([])
  const [configs, setConfigs] = useState<ConfigSummary[]>([])
  const [loading, setLoading] = useState(true)

  const [customerName, setCustomerName] = useState(() => draftRef.current?.customerName ?? '')
  const [projectName, setProjectName] = useState(() => draftRef.current?.projectName ?? '')
  const [contactName, setContactName] = useState(() => draftRef.current?.contactName ?? '')
  const [orderNote, setOrderNote] = useState(() => draftRef.current?.note ?? '')
  const [categoryFilter, setCategoryFilter] = useState(() => draftRef.current?.categoryFilter ?? 'all')
  const [modelId, setModelId] = useState('')
  const [configId, setConfigId] = useState('')
  const [configDetail, setConfigDetail] = useState<ConfigDetail | null>(null)
  const [libraryContext, setLibraryContext] = useState<ConfigurationLibraryContext | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [towerQty, setTowerQty] = useState(() => draftRef.current?.towerQty || '1')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const [modelRes, configRes] = await Promise.all([window.api.engineering.models(), window.api.engineering.configs()])
      if (cancelled) return
      if (!modelRes.ok) toastError(modelRes.error)
      if (!configRes.ok) toastError(configRes.error)
      const nextModels = modelRes.ok ? modelRes.data : []
      const nextConfigs = configRes.ok ? configRes.data : []
      setModels(nextModels)
      setConfigs(nextConfigs)
      setLoading(false)

      // 恢复上次草稿里的型号 / 配置（只在列表里确实存在时才恢复）
      const draft = draftRef.current
      if (draft && !restoredRef.current) {
        restoredRef.current = true
        const hasModel = nextModels.some((item) => item.id === draft.modelId)
        const hasConfig = nextConfigs.some((item) => item.id === draft.configId)
        if (hasModel) setModelId(draft.modelId)
        if (hasConfig) setConfigId(draft.configId)
        if (draft.customerName || draft.projectName || draft.contactName || draft.note || hasConfig) {
          toastSuccess('已恢复上次保存的选型草稿')
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  // 选了配置后拉详情与配置关联资料（统一内置资料库），用于技术参数与 STEP 04 资料匹配
  useEffect(() => {
    setLibraryContext(null)
    if (!configId) {
      setConfigDetail(null)
      return
    }
    let cancelled = false
    setDetailLoading(true)
    void (async () => {
      const [detailRes, libraryRes] = await Promise.all([
        window.api.engineering.configDetail(configId),
        window.api.library.configurationLibraryContext(configId)
      ])
      if (cancelled) return
      setDetailLoading(false)
      if (!detailRes.ok) {
        toastError(detailRes.error)
        setConfigDetail(null)
      } else {
        setConfigDetail(detailRes.data)
      }
      if (libraryRes.ok) {
        setLibraryContext(libraryRes.data)
      } else {
        setLibraryContext(null)
        toastError(libraryRes.error)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [configId])

  const visibleModels = useMemo(() => {
    if (categoryFilter === 'all') return models.filter((model) => model.configCount > 0)
    const allowed = new Set(
      configs.filter((cfg) => cfg.productCategory === categoryFilter).map((cfg) => cfg.towerModelId)
    )
    return models.filter((model) => allowed.has(model.id))
  }, [models, configs, categoryFilter])

  const modelConfigs = useMemo(() => configs.filter((cfg) => cfg.towerModelId === modelId), [configs, modelId])
  const selectedConfig = useMemo(() => configs.find((cfg) => cfg.id === configId) ?? null, [configs, configId])

  const changeCategory = (value: string): void => {
    setCategoryFilter(value)
    setModelId('')
    setConfigId('')
  }

  const changeModel = (value: string): void => {
    setModelId(value)
    setConfigId('')
  }

  // 规格 = 配置编码，配置 = 配置名称；两者指向同一条配置记录，选任意一个都会确定配置
  const changeSpecCode = (code: string): void => {
    const matched = modelConfigs.find((cfg) => cfg.configurationCode === code)
    setConfigId(matched?.id ?? '')
  }

  const qtyNum = Number(towerQty.trim())
  const qtyError = towerQty.trim() === '' ? '先填设备数量' : validateTowerQty(qtyNum)
  const stepQty = (delta: number): void => {
    const base = Number.isFinite(qtyNum) && qtyNum >= 1 ? qtyNum : 1
    const next = Math.min(9999, Math.max(1, base + delta))
    setTowerQty(String(next))
  }

  const currentStep = !customerName.trim() ? 'customer' : !configId ? 'product' : qtyError ? 'qty' : 'match'
  const completedSteps = STEPS.map((s) => s.key).slice(0, STEPS.findIndex((s) => s.key === currentStep))

  // ---------- STEP 04 资料匹配 ----------
  const matchRows: MatchRow[] = useMemo(() => {
    if (!configId) {
      return [
        { label: '单台用料是否匹配', tone: 'pending', text: '待确认' },
        { label: 'CAD 图纸是否存在', tone: 'pending', text: '待确认' },
        { label: 'Inventor 模型是否存在', tone: 'pending', text: '待确认' },
        { label: '关联资料是否可用', tone: 'pending', text: '待确认' },
        { label: '是否存在未确认资料', tone: 'pending', text: '待确认' }
      ]
    }
    if (detailLoading && !configDetail) {
      return [
        { label: '单台用料是否匹配', tone: 'loading', text: '检查中' },
        { label: 'CAD 图纸是否存在', tone: 'loading', text: '检查中' },
        { label: 'Inventor 模型是否存在', tone: 'loading', text: '检查中' },
        { label: '关联资料是否可用', tone: 'loading', text: '检查中' },
        { label: '是否存在未确认资料', tone: 'loading', text: '检查中' }
      ]
    }
    const issues = configDetail?.issues ?? []
    const materials = configDetail?.materials ?? []
    const qtyMissing = issues.some((issue) => issue.code === 'QTY_MISSING')
    const materialError = issues.some((issue) => issue.level === 'error' && issue.code === 'QTY_MISSING')
    const materialRow: MatchRow =
      materials.length === 0
        ? { label: '单台用料是否匹配', tone: 'warn', text: '待补全', detail: '这套配置还没有单台用料，到工程资料库维护' }
        : qtyMissing || materialError
          ? {
              label: '单台用料是否匹配',
              tone: 'warn',
              text: '待补全',
              detail: '有物料单台用量为空或字段不完整'
            }
          : { label: '单台用料是否匹配', tone: 'ok', text: `已匹配 · ${materials.length} 条` }

    const libraryFiles = libraryContext?.files ?? []
    const libraryBindings = libraryContext?.bindings ?? []
    const librarySkipped = libraryContext?.skippedFiles ?? []
    const cadLibFiles = libraryFiles.filter((file) => ['dwg', 'dxf'].includes((file.extension ?? '').toLowerCase()))
    const invLibFiles = libraryFiles.filter((file) => ['iam', 'ipt', 'idw', 'ipn'].includes((file.extension ?? '').toLowerCase()))
    const cadRow: MatchRow = !libraryContext
      ? { label: 'CAD 图纸是否存在', tone: 'warn', text: '待检查', detail: '配置关联资料尚未读取' }
      : libraryBindings.length === 0
        ? { label: 'CAD 图纸是否存在', tone: 'warn', text: '未关联', detail: '到工程资料库的「关联资料库」页签关联资料库文件夹' }
        : cadLibFiles.length === 0
          ? { label: 'CAD 图纸是否存在', tone: 'warn', text: '暂无图纸', detail: `已关联资料库，但暂无 DWG/DXF 受管文件（共 ${libraryFiles.length} 个资料）` }
          : { label: 'CAD 图纸是否存在', tone: 'ok', text: `资料库 · ${cadLibFiles.length} 个文件`, detail: '按资料库文件 ID 与当前版本引用，不访问本地路径' }

    const invRow: MatchRow = !libraryContext
      ? { label: 'Inventor 模型是否存在', tone: 'warn', text: '待检查', detail: '配置关联资料尚未读取' }
      : libraryBindings.length === 0
        ? { label: 'Inventor 模型是否存在', tone: 'warn', text: '未关联', detail: '到工程资料库的「关联资料库」页签关联资料库文件夹' }
        : invLibFiles.length === 0
          ? { label: 'Inventor 模型是否存在', tone: 'warn', text: '暂无模型', detail: `已关联资料库，但暂无 IAM/IPT 受管文件（共 ${libraryFiles.length} 个资料）` }
          : { label: 'Inventor 模型是否存在', tone: 'ok', text: `资料库 · ${invLibFiles.length} 个文件`, detail: '按资料库文件 ID 与当前版本引用，不访问本地路径' }

    const parsedCount = libraryFiles.filter((file) => file.parseStatus === 'completed').length
    const pendingCount = libraryFiles.filter((file) => file.parseStatus === 'pending' || file.parseStatus === 'processing').length
    const failedCount = libraryFiles.filter((file) => file.parseStatus === 'failed').length
    const unsupportedCount = libraryFiles.filter((file) => file.parseStatus === 'unsupported').length
    const libraryRow: MatchRow =
      !libraryContext
        ? { label: '关联资料是否可用', tone: 'warn', text: '待检查', detail: '配置关联资料尚未读取' }
        : libraryBindings.length === 0
          ? { label: '关联资料是否可用', tone: 'warn', text: '未关联', detail: '到工程资料库的「关联资料库」页签关联资料库文件夹（可选）' }
          : libraryFiles.length === 0
            ? {
                label: '关联资料是否可用',
                tone: 'warn',
                text: '暂无有效资料',
                detail: `已关联 ${libraryBindings.length} 个文件夹${librarySkipped.length > 0 ? `，${librarySkipped.length} 个受管文件缺失或异常` : ''}`
              }
            : {
                label: '关联资料是否可用',
                tone: failedCount > 0 || pendingCount > 0 || librarySkipped.length > 0 || unsupportedCount > 0 ? 'warn' : 'ok',
                text: `${libraryFiles.length} 个有效资料`,
                detail: `已解析 ${parsedCount} · 待解析 ${pendingCount} · 不支持 ${unsupportedCount} · 失败 ${failedCount}${
                  librarySkipped.length > 0 ? ` · 缺失/异常 ${librarySkipped.length}` : ''
                }`
              }

    const unconfirmed = issues.filter((issue) => issue.level === 'warn').length + librarySkipped.length
    const unconfirmedRow: MatchRow =
      unconfirmed > 0
        ? { label: '是否存在未确认资料', tone: 'warn', text: `${unconfirmed} 项待确认`, detail: '生成方案时会在异常提示区逐条列出' }
        : { label: '是否存在未确认资料', tone: 'ok', text: '无' }

    return [materialRow, cadRow, invRow, libraryRow, unconfirmedRow]
  }, [configId, configDetail, detailLoading, libraryContext])

  const saveDraft = (): void => {
    const draft: SelectorDraft = {
      customerName,
      projectName,
      contactName,
      note: orderNote,
      categoryFilter,
      modelId,
      configId,
      towerQty,
      savedAt: new Date().toISOString()
    }
    try {
      window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
      toastSuccess('选型草稿已保存到本机（下次进入自动恢复）')
    } catch {
      toastError('草稿保存失败：本机存储不可用')
    }
  }

  const clearForm = (): void => {
    setCustomerName('')
    setProjectName('')
    setContactName('')
    setOrderNote('')
    setCategoryFilter('all')
    setModelId('')
    setConfigId('')
    setTowerQty('1')
    try {
      window.localStorage.removeItem(DRAFT_KEY)
    } catch {
      // ignore
    }
  }

  const cancelForm = async (): Promise<void> => {
    const dirty = Boolean(customerName.trim() || projectName.trim() || contactName.trim() || orderNote.trim() || configId)
    if (!dirty) return
    const ok = await askConfirm({
      title: '清空当前选型？',
      description: '客户信息、产品选择、数量与本机保存的选型草稿都会被清空。'
    })
    if (ok) {
      clearForm()
      toastSuccess('已清空选型内容')
    }
  }

  const generateScheme = useCallback(async (): Promise<void> => {
    if (!customerName.trim()) {
      toastError('先在 STEP 01 填客户名称')
      return
    }
    if (!configId) {
      toastError('先在 STEP 02 选好型号与配置')
      return
    }
    if (qtyError) {
      toastError(qtyError)
      return
    }
    if (busy) return
    setBusy(true)
    try {
      const note = composeNote(projectName, contactName, orderNote)
      const res = await window.api.selector.generateScheme({
        configurationId: configId,
        towerQty: qtyNum,
        customerName: customerName.trim(),
        note
      })
      if (!res.ok) {
        toastError(res.error)
        return
      }
      const params = new URLSearchParams()
      params.set('configId', configId)
      params.set('towerQty', String(qtyNum))
      params.set('customer', customerName.trim())
      if (note) params.set('note', note)
      // 正式方案已在主进程生成并记录一次方案快照；方案页直接展示该结果，刷新不会重复记录
      navigate(`/scheme?${params.toString()}`, { state: { formalScheme: res.data } })
    } catch (caught) {
      toastError(caught instanceof Error && caught.message ? caught.message : '生成采购方案失败')
    } finally {
      setBusy(false)
    }
  }, [configId, customerName, projectName, contactName, orderNote, qtyError, busy, qtyNum, navigate])

  const specOptions = modelConfigs.map((cfg) => ({
    value: cfg.configurationCode,
    label: `${cfg.configurationCode}${cfg.status !== 'active' ? '（已停用）' : ''}`
  }))
  const configOptions = modelConfigs.map((cfg) => ({
    value: cfg.id,
    label: `${cfg.configurationName}${cfg.status !== 'active' ? '（已停用）' : ''}${
      cfg.currentRevisionCode ? ` · ${cfg.currentRevisionCode}` : ''
    }`
  }))

  const matchBadge = (row: MatchRow): JSX.Element => {
    if (row.tone === 'ok') return <StatusBadge tone="success">{row.text}</StatusBadge>
    if (row.tone === 'warn') return <StatusBadge tone="warning">{row.text}</StatusBadge>
    if (row.tone === 'err') return <StatusBadge tone="danger">{row.text}</StatusBadge>
    if (row.tone === 'loading') return <StatusBadge tone="brand">检查中</StatusBadge>
    return <StatusBadge tone={toneToBadge(row.tone).tone}>{row.text}</StatusBadge>
  }

  const matchIcon = (row: MatchRow): JSX.Element => {
    if (row.tone === 'ok') return <ShieldCheck size={15} className="text-success" aria-hidden="true" />
    if (row.tone === 'err') return <Database size={15} className="text-critical" aria-hidden="true" />
    return <FileCheck2 size={15} className="text-tertiary" aria-hidden="true" />
  }

  return (
    <PageContainer>
      <PageTitle title="智能选型" description="选择产品型号与配置，快速生成工程采购方案。" />

      <StepIndicator steps={STEPS} current={currentStep} completed={completedSteps} />

      {loading ? (
        <InfoCard>
          <div className="text-[13px] text-secondary">正在加载型号与配置…</div>
        </InfoCard>
      ) : (
        <>
          {/* STEP 01 客户信息 */}
          <InfoCard step="STEP 01" title="客户信息">
            <div className="grid gap-x-4 gap-y-3 md:grid-cols-2 xl:grid-cols-4">
              <div>
                <label className="v4-label" htmlFor="sel-customer">
                  客户名称<span className="text-critical"> *</span>
                </label>
                <input
                  id="sel-customer"
                  className="v4-input"
                  value={customerName}
                  placeholder="如 某某化工有限公司"
                  onChange={(event) => setCustomerName(event.target.value)}
                />
              </div>
              <div>
                <label className="v4-label" htmlFor="sel-project">
                  项目名称
                </label>
                <input
                  id="sel-project"
                  className="v4-input"
                  value={projectName}
                  placeholder="如 二期循环水改造"
                  onChange={(event) => setProjectName(event.target.value)}
                />
              </div>
              <div>
                <label className="v4-label" htmlFor="sel-contact">
                  日期
                </label>
                <input
                  id="sel-contact"
                  className="v4-input"
                  value={contactName}
                  placeholder="如 2026-12-24"
                  onChange={(event) => setContactName(event.target.value)}
                />
              </div>
              <div>
                <label className="v4-label" htmlFor="sel-note">
                  备注
                </label>
                <input
                  id="sel-note"
                  className="v4-input"
                  value={orderNote}
                  placeholder="交期、特殊要求等"
                  onChange={(event) => setOrderNote(event.target.value)}
                />
              </div>
            </div>
            <div className="v4-hint">项目名称与日期会并入订单备注一起保存，不单独占数据库字段。</div>
          </InfoCard>

          {/* STEP 02 产品选择 */}
          <InfoCard step="STEP 02" title="产品选择">
            <div className="grid gap-x-4 gap-y-3 md:grid-cols-2 xl:grid-cols-4">
              <SelectInput
                label="产品类别"
                value={categoryFilter}
                onChange={changeCategory}
                options={CATEGORY_OPTIONS}
              />
              <SelectInput
                label="冷却塔型号"
                value={modelId}
                onChange={changeModel}
                placeholder={visibleModels.length > 0 ? '请选择型号' : '暂无可用型号'}
                options={visibleModels.map((model) => ({ value: model.id, label: model.modelCode }))}
              />
              <SelectInput
                label="规格（配置编码）"
                value={selectedConfig?.configurationCode ?? ''}
                onChange={changeSpecCode}
                placeholder={modelId ? '请选择规格' : '先选型号'}
                disabled={!modelId}
                options={specOptions}
              />
              <SelectInput
                label="配置（配置名称）"
                value={configId}
                onChange={setConfigId}
                placeholder={modelId ? '请选择配置' : '先选型号'}
                disabled={!modelId}
                options={configOptions}
              />
            </div>

            <div className="mt-4 border-t border-line pt-3">
              <div className="v4-label mb-2">技术参数</div>
              {!configId ? (
                <div className="text-[12.5px] text-tertiary">选好型号与配置后显示这套配置的规格参数。</div>
              ) : detailLoading && !configDetail ? (
                <div className="text-[12.5px] text-tertiary">正在读取规格参数…</div>
              ) : configDetail && configDetail.specs.length === 0 ? (
                <div className="v4-notice v4-notice-warning">这个配置还没有规格参数，可到「工程资料库」补。</div>
              ) : configDetail ? (
                <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
                  {configDetail.specs.map((spec) => (
                    <div key={spec.id} className="flex items-baseline gap-2 border-b border-line pb-1.5 text-[12.5px]">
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
              ) : null}
              {configDetail ? (
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-secondary">
                  <span>型号：{configDetail.config.modelCode}</span>
                  <span>
                    配置：{configDetail.config.configurationName}（{configDetail.config.configurationCode}）
                  </span>
                  <span>类别：{CATEGORY_LABELS[configDetail.config.productCategory ?? ''] ?? configDetail.config.productCategory ?? '未填'}</span>
                  <span>当前版本：{configDetail.config.currentRevisionCode ?? '无'}</span>
                  <span>单台用料：{configDetail.materials.length} 条</span>
                </div>
              ) : null}
            </div>
          </InfoCard>

          {/* STEP 03 数量设置 */}
          <InfoCard step="STEP 03" title="数量设置">
            <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
              <div>
                <label className="v4-label" htmlFor="sel-qty">
                  塔数量（台）
                </label>
                <div className="flex items-center gap-1.5">
                  <SecondaryButton size="sm" aria-label="减少一台" onClick={() => stepQty(-1)} className="v4-btn-icon">
                    <Minus size={14} aria-hidden="true" />
                  </SecondaryButton>
                  <input
                    id="sel-qty"
                    className={`v4-input v4-input-num ${qtyError ? 'v4-input-error' : ''}`}
                    style={{ width: 88 }}
                    value={towerQty}
                    inputMode="numeric"
                    aria-invalid={Boolean(qtyError)}
                    onChange={(event) => setTowerQty(event.target.value.replace(/[^\d]/g, ''))}
                  />
                  <SecondaryButton size="sm" aria-label="增加一台" onClick={() => stepQty(1)} className="v4-btn-icon">
                    <Plus size={14} aria-hidden="true" />
                  </SecondaryButton>
                </div>
                {qtyError ? <div className="v4-error-text">{qtyError}</div> : <div className="v4-hint">正整数 1 ~ 9999</div>}
              </div>

              <div className="min-w-[260px] flex-1 rounded-[10px] border border-line bg-surface3 px-4 py-3">
                <div className="mb-1 text-[12px] font-medium text-secondary">选型摘要</div>
                {configId && !qtyError ? (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-primary">
                    <span className="font-medium">{configDetail?.config.modelCode ?? selectedConfig?.modelCode ?? '—'}</span>
                    <span>{selectedConfig?.configurationName ?? '—'}</span>
                    <span className="text-secondary">版本 {selectedConfig?.currentRevisionCode ?? '无'}</span>
                    <span className="text-secondary">单台用料 {(configDetail?.materials.length ?? selectedConfig?.materialCount ?? 0)} 条</span>
                    <span className="font-semibold text-brand">
                      {qtyNum} 台 × 单台用料 = 待生成
                    </span>
                  </div>
                ) : (
                  <div className="text-[12.5px] text-tertiary">
                    {!configId ? '先完成产品选择（型号 + 配置），这里显示选型摘要。' : '填好塔数量后显示选型摘要。'}
                  </div>
                )}
              </div>
            </div>
          </InfoCard>

          {/* STEP 04 资料匹配 */}
          <InfoCard step="STEP 04" title="资料匹配" description="生成采购方案前，先确认这套配置的用料、工程文件与配置关联资料齐不齐。">
            <div className="grid gap-2 md:grid-cols-2">
              {matchRows.map((row) => (
                <div
                  key={row.label}
                  className="flex items-start justify-between gap-3 rounded-[10px] border border-line px-4 py-3"
                >
                  <div className="flex min-w-0 items-start gap-2">
                    <span className="mt-0.5 shrink-0">{matchIcon(row)}</span>
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-primary">{row.label}</div>
                      {row.detail ? <div className="mt-0.5 text-[12px] text-secondary">{row.detail}</div> : null}
                    </div>
                  </div>
                  <div className="shrink-0">{matchBadge(row)}</div>
                </div>
              ))}
            </div>
          </InfoCard>

          {/* 底部操作条 */}
          <div className="v4-actionbar">
            <div className="text-[12px] text-secondary">
              {configId ? (
                <>
                  已选：{configDetail?.config.modelCode ?? selectedConfig?.modelCode} · {selectedConfig?.configurationName ?? ''}
                  {!qtyError ? ` · ${qtyNum} 台` : ''}
                </>
              ) : (
                '选好型号与配置后，点「生成采购方案」进入采购方案页'
              )}
            </div>
            <div className="flex items-center gap-2">
              <SecondaryButton onClick={() => void cancelForm()}>取消</SecondaryButton>
              <SecondaryButton onClick={saveDraft}>保存草稿</SecondaryButton>
              <PrimaryButton
                disabled={!customerName.trim() || !configId || Boolean(qtyError)}
                loading={busy}
                onClick={() => void generateScheme()}
              >
                生成采购方案
              </PrimaryButton>
            </div>
          </div>
        </>
      )}
    </PageContainer>
  )
}