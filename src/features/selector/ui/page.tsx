import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Database, FileCheck2, Minus, Plus, ShieldCheck } from 'lucide-react'
import type { EngineeringModel, ModelDetail, ModelLibraryFile } from '@shared/types'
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
import { cadConflictNames } from '@renderer/utils/uiGuards'
import { toastError, toastSuccess } from '@renderer/store/toastStore'

/**
 * 智能选型（V4.0 极简商务风）：
 * STEP 01 客户信息 → STEP 02 产品选择（只选产品类别 + 冷却塔型号）→ STEP 03 数量设置 → STEP 04 资料匹配 → 生成采购方案
 * 选了型号后自动读取该型号的单台用料（采购清单），并按型号名到资料库匹配 CAD 图纸；不再有「配置」层。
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

const CAD_EXTENSIONS = ['dwg', 'dxf']
const INVENTOR_EXTENSIONS = ['iam', 'ipt', 'idw', 'ipn']

function hasExtension(file: ModelLibraryFile, extensions: string[]): boolean {
  return extensions.includes((file.extension ?? '').toLowerCase())
}

export default function SelectorPage(): JSX.Element {
  const navigate = useNavigate()
  const draftRef = useRef<SelectorDraft | null>(readDraft())
  const restoredRef = useRef(false)

  const [models, setModels] = useState<EngineeringModel[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const [customerName, setCustomerName] = useState(() => draftRef.current?.customerName ?? '')
  const [projectName, setProjectName] = useState(() => draftRef.current?.projectName ?? '')
  const [contactName, setContactName] = useState(() => draftRef.current?.contactName ?? '')
  const [orderNote, setOrderNote] = useState(() => draftRef.current?.note ?? '')
  const [categoryFilter, setCategoryFilter] = useState(() => draftRef.current?.categoryFilter ?? 'all')
  const [modelId, setModelId] = useState('')
  const [modelDetail, setModelDetail] = useState<ModelDetail | null>(null)
  const [modelFiles, setModelFiles] = useState<ModelLibraryFile[]>([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [towerQty, setTowerQty] = useState(() => draftRef.current?.towerQty || '1')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const modelRes = await window.api.engineering.models()
      if (cancelled) return
      if (!modelRes.ok) {
        // 加载失败不伪装成「暂无型号」：显式报错并给重试
        setLoadError(modelRes.error)
        toastError(modelRes.error)
      } else {
        setLoadError(null)
      }
      const nextModels = modelRes.ok ? modelRes.data : []
      setModels(nextModels)
      setLoading(false)

      // 恢复上次草稿里的型号（只在列表里确实存在时才恢复）
      const draft = draftRef.current
      if (draft && !restoredRef.current) {
        restoredRef.current = true
        const hasModel = nextModels.some((item) => item.id === draft.modelId)
        if (hasModel) setModelId(draft.modelId)
        if (draft.customerName || draft.projectName || draft.contactName || draft.note || hasModel) {
          toastSuccess('已恢复上次保存的选型草稿')
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  // 选了型号后：自动读取该型号的单台用料（采购清单）并按型号名匹配资料库 CAD
  useEffect(() => {
    setModelDetail(null)
    setModelFiles([])
    if (!modelId) return
    const model = models.find((item) => item.id === modelId)
    if (!model) return
    let cancelled = false
    setDetailLoading(true)
    void (async () => {
      const [detailRes, filesRes] = await Promise.all([
        window.api.engineering.modelDetail(modelId),
        window.api.library.modelFiles(model.modelCode)
      ])
      if (cancelled) return
      setDetailLoading(false)
      if (!detailRes.ok) {
        toastError(detailRes.error)
        setModelDetail(null)
      } else {
        setModelDetail(detailRes.data)
      }
      if (filesRes.ok) {
        setModelFiles(filesRes.data)
      } else {
        setModelFiles([])
        toastError(filesRes.error)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [modelId, models])

  const visibleModels = useMemo(() => {
    if (categoryFilter === 'all') return models.filter((model) => model.materialCount > 0)
    return models.filter((model) => model.productCategory === categoryFilter && model.materialCount > 0)
  }, [models, categoryFilter])

  const selectedModel = useMemo(() => models.find((model) => model.id === modelId) ?? null, [models, modelId])

  const changeCategory = (value: string): void => {
    setCategoryFilter(value)
    setModelId('')
  }

  const changeModel = (value: string): void => {
    setModelId(value)
  }

  const qtyNum = Number(towerQty.trim())
  const qtyError = towerQty.trim() === '' ? '先填设备数量' : validateTowerQty(qtyNum)
  const stepQty = (delta: number): void => {
    const base = Number.isFinite(qtyNum) && qtyNum >= 1 ? qtyNum : 1
    const next = Math.min(9999, Math.max(1, base + delta))
    setTowerQty(String(next))
  }

  const currentStep = !customerName.trim() ? 'customer' : !modelId ? 'product' : qtyError ? 'qty' : 'match'
  const completedSteps = STEPS.map((s) => s.key).slice(0, STEPS.findIndex((s) => s.key === currentStep))

  // ---------- STEP 04 资料匹配 ----------
  const matchRows: MatchRow[] = useMemo(() => {
    const pendingRows: MatchRow[] = [
      { label: '单台用料是否匹配', tone: 'pending', text: '待确认' },
      { label: 'CAD 图纸是否存在', tone: 'pending', text: '待确认' },
      { label: 'Inventor 模型是否存在', tone: 'pending', text: '待确认' },
      { label: '是否存在未确认资料', tone: 'pending', text: '待确认' }
    ]
    if (!modelId) return pendingRows
    if (detailLoading && !modelDetail) {
      return pendingRows.map((row) => ({ ...row, tone: 'loading' as MatchTone, text: '检查中' }))
    }
    const issues = modelDetail?.issues ?? []
    const materials = modelDetail?.materials ?? []
    const qtyMissing = issues.some((issue) => issue.code === 'QTY_MISSING')
    const materialRow: MatchRow =
      materials.length === 0
        ? { label: '单台用料是否匹配', tone: 'warn', text: '待补全', detail: '这个型号还没有单台用料' }
        : qtyMissing
          ? { label: '单台用料是否匹配', tone: 'warn', text: '待补全', detail: '有物料单台用量为空或字段不完整' }
          : { label: '单台用料是否匹配', tone: 'ok', text: `已匹配 · ${materials.length} 条` }

    const cadFiles = modelFiles.filter((file) => hasExtension(file, CAD_EXTENSIONS))
    const cadConflicts = cadConflictNames(cadFiles.map((file) => file.name))
    const cadRow: MatchRow =
      cadConflicts.length > 0
        ? {
            label: 'CAD 图纸是否存在',
            tone: 'err',
            text: '同名多版本冲突',
            detail: `同名图纸有多份（${cadConflicts.join('、')}），生成方案会报错误级异常，请先到资料库清理或确认版本`
          }
        : cadFiles.length === 0
        ? {
            label: 'CAD 图纸是否存在',
            tone: 'warn',
            text: '未找到',
            detail: '资料库里没有文件名以该型号开头的 DWG/DXF 图纸'
          }
        : {
            label: 'CAD 图纸是否存在',
            tone: 'ok',
            text: `资料库 · ${cadFiles.length} 个文件`,
            detail: cadFiles
              .slice(0, 3)
              .map((file) => file.name)
              .join('、')
          }

    const invFiles = modelFiles.filter((file) => hasExtension(file, INVENTOR_EXTENSIONS))
    const invRow: MatchRow =
      invFiles.length === 0
        ? { label: 'Inventor 模型是否存在', tone: 'warn', text: '未找到', detail: '资料库里没有文件名以该型号开头的 IAM/IPT 模型' }
        : { label: 'Inventor 模型是否存在', tone: 'ok', text: `资料库 · ${invFiles.length} 个文件` }

    const errorCount = issues.filter((issue) => issue.level === 'error').length
    const unconfirmed = issues.filter((issue) => issue.level === 'warn').length
    const unconfirmedRow: MatchRow =
      errorCount > 0
        ? { label: '是否存在未确认资料', tone: 'err', text: `${errorCount} 项错误`, detail: '有错误级异常，处理前不能确认订单；生成方案时逐条列出' }
        : unconfirmed > 0
        ? { label: '是否存在未确认资料', tone: 'warn', text: `${unconfirmed} 项待确认`, detail: '生成方案时会在异常提示区逐条列出' }
        : { label: '是否存在未确认资料', tone: 'ok', text: '无' }

    return [materialRow, cadRow, invRow, unconfirmedRow]
  }, [modelId, modelDetail, detailLoading, modelFiles])

  const saveDraft = (): void => {
    const draft: SelectorDraft = {
      customerName,
      projectName,
      contactName,
      note: orderNote,
      categoryFilter,
      modelId,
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
    setTowerQty('1')
    try {
      window.localStorage.removeItem(DRAFT_KEY)
    } catch {
      // ignore
    }
  }

  const cancelForm = async (): Promise<void> => {
    const dirty = Boolean(customerName.trim() || projectName.trim() || contactName.trim() || orderNote.trim() || modelId)
    if (!dirty) return
    const ok = await askConfirm({
      level: 'caution',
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
    if (!modelId) {
      toastError('先在 STEP 02 选好冷却塔型号')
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
        modelId,
        towerQty: qtyNum,
        customerName: customerName.trim(),
        note
      })
      if (!res.ok) {
        toastError(res.error)
        return
      }
      const params = new URLSearchParams()
      params.set('modelId', modelId)
      params.set('towerQty', String(qtyNum))
      params.set('customer', customerName.trim())
      if (note) params.set('note', note)
      navigate(`/scheme?${params.toString()}`, { state: { formalScheme: res.data } })
    } catch (caught) {
      toastError(caught instanceof Error && caught.message ? caught.message : '生成采购方案失败')
    } finally {
      setBusy(false)
    }
  }, [modelId, customerName, projectName, contactName, orderNote, qtyError, busy, qtyNum, navigate])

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

  const cadFiles = modelFiles.filter((file) => hasExtension(file, CAD_EXTENSIONS))

  return (
    <PageContainer>
      <PageTitle title="智能选型" description="选择产品类别与型号，自动读取采购清单和 CAD 图纸，快速生成工程采购方案。" />
      {loadError ? (
        <div className="v4-notice v4-notice-error" role="alert">
          型号列表加载失败：{loadError}。当前不显示旧数据，请重新加载。
          <button type="button" className="v4-link ml-2" onClick={() => { setLoading(true); setReloadKey((k) => k + 1) }}>
            重新加载
          </button>
        </div>
      ) : null}

      <StepIndicator steps={STEPS} current={currentStep} completed={completedSteps} />

      {loading ? (
        <InfoCard>
          <div className="text-[13px] text-secondary">正在加载型号…</div>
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

          {/* STEP 02 产品选择：只要产品类别 + 冷却塔型号 */}
          <InfoCard step="STEP 02" title="产品选择">
            <div className="grid gap-x-4 gap-y-3 md:grid-cols-2">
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
            </div>
            {selectedModel ? (
              <div className="v4-hint mt-3">
                已选 {selectedModel.modelCode}
                {selectedModel.productCategory ? `（${CATEGORY_LABELS[selectedModel.productCategory] ?? selectedModel.productCategory}）` : ''}
                ：自动读取单台用料 {modelDetail?.materials.length ?? selectedModel.materialCount} 条
                {detailLoading ? '（正在读取…）' : ''}
                ，资料库 CAD {cadFiles.length} 个文件。
              </div>
            ) : (
              <div className="v4-hint mt-3">选好型号后，自动去资料库读取这个型号的采购清单（单台用料）和 CAD 图纸。</div>
            )}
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
                {modelId && selectedModel && !qtyError ? (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-primary">
                    <span className="font-medium">{selectedModel.modelCode}</span>
                    <span className="text-secondary">单台用料 {modelDetail?.materials.length ?? selectedModel.materialCount} 条</span>
                    <span className="font-semibold text-brand">
                      {qtyNum} 台 × 单台用料 = 待生成
                    </span>
                  </div>
                ) : (
                  <div className="text-[12.5px] text-tertiary">
                    {!modelId ? '先选好产品类别与冷却塔型号，这里显示选型摘要。' : '填好塔数量后显示选型摘要。'}
                  </div>
                )}
              </div>
            </div>
          </InfoCard>

          {/* STEP 04 资料匹配 */}
          <InfoCard step="STEP 04" title="资料匹配" description="生成采购方案前，先确认这个型号的采购清单与资料库 CAD 图纸齐不齐。">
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
              {modelId && selectedModel ? (
                <>
                  已选：{selectedModel.modelCode}
                  {!qtyError ? ` · ${qtyNum} 台` : ''}
                </>
              ) : (
                '选好产品类别与冷却塔型号后，点「生成采购方案」进入采购方案页'
              )}
            </div>
            <div className="flex items-center gap-2">
              <SecondaryButton onClick={() => void cancelForm()}>取消</SecondaryButton>
              <SecondaryButton onClick={saveDraft}>保存草稿</SecondaryButton>
              <PrimaryButton
                disabled={!customerName.trim() || !modelId || Boolean(qtyError)}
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