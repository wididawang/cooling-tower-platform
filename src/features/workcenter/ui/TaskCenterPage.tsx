import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { Project, Task, TaskPriority, TaskStatus, TaskView, WorkcenterSummary } from '@shared/types'
import { formatDue, isOverdue, notifyWorkcenterChanged, PRIORITY_LABELS, priorityChip, TASK_TYPE_LABELS, VIEW_LABELS } from './labels'
import { runAction } from './actions'
import TaskDetailDrawer from './TaskDetailDrawer'
import { PageTemplate } from '@renderer/components/ui'

const VIEW_TABS: TaskView[] = ['today', 'overdue', 'upcoming', 'waiting', 'done', 'all']
const PRIORITIES: TaskPriority[] = ['low', 'medium', 'high', 'urgent']
const BOARD_COLUMNS: { status: TaskStatus; title: string; dot: string }[] = [
  { status: 'todo', title: '待办', dot: 'bg-[#9AB0C2]' },
  { status: 'in_progress', title: '进行中', dot: 'bg-[#35D0DF]' },
  { status: 'waiting', title: '等待中', dot: 'bg-[#8B7CFF]' },
  { status: 'done', title: '已完成', dot: 'bg-[#31C48D]' }
]

function parseView(value: string | null): TaskView {
  return VIEW_TABS.includes(value as TaskView) ? (value as TaskView) : 'today'
}

