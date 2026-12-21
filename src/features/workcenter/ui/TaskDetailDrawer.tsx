import { useCallback, useEffect, useState } from 'react'
import type { Project, Task, TaskEvent, TaskPriority, TaskStatus, TaskType } from '@shared/types'
import { formatDateTime } from '@renderer/utils/format'
import {
  EVENT_ACTION_LABELS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  TASK_TYPE_LABELS,
  formatDue,
  fromLocalInput,
  isOverdue,
  statusChip,
  toLocalInput
} from './labels'
import { runAction } from './actions'

interface Props {
  taskId: string
  projects: Project[]
  onClose: () => void
  onChanged: () => void
  onDeleted: () => void
}

const TASK_TYPES: TaskType[] = ['general', 'project', 'tech', 'purchase', 'document', 'inspection', 'service']
const PRIORITIES: TaskPriority[] = ['low', 'medium', 'high', 'urgent']
const STATUSES: TaskStatus[] = ['todo', 'in_progress', 'waiting', 'done', 'cancelled']

export default function TaskDetailDrawer({ taskId, projects, onClose, onChanged, onDeleted }: Props): JSX.Element {
  const [task, setTask] = useState<Task | null>(null)
  const [events, setEvents] = useState<TaskEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [taskType, setTaskType] = useState<TaskType>('general')
  const [priority, setPriority] = useState<TaskPriority>('medium')
  const [status, setStatus] = useState<TaskStatus>('todo')
  const [dueLocal, setDueLocal] = useState('')
  const [startLocal, setStartLocal] = useState('')
  const [projectId, setProjectId] = useState('')
  const [starred, setStarred] = useState(false)

  const fill = useCallback((next: Task): void => {
    setTask(next)
    setTitle(next.title)
    setDescription(next.description ?? '')
    setTaskType(next.taskType)
    setPriority(next.priority)
    setStatus(next.status)
    setDueLocal(toLocalInput(next.dueAt))
    setStartLocal(toLocalInput(next.startAt))
    setProjectId(next.projectId ?? '')
    setStarred(next.starred)
  }, [])

  const reloadEvents = useCallback(async (): Promise<void> => {
    const response = await window.api.workcenter.taskEvents(taskId)
    if (response.ok) setEvents(response.data)
  }, [taskId])

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const [taskRes, eventRes] = await Promise.all([
        window.api.workcenter.taskDetail(taskId),
        window.api.workcenter.taskEvents(taskId)
      ])
      if (taskRes.ok) {
        fill(taskRes.data)
        setLoadError(null)
        if (eventRes.ok) setEvents(eventRes.data)
      } else {
        setLoadError(taskRes.error)
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : '读取任务失败')
    } finally {
      setLoading(false)
    }
  }, [taskId, fill])

  useEffect(() => {
    setConfirmDelete(false)
    void load()
  }, [load])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const save = async (): Promise<void> => {
    if (!title.trim()) return
    setSaving(true)
    try {
      const updated = await runAction(
        window.api.workcenter.taskUpdate({
          id: taskId,
          title: title.trim(),
          description: description.trim() ? description : null,
          taskType,
          priority,
          status,
          dueAt: fromLocalInput(dueLocal),
          startAt: fromLocalInput(startLocal),
          projectId: projectId || null,
          starred
        }),
        '任务已保存'
      )
      if (updated) {
        fill(updated)
        await reloadEvents()
        onChanged()
      }
    } finally {
      setSaving(false)
    }
  }

  const setStatusQuick = async (next: TaskStatus): Promise<void> => {
    setBusy(true)
    try {
      const updated = await runAction(window.api.workcenter.taskSetStatus(taskId, next), `已标记为「${STATUS_LABELS[next]}」`)
      if (updated) {
        fill(updated)
        await reloadEvents()
        onChanged()
      }
    } finally {
      setBusy(false)
    }
  }

  const snooze = async (days: number): Promise<void> => {
    setBusy(true)
    try {
      const updated = await runAction(window.api.workcenter.taskSnooze(taskId, days), `已延期 ${days} 天`)
      if (updated) {
        fill(updated)
        await reloadEvents()
        onChanged()
      }
    } finally {
      setBusy(false)
    }
  }

  const confirmRemove = async (): Promise<void> => {
    setBusy(true)
    try {
      const response = await window.api.workcenter.taskRemove(taskId)
      if (response.ok) {
        onDeleted()
        onClose()
      } else {
        setConfirmDelete(false)
        await runAction(Promise.resolve(response))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex justify-end bg-[#020912]/65 backdrop-blur-[2px]" onMouseDown={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="任务详情"
        className="flex h-full w-[480px] max-w-[94vw] flex-col border-l border-line bg-[#0d2136] shadow-pop animate-page-in"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-line bg-[#0b1d2d] px-4">
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-semibold text-slate-900">任务详情</span>
            {task ? <span className={`${statusChip(task.status)} !text-[10px]`}>{STATUS_LABELS[task.status]}</span> : null}
          </div>
          <button
            type="button"
            aria-label="关闭任务详情"
            className="flex h-7 w-7 items-center justify-center rounded-ctl text-slate-400 transition-colors hover:bg-white/10 hover:text-slate-900"
            onClick={onClose}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M1 1l10 10M11 1L1 11" stroke="currentColor" strokeWidth="1.4" />
            </svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {loading ? (
            <div className="space-y-3">
              <div className="skeleton h-8 w-full" />
              <div className="skeleton h-24 w-full" />
              <div className="grid grid-cols-2 gap-3">
                <div className="skeleton h-8" />
                <div className="skeleton h-8" />
              </div>
              <div className="skeleton h-20 w-full" />
            </div>
          ) : loadError ? (
            <div className="rounded-ctl border border-[#f06b78]/40 bg-[#f06b78]/10 px-3 py-3 text-[12px] text-[#ffb4bc]">
              {loadError}
              <button type="button" className="btn ml-3 h-7" onClick={() => void load()}>
                重试
              </button>
            </div>
          ) : task ? (
            <div className="space-y-4">
              <div>
                <label className="label" htmlFor="task-detail-title">
                  任务标题
                </label>
                <input
                  id="task-detail-title"
                  className="input"
                  value={title}
                  maxLength={200}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </div>

              <div>
                <label className="label" htmlFor="task-detail-desc">
                  任务说明
                </label>
                <textarea
                  id="task-detail-desc"
                  className="input min-h-[96px] resize-y py-2 leading-5"
                  value={description}
                  maxLength={4000}
                  placeholder="补充图纸号、客户要求、下一步动作…"
                  onChange={(event) => setDescription(event.target.value)}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="task-detail-type">
                    类型
                  </label>
                  <select
                    id="task-detail-type"
                    className="input"
                    value={taskType}
                    onChange={(event) => setTaskType(event.target.value as TaskType)}
                  >
                    {TASK_TYPES.map((item) => (
                      <option key={item} value={item}>
                        {TASK_TYPE_LABELS[item]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="task-detail-priority">
                    优先级
                  </label>
                  <select
                    id="task-detail-priority"
                    className="input"
                    value={priority}
                    onChange={(event) => setPriority(event.target.value as TaskPriority)}
                  >
                    {PRIORITIES.map((item) => (
                      <option key={item} value={item}>
                        {PRIORITY_LABELS[item]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="task-detail-due">
                    截止时间
                  </label>
                  <input
                    id="task-detail-due"
                    type="datetime-local"
                    className="input"
                    value={dueLocal}
                    onChange={(event) => setDueLocal(event.target.value)}
                  />
                </div>
                <div>
                  <label className="label" htmlFor="task-detail-start">
                    开始时间
                  </label>
                  <input
                    id="task-detail-start"
                    type="datetime-local"
                    className="input"
                    value={startLocal}
                    onChange={(event) => setStartLocal(event.target.value)}
                  />
                </div>
              </div>

              <div>
                <label className="label" htmlFor="task-detail-project">
                  关联项目
                </label>
                <select
                  id="task-detail-project"
                  className="input"
                  value={projectId}
                  onChange={(event) => setProjectId(event.target.value)}
                >
                  <option value="">不关联项目</option>
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.code} · {project.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="task-detail-status">
                    状态
                  </label>
                  <select
                    id="task-detail-status"
                    className="input"
                    value={status}
                    onChange={(event) => setStatus(event.target.value as TaskStatus)}
                  >
                    {STATUSES.map((item) => (
                      <option key={item} value={item}>
                        {STATUS_LABELS[item]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <span className="label">标记</span>
                  <button
                    type="button"
                    className={`btn h-8 w-full ${starred ? 'border-[#f2b84b]/60 text-[#f8d48c]' : ''}`}
                    onClick={() => setStarred((value) => !value)}
                  >
                    {starred ? '★ 已星标' : '☆ 星标'}
                  </button>
                </div>
              </div>

              {/* 快捷操作 */}
              <div className="rounded-ctl border border-line bg-[#0b1b2a] p-3">
                <div className="text-[11px] text-slate-400">快捷操作</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {task.status === 'todo' ? (
                    <button type="button" className="btn h-7 text-[12px]" disabled={busy} onClick={() => void setStatusQuick('in_progress')}>
                      开始处理
                    </button>
                  ) : null}
                  {task.status === 'waiting' ? (
                    <button type="button" className="btn h-7 text-[12px]" disabled={busy} onClick={() => void setStatusQuick('in_progress')}>
                      继续处理
                    </button>
                  ) : null}
                  {task.status === 'in_progress' ? (
                    <button type="button" className="btn h-7 text-[12px]" disabled={busy} onClick={() => void setStatusQuick('todo')}>
                      退回待办
                    </button>
                  ) : null}
                  {task.status === 'todo' || task.status === 'in_progress' ? (
                    <button type="button" className="btn h-7 text-[12px]" disabled={busy} onClick={() => void setStatusQuick('waiting')}>
                      等待中
                    </button>
                  ) : null}
                  {task.status !== 'done' && task.status !== 'cancelled' ? (
                    <button type="button" className="btn-primary h-7 text-[12px]" disabled={busy} onClick={() => void setStatusQuick('done')}>
                      标记完成
                    </button>
                  ) : (
                    <button type="button" className="btn h-7 text-[12px]" disabled={busy} onClick={() => void setStatusQuick('todo')}>
                      重新打开
                    </button>
                  )}
                  <button type="button" className="btn h-7 text-[12px]" disabled={busy} onClick={() => void snooze(1)}>
                    延后 1 天
                  </button>
                  <button type="button" className="btn h-7 text-[12px]" disabled={busy} onClick={() => void snooze(3)}>
                    延后 3 天
                  </button>
                </div>
                {task.dueAt ? (
                  <div className={`mt-2 text-[11px] ${isOverdue(task) ? 'text-[#ff9aa5]' : 'text-slate-400'}`}>
                    当前截止：{formatDue(task.dueAt, new Date())}
                    {isOverdue(task) ? ' · 已逾期' : ''}
                  </div>
                ) : null}
              </div>

              {/* 操作记录 */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[12px] font-medium text-slate-700">操作记录</span>
                  <span className="text-[11px] text-slate-400">共 {events.length} 条 · 保留最近 200 条</span>
                </div>
                <div className="rounded-ctl border border-line bg-[#0b1b2a]">
                  {events.length === 0 ? (
                    <div className="px-3 py-3 text-[12px] text-slate-400">暂无操作记录</div>
                  ) : (
                    <div className="max-h-[180px] divide-y divide-[rgba(41,68,90,0.55)] overflow-y-auto">
                      {events.map((event) => (
                        <div key={event.id} className="flex items-start gap-2 px-3 py-2">
                          <span className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />
                          <div className="min-w-0 flex-1">
                            <div className="text-[12px] text-slate-700">{event.detail || EVENT_ACTION_LABELS[event.action] || event.action}</div>
                            <div className="num mt-0.5 text-[10px] text-slate-400">{formatDateTime(event.createdAt)}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="border-t border-line pt-3 text-[11px] leading-5 text-slate-400">
                创建于 <span className="num">{formatDateTime(task.createdAt)}</span> · 更新于{' '}
                <span className="num">{formatDateTime(task.updatedAt)}</span>
                {task.projectCode ? ` · 关联项目 ${task.projectCode}${task.projectName ? ` ${task.projectName}` : ''}` : ''}
              </div>
            </div>
          ) : null}
        </div>

        {task && !loading && !loadError ? (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line bg-[#0c1f31] px-4 py-3">
            {confirmDelete ? (
              <div className="flex items-center gap-2">
                <span className="text-[12px] text-[#ffb4bc]">确认删除任务？</span>
                <button type="button" className="btn-danger h-8" disabled={busy} onClick={() => void confirmRemove()}>
                  确认删除
                </button>
                <button type="button" className="btn-ghost h-8" onClick={() => setConfirmDelete(false)}>
                  取消
                </button>
              </div>
            ) : (
              <>
                <button type="button" className="btn-ghost h-8 text-[12px] text-[#ff9aa5]" onClick={() => setConfirmDelete(true)}>
                  删除任务
                </button>
                <div className="flex items-center gap-2">
                  <button type="button" className="btn h-8" disabled={saving} onClick={onClose}>
                    关闭
                  </button>
                  <button
                    type="button"
                    className="btn-primary h-8"
                    disabled={saving || !title.trim()}
                    onClick={() => void save()}
                  >
                    {saving ? '保存中…' : '保存修改'}
                  </button>
                </div>
              </>
            )}
          </div>
        ) : null}
      </aside>
    </div>
  )
}