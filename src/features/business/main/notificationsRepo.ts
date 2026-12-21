import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import type { NotificationItem, NotificationKind, NotificationRules, NotificationSyncResult } from '@features/business/types'
import { getSetting, setSetting } from '@features/settings/main/settingsRepo'

const KINDS: NotificationKind[] = ['task', 'purchase', 'inventory', 'quality', 'service', 'milestone', 'system']

interface NotificationRow {
  id: string
  kind: string
  title: string
  body: string | null
  source_module: string | null
  source_ref: string | null
  route: string | null
  dedupe_key: string
  is_read: number
  muted: number
  snoozed_until: string | null
  invalid: number
  created_at: string
  updated_at: string
}

function mapNotification(row: NotificationRow): NotificationItem {
  return {
    id: row.id,
    kind: (KINDS.includes(row.kind as NotificationKind) ? row.kind : 'system') as NotificationKind,
    title: row.title,
    body: row.body,
    sourceModule: row.source_module,
    sourceRef: row.source_ref,
    route: row.route,
    dedupeKey: row.dedupe_key,
    isRead: Number(row.is_read) === 1,
    muted: Number(row.muted) === 1,
    snoozedUntil: row.snoozed_until,
    invalid: Number(row.invalid) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

interface Candidate {
  kind: NotificationKind
  title: string
  body: string | null
  sourceModule: string
  sourceRef: string
  route: string
  dedupeKey: string
}

function insertCandidate(candidate: Candidate, nowIso: string): boolean {
  const db = getDb()
  const existing = db.prepare('SELECT id, muted FROM notifications WHERE dedupe_key = ?').get(candidate.dedupeKey) as
    | { id: string; muted: number }
    | undefined
  if (existing) {
    // 已存在：源记录恢复后清除失效标记；只刷新未读未静音通知，不重置已读和静音状态
    db.prepare('UPDATE notifications SET invalid = 0 WHERE id = ? AND invalid <> 0').run(existing.id)
    db.prepare(
      `UPDATE notifications SET title = ?, body = ?, route = ?, source_module = ?, source_ref = ?,
              invalid = 0, updated_at = ? WHERE id = ? AND is_read = 0 AND muted = 0`
    ).run(candidate.title, candidate.body, candidate.route, candidate.sourceModule, candidate.sourceRef, nowIso, existing.id)
    return false
  }
  db.prepare(
    `INSERT INTO notifications
      (id, kind, title, body, source_module, source_ref, route, dedupe_key, is_read, muted, snoozed_until, invalid, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, 0, ?, ?)`
  ).run(
    randomUUID(),
    candidate.kind,
    candidate.title,
    candidate.body,
    candidate.sourceModule,
    candidate.sourceRef,
    candidate.route,
    candidate.dedupeKey,
    nowIso,
    nowIso
  )
  return true
}

const DEFAULT_RULES: NotificationRules = {
  enabled: true,
  taskOverdue: true,
  purchaseDue: true,
  lowStock: true,
  quality: true,
  service: true,
  milestone: true,
  approvalTodo: true,
  dailyDigest: true,
  weekendMute: true,
  advanceDays: 3,
  snoozeHours: 24
}

/** 通知规则保存在 settings 表（notifications.rules），默认全部开启 */
export function getNotificationRules(): NotificationRules {
  const raw = getSetting('notifications.rules')
  if (!raw) return { ...DEFAULT_RULES }
  try {
    const parsed = JSON.parse(raw) as Partial<NotificationRules>
    const advanceDays = Number.isFinite(Number(parsed.advanceDays)) ? Math.min(Math.max(Math.trunc(Number(parsed.advanceDays)), 0), 60) : DEFAULT_RULES.advanceDays
    const snoozeHours = Number.isFinite(Number(parsed.snoozeHours)) ? Math.min(Math.max(Math.trunc(Number(parsed.snoozeHours)), 1), 720) : DEFAULT_RULES.snoozeHours
    return {
      enabled: parsed.enabled !== false,
      taskOverdue: parsed.taskOverdue !== false,
      purchaseDue: parsed.purchaseDue !== false,
      lowStock: parsed.lowStock !== false,
      quality: parsed.quality !== false,
      service: parsed.service !== false,
      milestone: parsed.milestone !== false,
      approvalTodo: parsed.approvalTodo !== false,
      dailyDigest: parsed.dailyDigest !== false,
      weekendMute: parsed.weekendMute !== false,
      advanceDays,
      snoozeHours
    }
  } catch {
    return { ...DEFAULT_RULES }
  }
}

export function saveNotificationRules(input: Partial<NotificationRules>): NotificationRules {
  const current = getNotificationRules()
  const next: NotificationRules = {
    enabled: input.enabled ?? current.enabled,
    taskOverdue: input.taskOverdue ?? current.taskOverdue,
    purchaseDue: input.purchaseDue ?? current.purchaseDue,
    lowStock: input.lowStock ?? current.lowStock,
    quality: input.quality ?? current.quality,
    service: input.service ?? current.service,
    milestone: input.milestone ?? current.milestone,
    approvalTodo: input.approvalTodo ?? current.approvalTodo !== false,
    dailyDigest: input.dailyDigest ?? current.dailyDigest !== false,
    weekendMute: input.weekendMute ?? current.weekendMute !== false,
    advanceDays: Number.isFinite(Number(input.advanceDays)) ? Math.min(Math.max(Math.trunc(Number(input.advanceDays)), 0), 60) : current.advanceDays,
    snoozeHours: Number.isFinite(Number(input.snoozeHours)) ? Math.min(Math.max(Math.trunc(Number(input.snoozeHours)), 1), 720) : current.snoozeHours
  }
  setSetting('notifications.rules', JSON.stringify(next))
  return next
}

/** 当前未读且未静音、未失效、不在稍后提醒期的数量，用于侧栏角标 */
export function getUnreadNotificationCount(now: Date = new Date()): number {
  const row = getDb()
    .prepare("SELECT COUNT(*) AS n FROM notifications WHERE is_read = 0 AND muted = 0 AND invalid = 0 AND (snoozed_until IS NULL OR snoozed_until <= ?)")
    .get(now.toISOString()) as { n: number }
  return Number(row.n)
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * 通知规则同步：可重复执行、按 dedupe_key 去重、静音项不新建。
 * 规则全部来自真实业务表，不制造演示通知。
 */
function runNotificationSync(now: Date = new Date()): NotificationSyncResult {
  const db = getDb()
  const nowIso = now.toISOString()
  const today = localDateKey(now)
  const rules = getNotificationRules()
  const advanceMs = rules.advanceDays * 24 * 60 * 60 * 1000
  const plusDays = localDateKey(new Date(now.getTime() + advanceMs))
  const candidates: Candidate[] = []
  if (!rules.enabled) return { created: 0, total: (db.prepare('SELECT COUNT(*) AS n FROM notifications').get() as { n: number }).n }
  if (rules.weekendMute !== false && (now.getDay() === 0 || now.getDay() === 6)) {
    refreshNotificationValidity()
    return { created: 0, total: (db.prepare('SELECT COUNT(*) AS n FROM notifications').get() as { n: number }).n }
  }
  if (rules.dailyDigest !== false) {
    const last = db.prepare("SELECT started_at FROM notification_sync_logs WHERE status = 'success' ORDER BY id DESC LIMIT 1").get() as
      | { started_at: string }
      | undefined
    if (last && localDateKey(new Date(last.started_at)) === today) {
      refreshNotificationValidity()
      return { created: 0, total: (db.prepare('SELECT COUNT(*) AS n FROM notifications').get() as { n: number }).n }
    }
  }

  const overdueTasks = rules.taskOverdue ? db
    .prepare(
      `SELECT id, title, due_at FROM tasks
       WHERE deleted_at IS NULL AND status NOT IN ('done', 'cancelled')
         AND due_at IS NOT NULL AND due_at < ?`
    )
    .all(nowIso) as { id: string; title: string; due_at: string }[] : []
  for (const row of overdueTasks) {
    candidates.push({
      kind: 'task',
      title: `任务逾期：${row.title}`,
      body: `截止时间 ${row.due_at}`,
      sourceModule: 'task',
      sourceRef: row.id,
      route: `/tasks?focus=${encodeURIComponent(row.id)}`,
      dedupeKey: `task-overdue:${row.id}`
    })
  }

  const approvalTasks = rules.approvalTodo !== false ? db
    .prepare(
      `SELECT id, title, due_at FROM tasks
       WHERE deleted_at IS NULL AND status NOT IN ('done', 'cancelled') AND title LIKE '%审批%'`
    )
    .all() as { id: string; title: string; due_at: string | null }[] : []
  for (const row of approvalTasks) {
    candidates.push({
      kind: 'task',
      title: `审批待办：${row.title}`,
      body: row.due_at ? `截止时间 ${row.due_at}` : '等待处理',
      sourceModule: 'task',
      sourceRef: row.id,
      route: `/tasks?focus=${encodeURIComponent(row.id)}`,
      dedupeKey: `approval-todo:${row.id}`
    })
  }

  const deliveries = rules.purchaseDue ? db
    .prepare(
      `SELECT id, material_name, po_no, expected_date FROM purchase_trackings
       WHERE deleted_at IS NULL AND status IN ('pending', 'partial', 'delayed')
         AND expected_date IS NOT NULL AND expected_date <= ?`
    )
    .all(plusDays) as { id: string; material_name: string; po_no: string | null; expected_date: string }[] : []
  for (const row of deliveries) {
    const late = row.expected_date < today
    candidates.push({
      kind: 'purchase',
      title: `${late ? '采购已延期' : '采购即将到期'}：${row.material_name}`,
      body: `${row.po_no ? `${row.po_no} · ` : ''}预计到货 ${row.expected_date}`,
      sourceModule: 'purchase_tracking',
      sourceRef: row.id,
      route: '/suppliers?tab=tracking',
      dedupeKey: `purchase-due:${row.id}:${row.expected_date}`
    })
  }

  const lowStock = rules.lowStock ? db
    .prepare(
      `SELECT i.id, i.name, i.spec, i.qty, i.unit, s.safety_qty
       FROM inventory_safety s JOIN inventory_items i ON i.id = s.item_id
       WHERE i.deleted_at IS NULL AND s.safety_qty > 0 AND i.qty <= s.safety_qty`
    )
    .all() as { id: string; name: string; spec: string; qty: number; unit: string; safety_qty: number }[] : []
  for (const row of lowStock) {
    candidates.push({
      kind: 'inventory',
      title: `库存低于安全量：${row.name}`,
      body: `${row.spec || '无规格'} · 现有 ${row.qty}${row.unit} / 安全量 ${row.safety_qty}${row.unit}`,
      sourceModule: 'inventory_safety',
      sourceRef: row.id,
      route: '/inventory-safety',
      dedupeKey: `low-stock:${row.id}`
    })
  }

  const inspections = rules.quality ? db
    .prepare(
      `SELECT id, title, status FROM quality_inspections
       WHERE deleted_at IS NULL AND status IN ('failed', 'rectifying', 'rechecking')`
    )
    .all() as { id: string; title: string; status: string }[] : []
  for (const row of inspections) {
    candidates.push({
      kind: 'quality',
      title: `质量异常：${row.title}`,
      body: `当前状态 ${row.status}`,
      sourceModule: 'quality',
      sourceRef: row.id,
      route: '/quality',
      dedupeKey: `quality:${row.id}`
    })
  }

  const revisit = rules.service ? db
    .prepare(
      `SELECT id, title, revisit_due FROM after_sales_work_orders
       WHERE deleted_at IS NULL AND status <> 'closed' AND revisit_due IS NOT NULL AND revisit_due <= ?`
    )
    .all(plusDays) as { id: string; title: string; revisit_due: string }[] : []
  for (const row of revisit) {
    candidates.push({
      kind: 'service',
      title: `售后回访到期：${row.title}`,
      body: `计划回访日期 ${row.revisit_due}`,
      sourceModule: 'after_sales_order',
      sourceRef: row.id,
      route: '/aftersales',
      dedupeKey: `service-revisit:${row.id}:${row.revisit_due}`
    })
  }

  const milestones = rules.milestone ? db
    .prepare(
      `SELECT id, title, due_date, status FROM project_milestones
       WHERE deleted_at IS NULL AND status <> 'done' AND due_date IS NOT NULL AND due_date <= ?`
    )
    .all(plusDays) as { id: string; title: string; due_date: string; status: string }[] : []
  for (const row of milestones) {
    candidates.push({
      kind: 'milestone',
      title: `${row.status === 'blocked' ? '里程碑受阻' : '里程碑临近'}：${row.title}`,
      body: `计划日期 ${row.due_date}`,
      sourceModule: 'milestone',
      sourceRef: row.id,
      route: '/milestones',
      dedupeKey: `milestone:${row.id}:${row.due_date}`
    })
  }

  let created = 0
  const tx = db.transaction(() => {
    for (const candidate of candidates) {
      if (insertCandidate(candidate, nowIso)) created += 1
    }
  })
  tx()
  refreshNotificationValidity()
  const totalRow = db.prepare('SELECT COUNT(*) AS n FROM notifications').get() as { n: number }
  return { created, total: Number(totalRow.n) }
}

/** 通知同步入口：写同步日志（成功/失败、耗时、错误），失败日志用于界面展示最近一次成功时间 */
export function syncNotifications(now: Date = new Date()): NotificationSyncResult {
  const db = getDb()
  const startedMs = Date.now()
  const startedIso = now.toISOString()
  try {
    const result = runNotificationSync(now)
    const finishedIso = new Date(now.getTime() + Math.max(0, Date.now() - startedMs)).toISOString()
    db.prepare(
      `INSERT INTO notification_sync_logs (started_at, finished_at, status, created_count, total_count, error, duration_ms, created_at)
       VALUES (?, ?, 'success', ?, ?, NULL, ?, ?)`
    ).run(startedIso, finishedIso, result.created, result.total, Math.max(0, Date.now() - startedMs), startedIso)
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    try {
      db.prepare(
        `INSERT INTO notification_sync_logs (started_at, finished_at, status, created_count, total_count, error, duration_ms, created_at)
         VALUES (?, ?, 'failed', 0, 0, ?, ?, ?)`
      ).run(startedIso, startedIso, message.slice(0, 500), Math.max(0, Date.now() - startedMs), startedIso)
    } catch {
      /* 日志写失败不覆盖原始错误 */
    }
    throw error
  }
}

/** 最近同步日志（界面显示失败原因、最近成功时间与重试状态） */
export function listNotificationSyncLogs(limit = 20): import('@features/business/types').NotificationSyncLogRecord[] {
  const rows = getDb()
    .prepare('SELECT * FROM notification_sync_logs ORDER BY id DESC LIMIT ?')
    .all(Math.min(Math.max(limit, 1), 100)) as unknown as {
    id: number
    started_at: string
    finished_at: string | null
    status: string
    created_count: number
    total_count: number
    error: string | null
    duration_ms: number | null
    created_at: string
  }[]
  return rows.map((row) => ({
    id: row.id,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    status: row.status === 'failed' ? 'failed' : 'success',
    createdCount: row.created_count,
    totalCount: row.total_count,
    error: row.error,
    durationMs: row.duration_ms,
    createdAt: row.created_at
  }))
}

/** 源对象被删除后，把对应通知标为失效，界面不再提供死链接 */
export function refreshNotificationValidity(): void {
  const db = getDb()
  const rows = db.prepare('SELECT id, source_module, source_ref, invalid FROM notifications').all() as unknown as {
    id: string
    source_module: string | null
    source_ref: string | null
    invalid: number
  }[]
  const exists = (sql: string, id: string): boolean => Boolean(db.prepare(sql).get(id))
  const update = db.prepare('UPDATE notifications SET invalid = ? WHERE id = ?')
  const tx = db.transaction(() => {
    for (const row of rows) {
      if (!row.source_module || !row.source_ref) continue
      let valid = true
      if (row.source_module === 'task') valid = exists('SELECT 1 FROM tasks WHERE id = ? AND deleted_at IS NULL', row.source_ref)
      else if (row.source_module === 'purchase_tracking') valid = exists('SELECT 1 FROM purchase_trackings WHERE id = ? AND deleted_at IS NULL', row.source_ref)
      else if (row.source_module === 'inventory_safety') valid = exists('SELECT 1 FROM inventory_safety s JOIN inventory_items i ON i.id = s.item_id WHERE s.item_id = ? AND i.deleted_at IS NULL', row.source_ref)
      else if (row.source_module === 'quality') valid = exists('SELECT 1 FROM quality_inspections WHERE id = ? AND deleted_at IS NULL', row.source_ref)
      else if (row.source_module === 'after_sales_order') valid = exists('SELECT 1 FROM after_sales_work_orders WHERE id = ? AND deleted_at IS NULL', row.source_ref)
      else if (row.source_module === 'milestone') valid = exists('SELECT 1 FROM project_milestones WHERE id = ? AND deleted_at IS NULL', row.source_ref)
      const next = valid ? 0 : 1
      if (Number(row.invalid) !== next) update.run(next, row.id)
    }
  })
  tx()
}

export function listNotifications(
  filter: { status?: 'all' | 'unread' | 'muted' | 'invalid'; limit?: number } = {},
  now: Date = new Date()
): NotificationItem[] {
  refreshNotificationValidity()
  const status = filter.status ?? 'all'
  const limit = Math.min(Math.max(filter.limit ?? 200, 1), 500)
  const nowIso = now.toISOString()
  const where: string[] = []
  const params: unknown[] = []
  if (status === 'unread') {
    where.push('is_read = 0 AND muted = 0 AND invalid = 0 AND (snoozed_until IS NULL OR snoozed_until <= ?)')
    params.push(nowIso)
  } else if (status === 'muted') {
    where.push('muted = 1')
  } else if (status === 'invalid') {
    where.push('invalid = 1')
  } else {
    where.push('(snoozed_until IS NULL OR snoozed_until <= ?)')
    params.push(nowIso)
  }
  const rows = getDb()
    .prepare(`SELECT * FROM notifications WHERE ${where.join(' AND ')} ORDER BY is_read ASC, created_at DESC LIMIT ?`)
    .all(...params, limit) as unknown as NotificationRow[]
  return rows.map(mapNotification)
}

function getRow(id: string): NotificationRow {
  const row = getDb().prepare('SELECT * FROM notifications WHERE id = ?').get(id) as unknown as NotificationRow | undefined
  if (!row) throw new AppError('通知不存在')
  return row
}

export function setNotificationRead(id: string, read: boolean, now: Date = new Date()): NotificationItem {
  getRow(id)
  getDb().prepare('UPDATE notifications SET is_read = ?, updated_at = ? WHERE id = ?').run(read ? 1 : 0, now.toISOString(), id)
  return mapNotification(getRow(id))
}

export function snoozeNotification(id: string, hours: number, now: Date = new Date()): NotificationItem {
  getRow(id)
  if (!Number.isFinite(hours) || hours < 1 || hours > 720) throw new AppError('稍后提醒时间应在 1 到 720 小时之间')
  const until = new Date(now.getTime() + hours * 60 * 60 * 1000).toISOString()
  getDb().prepare('UPDATE notifications SET snoozed_until = ?, updated_at = ? WHERE id = ?').run(until, now.toISOString(), id)
  return mapNotification(getRow(id))
}

export function setNotificationMuted(id: string, muted: boolean, now: Date = new Date()): NotificationItem {
  getRow(id)
  getDb().prepare('UPDATE notifications SET muted = ?, updated_at = ? WHERE id = ?').run(muted ? 1 : 0, now.toISOString(), id)
  return mapNotification(getRow(id))
}