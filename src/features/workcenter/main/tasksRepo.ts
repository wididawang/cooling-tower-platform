import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import type {
  CalendarEntry,
  Task,
  TaskEvent,
  TaskInput,
  TaskPatch,
  TaskPriority,
  TaskQuery,
  TaskStatus,
  TaskType,
  WorkcenterSummary
} from '@features/workcenter/types'

export const TASK_TYPES: TaskType[] = ['general', 'project', 'tech', 'purchase', 'document', 'inspection', 'service']
export const TASK_PRIORITIES: TaskPriority[] = ['low', 'medium', 'high', 'urgent']
export const TASK_STATUSES: TaskStatus[] = ['todo', 'in_progress', 'waiting', 'done', 'cancelled']
const OPEN_STATUSES: TaskStatus[] = ['todo', 'in_progress', 'waiting']

interface TaskRow {
  id: string
  title: string
  description: string | null
  task_type: string
  priority: string
  status: string
  start_at: string | null
  due_at: string | null
  completed_at: string | null
  project_id: string | null
  project_code?: string | null
  project_name?: string | null
  source_module: string | null
  source_ref: string | null
  owner_label: string
  starred: number
  created_at: string
  updated_at: string
}

function mapTask(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    taskType: (TASK_TYPES.includes(row.task_type as TaskType) ? row.task_type : 'general') as TaskType,
    priority: (TASK_PRIORITIES.includes(row.priority as TaskPriority) ? row.priority : 'medium') as TaskPriority,
    status: (TASK_STATUSES.includes(row.status as TaskStatus) ? row.status : 'todo') as TaskStatus,
    startAt: row.start_at,
    dueAt: row.due_at,
    completedAt: row.completed_at,
    projectId: row.project_id,
    projectCode: row.project_code ?? null,
    projectName: row.project_name ?? null,
    sourceModule: row.source_module,
    sourceRef: row.source_ref,
    ownerLabel: row.owner_label,
    starred: Number(row.starred) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function cleanTitle(value: unknown): string {
  const title = typeof value === 'string' ? value.trim() : ''
  if (!title) throw new AppError('任务标题不能为空')
  if (title.length > 200) throw new AppError('任务标题不能超过 200 个字')
  return title
}

function cleanOptionalText(value: unknown, max: number, label: string): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new AppError(`${label}格式不正确`)
  const text = value.trim()
  if (!text) return null
  if (text.length > max) throw new AppError(`${label}不能超过 ${max} 个字`)
  return text
}

function cleanIso(value: unknown, label: string): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') throw new AppError(`${label}格式不正确`)
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new AppError(`${label}不是有效时间`)
  return date.toISOString()
}

