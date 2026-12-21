import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { DashboardOverview, WorkcenterOverview } from '@shared/types'
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Boxes,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Database,
  Factory,
  FolderKanban,
  HardDrive,
  Layers3,
  Library,
  ReceiptText,
  RefreshCw,
  Scissors,
  ShieldCheck,
  Wrench
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { AnimatedNumber, Button, Card, Icon, MetricCard, PageTemplate, Skeleton } from '@renderer/components/ui'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatBytes, formatDateTime } from '@renderer/utils/format'
import ReferenceCommandCenter from './ReferenceCommandCenter'
import DashboardWorkCenter from '@features/workcenter/ui/DashboardWorkCenter'
import InsightsPanel from './InsightsPanel'
import FavoritesStrip from './FavoritesStrip'

const PRESET_STORAGE_KEY = 'kelde:dashboard-preset'
const HIDDEN_STORAGE_KEY = 'kelde:dashboard-hidden'

const PRESET_OPTIONS: { key: string; label: string; blocks: string[] }[] = [
  { key: 'owner', label: '负责人', blocks: ['workcenter', 'kpis', 'insights', 'recent'] },
  { key: 'project', label: '项目', blocks: ['kpis', 'insights', 'distribution', 'recent'] },
  { key: 'tech', label: '技术', blocks: ['kpis', 'insights', 'distribution', 'recent'] },
  { key: 'purchase', label: '采购', blocks: ['kpis', 'insights', 'recent', 'bottom'] },
  { key: 'warehouse', label: '仓库', blocks: ['kpis', 'insights', 'distribution', 'bottom'] },
  { key: 'production', label: '生产', blocks: ['workcenter', 'kpis', 'insights', 'distribution'] },
  { key: 'quality', label: '质量', blocks: ['workcenter', 'kpis', 'insights', 'recent'] },
  { key: 'aftersales', label: '售后', blocks: ['workcenter', 'kpis', 'recent'] }
]

const DASHBOARD_BLOCKS: { key: string; label: string }[] = [
  { key: 'workcenter', label: '今日行动' },
  { key: 'kpis', label: '核心指标' },
  { key: 'insights', label: '项目态势与业务摘要' },
  { key: 'distribution', label: '产品系列与数据安全' },
  { key: 'recent', label: '最近活动' },
  { key: 'bottom', label: '快捷工作区' }
]

function readStoredPreset(): string {
  try {
    const value = window.localStorage.getItem(PRESET_STORAGE_KEY)
    return PRESET_OPTIONS.some((item) => item.key === value) ? (value as string) : 'all'
  } catch {
    return 'all'
  }
}

