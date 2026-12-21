import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { DashboardInsights, DashboardOverview } from '@shared/types'
import { AlertTriangle, CircleCheckBig } from 'lucide-react'

type SeriesKey = 'projects' | 'purchase' | 'movements'

const SERIES: { key: SeriesKey; label: string; stroke: string; fill: string; dot: string; text: string }[] = [
  { key: 'projects', label: '新增项目', stroke: 'stroke-brand', fill: 'fill-brand', dot: 'bg-brand', text: 'text-brand' },
  { key: 'purchase', label: '新增采购单', stroke: 'stroke-info', fill: 'fill-info', dot: 'bg-info', text: 'text-info' },
  { key: 'movements', label: '库存流水', stroke: 'stroke-warning', fill: 'fill-warning', dot: 'bg-warning', text: 'text-warning' }
]

const STAGE_BARS = ['bg-brand', 'bg-info', 'bg-success', 'bg-warning', 'bg-critical', 'bg-violet', 'bg-secondary']
const HEAT_LEVELS = ['bg-surface3', 'bg-brand/25', 'bg-brand/45', 'bg-brand/70', 'bg-brand']
const RISK_PATTERN = /暂停|延期|风险|异常|取消/

function TrendChart({
  points,
  visible
}: {
  points: DashboardInsights['trend']
  visible: Record<SeriesKey, boolean>
}): JSX.Element {
  const active = SERIES.filter((item) => visible[item.key])
  const total = points.reduce(
    (sum, item) => sum + active.reduce((rowSum, series) => rowSum + item[series.key], 0),
    0
  )
  if (points.length === 0 || total === 0) {
    return (
      <div className="flex h-[176px] flex-col items-center justify-center gap-1 rounded-ctl border border-dashed border-line bg-app-elevated/40 text-center">
        <div className="text-[12.5px] text-secondary">所选时间范围内暂无业务记录</div>
        <div className="text-[11px] text-tertiary">项目、采购单或库存流水产生后，这里会按天展示真实变化</div>
      </div>
    )
  }
  const width = 640
  const height = 176
  const padX = 12
  const padTop = 14
  const padBottom = 24
  const maxValue = Math.max(1, ...points.map((item) => Math.max(item.projects, item.purchase, item.movements)))
  const stepX = points.length > 1 ? (width - padX * 2) / (points.length - 1) : 0
  const toY = (value: number): number => padTop + (1 - value / maxValue) * (height - padTop - padBottom)
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-[176px] w-full" role="img" aria-label="项目、采购单与库存流水趋势">
      {[0, 0.5, 1].map((ratio) => (
        <g key={ratio}>
          <line
            x1={padX}
            x2={width - padX}
            y1={toY(maxValue * ratio)}
            y2={toY(maxValue * ratio)}
            className="stroke-line"
            strokeDasharray="3 4"
          />
          <text x={padX} y={toY(maxValue * ratio) - 3} fontSize="9" className="fill-tertiary">
            {Math.round(maxValue * ratio)}
          </text>
        </g>
      ))}
      {active.map((item) => {
        const path = points
          .map((point, index) => `${index === 0 ? 'M' : 'L'} ${(padX + index * stepX).toFixed(1)} ${toY(point[item.key]).toFixed(1)}`)
          .join(' ')
        return (
          <g key={item.key}>
            <path d={path} fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" className={item.stroke} />
            {points.map((point, index) =>
              point[item.key] > 0 ? (
                <circle key={point.date} cx={padX + index * stepX} cy={toY(point[item.key])} r="2.6" className={item.fill}>
                  <title>{`${point.date} · ${item.label} ${point[item.key]}`}</title>
                </circle>
              ) : null
            )}
          </g>
        )
      })}
      <text x={padX} y={height - 6} fontSize="10" className="fill-tertiary">
        {points[0]?.date}
      </text>
      <text x={width - padX} y={height - 6} fontSize="10" textAnchor="end" className="fill-tertiary">
        {points[points.length - 1]?.date}
      </text>
    </svg>
  )
}

