import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Activity, BarChart3, Boxes, ClipboardList, Factory, Scissors, ShieldCheck, Wrench } from 'lucide-react'
import type { DashboardOverview } from '@features/dashboard/types'
import type { ReportSummary } from '@features/business/types'
import factoryImg from '@renderer/assets/reference/production-floor.png'

type ProductionKey = 'parts' | 'cut' | 'assembly'

interface ReferenceProductionBoardProps {
  active: ProductionKey
}

const MENU: { key: string; label: string; to: string; icon: typeof Factory }[] = [
  { key: 'parts', label: '板件清单', to: '/parts', icon: ClipboardList },
  { key: 'cut', label: '切割批次', to: '/cut-batches', icon: Scissors },
  { key: 'assembly', label: '组装核对', to: '/assembly', icon: Wrench },
  { key: 'design', label: '设计工作台', to: '/design', icon: Boxes },
  { key: 'quality', label: '质量管理', to: '/quality', icon: ShieldCheck }
]

function bucketCount(buckets: { status: string; count: number }[] | undefined, status: string): number {
  return (buckets ?? []).find((item) => item.status === status)?.count ?? 0
}

export default function ReferenceProductionBoard({ active }: ReferenceProductionBoardProps): JSX.Element {
  const navigate = useNavigate()
  const [overview, setOverview] = useState<DashboardOverview | null>(null)
  const [summary, setSummary] = useState<ReportSummary | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = async (): Promise<void> => {
      try {
        const [overviewRes, summaryRes] = await Promise.all([
          window.api.dashboard.overview(),
          window.api.business.reports.summary({})
        ])
        if (cancelled) return
        if (overviewRes.ok) setOverview(overviewRes.data)
        if (summaryRes.ok) setSummary(summaryRes.data)
      } catch {
        // 读取失败时保持暂无，不填充示例数值
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  const buckets = summary?.projects.byStatus ?? overview?.projects.byStatus
  const total = summary?.projects.total ?? overview?.projects.total ?? 0
  const design = bucketCount(buckets, '设计中')
  const cutting = bucketCount(buckets, '切割中')
  const assembling = bucketCount(buckets, '组装中')
  const delivered = bucketCount(buckets, '已交付') || overview?.projects.deliveredCount || 0
  const paused = bucketCount(buckets, '已暂停')
  const inProduction = design + cutting + assembling
  const deliveryRate = total > 0 ? Math.round((delivered / total) * 100) : 0
  const runningRate = total > 0 ? Math.round((inProduction / total) * 100) : 0
  const failed = summary?.quality.failedCount
  const trend = useMemo(() => overview?.insights.trend ?? [], [overview])

  const countMap = useMemo<Record<string, number>>(
    () => ({
      parts: design + cutting + assembling,
      cut: cutting,
      assembly: assembling,
      design,
      quality: summary?.quality.openCount ?? 0
    }),
    [design, cutting, assembling, summary]
  )

  const sparkPoints = useMemo(() => {
    if (!trend.length) return ''
    const max = Math.max(1, ...trend.map((item) => item.projects))
    return trend
      .map((item, index) => `${8 + (index * 204) / Math.max(1, trend.length - 1)},${58 - (item.projects / max) * 46}`)
      .join(' ')
  }, [trend])

  return (
    <section className="ref-board ref-prod-board" aria-label="生产管理中心参考板">
      <aside className="ref-prod-menu">
        <div className="ref-product-rail-title">生产管理 / PRODUCTION</div>
        {MENU.map((item) => {
          const Icon = item.icon
          const isActive = item.key === active
          return (
            <button key={item.key} type="button" className={isActive ? 'active' : ''} onClick={() => navigate(item.to)}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icon size={13} />{item.label}</span>
              <em>{countMap[item.key] ?? 0}</em>
            </button>
          )
        })}
      </aside>

      <div className="ref-prod-center">
        <div className="ref-prod-stats">
          <div className="ref-prod-stat"><span>生产订单</span><b>{total}</b></div>
          <div className="ref-prod-stat"><span>进行中</span><b className="cyan">{inProduction}</b></div>
          <div className="ref-prod-stat"><span>设计中</span><b className="cyan">{design}</b></div>
          <div className="ref-prod-stat"><span>交付达成率</span><b className="green">{total > 0 ? `${deliveryRate}%` : '--'}</b></div>
          <div className="ref-prod-stat"><span>质量异常</span><b className={failed ? 'red' : 'green'}>{failed == null ? '—' : failed}</b></div>
        </div>
        <div className="ref-prod-hero">
          <span className="ref-prod-hero-badge">生产可视化 · 实时项目状态驱动</span>
          <img src={factoryImg} alt="科尔德智能制造车间示意" />
        </div>
      </div>

      <aside className="ref-prod-side">
        <div className="ref-prod-side-title"><Activity size={13} /> 生产状态</div>
        <div className="ref-prod-gauge-row">
          <div
            className="ref-prod-gauge"
            style={{
              background: total > 0
                ? `conic-gradient(#3ad98f 0% ${runningRate}%, #38d2ff ${runningRate}% ${Math.min(100, runningRate + (total > 0 ? Math.round((delivered / total) * 100) : 0))}%, #233f5d 0 100%)`
                : 'conic-gradient(#1a3b5e 0 100%)'
            }}
          >
            <b>{total > 0 ? `${runningRate}%` : '--'}</b>
          </div>
          <div className="ref-prod-gauge-legend">
            <div><span><i style={{ background: '#3ad98f', color: '#3ad98f' }} />运行中</span><b>{inProduction}</b></div>
            <div><span><i style={{ background: '#38d2ff', color: '#38d2ff' }} />已交付</span><b>{delivered}</b></div>
            <div><span><i style={{ background: '#ffb43e', color: '#ffb43e' }} />已暂停</span><b>{paused}</b></div>
          </div>
        </div>
        <div className="ref-prod-side-title"><BarChart3 size={13} /> 近 7 天项目动态</div>
        {sparkPoints ? (
          <svg className="ref-prod-mini-chart" viewBox="0 0 220 64" preserveAspectRatio="none" role="img" aria-label="近 7 天项目动态">
            <defs>
              <linearGradient id="refProdSpark" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#38d2ff" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#38d2ff" stopOpacity="0" />
              </linearGradient>
            </defs>
            <polygon points={`8,58 ${sparkPoints} 212,58`} fill="url(#refProdSpark)" />
            <polyline points={sparkPoints} fill="none" stroke="#45d9ff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
        ) : (
          <div className="ref-prod-mini-chart" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6f97b8', fontSize: 10 }}>暂无近 7 天项目动态</div>
        )}
        <div className="ref-prod-quick">
          <button type="button" onClick={() => navigate('/parts')}>板件清单</button>
          <button type="button" onClick={() => navigate('/cut-batches')}>切割批次</button>
          <button type="button" onClick={() => navigate('/assembly')}>组装核对</button>
          <button type="button" onClick={() => navigate('/quality')}>质量管理</button>
        </div>
      </aside>

      <div className="ref-board-caption" style={{ gridColumn: '1 / -1' }}>
        <span><b>生产可视化</b> · 智能制造管理</span>
        <span>生产订单 {total} · 进行中 {inProduction} · 异常 {failed ?? '—'}</span>
      </div>
    </section>
  )
}