function readStoredHidden(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(HIDDEN_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, boolean>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

const QUICK_ACTIONS = [
  { to: '/projects', label: '项目台账', desc: '查看/新建项目与图纸', icon: 'project' },
  { to: '/bom', label: '采购清单', desc: '合同识别与采购导出', icon: 'bom' },
  { to: '/products', label: '产品技术数据库', desc: '产品档案与 Excel 导入', icon: 'product' },
  { to: '/library?tab=docs', label: '技术资料管理', desc: '归档图纸/手册/标准', icon: 'library' },
  { to: '/cut-batches', label: '生产执行', desc: '板件、切割批次与组装核对', icon: 'production' },
  { to: '/quality', label: '质量管理', desc: '检验计划、整改与复验', icon: 'quality' },
  { to: '/aftersales', label: '售后服务', desc: '设备档案与服务工单', icon: 'aftersales' }
] as const

const QUICK_ICONS: Record<(typeof QUICK_ACTIONS)[number]['icon'], LucideIcon> = {
  project: FolderKanban,
  bom: ReceiptText,
  product: Boxes,
  library: Library,
  production: Scissors,
  quality: ShieldCheck,
  aftersales: Wrench
}

interface ActivityEntry {
  id: string
  time: string
  kind: '项目' | '产品' | '采购' | '资料' | '资料索引' | '备份'
  title: string
  subtitle: string
  to: string
  tone: string
}

function buildActivities(data: DashboardOverview): ActivityEntry[] {
  const entries: ActivityEntry[] = []
  data.projects.recent.forEach((project) =>
    entries.push({
      id: `project-${project.id}`,
      time: project.updatedAt,
      kind: '项目',
      title: `${project.code} · ${project.name}`,
      subtitle: `${project.status} · ${project.customer || '未填写客户'}`,
      to: `/projects/${project.id}`,
      tone: 'text-brand'
    })
  )
  data.products.recent.forEach((product) =>
    entries.push({
      id: `product-${product.productCode}`,
      time: product.updatedAt,
      kind: '产品',
      title: product.productName ?? product.modelLabel,
      subtitle: `${product.productCode} · ${product.series ?? '未分类'} · ${product.nominalTonnage}T`,
      to: `/products?code=${encodeURIComponent(product.productCode)}`,
      tone: 'text-info'
    })
  )
  data.purchase.recent.forEach((order) =>
    entries.push({
      id: `purchase-${order.id}`,
      time: order.updatedAt,
      kind: '采购',
      title: `${order.code} · ${order.model}`,
      subtitle: `${order.status}${order.customer ? ` · ${order.customer}` : ''}`,
      to: '/bom',
      tone: 'text-warning'
    })
  )
  data.documents.recent.forEach((doc) =>
    entries.push({
      id: `doc-${doc.id}`,
      time: doc.updatedAt,
      kind: '资料',
      title: doc.title,
      subtitle: `${doc.category} · ${doc.version ? `版本 ${doc.version}` : '版本未填'}${doc.fileExists ? '' : ' · 原文件缺失'}`,
      to: `/library?tab=docs&doc=${doc.id}`,
      tone: doc.fileExists ? 'text-violet' : 'text-critical'
    })
  )
  if (data.library.lastScanAt) {
    entries.push({
      id: 'library-scan',
      time: data.library.lastScanAt,
      kind: '资料索引',
      title: '资料索引目录扫描',
      subtitle: `共 ${data.library.totalFiles} 条资料 · 已提取摘要 ${data.library.extracted} 条`,
      to: '/library?tab=index',
      tone: 'text-success'
    })
  }
  if (data.backups.latestAt) {
    entries.push({
      id: 'backup-latest',
      time: data.backups.latestAt,
      kind: '备份',
      title: '本地备份完成',
      subtitle: `${data.backups.count} 份备份 · 最近 ${formatBytes(data.backups.latestSizeBytes)}`,
      to: '/settings',
      tone: 'text-success'
    })
  }
  return entries.sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime()).slice(0, 8)
}

function QuickIcon({ name }: { name: (typeof QUICK_ACTIONS)[number]['icon'] }): JSX.Element {
  return <Icon icon={QUICK_ICONS[name]} size={15} />
}

export default function DashboardPage(): JSX.Element {
  const navigate = useNavigate()
  const [data, setData] = useState<DashboardOverview | null>(null)
  const [workOverview, setWorkOverview] = useState<WorkcenterOverview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [backingUp, setBackingUp] = useState(false)
  const [workTick, setWorkTick] = useState(0)
  const [preset, setPreset] = useState<string>(() => readStoredPreset())
  const [hiddenBlocks, setHiddenBlocks] = useState<Record<string, boolean>>(() => readStoredHidden())

  // 预设和隐藏块以数据库为准；老版本留在 localStorage 的偏好第一次打开时迁过去
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const response = await window.api.business.prefs.dashboard()
        if (cancelled) return
        if (!response.ok) {
          setPreset(readStoredPreset())
          setHiddenBlocks(readStoredHidden())
          return
        }
        const saved = response.data
        const localPreset = readStoredPreset()
        const localHidden = readStoredHidden()
        const localHasPrefs = localPreset !== 'all' || Object.keys(localHidden).length > 0
        if (saved.preset === 'all' && Object.keys(saved.hidden).length === 0 && localHasPrefs) {
          setPreset(localPreset)
          setHiddenBlocks(localHidden)
          void window.api.business.prefs.saveDashboard({ preset: localPreset, hidden: localHidden })
          return
        }
        setPreset(saved.preset)
        setHiddenBlocks(saved.hidden)
      } catch {
        if (!cancelled) {
          setPreset(readStoredPreset())
          setHiddenBlocks(readStoredHidden())
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const savePrefs = (nextPreset: string, nextHidden: Record<string, boolean>): void => {
    void window.api.business.prefs.saveDashboard({ preset: nextPreset, hidden: nextHidden })
  }

  const choosePreset = (key: string): void => {
    setPreset(key)
    const option = PRESET_OPTIONS.find((item) => item.key === key)
    const next: Record<string, boolean> = {}
    if (option) {
      for (const block of DASHBOARD_BLOCKS) next[block.key] = !option.blocks.includes(block.key)
    }
    setHiddenBlocks(next)
    savePrefs(key, next)
  }

  const toggleBlock = (key: string): void => {
    const next = { ...hiddenBlocks, [key]: !hiddenBlocks[key] }
    setPreset('custom')
    setHiddenBlocks(next)
    savePrefs('custom', next)
  }

  const load = useCallback(async (silent = false): Promise<void> => {
    if (silent) setRefreshing(true)
    else setLoading(true)
    try {
      const response = await window.api.dashboard.overview()
      if (response.ok) {
        setData(response.data)
        setError(null)
      } else {
        // 刷新失败保留上次有效数据，不清空已展示的指标
        setError(response.error)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取首页数据失败')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const refreshAll = (): void => {
    void load(true)
    setWorkTick((value) => value + 1)
  }

  const runBackup = async (): Promise<void> => {
    setBackingUp(true)
    try {
      const response = await window.api.app.backupNow()
      if (response.ok) {
        toastSuccess(`备份完成：${response.data.file}（${formatBytes(response.data.sizeBytes)}）`)
        await load(true)
      } else {
        toastError(`备份失败：${response.error}`)
      }
    } finally {
      setBackingUp(false)
    }
  }

  const activities = useMemo(() => (data ? buildActivities(data) : []), [data])

  if (loading && !data) {
    return (
      <div className="page-stack">
        <div className="flex items-center justify-between">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-8 w-56" />
        </div>
        <Skeleton className="h-[126px] w-full" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {[0, 1, 2, 3, 4].map((item) => (
            <Skeleton key={item} className="h-[104px]" />
          ))}
        </div>
        <Skeleton className="h-[240px] w-full" />
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Skeleton className="h-[220px]" />
          <Skeleton className="h-[220px]" />
        </div>
      </div>
    )
  }

  if (error && !data) {
    return (
      <PageTemplate
        variant="dashboard"
        eyebrow="OPERATIONS COMMAND"
        title="首页工作台"
        description="项目、供应链、生产、质量与服务的统一总览"
      >
        <Card className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
          <div className="chip chip-danger">读取失败</div>
          <div className="text-[15px] font-medium text-primary">首页数据读取失败</div>
          <div className="max-w-[460px] text-[12px] leading-5 text-secondary">{error}</div>
          <div className="text-[12px] text-tertiary">可重试一次；若仍失败，请到「设置」检查数据库是否可访问，或在「设置」查看运行日志。</div>
          <Button variant="primary" loading={loading} icon={<RefreshCw size={14} aria-hidden="true" />} onClick={() => void load()}>
            重新加载
          </Button>
        </Card>
      </PageTemplate>
    )
  }

  if (!data) return <div />

  const isEmpty = data.projects.total === 0 && data.products.total === 0 && data.documents.total === 0 && data.purchase.total === 0
  const maxSeries = Math.max(1, ...data.products.series.map((item) => item.total))
  const latestBackupAt = data.backups.latestAt
  const presetLabel = preset === 'all' ? '全部显示' : preset === 'custom' ? '自定义' : PRESET_OPTIONS.find((item) => item.key === preset)?.label ?? preset
  const hiddenCount = DASHBOARD_BLOCKS.filter((block) => hiddenBlocks[block.key]).length
  const todoCount = workOverview ? workOverview.summary.todayCount : 0
  const overdueCount = workOverview ? workOverview.summary.overdueCount : 0
  const stageCount = (status: string): number => data.projects.byStatus.find((bucket) => bucket.status === status)?.count ?? 0
  const designCount = stageCount('设计中')
  const cuttingCount = stageCount('切割中')
  const assemblyCount = stageCount('组装中')
  const pausedCount = stageCount('已暂停')
  const inProduction = designCount + cuttingCount + assemblyCount

  const onboardingSteps = [
    { title: '维护产品型号档案', desc: '手工新增典型冷却塔型号，或导入典型产品参数 Excel', to: '/products', icon: Boxes },
    { title: '新建第一个项目', desc: '登记客户、塔型与交期，开始项目全流程跟踪', to: '/projects', icon: FolderKanban },
    { title: '归档技术资料', desc: '登记图纸、手册与标准，资料索引只记录路径不搬动原文件', to: '/library?tab=docs', icon: Library },
    { title: '确认备份与资料目录', desc: '在设置中检查本机数据目录、备份目录和自动备份状态', to: '/settings', icon: HardDrive }
  ]

  return (
    <PageTemplate
      variant="dashboard"
      header={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <div className="text-[11px] font-semibold tracking-[0.14em] text-tertiary">KELDE / OPERATIONS COMMAND</div>
            <span className="chip chip-cyan">V3.0</span>
            <span className="hidden items-center gap-1.5 text-[11px] text-tertiary xl:inline-flex">
              <span className="h-1.5 w-1.5 animate-pulse-status rounded-full bg-success" aria-hidden="true" />
              数据已加载 · 只读聚合 · 统计时间 <span className="num text-secondary">{formatDateTime(data.generatedAt)}</span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <details className="relative">
              <summary className="btn h-8 cursor-pointer list-none px-2.5 text-[12px] [&::-webkit-details-marker]:hidden">
                自定义工作台
              </summary>
              <div className="absolute right-0 z-dropdown mt-2 w-[310px] rounded-card border border-line bg-app-elevated p-3 shadow-pop">
                <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-tertiary">按角色预设</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {PRESET_OPTIONS.map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      className={preset === option.key ? 'btn-primary h-7 px-2.5 text-[12px]' : 'btn h-7 px-2.5 text-[12px]'}
                      onClick={() => choosePreset(option.key)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <div className="mt-3 border-t border-line/70 pt-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-tertiary">显示区块</div>
                  <div className="mt-1.5 space-y-1.5">
                    {DASHBOARD_BLOCKS.map((block) => (
                      <label key={block.key} className="flex cursor-pointer items-center gap-2 text-[12px] text-secondary">
                        <input type="checkbox" checked={!hiddenBlocks[block.key]} onChange={() => toggleBlock(block.key)} />
                        {block.label}
                      </label>
                    ))}
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-tertiary">
                  <span>当前：{presetLabel}</span>
                  {hiddenCount > 0 ? <span>已隐藏 {hiddenCount} 个区块</span> : null}
                </div>
                <button type="button" className="btn mt-2 h-7 w-full px-2 text-[11.5px]" onClick={() => choosePreset('all')}>
                  恢复全部显示
                </button>
              </div>
            </details>
            <Button
              variant="secondary"
              loading={refreshing}
              icon={<RefreshCw size={14} aria-hidden="true" />}
              onClick={refreshAll}
            >
              {refreshing ? '刷新中…' : '刷新数据'}
            </Button>
            <Button
              variant="primary"
              loading={backingUp}
              icon={<HardDrive size={14} aria-hidden="true" />}
              onClick={() => void runBackup()}
            >
              {backingUp ? '备份中…' : '立即备份'}
            </Button>
          </div>
        </div>
      }
    >
      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-warning/45 bg-warning/10 px-4 py-2.5 text-[12px] text-warning" role="alert">
          <span>
            刷新失败，当前保留上次成功读取的数据（统计时间 <span className="num">{formatDateTime(data.generatedAt)}</span>）：{error}
          </span>
          <Button variant="secondary" size="sm" icon={<RefreshCw size={13} aria-hidden="true" />} onClick={refreshAll}>
            重试
          </Button>
        </div>
      ) : null}

      <section className="v3-hero" aria-label="KELDE 生产运营指挥中心">
        <div className="v3-hero-copy p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="v3-brand-mark">K</span>
                <span className="v3-brand">KELDE 科尔德</span>
                <span className="v3-divider" aria-hidden="true" />
                <span className="v3-eyebrow">PRECISION INDUSTRIAL COMMAND</span>
              </div>
              <h1 className="v3-hero-title">生产运营指挥中心</h1>
              <p className="v3-hero-sub">
                项目 · 技术 · 供应链 · 生产 · 质量 — 只读聚合真实数据，用于今日指挥、交接与异常关注。
              </p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <span className="v3-chip v3-chip-brand">V3.0</span>
                <span className="v3-chip">REAL DATA</span>
                <span className="v3-chip v3-chip-muted">统计时间 {formatDateTime(data.generatedAt)}</span>
              </div>
            </div>
            <div className="v3-hero-status">
              <span className="v3-live-dot" aria-hidden="true" />
              <div className="text-[11px] leading-4 text-secondary">
                <div className="font-medium text-primary">数据已加载</div>
                <div>只读聚合 · 本地 SQLite</div>
              </div>
            </div>
          </div>

          <div className="v3-hero-metrics">
            <div className="v3-hero-metric">
              <span className="v3-metric-label">项目总数</span>
              <span className="v3-metric-value">
                {data.projects.total}
                <em>项</em>
              </span>
              <span className="v3-metric-note">
                进行中 {data.projects.activeCount} · 已交付 {data.projects.deliveredCount}
              </span>
            </div>
            <div className="v3-hero-metric">
              <span className="v3-metric-label">在制生产</span>
              <span className="v3-metric-value">
                {inProduction}
                <em>项</em>
              </span>
              <span className="v3-metric-note">
                设计 {designCount} · 切割 {cuttingCount} · 组装 {assemblyCount}
              </span>
            </div>
            <div className="v3-hero-metric">
              <span className="v3-metric-label">今日待办</span>
              <span className="v3-metric-value">
                {todoCount}
                <em>项</em>
              </span>
              <span className="v3-metric-note">
                逾期 {overdueCount} · 未来 7 天 {workOverview?.summary.upcomingCount ?? '—'}
              </span>
            </div>
            <div className="v3-hero-metric">
              <span className="v3-metric-label">逾期任务</span>
              <span className="v3-metric-value">
                {overdueCount}
                <em>项</em>
              </span>
              <span className="v3-metric-note">
                {overdueCount > 0 ? '优先处理，避免影响节点' : '当前无逾期 · 队列正常'}
              </span>
            </div>
          </div>
        </div>
      </section>

      <ReferenceCommandCenter data={data} />


      {isEmpty ? (
        <Card className="overflow-hidden p-0">
          <div className="panel-header">
            <div>
              <div className="text-[13.5px] font-semibold text-primary">开始建立业务数据</div>
              <div className="mt-0.5 text-[11.5px] text-secondary">当前数据库还没有业务记录，按下面顺序即可完成首次初始化。</div>
            </div>
            <span className="chip chip-muted">空库引导</span>
          </div>
          <div className="grid gap-2.5 p-3.5 sm:grid-cols-2 xl:grid-cols-4">
            {onboardingSteps.map((step, index) => (
              <button
                key={step.to}
                type="button"
                onClick={() => navigate(step.to)}
                className="group flex items-start gap-2.5 rounded-card border border-line bg-app-elevated/60 p-3 text-left transition-all hover:-translate-y-px hover:border-brand/50 hover:bg-surface2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-ctl border border-brand/30 bg-brand/10 text-[11px] font-semibold text-brand">
                  {index + 1}
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 text-[12px] font-medium text-primary group-hover:text-brand">
                    <Icon icon={step.icon} size={13} />
                    {step.title}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-4 text-secondary">{step.desc}</span>
                </span>
              </button>
            ))}
          </div>
        </Card>
      ) : null}

      <details className="refc-classic">
        <summary>展开完整运营工作台 · 今日待办 / 供应链 / 生产执行 / 产品系列 / 最近活动 / 快捷入口</summary>
        <div className="refc-classic-body">
      {/* 核心 KPI：全部来自真实聚合 */}
      <div className={`grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5 ${hiddenBlocks.kpis ? 'hidden' : ''}`}>
        <MetricCard
          compact
          label="项目总数"
          value={data.projects.total}
          unit="个"
          tone="cyan"
          icon={FolderKanban}
          hint={`进行中 ${data.projects.activeCount} · 已交付 ${data.projects.deliveredCount}`}
        />
        <MetricCard
          compact
          label="今日待办"
          value={todoCount}
          unit="条"
          tone={overdueCount > 0 ? 'danger' : 'warn'}
          icon={ClipboardList}
          loading={!workOverview}
          hint={workOverview ? `逾期 ${overdueCount} · 未来 7 天 ${workOverview.summary.upcomingCount} · 等待 ${workOverview.summary.waitingCount}` : '读取今日任务…'}
        />
        <MetricCard
          compact
          label="产品型号"
          value={data.products.total}
          unit="个"
          tone="blue"
          icon={Boxes}
          hint={`在用 ${data.products.active} · 停用 ${data.products.disabled}`}
        />
        <MetricCard
          compact
          label="技术档案"
          value={data.documents.total}
          unit="份"
          tone={data.documents.missing > 0 ? 'danger' : 'ok'}
          icon={Library}
          hint={
            data.documents.missing > 0
              ? `有效 ${data.documents.valid} · 原文件缺失 ${data.documents.missing}`
              : `有效 ${data.documents.valid} · 作废 ${data.documents.void} · 原文件齐全`
          }
        />
        <MetricCard
          compact
          label="本地备份"
          value={data.backups.count}
          unit="份"
          tone={latestBackupAt ? 'ok' : 'warn'}
          icon={HardDrive}
          hint={latestBackupAt ? `最近 ${formatDateTime(latestBackupAt)} · ${formatBytes(data.backups.latestSizeBytes)}` : '尚未生成备份'}
        />
      </div>

      <FavoritesStrip />

      {/* 今日行动摘要：任务、逾期、收件箱取工作台真实数据 */}
      <div className={hiddenBlocks.workcenter ? 'hidden' : ''}>
        <DashboardWorkCenter refreshTick={workTick} onOverview={setWorkOverview} />
      </div>

      {/* 项目态势 + 供应链与库存 + 生产执行摘要 */}
      <div className={`space-y-4 ${hiddenBlocks.insights ? 'hidden' : ''}`}>
        <InsightsPanel insights={data.insights} projects={data.projects} />

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.4fr_1fr]">
          <div className="tech-panel">
            <div className="panel-header">
              <div>
                <div className="section-label">SUPPLY &amp; INVENTORY</div>
                <div className="mt-0.5 text-[14px] font-semibold text-primary">供应链与库存</div>
              </div>
              <button type="button" className="btn-ghost h-7 px-2 text-[11.5px]" onClick={() => navigate('/bom')}>
                采购清单 →
              </button>
            </div>
            <div className="panel-body space-y-3">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {[
                  { label: '采购订单', value: data.purchase.total, unit: '单', hint: '采购清单记录', to: '/bom', tone: 'text-warning', icon: ReceiptText },
                  { label: '库存材料', value: data.materials.total, unit: '条', hint: '库存材料档案', to: '/inventory', tone: 'text-brand', icon: Layers3 },
                  { label: '资料索引', value: data.library.totalFiles, unit: '条', hint: `已抽摘要 ${data.library.extracted}`, to: '/library?tab=index', tone: 'text-info', icon: Database },
                  {
                    label: '原文件缺失',
                    value: data.documents.missing,
                    unit: '份',
                    hint: `有效档案 ${data.documents.valid} 份`,
                    to: '/library?tab=docs',
                    tone: data.documents.missing > 0 ? 'text-critical' : 'text-success',
                    icon: data.documents.missing > 0 ? AlertTriangle : CheckCircle2
                  }
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => navigate(item.to)}
                    className="group rounded-ctl border border-line bg-app-elevated/60 p-2.5 text-left transition-all hover:-translate-y-px hover:border-brand/50 hover:bg-surface2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50"
                  >
                    <span className="flex items-center justify-between gap-1 text-[11px] text-tertiary">
                      {item.label}
                      <Icon icon={item.icon} size={13} className="transition-colors group-hover:text-brand" />
                    </span>
                    <span className="mt-1 flex items-baseline gap-1">
                      <span className={`num text-[22px] font-semibold leading-none ${item.tone}`}>
                        <AnimatedNumber value={item.value} />
                      </span>
                      <span className="text-[10.5px] text-tertiary">{item.unit}</span>
                    </span>
                    <span className="mt-1 block truncate text-[10.5px] text-tertiary">{item.hint}</span>
                  </button>
                ))}
              </div>

              <div className="rounded-ctl border border-line/80 bg-app-elevated/40">
                <div className="flex items-center justify-between px-3 py-2 text-[11.5px] text-secondary">
                  <span className="font-medium">最近采购单</span>
                  <span className="text-[10.5px] text-tertiary">
                    {data.library.lastScanAt ? `资料扫描 ${formatDateTime(data.library.lastScanAt)}` : '资料索引尚未扫描'}
                  </span>
                </div>
                {data.purchase.recent.length === 0 ? (
                  <div className="border-t border-line/60 px-3 py-3 text-[11.5px] text-tertiary">暂无采购单记录。</div>
                ) : (
                  <div className="divide-y divide-line/60 border-t border-line/60">
                    {data.purchase.recent.slice(0, 3).map((order) => (
                      <button
                        key={order.id}
                        type="button"
                        onClick={() => navigate('/bom')}
                        className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left transition-colors hover:bg-brand/5"
                      >
                        <span className="min-w-0">
                          <span className="num block truncate text-[12px] text-primary">{order.code} · {order.model}</span>
                          <span className="block truncate text-[10.5px] text-tertiary">{order.customer || '未填写客户'}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          <span className="chip chip-muted">{order.status}</span>
                          <span className="num text-[10.5px] text-tertiary">{formatDateTime(order.updatedAt)}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="tech-panel">
            <div className="panel-header">
              <div>
                <div className="section-label">PRODUCTION EXECUTION</div>
                <div className="mt-0.5 text-[14px] font-semibold text-primary">生产执行摘要</div>
              </div>
              <span className="chip chip-muted">按项目阶段统计</span>
            </div>
            <div className="panel-body space-y-3">
              <div className="grid grid-cols-3 gap-2">
                {[
                  { status: '设计中', count: designCount, tone: 'text-brand', to: '/design' },
                  { status: '切割中', count: cuttingCount, tone: 'text-warning', to: '/cut-batches' },
                  { status: '组装中', count: assemblyCount, tone: 'text-info', to: '/assembly' }
                ].map((stage) => (
                  <button
                    key={stage.status}
                    type="button"
                    onClick={() => navigate(stage.to)}
                    className="rounded-ctl border border-line bg-app-elevated/60 px-2.5 py-2 text-left transition-colors hover:border-brand/50"
                  >
                    <div className="text-[10.5px] text-tertiary">{stage.status}</div>
                    <div className={`num mt-1 text-[20px] font-semibold leading-none ${stage.tone}`}>
                      <AnimatedNumber value={stage.count} />
                    </div>
                    <div className="mt-1 text-[10px] text-tertiary">个项目</div>
                  </button>
                ))}
              </div>
              <div>
                <div className="flex items-center justify-between text-[11px] text-secondary">
                  <span>在制项目</span>
                  <span className="num">
                    <span className="font-semibold text-primary">{inProduction}</span> / {data.projects.total} 个
                  </span>
                </div>
                <div className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-app-elevated">
                  <div className="bg-brand transition-all" style={{ width: `${data.projects.total ? (designCount / data.projects.total) * 100 : 0}%` }} title={`设计中 ${designCount}`} />
                  <div className="bg-warning transition-all" style={{ width: `${data.projects.total ? (cuttingCount / data.projects.total) * 100 : 0}%` }} title={`切割中 ${cuttingCount}`} />
                  <div className="bg-info transition-all" style={{ width: `${data.projects.total ? (assemblyCount / data.projects.total) * 100 : 0}%` }} title={`组装中 ${assemblyCount}`} />
                  <div className="bg-success/70 transition-all" style={{ width: `${data.projects.total ? (data.projects.deliveredCount / data.projects.total) * 100 : 0}%` }} title={`已交付 ${data.projects.deliveredCount}`} />
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-tertiary">
                  <span>已交付 {data.projects.deliveredCount}</span>
                  <span className={pausedCount > 0 ? 'font-medium text-critical' : ''}>已暂停 {pausedCount}</span>
                  <span className="ml-auto text-tertiary">口径：项目台账当前状态</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { label: '板件清单', to: '/parts', icon: Factory },
                  { label: '切割批次', to: '/cut-batches', icon: Scissors },
                  { label: '组装核对', to: '/assembly', icon: CheckCircle2 }
                ].map((link) => (
                  <button
                    key={link.to}
                    type="button"
                    onClick={() => navigate(link.to)}
                    className="inline-flex h-7 items-center gap-1.5 rounded-ctl border border-line bg-app-elevated/60 px-2 text-[11.5px] text-secondary transition-colors hover:border-brand/50 hover:text-primary"
                  >
                    <Icon icon={link.icon} size={12} />
                    {link.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 产品系列分布 + 备份与数据安全 */}
      <div className={`grid grid-cols-1 gap-4 xl:grid-cols-[1.05fr_1fr] ${hiddenBlocks.distribution ? 'hidden' : ''}`}>
        <div className="tech-panel">
          <div className="panel-header">
            <div>
              <div className="text-[14px] font-semibold text-primary">产品系列分布</div>
              <div className="mt-0.5 text-[11px] text-tertiary">每个系列的在用 / 停用型号数量</div>
            </div>
            <button type="button" className="btn h-7 px-2 text-[12px]" onClick={() => navigate('/products')}>
              管理产品
            </button>
          </div>
          <div className="panel-body">
            {data.products.series.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
                <Icon icon={Boxes} size={22} />
                <div className="text-[13px] text-secondary">还没有产品型号档案</div>
                <div className="text-[12px] text-tertiary">可手工新增，或在产品页导入典型产品参数 Excel</div>
              </div>
            ) : (
              <div className="space-y-3">
                {data.products.series.slice(0, 6).map((item) => (
                  <div key={item.name}>
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="truncate text-secondary">{item.name}</span>
                      <span className="num ml-3 shrink-0 text-tertiary">
                        <span className="font-medium text-primary">{item.total}</span> 个型号 · 在用 {item.active}
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-app-elevated">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-info to-brand transition-[width] duration-500"
                        style={{ width: `${Math.max(4, (item.total / maxSeries) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="tech-panel p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="section-label">DATA SAFETY</div>
              <div className="mt-0.5 text-[14px] font-semibold text-primary">备份与数据安全</div>
            </div>
            <span className={`chip ${latestBackupAt ? 'chip-ok' : 'chip-warn'}`}>{latestBackupAt ? '已启用' : '待备份'}</span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-[12px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-secondary">本地备份份数</span>
              <span className="num font-medium text-primary">{data.backups.count} 份</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-secondary">最近备份时间</span>
              <span className="num font-medium text-primary">{latestBackupAt ? formatDateTime(latestBackupAt) : '尚未备份'}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-secondary">最近备份大小</span>
              <span className="num font-medium text-primary">{latestBackupAt ? formatBytes(data.backups.latestSizeBytes) : '—'}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-secondary">含项目资料副本</span>
              <span className="font-medium text-primary">{latestBackupAt ? (data.backups.latestIncludesFiles ? '是' : '否（仅数据库）') : '—'}</span>
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <Button variant="primary" size="sm" className="flex-1" loading={backingUp} onClick={() => void runBackup()}>
              {backingUp ? '备份中…' : '立即备份'}
            </Button>
            <Button variant="secondary" size="sm" className="flex-1" onClick={() => navigate('/settings')}>
              备份与恢复
            </Button>
          </div>
          <div className="mt-2.5 text-[11px] leading-5 text-tertiary">
            备份使用 SQLite 在线快照，包含 WAL 中已提交的数据；恢复前会先保护性备份当前数据库。
          </div>
        </div>
      </div>

      {/* 最近活动 + 快捷工作区 */}
      <div className={`grid grid-cols-1 gap-4 xl:grid-cols-[1.35fr_1fr] ${hiddenBlocks.recent ? 'hidden' : ''}`}>
        <div className="tech-panel flex flex-col overflow-hidden">
          <div className="panel-header">
            <div>
              <div className="section-label">RECENT ACTIVITY</div>
              <div className="mt-0.5 text-[14px] font-semibold text-primary">最近活动</div>
            </div>
            <span className="chip chip-muted">按真实更新时间倒序</span>
          </div>
          {activities.length === 0 ? (
            <div className="px-4 py-6 text-[12px] text-tertiary">暂无最近活动记录。</div>
          ) : (
            <div className="divide-y divide-line/60">
              {activities.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => navigate(entry.to)}
                  className="flex w-full items-center gap-3 px-4 py-2 text-left transition-colors hover:bg-brand/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/50"
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-ctl border border-line bg-app-elevated">
                    <Activity size={12} className={entry.tone} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className={`shrink-0 text-[10px] font-medium ${entry.tone}`}>{entry.kind}</span>
                      <span className="truncate text-[12.5px] text-primary" title={entry.title}>{entry.title}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-[10.5px] text-tertiary" title={entry.subtitle}>{entry.subtitle}</span>
                  </span>
                  <span className="num flex shrink-0 items-center gap-1 text-[10.5px] text-tertiary">
                    <Clock3 size={11} aria-hidden="true" />
                    {formatDateTime(entry.time)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className={`tech-panel p-4 ${hiddenBlocks.bottom ? 'hidden' : ''}`}>
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="section-label">QUICK WORKSPACE</div>
              <div className="mt-0.5 text-[14px] font-semibold text-primary">快捷工作区</div>
            </div>
            <button type="button" className="btn-ghost h-7 px-2 text-[11.5px]" onClick={() => navigate('/projects')}>
              全部模块 →
            </button>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {QUICK_ACTIONS.map((action) => (
              <button
                key={action.to}
                type="button"
                onClick={() => navigate(action.to)}
                className="group flex items-center gap-2.5 rounded-ctl border border-line bg-app-elevated/60 px-2.5 py-2 text-left transition-all hover:-translate-y-px hover:border-brand/50 hover:bg-surface2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border border-line bg-surface1 text-brand transition-colors group-hover:border-brand/40">
                  <QuickIcon name={action.icon} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] font-medium text-primary group-hover:text-brand">{action.label}</span>
                  <span className="mt-0.5 block truncate text-[10.5px] text-tertiary">{action.desc}</span>
                </span>
                <ArrowUpRight size={13} className="shrink-0 text-tertiary transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-brand" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      </div>
        </div>
      </details>

    </PageTemplate>
  )
}