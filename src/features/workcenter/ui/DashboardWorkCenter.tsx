import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { InboxKind, Task, WorkcenterOverview } from '@shared/types'
import { CalendarDays, Check, Inbox, Plus, RotateCw } from 'lucide-react'
import { Button, AnimatedNumber } from '@renderer/components/ui'
import { formatDateTime } from '@renderer/utils/format'
import { runAction } from './actions'
import { formatDue, isOverdue, notifyWorkcenterChanged, PRIORITY_LABELS, priorityChip } from './labels'

const WEEKDAY_FULL = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
const QUICK_KINDS: { value: InboxKind; label: string }[] = [
  { value: 'note', label: '随手记' },
  { value: 'customer', label: '客户' },
  { value: 'issue', label: '问题' },
  { value: 'idea', label: '想法' }
]

function greeting(hour: number): string {
  if (hour < 5) return '夜深了'
  if (hour < 11) return '早上好'
  if (hour < 13) return '中午好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

interface Props {
  refreshTick: number
  onOverview?: (overview: WorkcenterOverview | null) => void
}

export default function DashboardWorkCenter({ refreshTick, onOverview }: Props): JSX.Element {
  const navigate = useNavigate()
  const [overview, setOverview] = useState<WorkcenterOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [localTick, setLocalTick] = useState(0)
  const [content, setContent] = useState('')
  const [kind, setKind] = useState<InboxKind>('note')
  const [capturing, setCapturing] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async (silent = false): Promise<void> => {
    if (!silent) setLoading(true)
    try {
      const response = await window.api.workcenter.overview()
      if (response.ok) {
        setOverview(response.data)
        setError(null)
      } else {
        setError(response.error)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取今日工作数据失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load, refreshTick, localTick])

  useEffect(() => {
    onOverview?.(overview)
  }, [overview, onOverview])

  // 任务中心、收件箱、顶栏新建等入口改动数据后都会派发该事件，首页驾驶舱跟着刷新，避免统计停在旧值
  useEffect(() => {
    const onChanged = (): void => setLocalTick((value) => value + 1)
    window.addEventListener('kelde:workcenter-changed', onChanged)
    return () => window.removeEventListener('kelde:workcenter-changed', onChanged)
  }, [])

  const refresh = (): void => {
    notifyWorkcenterChanged()
  }

  const capture = async (): Promise<void> => {
    const text = content.trim()
    if (!text || capturing) return
    setCapturing(true)
    try {
      const created = await runAction(window.api.workcenter.inboxCapture(text, kind), '已记入快速收件箱')
      if (created) {
        setContent('')
        setKind('note')
        refresh()
      }
    } finally {
      setCapturing(false)
    }
  }

  const toggleDone = async (task: Task): Promise<void> => {
    setBusyId(task.id)
    try {
      const updated = await runAction(window.api.workcenter.taskSetStatus(task.id, task.status === 'done' ? 'todo' : 'done'))
      if (updated) refresh()
    } finally {
      setBusyId(null)
    }
  }

  const now = new Date()
  const dateLabel = `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${WEEKDAY_FULL[now.getDay()]}`

  const focusTasks = useMemo(() => {
    if (!overview) return [] as Task[]
    const todayIds = new Set(overview.todayTasks.map((task) => task.id))
    const overdueOnly = overview.overdueTasks.filter((task) => !todayIds.has(task.id))
    return [...overdueOnly, ...overview.todayTasks].slice(0, 3)
  }, [overview])

  const stats = overview
    ? [
        {
          label: '今日待办',
          value: overview.summary.todayCount,
          hint: '今天到期未完成',
          valueClass: 'text-warning',
          accent: 'bg-warning',
          to: '/tasks'
        },
        {
          label: '已逾期',
          value: overview.summary.overdueCount,
          hint: overview.summary.overdueCount > 0 ? '需要优先处理' : '没有逾期任务',
          valueClass: overview.summary.overdueCount > 0 ? 'text-critical' : 'text-primary',
          accent: overview.summary.overdueCount > 0 ? 'bg-critical' : 'bg-strong',
          to: '/tasks?view=overdue'
        },
        {
          label: '未来 7 天',
          value: overview.summary.upcomingCount,
          hint: '接下来一周到期',
          valueClass: 'text-brand',
          accent: 'bg-brand',
          to: '/tasks?view=upcoming'
        },
        {
          label: '等待中',
          value: overview.summary.waitingCount,
          hint: '等客户或采购回复',
          valueClass: 'text-info',
          accent: 'bg-info',
          to: '/tasks?view=waiting'
        },
        {
          label: '待整理收件',
          value: overview.summary.inboxCount,
          hint: '先记下来还没分类',
          valueClass: 'text-warning',
          accent: 'bg-warning',
          to: '/inbox'
        }
      ]
    : []

  return (
    <section className="tech-panel">
      <div className="panel-header">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="section-label">TODAY · ACTION SUMMARY</span>
            <span className="chip chip-cyan">{dateLabel}</span>
            {overview && overview.summary.doneTodayCount > 0 ? (
              <span className="chip chip-ok">今日已完成 {overview.summary.doneTodayCount}</span>
            ) : null}
            {loading && overview ? <span className="text-[11px] text-tertiary">刷新中…</span> : null}
          </div>
          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-[15px] font-semibold tracking-[-0.1px] text-primary">
              {greeting(now.getHours())}，今日行动摘要
            </span>
            <span className="text-[11.5px] text-secondary">
              {overview
                ? `实时取自本地数据库 · 统计时间 ${formatDateTime(overview.generatedAt)}`
                : '正在读取今日任务与收件箱…'}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon={<CalendarDays size={14} aria-hidden="true" />}
            onClick={() => navigate('/calendar')}
          >
            日历时间线
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={<Inbox size={14} aria-hidden="true" />}
            onClick={() => navigate('/inbox')}
          >
            快速收件箱
          </Button>
          <Button variant="primary" size="sm" icon={<Plus size={14} aria-hidden="true" />} onClick={() => navigate('/tasks?new=1')}>
            新建任务
          </Button>
        </div>
      </div>

      <div className="panel-body">
        {loading && !overview ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
              {[0, 1, 2, 3, 4].map((item) => (
                <div key={item} className="skeleton h-[76px]" />
              ))}
            </div>
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
              <div className="skeleton h-[150px]" />
              <div className="skeleton h-[150px]" />
            </div>
          </div>
        ) : error && !overview ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-ctl border border-critical/40 bg-critical/10 px-3 py-2.5 text-[12px] text-critical">
            <span>读取今日工作数据失败：{error}</span>
            <Button variant="secondary" size="sm" icon={<RotateCw size={13} aria-hidden="true" />} onClick={() => void load()}>
              重试
            </Button>
          </div>
        ) : overview ? (
          <>
            {error ? (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-warning/40 bg-warning/10 px-3 py-2 text-[12px] text-warning">
                <span>今日工作刷新失败，已保留上次有效数据（统计时间 {formatDateTime(overview.generatedAt)}）：{error}</span>
                <Button variant="secondary" size="sm" onClick={() => void load()}>
                  重试
                </Button>
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
              {stats.map((stat) => (
                <button
                  key={stat.label}
                  type="button"
                  onClick={() => navigate(stat.to)}
                  className="group relative overflow-hidden rounded-card border border-line bg-surface1 px-2.5 py-2 text-left transition-all hover:-translate-y-px hover:border-brand/50 hover:bg-surface2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50"
                >
                  <span className={`absolute inset-y-0 left-0 w-[2px] ${stat.accent}`} aria-hidden="true" />
                  <div className="flex items-center justify-between gap-1 text-[11px] text-secondary">
                    <span className="truncate">{stat.label}</span>
                    <span className="shrink-0 text-[10px] text-tertiary opacity-0 transition-opacity group-hover:opacity-100">→</span>
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className={`num text-[21px] font-semibold leading-none ${stat.valueClass}`}>
                      <AnimatedNumber value={stat.value} />
                    </span>
                    <span className="truncate text-[10px] text-tertiary">{stat.hint}</span>
                  </div>
                </button>
              ))}
            </div>

            <div className="mt-2.5 grid grid-cols-1 gap-2.5 xl:grid-cols-[1.25fr_1fr]">
              {/* 今日要处理 */}
              <div className="rounded-card border border-line bg-app-elevated/50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[12.5px] font-medium text-primary">
                    今日要处理
                    <span className="ml-1.5 text-[11px] font-normal text-tertiary">
                      {focusTasks.length > 0 ? '逾期与今日到期 · 最多显示 3 条' : '暂无到期任务'}
                    </span>
                  </div>
                  <button type="button" className="btn-ghost h-7 px-2 text-[11.5px]" onClick={() => navigate('/tasks')}>
                    全部任务 →
                  </button>
                </div>
                {focusTasks.length === 0 ? (
                  <div className="mt-2 rounded-ctl border border-dashed border-line px-3 py-3.5 text-center text-[11.5px] leading-5 text-tertiary">
                    今天没有到期任务。可以新建一条，或把收件箱里的事项转为任务。
                  </div>
                ) : (
                  <div className="mt-2 space-y-1">
                    {focusTasks.map((task) => {
                      const overdue = isOverdue(task, now)
                      const done = task.status === 'done'
                      return (
                        <div
                          key={task.id}
                          className={`flex items-center gap-2.5 rounded-ctl border border-transparent px-2 py-1.5 transition-colors hover:border-line hover:bg-surface1 ${
                            overdue ? 'border-critical/25 bg-critical/[0.06]' : ''
                          }`}
                        >
                          <button
                            type="button"
                            aria-label={done ? '重新打开任务' : '标记任务完成'}
                            disabled={busyId === task.id}
                            onClick={() => void toggleDone(task)}
                            className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50 ${
                              done
                                ? 'border-success bg-success/20 text-success'
                                : 'border-strong text-transparent hover:border-brand hover:text-brand'
                            }`}
                          >
                            {done ? <Check size={11} strokeWidth={2.4} aria-hidden="true" /> : null}
                          </button>
                          <button
                            type="button"
                            className="min-w-0 flex-1 text-left"
                            onClick={() => navigate(`/tasks?focus=${encodeURIComponent(task.id)}`)}
                          >
                            <span className="block truncate text-[12.5px] text-primary">{task.title}</span>
                          </button>
                          <span className={`${priorityChip(task.priority)} hidden sm:inline-flex !text-[10px]`}>
                            {PRIORITY_LABELS[task.priority]}
                          </span>
                          <span className={`num w-[88px] shrink-0 text-right text-[11px] ${overdue ? 'font-medium text-critical' : 'text-secondary'}`}>
                            {overdue ? '已逾期 · ' : ''}
                            {formatDue(task.dueAt, now)}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* 快速收件 */}
              <div className="rounded-card border border-line bg-app-elevated/50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[12.5px] font-medium text-primary">快速收件</div>
                  <button type="button" className="btn-ghost h-7 px-2 text-[11.5px]" onClick={() => navigate('/inbox')}>
                    收件箱 {overview.summary.inboxCount} 条 →
                  </button>
                </div>
                <textarea
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                      event.preventDefault()
                      void capture()
                    }
                  }}
                  rows={2}
                  maxLength={2000}
                  placeholder="先记下来：客户要求、到货、图纸问题…（Ctrl + Enter 保存）"
                  aria-label="快速收件内容"
                  className="input mt-1.5 h-auto min-h-[44px] w-full resize-none py-1.5 leading-5"
                />
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <select
                    value={kind}
                    onChange={(event) => setKind(event.target.value as InboxKind)}
                    aria-label="记录类型"
                    className="input h-7 w-[92px] text-[12px]"
                  >
                    {QUICK_KINDS.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={capturing}
                    disabled={!content.trim()}
                    onClick={() => void capture()}
                  >
                    {capturing ? '记录中…' : '记下来'}
                  </Button>
                </div>
                {overview.inbox.length > 0 ? (
                  <div className="mt-2 space-y-1 border-t border-line/60 pt-2">
                    {overview.inbox.slice(0, 2).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => navigate('/inbox')}
                        className="flex w-full items-center gap-2 rounded-[6px] px-1 py-0.5 text-left text-[11.5px] text-secondary transition-colors hover:bg-surface2 hover:text-primary"
                      >
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning/80" aria-hidden="true" />
                        <span className="truncate">{item.content.replace(/\s+/g, ' ')}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          </>
        ) : null}
      </div>
    </section>
  )
}