function assertEnum<T extends string>(value: unknown, allowed: T[], label: string): T {
  if (typeof value === 'string' && allowed.includes(value as T)) return value as T
  throw new AppError(`${label}不合法`)
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** 本地时区某天 00:00（返回 Date；转 ISO 入库比较） */
export function localDayStart(now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
}

export function localDayEnd(now: Date = new Date()): Date {
  const start = localDayStart(now)
  return new Date(start.getTime() + 24 * 60 * 60 * 1000)
}

export function localDateKey(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function dayBounds(now: Date): { startIso: string; endIso: string; sevenDayEndIso: string; nowIso: string } {
  const start = localDayStart(now)
  const end = localDayEnd(now)
  const sevenDayEnd = new Date(start.getTime() + 8 * 24 * 60 * 60 * 1000)
  return {
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    sevenDayEndIso: sevenDayEnd.toISOString(),
    nowIso: now.toISOString()
  }
}

function getTaskRow(id: string): TaskRow {
  const row = getDb()
    .prepare(
      `SELECT t.*, p.code AS project_code, p.name AS project_name
       FROM tasks t LEFT JOIN projects p ON p.id = t.project_id AND p.deleted_at IS NULL
       WHERE t.id = ? AND t.deleted_at IS NULL`
    )
    .get(id) as unknown as TaskRow | undefined
  if (!row) throw new AppError('任务不存在或已删除')
  return row
}

function writeEvent(taskId: string, action: string, detail: string | null, at: string): void {
  getDb()
    .prepare('INSERT INTO task_events (task_id, action, detail, created_at) VALUES (?, ?, ?, ?)')
    .run(taskId, action, detail, at)
}

export function getTask(id: string): Task {
  return mapTask(getTaskRow(id))
}

export function createTask(input: TaskInput, now: Date = new Date()): Task {
  const title = cleanTitle(input.title)
  const description = cleanOptionalText(input.description, 4000, '任务说明')
  const taskType = input.taskType === undefined ? 'general' : assertEnum(input.taskType, TASK_TYPES, '任务类型')
  const priority = input.priority === undefined ? 'medium' : assertEnum(input.priority, TASK_PRIORITIES, '优先级')
  const status = input.status === undefined ? 'todo' : assertEnum(input.status, TASK_STATUSES, '任务状态')
  const startAt = cleanIso(input.startAt, '开始时间')
  const dueAt = cleanIso(input.dueAt, '截止时间')
  const projectId = cleanOptionalText(input.projectId, 100, '关联项目')
  const sourceModule = cleanOptionalText(input.sourceModule, 40, '来源模块')
  const sourceRef = cleanOptionalText(input.sourceRef, 120, '来源编号')
  const nowIso = now.toISOString()
  const id = randomUUID()

  const tx = getDb().transaction(() => {
    getDb()
      .prepare(
        `INSERT INTO tasks
          (id, title, description, task_type, priority, status, start_at, due_at, completed_at,
           project_id, source_module, source_ref, owner_label, starred, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '我', ?, ?, ?)`
      )
      .run(
        id,
        title,
        description,
        taskType,
        priority,
        status,
        startAt,
        dueAt,
        status === 'done' ? nowIso : null,
        projectId,
        sourceModule,
        sourceRef,
        input.starred ? 1 : 0,
        nowIso,
        nowIso
      )
    writeEvent(id, 'created', `新建任务「${title}」`, nowIso)
  })
  tx()
  return getTask(id)
}

export function updateTask(patch: TaskPatch, now: Date = new Date()): Task {
  const current = getTaskRow(patch.id)
  const nowIso = now.toISOString()
  const changes: string[] = []
  const sets: string[] = []
  const params: (string | number | null)[] = []

  const assign = (column: string, value: string | number | null, label: string): void => {
    sets.push(`${column} = ?`)
    params.push(value)
    changes.push(label)
  }

  if (patch.title !== undefined) {
    const title = cleanTitle(patch.title)
    if (title !== current.title) assign('title', title, '标题')
  }
  if (patch.description !== undefined) {
    const description = cleanOptionalText(patch.description, 4000, '任务说明')
    if (description !== current.description) assign('description', description, '说明')
  }
  if (patch.taskType !== undefined) {
    const taskType = assertEnum(patch.taskType, TASK_TYPES, '任务类型')
    if (taskType !== current.task_type) assign('task_type', taskType, '类型')
  }
  if (patch.priority !== undefined) {
    const priority = assertEnum(patch.priority, TASK_PRIORITIES, '优先级')
    if (priority !== current.priority) assign('priority', priority, '优先级')
  }
  if (patch.startAt !== undefined) {
    const startAt = cleanIso(patch.startAt, '开始时间')
    if (startAt !== current.start_at) assign('start_at', startAt, '开始时间')
  }
  if (patch.dueAt !== undefined) {
    const dueAt = cleanIso(patch.dueAt, '截止时间')
    if (dueAt !== current.due_at) assign('due_at', dueAt, '截止时间')
  }
  if (patch.projectId !== undefined) {
    const projectId = cleanOptionalText(patch.projectId, 100, '关联项目')
    if (projectId !== current.project_id) assign('project_id', projectId, '关联项目')
  }
  if (patch.starred !== undefined) {
    const starred = patch.starred ? 1 : 0
    if (starred !== Number(current.starred)) assign('starred', starred, '星标')
  }

  let statusChangedTo: TaskStatus | null = null
  if (patch.status !== undefined) {
    const status = assertEnum(patch.status, TASK_STATUSES, '任务状态')
    if (status !== current.status) {
      statusChangedTo = status
      assign('status', status, '状态')
      if (status === 'done') {
        sets.push('completed_at = ?')
        params.push(nowIso)
      } else if (current.status === 'done' || status === 'cancelled') {
        sets.push('completed_at = ?')
        params.push(null)
      }
    }
  }

  if (sets.length === 0) return mapTask(current)
  sets.push('updated_at = ?')
  params.push(nowIso)
  params.push(patch.id)

  const tx = getDb().transaction(() => {
    getDb().prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...params)
    const detail = statusChangedTo
      ? `${current.status} → ${statusChangedTo}${changes.length > 1 ? `；变更：${changes.join('、')}` : ''}`
      : `变更：${changes.join('、')}`
    writeEvent(patch.id, statusChangedTo ? 'status' : 'updated', detail, nowIso)
  })
  tx()
  return getTask(patch.id)
}

export function setTaskStatus(id: string, status: TaskStatus, now: Date = new Date()): Task {
  return updateTask({ id, status }, now)
}

/** 延后任务：未完成的旧截止时间早于现在时，从当前时间起算；否则在原截止时间上顺延 */
export function snoozeTask(id: string, days = 1, now: Date = new Date()): Task {
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new AppError('延期天数只能是 1–365 的整数')
  const current = getTaskRow(id)
  const currentDue = current.due_at ? new Date(current.due_at) : null
  const base =
    currentDue && !Number.isNaN(currentDue.getTime()) && currentDue.getTime() > now.getTime()
      ? currentDue
      : now
  const next = new Date(base.getTime() + days * 24 * 60 * 60 * 1000)
  const nowIso = now.toISOString()
  const tx = getDb().transaction(() => {
    getDb()
      .prepare('UPDATE tasks SET due_at = ?, updated_at = ? WHERE id = ?')
      .run(next.toISOString(), nowIso, id)
    writeEvent(id, 'snoozed', `延期 ${days} 天，截止 ${next.toISOString()}`, nowIso)
  })
  tx()
  return getTask(id)
}

export function removeTask(id: string, now: Date = new Date()): void {
  const current = getTaskRow(id)
  const nowIso = now.toISOString()
  const tx = getDb().transaction(() => {
    getDb().prepare('UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ?').run(nowIso, nowIso, id)
    writeEvent(id, 'deleted', `删除任务「${current.title}」（软删除保留日志）`, nowIso)
  })
  tx()
}

export function listTaskEvents(taskId: string): TaskEvent[] {
  const rows = getDb()
    .prepare('SELECT id, task_id, action, detail, created_at FROM task_events WHERE task_id = ? ORDER BY created_at DESC, id DESC LIMIT 200')
    .all(taskId) as unknown as { id: number; task_id: string; action: string; detail: string | null; created_at: string }[]
  return rows.map((row) => ({
    id: Number(row.id),
    taskId: row.task_id,
    action: row.action,
    detail: row.detail,
    createdAt: row.created_at
  }))
}

function openPlaceholders(): string {
  return OPEN_STATUSES.map(() => '?').join(', ')
}

export function listTasks(query: TaskQuery = {}, now: Date = new Date()): Task[] {
  const db = getDb()
  const bounds = dayBounds(now)
  const view = query.view ?? 'all'
  const where: string[] = ['t.deleted_at IS NULL']
  const params: (string | number)[] = []

  switch (view) {
    case 'today':
      where.push(`t.status IN (${openPlaceholders()})`, 't.due_at IS NOT NULL', 't.due_at >= ?', 't.due_at < ?')
      params.push(...OPEN_STATUSES, bounds.startIso, bounds.endIso)
      break
    case 'overdue':
      where.push(`t.status IN (${openPlaceholders()})`, 't.due_at IS NOT NULL', 't.due_at < ?')
      params.push(...OPEN_STATUSES, bounds.nowIso)
      break
    case 'upcoming':
      where.push(
        `t.status IN (${openPlaceholders()})`,
        't.due_at IS NOT NULL',
        't.due_at >= ?',
        't.due_at < ?'
      )
      params.push(...OPEN_STATUSES, bounds.endIso, bounds.sevenDayEndIso)
      break
    case 'waiting':
      where.push("t.status = 'waiting'")
      break
    case 'done':
      where.push("t.status IN ('done', 'cancelled')")
      break
    default:
      break
  }

  if (query.status) {
    where.push('t.status = ?')
    params.push(assertEnum(query.status, TASK_STATUSES, '任务状态'))
  }
  if (query.projectId) {
    where.push('t.project_id = ?')
    params.push(query.projectId)
  }
  if (query.from) {
    where.push('t.due_at IS NOT NULL AND t.due_at >= ?')
    params.push(cleanIso(query.from, '起始时间') as string)
  }
  if (query.to) {
    where.push('t.due_at IS NOT NULL AND t.due_at < ?')
    params.push(cleanIso(query.to, '结束时间') as string)
  }
  if (query.keyword?.trim()) {
    const kw = `%${query.keyword.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`
    where.push("(t.title LIKE ? ESCAPE '\\' OR IFNULL(t.description, '') LIKE ? ESCAPE '\\')")
    params.push(kw, kw)
  }

  const limit = Math.max(1, Math.min(500, Math.floor(query.limit ?? 200)))
  const order =
    view === 'done'
      ? 'COALESCE(t.completed_at, t.updated_at) DESC, t.created_at DESC'
      : `CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
         CASE WHEN t.due_at IS NULL THEN 1 ELSE 0 END, t.due_at ASC, t.created_at DESC`

  const rows = db
    .prepare(
      `SELECT t.*, p.code AS project_code, p.name AS project_name
       FROM tasks t LEFT JOIN projects p ON p.id = t.project_id AND p.deleted_at IS NULL
       WHERE ${where.join(' AND ')}
       ORDER BY ${order}
       LIMIT ?`
    )
    .all(...params, limit) as unknown as TaskRow[]
  return rows.map(mapTask)
}

export function getWorkcenterSummary(now: Date = new Date()): WorkcenterSummary {
  const db = getDb()
  const bounds = dayBounds(now)
  const count = (sql: string, ...params: (string | number)[]): number => {
    const row = db.prepare(sql).get(...params) as unknown as { n: number } | undefined
    return Number(row?.n ?? 0)
  }
  const open = openPlaceholders()
  return {
    todayCount: count(
      `SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NULL AND status IN (${open}) AND due_at >= ? AND due_at < ?`,
      ...OPEN_STATUSES,
      bounds.startIso,
      bounds.endIso
    ),
    overdueCount: count(
      `SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NULL AND status IN (${open}) AND due_at IS NOT NULL AND due_at < ?`,
      ...OPEN_STATUSES,
      bounds.nowIso
    ),
    upcomingCount: count(
      `SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NULL AND status IN (${open}) AND due_at >= ? AND due_at < ?`,
      ...OPEN_STATUSES,
      bounds.endIso,
      bounds.sevenDayEndIso
    ),
    waitingCount: count("SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NULL AND status = 'waiting'"),
    inboxCount: count("SELECT COUNT(*) AS n FROM inbox_items WHERE status = 'inbox'"),
    doneTodayCount: count(
      `SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NULL AND status = 'done' AND completed_at >= ? AND completed_at < ?`,
      bounds.startIso,
      bounds.endIso
    ),
    openTotal: count('SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NULL AND status IN (\'todo\', \'in_progress\', \'waiting\')')
  }
}

/** 日历条目：任务截止 + 采购单下单/交货日期（全部真实数据；没有日期的记录不编造日期） */
export function listCalendarEntries(fromIso: string, toIso: string): CalendarEntry[] {
  const from = cleanIso(fromIso, '起始时间')
  const to = cleanIso(toIso, '结束时间')
  if (!from || !to) throw new AppError('日历时间范围不能为空')
  if (from >= to) throw new AppError('日历时间范围不正确')
  const db = getDb()
  const entries: CalendarEntry[] = []

  const tasks = db
    .prepare(
      `SELECT id, title, status, priority, due_at, description FROM tasks
       WHERE deleted_at IS NULL AND due_at IS NOT NULL AND due_at >= ? AND due_at < ?
       ORDER BY due_at ASC`
    )
    .all(from, to) as unknown as {
    id: string
    title: string
    status: string
    priority: string
    due_at: string
    description: string | null
  }[]
  for (const row of tasks) {
    entries.push({
      id: `task-${row.id}`,
      kind: 'task',
      title: row.title,
      date: localDateKey(row.due_at),
      status: row.status,
      priority: (TASK_PRIORITIES.includes(row.priority as TaskPriority) ? row.priority : 'medium') as TaskPriority,
      subtitle: row.description,
      route: `/tasks?focus=${encodeURIComponent(row.id)}`
    })
  }

  const fromDate = localDateKey(from)
  const toDate = localDateKey(new Date(new Date(to).getTime() - 1))
  const orders = db
    .prepare(
      `SELECT id, code, model, customer, status, order_date, ship_date FROM purchase_orders
       WHERE deleted_at IS NULL
         AND ((order_date IS NOT NULL AND order_date >= ? AND order_date <= ?)
           OR (ship_date IS NOT NULL AND ship_date >= ? AND ship_date <= ?))
       ORDER BY COALESCE(ship_date, order_date) ASC`
    )
    .all(fromDate, toDate, fromDate, toDate) as unknown as {
    id: string
    code: string
    model: string
    customer: string | null
    status: string
    order_date: string | null
    ship_date: string | null
  }[]
  for (const row of orders) {
    const subtitle = [row.model, row.customer].filter(Boolean).join(' · ')
    if (row.order_date && row.order_date >= fromDate && row.order_date <= toDate) {
      entries.push({
        id: `purchase-order-${row.id}`,
        kind: 'purchase',
        title: `${row.code} 下单`,
        date: row.order_date,
        status: row.status,
        priority: null,
        subtitle,
        route: '/bom'
      })
    }
    if (row.ship_date && row.ship_date >= fromDate && row.ship_date <= toDate) {
      entries.push({
        id: `purchase-ship-${row.id}`,
        kind: 'purchase',
        title: `${row.code} 交货`,
        date: row.ship_date,
        status: row.status,
        priority: null,
        subtitle,
        route: '/bom'
      })
    }
  }
  const milestones = db
    .prepare(
      `SELECT m.id, m.title, m.status, m.due_date, m.risk_note, p.code AS project_code, p.name AS project_name
       FROM project_milestones m LEFT JOIN projects p ON p.id = m.project_id
       WHERE m.due_date IS NOT NULL AND m.due_date >= ? AND m.due_date <= ?
       ORDER BY m.due_date ASC`
    )
    .all(fromDate, toDate) as unknown as {
    id: string
    title: string
    status: string
    due_date: string
    risk_note: string | null
    project_code: string | null
    project_name: string | null
  }[]
  for (const row of milestones) {
    entries.push({
      id: `milestone-${row.id}`,
      kind: 'milestone',
      title: `里程碑：${row.title}`,
      date: row.due_date,
      status: row.status,
      priority: null,
      subtitle: [row.project_code, row.project_name, row.risk_note].filter(Boolean).join(' · ') || null,
      route: '/milestones'
    })
  }

  const inspections = db
    .prepare(
      `SELECT q.id, q.title, q.status, q.planned_date, p.code AS project_code, p.name AS project_name
       FROM quality_inspections q LEFT JOIN projects p ON p.id = q.project_id
       WHERE q.planned_date IS NOT NULL AND q.planned_date >= ? AND q.planned_date <= ?
       ORDER BY q.planned_date ASC`
    )
    .all(fromDate, toDate) as unknown as {
    id: string
    title: string
    status: string
    planned_date: string
    project_code: string | null
    project_name: string | null
  }[]
  for (const row of inspections) {
    entries.push({
      id: `quality-${row.id}`,
      kind: 'quality',
      title: `质检：${row.title}`,
      date: row.planned_date,
      status: row.status,
      priority: null,
      subtitle: [row.project_code, row.project_name].filter(Boolean).join(' · ') || null,
      route: '/quality'
    })
  }

  const revisits = db
    .prepare(
      `SELECT w.id, w.title, w.status, w.revisit_due, e.customer_name, e.serial_no
       FROM after_sales_work_orders w LEFT JOIN after_sales_equipment e ON e.id = w.equipment_id
       WHERE w.revisit_due IS NOT NULL AND w.status <> 'closed' AND w.revisit_due >= ? AND w.revisit_due <= ?
       ORDER BY w.revisit_due ASC`
    )
    .all(fromDate, toDate) as unknown as {
    id: string
    title: string
    status: string
    revisit_due: string
    customer_name: string | null
    serial_no: string | null
  }[]
  for (const row of revisits) {
    entries.push({
      id: `aftersales-${row.id}`,
      kind: 'aftersales',
      title: `售后回访：${row.title}`,
      date: row.revisit_due,
      status: row.status,
      priority: null,
      subtitle: [row.customer_name, row.serial_no].filter(Boolean).join(' · ') || null,
      route: '/aftersales?as.tab=orders'
    })
  }

  return entries.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, 'zh-CN'))
}