function defaultQuickDue(): string {
  const due = new Date()
  due.setHours(18, 0, 0, 0)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${due.getFullYear()}-${pad(due.getMonth() + 1)}-${pad(due.getDate())}T18:00`
}

export default function TaskCenterPage(): JSX.Element {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const view = parseView(params.get('view'))
  const focusId = params.get('focus')
  const wantsNew = params.get('new') === '1'

  const [tasks, setTasks] = useState<Task[]>([])
  const [summary, setSummary] = useState<WorkcenterSummary | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<'list' | 'board'>('list')
  const [kwInput, setKwInput] = useState('')
  const [keyword, setKeyword] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [quickTitle, setQuickTitle] = useState('')
  const [quickDue, setQuickDue] = useState(defaultQuickDue)
  const [quickPriority, setQuickPriority] = useState<TaskPriority>('medium')
  const [creating, setCreating] = useState(false)
  const quickInputRef = useRef<HTMLInputElement>(null)

  const reload = useCallback((silent = false): void => {
    if (!silent) setLoading(true)
    setRefreshTick((value) => value + 1)
  }, [])

  // URL 参数切换时同步清理提示状态
  useEffect(() => {
    if (wantsNew) quickInputRef.current?.focus()
  }, [wantsNew])

  // 关键字防抖筛选
  useEffect(() => {
    const timer = window.setTimeout(() => setKeyword(kwInput.trim()), 220)
    return () => window.clearTimeout(timer)
  }, [kwInput])

  useEffect(() => {
    let cancelled = false
    window.api.project
      .list()
      .then((response) => {
        if (!cancelled && response.ok) setProjects(response.data)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const query = mode === 'board' ? { view: 'all' as TaskView, keyword: keyword || undefined } : { view, keyword: keyword || undefined }
    Promise.all([window.api.workcenter.tasks(query), window.api.workcenter.overview()])
      .then(([taskRes, overviewRes]) => {
        if (cancelled) return
        if (taskRes.ok) {
          setTasks(taskRes.data)
          setError(null)
        } else {
          setError(taskRes.error)
        }
        if (overviewRes.ok) setSummary(overviewRes.data.summary)
        setLoading(false)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : '读取任务失败')
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [view, mode, keyword, refreshTick])

  const updateParams = (mutate: (next: URLSearchParams) => void): void => {
    const next = new URLSearchParams(params)
    mutate(next)
    setParams(next, { replace: true })
  }

  const switchView = (next: TaskView): void => {
    setMode('list')
    updateParams((p) => {
      if (next === 'today') p.delete('view')
      else p.set('view', next)
      p.delete('focus')
      p.delete('new')
    })
  }

  const openDetail = (id: string): void => {
    updateParams((p) => p.set('focus', id))
  }

  const closeDetail = (): void => {
    updateParams((p) => p.delete('focus'))
  }

  const afterMutation = (): void => {
    reload(true)
    notifyWorkcenterChanged()
  }

  const createQuick = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    const title = quickTitle.trim()
    if (!title || creating) return
    setCreating(true)
    try {
      const created = await runAction(
        window.api.workcenter.taskCreate({
          title,
          dueAt: quickDue ? new Date(quickDue).toISOString() : null,
          priority: quickPriority,
          taskType: 'general'
        }),
        '任务已添加'
      )
      if (created) {
        setQuickTitle('')
        setQuickPriority('medium')
        setQuickDue(defaultQuickDue())
        if (params.get('new') === '1') updateParams((p) => p.delete('new'))
        quickInputRef.current?.focus()
        afterMutation()
      }
    } finally {
      setCreating(false)
    }
  }

  const setStatus = async (task: Task, status: TaskStatus): Promise<void> => {
    setBusyId(task.id)
    try {
      const updated = await runAction(window.api.workcenter.taskSetStatus(task.id, status), `已更新为「${status === 'done' ? '已完成' : status === 'todo' ? '待办' : status === 'in_progress' ? '进行中' : '等待中'}」`)
      if (updated) afterMutation()
    } finally {
      setBusyId(null)
    }
  }

  const toggleDone = (task: Task): void => {
    void setStatus(task, task.status === 'done' || task.status === 'cancelled' ? 'todo' : 'done')
  }

  const toggleStar = async (task: Task): Promise<void> => {
    const updated = await runAction(window.api.workcenter.taskUpdate({ id: task.id, starred: !task.starred }))
    if (updated) afterMutation()
  }

  const snooze = async (task: Task): Promise<void> => {
    setBusyId(task.id)
    try {
      const updated = await runAction(window.api.workcenter.taskSnooze(task.id, 1), '已延期 1 天')
      if (updated) afterMutation()
    } finally {
      setBusyId(null)
    }
  }

  const now = new Date()
  const activeTasks = useMemo(() => tasks.filter((task) => task.status !== 'cancelled'), [tasks])
  const grouped = useMemo(() => {
    const map: Record<TaskStatus, Task[]> = { todo: [], in_progress: [], waiting: [], done: [], cancelled: [] }
    for (const task of tasks) map[task.status].push(task)
    return map
  }, [tasks])

  const tabCount = (tab: TaskView): number | null => {
    if (!summary) return null
    if (tab === 'today') return summary.todayCount
    if (tab === 'overdue') return summary.overdueCount
    if (tab === 'upcoming') return summary.upcomingCount
    if (tab === 'waiting') return summary.waitingCount
    if (tab === 'all') return summary.openTotal
    return null
  }

  const emptyHint: Record<TaskView, string> = {
    today: '今天没有到期的待办。可以新建一条任务，或把截止时间放在今天。',
    overdue: '没有逾期任务，节奏保持得不错。',
    upcoming: '未来 7 天没有到期任务。',
    waiting: '没有等待中的任务。客户或采购回复没到，可以先记到这里。',
    done: '还没有已完成的任务。',
    all: '当前条件下没有任务。'
  }

  return (
<PageTemplate
      variant="list"
        eyebrow="WORK CENTER"
        title="任务中心"
        description="把项目、采购、资料里的待办集中到一处 · 所有改动实时写入本地数据库"
        actions={
          <>
            <div className="flex rounded-ctl border border-line bg-[#0b1b2a] p-0.5">
              <button
                type="button"
                className={`h-7 rounded-[6px] px-3 text-[12px] transition-colors ${
                  mode === 'list' ? 'bg-[rgba(53,208,223,0.16)] font-medium text-slate-900' : 'text-slate-500 hover:text-slate-800'
                }`}
                onClick={() => setMode('list')}
              >
                列表
              </button>
              <button
                type="button"
                className={`h-7 rounded-[6px] px-3 text-[12px] transition-colors ${
                  mode === 'board' ? 'bg-[rgba(53,208,223,0.16)] font-medium text-slate-900' : 'text-slate-500 hover:text-slate-800'
                }`}
                onClick={() => setMode('board')}
              >
                看板
              </button>
            </div>
            <button type="button" className="btn" onClick={() => reload()} disabled={loading}>
              {loading ? '刷新中…' : '刷新'}
            </button>
          </>
        }
      
    >

      {/* 快速新建 */}
      <form onSubmit={(event) => void createQuick(event)} className="tech-panel flex flex-wrap items-center gap-2 p-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl border border-line bg-[#0b1b2a] text-brand">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </span>
        <input
          ref={quickInputRef}
          value={quickTitle}
          onChange={(event) => setQuickTitle(event.target.value)}
          maxLength={200}
          placeholder="快速新建任务：写下要做什么，回车保存…"
          aria-label="快速新建任务标题"
          className="input min-w-[220px] flex-1"
        />
        <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
          <span className="shrink-0">截止</span>
          <input
            type="datetime-local"
            value={quickDue}
            onChange={(event) => setQuickDue(event.target.value)}
            aria-label="截止时间"
            className="input h-8 w-[178px] text-[12px]"
          />
        </label>
        <select
          value={quickPriority}
          onChange={(event) => setQuickPriority(event.target.value as TaskPriority)}
          aria-label="优先级"
          className="input h-8 w-[88px]"
        >
          {PRIORITIES.map((item) => (
            <option key={item} value={item}>
              {PRIORITY_LABELS[item]}
            </option>
          ))}
        </select>
        <button type="submit" className="btn-primary h-8" disabled={creating || !quickTitle.trim()}>
          {creating ? '添加中…' : '添加任务'}
        </button>
      </form>

      {/* 视图切换 + 筛选 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {VIEW_TABS.map((tab) => {
            const count = tabCount(tab)
            const active = mode === 'list' && view === tab
            return (
              <button
                key={tab}
                type="button"
                onClick={() => switchView(tab)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-ctl border px-3 text-[12.5px] transition-colors ${
                  active
                    ? 'border-[rgba(53,208,223,0.42)] bg-[rgba(53,208,223,0.12)] font-medium text-slate-900'
                    : 'border-transparent text-slate-500 hover:bg-white/5 hover:text-slate-800'
                }`}
              >
                {VIEW_LABELS[tab]}
                {count !== null && (tab !== 'all' || count > 0) ? (
                  <span
                    className={`num rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                      tab === 'overdue' && count > 0 ? 'bg-[#f06b78]/20 text-[#ffb4bc]' : 'bg-[#0b1b2a] text-slate-500'
                    }`}
                  >
                    {count}
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
        <div className="relative">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.6-3.6" strokeLinecap="round" />
          </svg>
          <input
            value={kwInput}
            onChange={(event) => setKwInput(event.target.value)}
            placeholder="筛选任务标题或说明"
            aria-label="筛选任务"
            className="input h-8 w-[210px] pl-8 text-[12px]"
          />
        </div>
      </div>

      {error ? (
        <div className="flex items-center justify-between gap-3 rounded-ctl border border-[#f06b78]/40 bg-[#f06b78]/10 px-3 py-2.5 text-[12px] text-[#ffb4bc]">
          <span>读取任务失败：{error}</span>
          <button type="button" className="btn h-7" onClick={() => reload()}>
            重试
          </button>
        </div>
      ) : null}

      {mode === 'board' ? (
        <div className="overflow-x-auto pb-1">
          <div className="grid min-w-[880px] grid-cols-4 gap-3">
            {BOARD_COLUMNS.map((column) => {
              const list = grouped[column.status]
              return (
                <div key={column.status} className="rounded-card border border-line/80 bg-[#0b1b2a]/55 p-2.5">
                  <div className="mb-2 flex items-center justify-between px-1">
                    <div className="flex items-center gap-2 text-[12.5px] font-medium text-slate-800">
                      <span className={`h-2 w-2 rounded-full ${column.dot}`} />
                      {column.title}
                    </div>
                    <span className="num rounded-full bg-[#10283d] px-2 py-0.5 text-[11px] text-slate-500">{list.length}</span>
                  </div>
                  <div className="min-h-[160px] space-y-2">
                    {list.length === 0 ? (
                      <div className="rounded-ctl border border-dashed border-line/70 px-2 py-5 text-center text-[11px] text-slate-400">
                        暂无任务
                      </div>
                    ) : (
                      list.map((task) => {
                        const overdue = isOverdue(task, now)
                        return (
                          <div
                            key={task.id}
                            className="rounded-ctl border border-line/70 bg-[#10283d] p-2.5 transition-colors hover:border-brand/40"
                          >
                            <button type="button" className="block w-full text-left" onClick={() => openDetail(task.id)}>
                              <div className="flex items-start justify-between gap-2">
                                <span className={`text-[12.5px] leading-[18px] ${task.status === 'done' ? 'text-slate-400 line-through' : 'font-medium text-slate-800'}`}>
                                  {task.title}
                                </span>
                                {task.starred ? <span className="shrink-0 text-[12px] text-[#f2b84b]">★</span> : null}
                              </div>
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                                <span className={priorityChip(task.priority)}>{PRIORITY_LABELS[task.priority]}</span>
                                <span className="chip chip-muted">{TASK_TYPE_LABELS[task.taskType]}</span>
                                <span className={overdue ? 'text-[#ff9aa5]' : 'text-slate-400'}>{formatDue(task.dueAt, now)}</span>
                              </div>
                              {task.projectCode ? (
                                <div className="num mt-1.5 truncate text-[10.5px] text-slate-400">{task.projectCode}</div>
                              ) : null}
                            </button>
                            <div className="mt-2 flex items-center gap-1.5 border-t border-line/60 pt-2">
                              {task.status === 'todo' ? (
                                <button
                                  type="button"
                                  className="btn h-6 px-2 text-[11px]"
                                  disabled={busyId === task.id}
                                  onClick={() => void setStatus(task, 'in_progress')}
                                >
                                  开始
                                </button>
                              ) : null}
                              {task.status !== 'done' ? (
                                <button
                                  type="button"
                                  className="btn h-6 px-2 text-[11px]"
                                  disabled={busyId === task.id}
                                  onClick={() => void setStatus(task, 'done')}
                                >
                                  完成
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="btn h-6 px-2 text-[11px]"
                                  disabled={busyId === task.id}
                                  onClick={() => void setStatus(task, 'todo')}
                                >
                                  重开
                                </button>
                              )}
                              <button type="button" className="btn-ghost ml-auto h-6 px-2 text-[11px]" onClick={() => openDetail(task.id)}>
                                详情
                              </button>
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ) : loading && tasks.length === 0 ? (
        <div className="space-y-2">
          {[0, 1, 2, 3, 4].map((item) => (
            <div key={item} className="skeleton h-[62px] w-full" />
          ))}
        </div>
      ) : activeTasks.length === 0 ? (
        <div className="tech-panel flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-[#0b1b2a] text-brand">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M5 12.5l4.2 4.2L19 6.8" />
            </svg>
          </div>
          <div className="text-[13px] font-medium text-slate-800">{keyword ? '没有匹配当前筛选的任务' : emptyHint[view]}</div>
          {keyword ? (
            <button type="button" className="btn mt-1 h-7 text-[12px]" onClick={() => setKwInput('')}>
              清空筛选
            </button>
          ) : (
            <div className="text-[12px] text-slate-400">在上方输入标题并回车即可新建；也可以从「快速收件箱」把随手记转为任务。</div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {activeTasks.map((task) => {
            const active = task.status === 'todo' || task.status === 'in_progress' || task.status === 'waiting'
            const overdue = isOverdue(task, now)
            const done = task.status === 'done' || task.status === 'cancelled'
            return (
              <div
                key={task.id}
                className={`group flex items-start gap-3 rounded-card border px-3 py-2.5 transition-all ${
                  overdue ? 'border-[#f06b78]/35 bg-[#1a1c2a]/70' : 'border-line/70 bg-[#0b1b2a]/55'
                } hover:border-brand/45 hover:bg-[#0f2438]`}
              >
                <button
                  type="button"
                  onClick={() => toggleDone(task)}
                  disabled={busyId === task.id}
                  aria-label={done ? '重新打开任务' : '标记任务完成'}
                  title={done ? '重新打开' : '标记完成'}
                  className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors ${
                    done
                      ? 'border-[#31c48d] bg-[#31c48d]/20 text-[#7ee2b8]'
                      : 'border-[#3d5f7c] text-transparent hover:border-brand hover:text-brand'
                  }`}
                >
                  <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                    <path d="M2 6.2l2.6 2.6L10 3.2" />
                  </svg>
                </button>

                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => openDetail(task.id)}>
                  <div className="flex items-center gap-2">
                    <span className={`truncate text-[13px] ${done ? 'text-slate-400 line-through' : 'font-medium text-slate-800'}`}>
                      {task.title}
                    </span>
                    {task.starred ? <span className="shrink-0 text-[12px] text-[#f2b84b]" title="已星标">★</span> : null}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                    <span className={priorityChip(task.priority)}>{PRIORITY_LABELS[task.priority]}</span>
                    <span className="chip chip-muted">{TASK_TYPE_LABELS[task.taskType]}</span>
                    <span className={overdue ? 'font-medium text-[#ff9aa5]' : done ? 'text-slate-400' : 'text-slate-500'}>
                      {formatDue(task.dueAt, now)}
                      {overdue ? ' · 已逾期' : ''}
                    </span>
                    {task.projectCode ? (
                      <button
                        type="button"
                        className="num max-w-[180px] truncate text-brand hover:underline"
                        title={`${task.projectCode} · ${task.projectName ?? ''}`}
                        onClick={(event) => {
                          event.stopPropagation()
                          if (task.projectId) navigate(`/projects/${task.projectId}`)
                        }}
                      >
                        {task.projectCode}
                      </button>
                    ) : null}
                    {task.sourceModule === 'inbox' ? <span className="text-slate-400">来自收件箱</span> : null}
                    {task.status === 'waiting' ? <span className="text-[#b7aaff]">等待中</span> : null}
                  </div>
                  {task.description ? (
                    <div className="mt-1.5 line-clamp-2 max-w-[820px] text-[11.5px] leading-[18px] text-slate-500">
                      {task.description}
                    </div>
                  ) : null}
                </button>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    title={task.starred ? '取消星标' : '星标'}
                    aria-label={task.starred ? '取消星标' : '星标'}
                    className={`flex h-7 w-7 items-center justify-center rounded-ctl text-[13px] transition-colors hover:bg-white/10 ${
                      task.starred ? 'text-[#f2b84b]' : 'text-slate-400 hover:text-[#f2b84b]'
                    }`}
                    onClick={() => void toggleStar(task)}
                  >
                    {task.starred ? '★' : '☆'}
                  </button>
                  {active ? (
                    <button
                      type="button"
                      className="btn h-7 px-2 text-[11px]"
                      title="截止时间顺延 1 天"
                      disabled={busyId === task.id}
                      onClick={() => void snooze(task)}
                    >
                      延后 1 天
                    </button>
                  ) : null}
                  <button type="button" className="btn-ghost h-7 px-2 text-[11px]" onClick={() => openDetail(task.id)}>
                    详情
                  </button>
                </div>
              </div>
            )
          })}
          <div className="pt-1 text-[11px] text-slate-400">
            当前显示 {activeTasks.length} 条{keyword ? `（筛选：${keyword}）` : ''} · 点击任务标题查看详情与操作记录
          </div>
        </div>
      )}

      {focusId ? (
        <TaskDetailDrawer
          taskId={focusId}
          projects={projects}
          onClose={closeDetail}
          onChanged={afterMutation}
          onDeleted={afterMutation}
        />
      ) : null}
    </PageTemplate>
  )
}