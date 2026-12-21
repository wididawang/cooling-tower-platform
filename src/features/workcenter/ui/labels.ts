import type { InboxKind, TaskPriority, TaskStatus, TaskType, TaskView } from '@features/workcenter/types'

export const TASK_TYPE_LABELS: Record<TaskType, string> = {
  general: '日常',
  project: '项目',
  tech: '技术',
  purchase: '采购',
  document: '资料',
  inspection: '质检',
  service: '售后'
}

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: '低',
  medium: '普通',
  high: '高',
  urgent: '紧急'
}

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: '待办',
  in_progress: '进行中',
  waiting: '等待中',
  done: '已完成',
  cancelled: '已取消'
}

export const VIEW_LABELS: Record<TaskView, string> = {
  today: '今日待办',
  overdue: '已逾期',
  upcoming: '未来 7 天',
  waiting: '等待中',
  done: '已完成',
  all: '全部'
}

export const INBOX_KIND_LABELS: Record<InboxKind, string> = {
  note: '随手记',
  issue: '问题',
  idea: '想法',
  customer: '客户',
  file: '资料'
}

export const INBOX_KIND_DEFAULT_TYPE: Record<InboxKind, TaskType> = {
  note: 'general',
  issue: 'tech',
  idea: 'general',
  customer: 'project',
  file: 'document'
}

export const EVENT_ACTION_LABELS: Record<string, string> = {
  created: '新建任务',
  updated: '修改字段',
  status: '变更状态',
  snoozed: '延期',
  deleted: '删除任务'
}

export function priorityChip(priority: TaskPriority): string {
  if (priority === 'urgent') return 'chip chip-danger'
  if (priority === 'high') return 'chip chip-warn'
  if (priority === 'low') return 'chip chip-muted'
  return 'chip chip-blue'
}

export function statusChip(status: TaskStatus): string {
  if (status === 'done') return 'chip chip-ok'
  if (status === 'cancelled') return 'chip chip-muted'
  if (status === 'in_progress') return 'chip chip-cyan'
  if (status === 'waiting') return 'chip chip-purple'
  return 'chip chip-muted'
}

export function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0)
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${dayKey(date)}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

export function fromLocalInput(value: string): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

/** 任务截止时间展示：今天/明天/昨天 + 时:分，其余按 月-日 时:分 */
export function formatDue(iso: string | null, now: Date = new Date()): string {
  if (!iso) return '未设截止'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '未设截止'
  const diff = Math.round((startOfDay(date).getTime() - startOfDay(now).getTime()) / 86400000)
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  if (diff === 0) return `今天 ${time}`
  if (diff === 1) return `明天 ${time}`
  if (diff === -1) return `昨天 ${time}`
  const year = date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()}-`
  return `${year}${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${time}`
}

export function isOverdue(task: { status: TaskStatus; dueAt: string | null }, now: Date = new Date()): boolean {
  if (task.status === 'done' || task.status === 'cancelled' || !task.dueAt) return false
  const time = new Date(task.dueAt).getTime()
  return !Number.isNaN(time) && time < now.getTime()
}

/** 任务/项目等写库后广播，顶栏角标与驾驶舱据此刷新真实计数 */
export function notifyWorkcenterChanged(): void {
  window.dispatchEvent(new CustomEvent('kelde:workcenter-changed'))
}