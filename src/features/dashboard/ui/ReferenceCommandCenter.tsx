import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Check,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Factory,
  FolderKanban,
  Package,
  Settings,
  ShieldCheck,
  ShoppingCart,
  TrendingUp
} from 'lucide-react'
import type { DashboardOverview, DashboardTrendPoint } from '../types'
import type { ReportSummary } from '@features/business/types'
import factoryImg from '@renderer/assets/reference/home-factory.png'
import productImg from '@renderer/assets/reference/product-unit.png'
import robotImg from '@renderer/assets/reference/assistant-robot.png'

interface ReferenceCommandCenterProps {
  data: DashboardOverview
}

function formatTime(value: string | null | undefined): string {
  if (!value) return '--:--:--'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '--:--:--'
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`
}

function pct(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0
}

function statusCount(buckets: { status: string; count: number }[] | undefined, status: string): number {
  return (buckets ?? []).find((item) => item.status === status)?.count ?? 0
}

function TrendChart({ points }: { points: DashboardTrendPoint[] }): JSX.Element {
  const series = [
    { key: 'projects' as const, label: '项目', color: '#45d9ff' },
    { key: 'purchase' as const, label: '采购', color: '#9486ff' },
    { key: 'movements' as const, label: '库存', color: '#45e0a2' }
  ]
  const maxValue = Math.max(0, ...points.flatMap((p) => [p.projects, p.purchase, p.movements]))
  if (!points.length || maxValue <= 0) {
    return <div className="refc-trend-empty">暂无近 7 天业务趋势数据</div>
  }
  const niceMax = Math.max(10, Math.ceil(maxValue / 10) * 10)
  const W = 360
  const H = 118
  const L = 28
  const R = 10
  const T = 10
  const B = 20
  const xAt = (index: number): number => L + (points.length <= 1 ? (W - L - R) / 2 : (index * (W - L - R)) / (points.length - 1))
  const yAt = (value: number): number => T + (1 - value / niceMax) * (H - T - B)

  return (
    <div className="refc-trend-wrap">
      <div className="refc-trend-legend">
        {series.map((item) => (
          <span key={item.key}>
            <i style={{ background: item.color, color: item.color }} />
            {item.label}
          </span>
        ))}
        <b>真实发生量</b>
      </div>
      <svg className="refc-trend" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="近 7 天项目、采购、库存动态趋势">
        <defs>
          <linearGradient id="refcTrendArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#45d9ff" stopOpacity="0.26" />
            <stop offset="100%" stopColor="#45d9ff" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((rate) => {
          const y = T + (1 - rate) * (H - T - B)
          return (
            <g key={rate}>
              <line x1={L} x2={W - R} y1={y} y2={y} stroke="rgba(100,170,235,0.16)" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
              <text x={L - 6} y={y + 3} textAnchor="end" fontSize="8" fill="#6f98bb">
                {Math.round(niceMax * rate)}
              </text>
            </g>
          )
        })}
        {points.map((point, index) => (
          <text key={point.date} x={xAt(index)} y={H - 5} textAnchor="middle" fontSize="8" fill="#6f98bb">
            {point.date.slice(5, 10)}
          </text>
        ))}
        <polygon
          points={`${xAt(0)},${yAt(0)} ${points.map((p, i) => `${xAt(i)},${yAt(p.projects)}`).join(' ')} ${xAt(points.length - 1)},${yAt(0)}`}
          fill="url(#refcTrendArea)"
        />
        {series.map((item) => (
          <polyline
            key={item.key}
            points={points.map((p, i) => `${xAt(i)},${yAt(p[item.key])}`).join(' ')}
            fill="none"
            stroke={item.color}
            strokeWidth="1.8"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            style={{ filter: `drop-shadow(0 0 3px ${item.color})` }}
          />
        ))}
        {points.map((point, index) => (
          <circle
            key={`${point.date}-dot`}
            cx={xAt(index)}
            cy={yAt(point.projects)}
            r="2"
            fill="#071b35"
            stroke="#45d9ff"
            strokeWidth="1.2"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
    </div>
  )
}

export default function ReferenceCommandCenter({ data }: ReferenceCommandCenterProps): JSX.Element {
  const navigate = useNavigate()
  const [report, setReport] = useState<ReportSummary | null>(null)
  const [inventoryQty, setInventoryQty] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = async (): Promise<void> => {
      try {
        const [summaryRes, inventoryRes] = await Promise.all([
          window.api.business.reports.summary({}),
          window.api.inventory.list()
        ])
        if (cancelled) return
        if (summaryRes.ok) setReport(summaryRes.data)
        if (inventoryRes.ok) {
          setInventoryQty(inventoryRes.data.reduce((sum, item) => sum + (Number(item.qty) || 0), 0))
        }
      } catch {
        // 读取失败时保持“暂无/读取中”，绝不使用示例数字填充
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [data.generatedAt])

  const buckets = report?.projects.byStatus ?? data.projects.byStatus
  const totalProjects = report?.projects.total ?? data.projects.total
  const designCount = statusCount(buckets, '设计中')
  const cuttingCount = statusCount(buckets, '切割中')
  const assemblingCount = statusCount(buckets, '组装中')
  const pausedCount = statusCount(buckets, '已暂停')
  const deliveredCount = statusCount(buckets, '已交付') || data.projects.deliveredCount
  const inProduction = designCount + cuttingCount + assemblingCount
  const activeCount = inProduction || data.projects.activeCount
  const otherCount = Math.max(0, totalProjects - activeCount - deliveredCount - pausedCount)

  const purchaseTotal = report?.purchase.total ?? data.purchase.total
  const trackingPending = report?.purchase.trackingPending ?? null
  const qualityTotal = report?.quality.total ?? null
  const qualityClosed = report?.quality.closedCount ?? null
  const qualityOpen = report?.quality.openCount ?? null
  const qualityFailed = report?.quality.failedCount ?? null
  const passRate = qualityTotal != null && qualityTotal > 0 && qualityClosed != null ? (qualityClosed / qualityTotal) * 100 : null

  const donutSegments = useMemo(() => {
    if (totalProjects <= 0) return 'conic-gradient(#153657 0 100%)'
    const raw = [
      { count: activeCount, color: '#38d2ff' },
      { count: deliveredCount, color: '#3cde96' },
      { count: pausedCount, color: '#ff6278' },
      { count: otherCount, color: '#ffb54a' }
    ].filter((item) => item.count > 0)
    let cursor = 0
    const stops = raw.map((item) => {
      const start = cursor
      cursor += (item.count / totalProjects) * 100
      return `${item.color} ${start.toFixed(2)}% ${Math.min(100, cursor).toFixed(2)}%`
    })
    return `conic-gradient(${stops.join(', ')})`
  }, [activeCount, deliveredCount, pausedCount, otherCount, totalProjects])

  const deliveryPct = totalProjects > 0 ? Math.round((deliveredCount / totalProjects) * 100) : 0
  const progressGradient =
    totalProjects > 0
      ? `conic-gradient(#38d2ff 0% ${Math.min(100, deliveryPct)}%, #ffb84a ${Math.min(100, deliveryPct)}% 100%)`
      : 'conic-gradient(#153657 0 100%)'

  const stageRaw = [
    { label: '设计审核', count: designCount, sub: designCount > 0 ? `在制 ${designCount}` : null },
    { label: '下料切割', count: cuttingCount, sub: cuttingCount > 0 ? `在制 ${cuttingCount}` : null },
    { label: '板件加工', count: cuttingCount, sub: cuttingCount > 0 ? `切割 ${cuttingCount}` : '随切割批次' },
    { label: '组装调试', count: assemblingCount, sub: assemblingCount > 0 ? `在制 ${assemblingCount}` : null },
    { label: '质检入库', count: qualityOpen ?? 0, sub: qualityOpen == null ? '暂无记录' : qualityOpen > 0 ? `待检 ${qualityOpen}` : null }
  ]
  const furthestStage = stageRaw.reduce((max, item, index) => (item.count > 0 ? index : max), -1)
  const stages = stageRaw.map((item, index) => {
    const active = item.count > 0
    const done = !active && totalProjects > 0 && (furthestStage >= index || (furthestStage < 0 && deliveredCount > 0))
    return { ...item, active, done }
  })

  const trendPoints = data.insights.trend ?? []
  const dataTime = formatTime(data.generatedAt)

  return (
    <div className="refc-root">
      <div className="refc-kpis">
        <button type="button" className="refc-kpi" style={{ ['--kpi-glow' as string]: 'rgb(47 211 255 / 0.18)' }} onClick={() => navigate('/projects')}>
          <span className="refc-kpi-icon tone-cyan"><FolderKanban /></span>
          <span className="refc-kpi-body">
            <span className="refc-kpi-label">项目总数</span>
            <span className="refc-kpi-value"><strong>{totalProjects.toLocaleString()}</strong><em>项</em></span>
            <span className="refc-kpi-hint">进行中 <b>{activeCount}</b> · 已交付 {deliveredCount}</span>
          </span>
        </button>
        <button type="button" className="refc-kpi" style={{ ['--kpi-glow' as string]: 'rgb(34 215 189 / 0.18)' }} onClick={() => navigate('/bom')}>
          <span className="refc-kpi-icon tone-teal"><ShoppingCart /></span>
          <span className="refc-kpi-body">
            <span className="refc-kpi-label">采购订单</span>
            <span className="refc-kpi-value"><strong>{purchaseTotal.toLocaleString()}</strong><em>单</em></span>
            <span className="refc-kpi-hint">待跟踪 <b>{trackingPending == null ? '—' : trackingPending}</b> · 数据来自报表汇总</span>
          </span>
        </button>
        <button type="button" className="refc-kpi" style={{ ['--kpi-glow' as string]: 'rgb(133 116 255 / 0.18)' }} onClick={() => navigate('/inventory')}>
          <span className="refc-kpi-icon tone-violet"><Package /></span>
          <span className="refc-kpi-body">
            <span className="refc-kpi-label">库存总量</span>
            <span className="refc-kpi-value"><strong>{inventoryQty == null ? '—' : inventoryQty.toLocaleString()}</strong><em>件</em></span>
            <span className="refc-kpi-hint">库存项 <b>{report?.inventory.itemCount ?? data.materials.total}</b> · 实时库存合计</span>
          </span>
        </button>
        <button type="button" className="refc-kpi" style={{ ['--kpi-glow' as string]: 'rgb(255 180 64 / 0.18)' }} onClick={() => navigate('/parts')}>
          <span className="refc-kpi-icon tone-amber"><Settings /></span>
          <span className="refc-kpi-body">
            <span className="refc-kpi-label">生产任务</span>
            <span className="refc-kpi-value"><strong>{inProduction.toLocaleString()}</strong><em>项</em></span>
            <span className="refc-kpi-hint">设计 {designCount} · 切割 {cuttingCount} · 组装 {assemblingCount}</span>
          </span>
        </button>
        <button type="button" className="refc-kpi" style={{ ['--kpi-glow' as string]: 'rgb(58 217 143 / 0.18)' }} onClick={() => navigate('/quality')}>
          <span className="refc-kpi-icon tone-green"><ShieldCheck /></span>
          <span className="refc-kpi-body">
            <span className="refc-kpi-label">质量合格率</span>
            <span className="refc-kpi-value"><strong>{passRate == null ? '暂无' : `${passRate.toFixed(1)}%`}</strong></span>
            <span className="refc-kpi-hint">
              {qualityTotal == null || qualityTotal === 0 ? '尚无质量检验记录' : `已关闭 ${qualityClosed ?? 0} / 检验总数 ${qualityTotal}`}
            </span>
          </span>
        </button>
      </div>

      <div className="refc-main">
        <div className="refc-col">
          <div className="refc-panel">
            <div className="refc-head">
              <ClipboardList size={14} className="refc-head-icon" />
              <span className="refc-head-title">项目态势</span>
              <span className="refc-head-extra">真实项目状态</span>
            </div>
            <div className="refc-pad">
              <div className="refc-donut-row">
                <div className="refc-donut" style={{ background: donutSegments }}>
                  <div className="refc-donut-hole">
                    <b>{totalProjects}</b>
                    <span>项目</span>
                  </div>
                </div>
                <div className="refc-legend">
                  <div className="refc-legend-item">
                    <i style={{ background: '#38d2ff', color: '#38d2ff' }} />
                    <span>进行中</span>
                    <b>{activeCount}</b>
                    <small>{pct(activeCount, totalProjects)}%</small>
                  </div>
                  <div className="refc-legend-item">
                    <i style={{ background: '#3cde96', color: '#3cde96' }} />
                    <span>已交付</span>
                    <b>{deliveredCount}</b>
                    <small>{pct(deliveredCount, totalProjects)}%</small>
                  </div>
                  <div className="refc-legend-item">
                    <i style={{ background: '#ff6278', color: '#ff6278' }} />
                    <span>已暂停</span>
                    <b>{pausedCount}</b>
                    <small>{pct(pausedCount, totalProjects)}%</small>
                  </div>
                  {otherCount > 0 ? (
                    <div className="refc-legend-item">
                      <i style={{ background: '#ffb54a', color: '#ffb54a' }} />
                      <span>其他</span>
                      <b>{otherCount}</b>
                      <small>{pct(otherCount, totalProjects)}%</small>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>

          <div className="refc-panel">
            <div className="refc-head">
              <Activity size={14} className="refc-head-icon" />
              <span className="refc-head-title">生产进度</span>
              <span className="refc-head-extra">按项目交付计算</span>
            </div>
            <div className="refc-pad">
              <div className="refc-progress">
                <div className="refc-progress-ring" style={{ background: progressGradient }}>
                  <div className="refc-progress-hole">
                    <b>{totalProjects > 0 ? `${deliveryPct}%` : '--'}</b>
                    <span>已交付</span>
                  </div>
                </div>
                <div className="refc-progress-stats">
                  <div className="refc-stat-line">
                    <span>项目总数</span>
                    <b>{totalProjects} 项</b>
                  </div>
                  <div className="refc-stat-line">
                    <span>已交付</span>
                    <b className="green">{deliveredCount} 项</b>
                  </div>
                  <div className="refc-stat-line">
                    <span>在制任务</span>
                    <b className="cyan">{inProduction} 项</b>
                  </div>
                  <div className="refc-mini-bar"><i style={{ width: `${Math.min(100, deliveryPct)}%` }} /></div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="refc-panel refc-factory">
          <div className="refc-factory-stage">
            <img src={factoryImg} alt="科尔德冷却设备智能制造基地示意" />
          </div>
          <div className="refc-factory-foot">
            <span>科尔德冷却设备 <b>KELDE</b> · 智能制造基地示意</span>
            <span className="refc-factory-live"><i className="refc-live-dot" /> 实时数据驱动</span>
          </div>
        </div>

        <div className="refc-col refc-col-right">
          <div className="refc-panel">
            <div className="refc-head">
              <TrendingUp size={14} className="refc-head-icon" />
              <span className="refc-head-title">近 7 天趋势</span>
              <span className="refc-head-extra">{trendPoints.length ? `${trendPoints[0]?.date.slice(5, 10)} - ${trendPoints[trendPoints.length - 1]?.date.slice(5, 10)}` : '暂无记录'}</span>
            </div>
            <TrendChart points={trendPoints} />
          </div>

          <div className="refc-panel">
            <div className="refc-head">
              <ClipboardCheck size={14} className="refc-head-icon" />
              <span className="refc-head-title">待办任务</span>
              <span className="refc-head-extra">实时汇总</span>
            </div>
            <div className="refc-task-list">
              <button type="button" className="refc-task" onClick={() => navigate('/bom')}>
                <span className="refc-task-icon tone-blue"><ShoppingCart size={14} /></span>
                <span className="refc-task-body">
                  <b>待处理采购申请</b>
                  <span>采购跟踪中尚未收货</span>
                </span>
                <span className="refc-task-count">{trackingPending == null ? '—' : trackingPending}</span>
                <span className="refc-task-action">立即处理</span>
              </button>
              <button type="button" className="refc-task" onClick={() => navigate('/quality')}>
                <span className="refc-task-icon tone-red"><AlertTriangle size={14} /></span>
                <span className="refc-task-body">
                  <b>生产异常预警</b>
                  <span>质量不合格 / 整改项</span>
                </span>
                <span className="refc-task-count red">{qualityFailed == null ? '—' : qualityFailed}</span>
                <span className="refc-task-action">查看</span>
              </button>
              <button type="button" className="refc-task" onClick={() => navigate('/quality')}>
                <span className="refc-task-icon tone-cyan"><ShieldCheck size={14} /></span>
                <span className="refc-task-body">
                  <b>质检待确认</b>
                  <span>未关闭的质量检验</span>
                </span>
                <span className="refc-task-count">{qualityOpen == null ? '—' : qualityOpen}</span>
                <span className="refc-task-action">查看</span>
              </button>
            </div>
          </div>

          <button type="button" className="refc-system" onClick={() => navigate('/settings')}>
            <i className="refc-system-dot" />
            <b>系统运行正常</b>
            <span>本地 SQLite · 数据 {dataTime}</span>
            <ChevronRight size={13} />
          </button>
        </div>
      </div>

      <div className="refc-panel">
        <div className="refc-head">
          <Factory size={14} className="refc-head-icon" />
          <span className="refc-head-title">生产流程实时状态</span>
          <span className="refc-head-extra">依据当前项目状态与质检记录自动汇总</span>
        </div>
        <div className="refc-flow">
          {stages.map((stage) => (
            <div key={stage.label} className={`refc-stage${stage.active ? ' refc-stage-active' : stage.done ? ' refc-stage-done' : ''}`}>
              <span className="refc-stage-dot">
                {stage.active ? stage.count : stage.done ? <Check size={13} /> : '·'}
              </span>
              <span className="refc-stage-label">{stage.label}</span>
              <span className="refc-stage-sub">{stage.active ? stage.sub : stage.done ? '无在制' : stage.sub ?? '待开始'}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="refc-secondary">
        <button type="button" className="refc-rail-card" onClick={() => navigate('/products')}>
          <span className="refc-rail-thumb"><img src={productImg} alt="" /></span>
          <span className="refc-rail-body">
            <b>产品技术数据库</b>
            <span>精密工程档案</span>
            <em>{data.products.total} 个型号 · 在售 {data.products.active}</em>
          </span>
        </button>
        <button type="button" className="refc-rail-card" onClick={() => navigate('/parts')}>
          <span className="refc-rail-thumb"><Factory size={26} /></span>
          <span className="refc-rail-body">
            <b>生产管理中心</b>
            <span>生产可视化 · 智能制造管理</span>
            <em>{inProduction} 项在制 · 已交付 {deliveredCount}</em>
          </span>
        </button>
        <button type="button" className="refc-rail-card" onClick={() => navigate('/library')}>
          <span className="refc-rail-thumb"><BookOpen size={26} /></span>
          <span className="refc-rail-body">
            <b>技术资料库</b>
            <span>知识管理中心</span>
            <em>{data.documents.total} 份档案 · 有效 {data.documents.valid}</em>
          </span>
        </button>
        <button type="button" className="refc-rail-card" onClick={() => navigate('/assistant')}>
          <span className="refc-rail-thumb"><img src={robotImg} alt="" style={{ objectPosition: '50% 12%' }} /></span>
          <span className="refc-rail-body">
            <b>AI 智能助手</b>
            <span>本地检索 · 来源可追溯</span>
            <em>{qualityOpen != null ? `待确认事项 ${qualityOpen}` : '工作更高效'}</em>
          </span>
        </button>
      </div>
    </div>
  )
}