function DocHeatmap({ cells }: { cells: DashboardInsights['docHeatmap'] }): JSX.Element {
  const total = cells.reduce((sum, cell) => sum + cell.count, 0)
  const max = Math.max(1, ...cells.map((cell) => cell.count))
  if (cells.length === 0 || total === 0) {
    return (
      <div className="flex h-[104px] flex-col items-center justify-center gap-1 rounded-ctl border border-dashed border-line bg-app-elevated/40 text-center">
        <div className="text-[12px] text-secondary">近 84 天暂无技术资料更新或资料索引扫描记录</div>
        <div className="text-[11px] text-tertiary">归档技术档案或扫描资料目录后，这里会显示活跃热力</div>
      </div>
    )
  }
  return (
    <div>
      <div className="grid gap-[3px]" style={{ gridTemplateRows: 'repeat(7, 12px)', gridAutoFlow: 'column', gridAutoColumns: '1fr' }}>
        {cells.map((cell) => {
          const level = cell.count === 0 ? 0 : Math.max(1, Math.ceil((cell.count / max) * 4))
          return <span key={cell.date} className={`rounded-[3px] ${HEAT_LEVELS[level]}`} title={`${cell.date} · 活跃 ${cell.count} 次`} />
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-secondary">
        <span>
          近 84 天活跃合计 <span className="num font-medium text-primary">{total}</span> 次（技术档案更新 + 资料索引扫描）
        </span>
        <span className="inline-flex items-center gap-1">
          少
          {HEAT_LEVELS.map((color) => (
            <span key={color} className={`h-2.5 w-2.5 rounded-[2px] ${color}`} aria-hidden="true" />
          ))}
          多
        </span>
      </div>
    </div>
  )
}

function StageDistribution({ stages }: { stages: DashboardInsights['projectStages'] }): JSX.Element {
  const total = stages.reduce((sum, item) => sum + item.count, 0)
  if (total === 0) {
    return (
      <div className="flex h-[128px] flex-col items-center justify-center gap-1 rounded-ctl border border-dashed border-line bg-app-elevated/40 text-center">
        <div className="text-[12.5px] text-secondary">暂无项目阶段数据</div>
        <div className="text-[11px] text-tertiary">新建项目后按状态统计阶段分布</div>
      </div>
    )
  }
  const max = Math.max(...stages.map((item) => item.count))
  return (
    <div className="space-y-2">
      {stages.map((stage, index) => (
        <div key={stage.status}>
          <div className="flex items-center justify-between text-[12px]">
            <span className="truncate text-secondary">{stage.status}</span>
            <span className="num text-tertiary">
              <span className="font-medium text-primary">{stage.count}</span> 个 · {Math.round((stage.count / total) * 100)}%
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-app-elevated">
            <div
              className={`h-full rounded-full transition-[width] duration-500 ${STAGE_BARS[index % STAGE_BARS.length]}`}
              style={{ width: `${Math.max(4, (stage.count / max) * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  )
}

/** 首页 · 项目态势：趋势（7/30 天、图例筛选）、阶段分布、风险项目与资料活跃热力，全部来自真实只读聚合 */
export default function InsightsPanel({
  insights,
  projects
}: {
  insights: DashboardInsights
  projects: DashboardOverview['projects']
}): JSX.Element {
  const navigate = useNavigate()
  const [range, setRange] = useState<7 | 30>(30)
  const [visible, setVisible] = useState<Record<SeriesKey, boolean>>({ projects: true, purchase: true, movements: true })

  const points = useMemo(() => insights.trend.slice(-range), [insights.trend, range])
  const sums = useMemo(
    () => ({
      projects: points.reduce((sum, item) => sum + item.projects, 0),
      purchase: points.reduce((sum, item) => sum + item.purchase, 0),
      movements: points.reduce((sum, item) => sum + item.movements, 0)
    }),
    [points]
  )

  const toggleSeries = (key: SeriesKey): void => {
    setVisible((current) => {
      const activeCount = SERIES.filter((item) => current[item.key]).length
      if (current[key] && activeCount <= 1) return current
      return { ...current, [key]: !current[key] }
    })
  }

  const riskBuckets = projects.byStatus.filter((bucket) => RISK_PATTERN.test(bucket.status))
  const riskProjects = projects.recent.filter((project) => RISK_PATTERN.test(project.status))
  const hasRisk = riskBuckets.length > 0 || riskProjects.length > 0

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.55fr_1fr]">
        <div className="tech-panel p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="section-label">PROJECT SITUATION</div>
              <div className="mt-0.5 text-[14px] font-semibold text-primary">项目态势</div>
              <div className="mt-0.5 text-[11px] text-tertiary">来源：项目台账、采购单、库存流水的创建时间按天计数</div>
            </div>
            <div className="inline-flex rounded-ctl border border-line bg-app-elevated p-0.5" role="group" aria-label="趋势时间范围">
              {([7, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setRange(days)}
                  aria-pressed={range === days}
                  className={`h-6 rounded-[6px] px-2 text-[11px] font-medium transition-colors ${
                    range === days ? 'bg-brand/15 text-brand' : 'text-tertiary hover:text-primary'
                  }`}
                >
                  近 {days} 天
                </button>
              ))}
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-secondary">
            {SERIES.map((item) => {
              const on = visible[item.key]
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => toggleSeries(item.key)}
                  aria-pressed={on}
                  title={on ? `点击隐藏${item.label}` : `点击显示${item.label}`}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 transition-colors ${
                    on ? 'border-line bg-surface1 text-secondary' : 'border-transparent text-tertiary/60'
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${on ? item.dot : 'bg-strong'}`} aria-hidden="true" />
                  {item.label} <span className={`num font-medium ${on ? item.text : 'text-tertiary'}`}>{sums[item.key]}</span>
                </button>
              )
            })}
            <span className="ml-auto text-tertiary">峰值 {Math.max(1, ...points.map((item) => Math.max(item.projects, item.purchase, item.movements)))}</span>
          </div>

          <div className="mt-1.5">
            <TrendChart points={points} visible={visible} />
          </div>
        </div>

        <div className="space-y-4">
          <div className="tech-panel p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[14px] font-semibold text-primary">阶段分布</div>
                <div className="mt-0.5 text-[11px] text-tertiary">未删除项目的当前状态</div>
              </div>
              <button type="button" className="btn-ghost h-7 px-2 text-[11.5px]" onClick={() => navigate('/projects')}>
                项目台账 →
              </button>
            </div>
            <div className="mt-3 max-h-[214px] overflow-y-auto pr-1">
              <StageDistribution stages={insights.projectStages} />
            </div>
          </div>

          <div className="tech-panel p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[14px] font-semibold text-primary">风险项目</div>
                <div className="mt-0.5 text-[11px] text-tertiary">仅按台账状态识别：暂停 / 延期 / 风险 / 异常</div>
              </div>
              <span className={`chip ${hasRisk ? 'chip-warn' : 'chip-ok'}`}>{hasRisk ? '需关注' : '无风险状态'}</span>
            </div>
            <div className="mt-3">
              {!hasRisk ? (
                <div className="flex items-center gap-2.5 rounded-ctl border border-dashed border-line bg-app-elevated/40 px-3 py-3 text-[12px] text-secondary">
                  <CircleCheckBig size={16} className="shrink-0 text-success" aria-hidden="true" />
                  当前台账中没有暂停、延期或异常状态的项目
                </div>
              ) : (
                <div className="space-y-2">
                  {riskBuckets.map((bucket) => (
                    <div key={bucket.status} className="flex items-center justify-between gap-2 rounded-ctl border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-[12px]">
                      <span className="flex items-center gap-1.5 text-warning">
                        <AlertTriangle size={13} aria-hidden="true" />
                        {bucket.status}
                      </span>
                      <span className="num font-semibold text-primary">{bucket.count} 个</span>
                    </div>
                  ))}
                  {riskProjects.map((project) => (
                    <button
                      key={project.id}
                      type="button"
                      onClick={() => navigate(`/projects/${project.id}`)}
                      className="flex w-full items-center justify-between gap-2 rounded-ctl border border-line bg-app-elevated/50 px-2.5 py-1.5 text-left transition-colors hover:border-brand/45"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[12px] text-primary">{project.name}</span>
                        <span className="num block truncate text-[10.5px] text-tertiary">{project.code} · {project.status}</span>
                      </span>
                      <span className="shrink-0 text-[10.5px] text-tertiary">查看 →</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="tech-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[13.5px] font-semibold text-primary">资料活跃热力</div>
            <div className="mt-0.5 text-[11px] text-tertiary">来源：technical_documents.updated_at 与 library_files.scanned_at</div>
          </div>
          <span className="chip chip-muted">只读聚合</span>
        </div>
        <div className="mt-3">
          <DocHeatmap cells={insights.docHeatmap} />
        </div>
      </div>
    </div>
  )
}