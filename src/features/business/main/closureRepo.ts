import { randomUUID } from 'crypto'
import { audit } from './auditRepo'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { updateInventoryItem } from '@features/inventory/main/inventoryRepo'
import { createTask } from '@features/workcenter/main/tasksRepo'
import { QUALITY_ACTION, WORK_ORDER_ACTION } from '@shared/ledgerLabels'
import { filterWorkOrders, type WorkOrderFilterOptions } from '@shared/ledgerFilter'
import { resolveAfterSalesScope } from '@shared/ledgerScope'
import { KNOWN_WORK_ORDER_ACTIONS, summarizeWorkOrdersByEvents, type EntityEventLike, type WorkOrderEventStats } from '@shared/workOrderStats'
import { logger } from '@main/utils/logger'
import type {
  AfterSalesEquipment,
  AfterSalesEvent,
  AfterSalesWorkOrder,
  CustomerRequirement,
  EventActionStatsResult,
  InventoryReservation,
  InventorySafetyRow,
  InventoryStocktake,
  KitProjectRow,
  ProjectDeliverable,
  ProjectMilestone,
  PurchaseTracking,
  QualityEvent,
  QualityInspection,
  QualityStatus,
  RequirementStatus,
  Supplier,
  SupplierQuote,
  WorkOrderStatus
} from '@features/business/types'

function clean(value: string | null | undefined): string | null {
  const text = value?.trim() ?? ''
  return text.length > 0 ? text : null
}

function requiredText(value: string | null | undefined, label: string, max = 200): string {
  const text = value?.trim() ?? ''
  if (!text) throw new AppError(`${label}不能为空`)
  if (text.length > max) throw new AppError(`${label}不能超过 ${max} 个字`)
  return text
}

function nonNegative(value: number | null | undefined, label: string): number {
  const num = value ?? 0
  if (!Number.isFinite(num) || num < 0) throw new AppError(`${label}必须是不小于 0 的数字`)
  return Math.round(num * 1000) / 1000
}

function positive(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new AppError(`${label}必须大于 0`)
  return Math.round(value * 1000) / 1000
}

function assertEnum<T extends string>(value: string | null | undefined, allowed: readonly T[], label: string, fallback: T): T {
  if (value === undefined || value === null || value === '') return fallback
  if (!allowed.includes(value as T)) throw new AppError(`${label}取值不合法`)
  return value as T
}

function localDateKey(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function projectExists(id: string): boolean {
  return Boolean(getDb().prepare('SELECT 1 FROM projects WHERE id = ? AND deleted_at IS NULL').get(id))
}

function assertProject(id: string | null | undefined): string | null {
  const value = clean(id)
  if (!value) return null
  if (!projectExists(value)) throw new AppError('关联项目不存在或已被删除')
  return value
}

// ==================== P6-1 项目里程碑与交付清单 ====================

interface MilestoneRow {
  id: string
  project_id: string
  project_code: string | null
  project_name: string | null
  title: string
  due_date: string | null
  status: string
  progress: number
  risk_note: string | null
  sort_order: number
  created_at: string
  updated_at: string
}

const MILESTONE_STATUS: readonly MilestoneStatus[] = ['planned', 'in_progress', 'done', 'blocked']
export type MilestoneStatus = 'planned' | 'in_progress' | 'done' | 'blocked'

function mapMilestone(row: MilestoneRow): ProjectMilestone {
  return {
    id: row.id,
    projectId: row.project_id,
    projectCode: row.project_code,
    projectName: row.project_name,
    title: row.title,
    dueDate: row.due_date,
    status: assertEnum(row.status, MILESTONE_STATUS, '里程碑状态', 'planned'),
    progress: Number(row.progress),
    riskNote: row.risk_note,
    sortOrder: Number(row.sort_order),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export function listMilestones(projectId?: string): ProjectMilestone[] {
  const db = getDb()
  const base = `SELECT m.*, p.code AS project_code, p.name AS project_name
    FROM project_milestones m LEFT JOIN projects p ON p.id = m.project_id`
  const rows = projectId
    ? (db.prepare(`${base} WHERE m.project_id = ? AND m.deleted_at IS NULL ORDER BY m.sort_order, m.created_at`).all(projectId) as unknown as MilestoneRow[])
    : (db.prepare(`${base} WHERE m.deleted_at IS NULL ORDER BY m.updated_at DESC, m.sort_order`).all() as unknown as MilestoneRow[])
  return rows.map(mapMilestone)
}

function getMilestone(id: string): ProjectMilestone {
  const row = getDb()
    .prepare(
      `SELECT m.*, p.code AS project_code, p.name AS project_name
       FROM project_milestones m LEFT JOIN projects p ON p.id = m.project_id WHERE m.id = ? AND m.deleted_at IS NULL`
    )
    .get(id) as unknown as MilestoneRow | undefined
  if (!row) throw new AppError('里程碑不存在')
  return mapMilestone(row)
}

export function saveMilestone(
  input: { id?: string; projectId: string; title: string; dueDate?: string | null; status?: string; progress?: number; riskNote?: string | null },
  now: Date = new Date()
): ProjectMilestone {
  const db = getDb()
  const projectId = assertProject(input.projectId)
  if (!projectId) throw new AppError('里程碑必须关联项目')
  const title = requiredText(input.title, '里程碑名称')
  const dueDate = clean(input.dueDate)
  const status = assertEnum(input.status, MILESTONE_STATUS, '里程碑状态', 'planned')
  const progressRaw = input.progress ?? (status === 'done' ? 100 : 0)
  if (!Number.isInteger(progressRaw) || progressRaw < 0 || progressRaw > 100) throw new AppError('进度必须是 0 到 100 的整数')
  const nowIso = now.toISOString()
  if (input.id) {
    getMilestone(input.id)
    db.prepare(
      `UPDATE project_milestones SET project_id = ?, title = ?, due_date = ?, status = ?, progress = ?, risk_note = ?, updated_at = ?
       WHERE id = ?`
    ).run(projectId, title, dueDate, status, progressRaw, clean(input.riskNote), nowIso, input.id)
    return getMilestone(input.id)
  }
  const sortRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS n FROM project_milestones WHERE project_id = ?').get(projectId) as { n: number }
  const id = randomUUID()
  db.prepare(
    `INSERT INTO project_milestones (id, project_id, title, due_date, status, progress, risk_note, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, projectId, title, dueDate, status, progressRaw, clean(input.riskNote), Number(sortRow.n) + 1, nowIso, nowIso)
  return getMilestone(id)
}

export function removeMilestone(id: string): void {
  const now = new Date().toISOString()
  const db = getDb()
  const run = db.transaction(() => {
    const before = getMilestone(id)
    const info = db.prepare('UPDATE project_milestones SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now, now, id)
    if (info.changes === 0) throw new AppError('里程碑不存在')
    audit('project_milestone', id, 'archive', 'milestones', before as unknown as Record<string, unknown>, null, now)
  })
  run()
}

export function generateTaskFromMilestone(id: string, now: Date = new Date()): { taskId: string } {
  const milestone = getMilestone(id)
  const existing = getDb()
    .prepare("SELECT id FROM tasks WHERE source_module = 'milestone' AND source_ref = ? AND deleted_at IS NULL LIMIT 1")
    .get(milestone.id) as { id: string } | undefined
  if (existing) return { taskId: existing.id }
  const dueAt = milestone.dueDate ? new Date(`${milestone.dueDate}T18:00:00`).toISOString() : undefined
  const task = createTask(
    {
      title: `里程碑：${milestone.title}`,
      description: [milestone.projectName ? `项目：${milestone.projectName}` : null, milestone.riskNote ? `风险：${milestone.riskNote}` : null]
        .filter(Boolean)
        .join('\n') || undefined,
      taskType: 'project',
      priority: milestone.status === 'blocked' ? 'high' : 'medium',
      dueAt,
      projectId: milestone.projectId,
      sourceModule: 'milestone',
      sourceRef: milestone.id
    },
    now
  )
  return { taskId: task.id }
}

export function listDeliverables(projectId: string): ProjectDeliverable[] {
  const rows = getDb()
    .prepare('SELECT * FROM project_deliverables WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at, title')
    .all(projectId) as unknown as {
    id: string
    project_id: string
    title: string
    status: string
    note: string | null
    created_at: string
    updated_at: string
  }[]
  return rows.map((row) => ({
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    status: row.status === 'ready' || row.status === 'delivered' ? row.status : 'pending',
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }))
}

function getDeliverable(id: string): ProjectDeliverable {
  const row = getDb().prepare('SELECT * FROM project_deliverables WHERE id = ? AND deleted_at IS NULL').get(id) as
    | { id: string; project_id: string; title: string; status: string; note: string | null; created_at: string; updated_at: string }
    | undefined
  if (!row) throw new AppError('交付项不存在')
  const status = row.status === 'ready' || row.status === 'delivered' ? row.status : 'pending'
  return { id: row.id, projectId: row.project_id, title: row.title, status, note: row.note, createdAt: row.created_at, updatedAt: row.updated_at }
}

export function saveDeliverable(
  input: { id?: string; projectId: string; title: string; status?: string; note?: string | null },
  now: Date = new Date()
): ProjectDeliverable {
  const projectId = assertProject(input.projectId)
  if (!projectId) throw new AppError('交付项必须关联项目')
  const title = requiredText(input.title, '交付项名称')
  const status = assertEnum(input.status, ['pending', 'ready', 'delivered'] as const, '交付状态', 'pending')
  const nowIso = now.toISOString()
  const db = getDb()
  if (input.id) {
    getDeliverable(input.id)
    db.prepare('UPDATE project_deliverables SET project_id = ?, title = ?, status = ?, note = ?, updated_at = ? WHERE id = ?').run(
      projectId,
      title,
      status,
      clean(input.note),
      nowIso,
      input.id
    )
    return getDeliverable(input.id)
  }
  const id = randomUUID()
  db.prepare(
    'INSERT INTO project_deliverables (id, project_id, title, status, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, projectId, title, status, clean(input.note), nowIso, nowIso)
  return getDeliverable(id)
}

export function removeDeliverable(id: string): void {
  const now = new Date().toISOString()
  const db = getDb()
  const run = db.transaction(() => {
    const before = getDeliverable(id)
    const info = db.prepare('UPDATE project_deliverables SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now, now, id)
    if (info.changes === 0) throw new AppError('交付项不存在')
    audit('project_deliverable', id, 'archive', 'milestones', before as unknown as Record<string, unknown>, null, now)
  })
  run()
}

// ==================== P6-2 供应商、报价与采购跟踪 ====================

interface SupplierRow {
  id: string
  name: string
  contact: string | null
  phone: string | null
  note: string | null
  created_at: string
  updated_at: string
}

function mapSupplier(row: SupplierRow): Supplier {
  return {
    id: row.id,
    name: row.name,
    contact: row.contact,
    phone: row.phone,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export function listSuppliers(): Supplier[] {
  return (getDb().prepare('SELECT * FROM suppliers WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE').all() as unknown as SupplierRow[]).map(mapSupplier)
}

function getSupplier(id: string): Supplier {
  const row = getDb().prepare('SELECT * FROM suppliers WHERE id = ? AND deleted_at IS NULL').get(id) as unknown as SupplierRow | undefined
  if (!row) throw new AppError('供应商不存在')
  return mapSupplier(row)
}

export function saveSupplier(
  input: { id?: string; name: string; contact?: string | null; phone?: string | null; note?: string | null },
  now: Date = new Date()
): Supplier {
  const name = requiredText(input.name, '供应商名称')
  const db = getDb()
  const duplicate = db.prepare('SELECT id FROM suppliers WHERE name = ? AND id <> ? AND deleted_at IS NULL').get(name, input.id ?? '') as { id: string } | undefined
  if (duplicate) throw new AppError('已有同名供应商')
  const nowIso = now.toISOString()
  if (input.id) {
    getSupplier(input.id)
    db.prepare('UPDATE suppliers SET name = ?, contact = ?, phone = ?, note = ?, updated_at = ? WHERE id = ?').run(
      name,
      clean(input.contact),
      clean(input.phone),
      clean(input.note),
      nowIso,
      input.id
    )
    return getSupplier(input.id)
  }
  const id = randomUUID()
  db.prepare('INSERT INTO suppliers (id, name, contact, phone, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    id,
    name,
    clean(input.contact),
    clean(input.phone),
    clean(input.note),
    nowIso,
    nowIso
  )
  return getSupplier(id)
}

export function removeSupplier(id: string): void {
  const db = getDb()
  const now = new Date().toISOString()
  const run = db.transaction(() => {
    const before = getSupplier(id)
    // 归档供应商：保留历史报价与采购跟踪的外键关联，绝不级联删除历史业务
    const info = db.prepare('UPDATE suppliers SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now, now, id)
    if (info.changes === 0) throw new AppError('供应商不存在')
    audit('supplier', id, 'archive', 'suppliers', before as unknown as Record<string, unknown>, null, now)
  })
  run()
}

interface QuoteRow {
  id: string
  supplier_id: string
  supplier_name: string
  project_id: string | null
  material_name: string
  spec: string | null
  qty: number
  unit: string | null
  unit_price: number | null
  lead_days: number | null
  valid_until: string | null
  is_selected: number
  note: string | null
  created_at: string
  updated_at: string
}

const QUOTE_SELECT = `SELECT q.*, s.name AS supplier_name FROM supplier_quotes q
  JOIN suppliers s ON s.id = q.supplier_id`

function mapQuote(row: QuoteRow): SupplierQuote {
  const unitPrice = row.unit_price === null ? null : Number(row.unit_price)
  const qty = Number(row.qty)
  return {
    id: row.id,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    projectId: row.project_id,
    materialName: row.material_name,
    spec: row.spec,
    qty,
    unit: row.unit,
    unitPrice,
    leadDays: row.lead_days === null ? null : Number(row.lead_days),
    validUntil: row.valid_until,
    isSelected: Number(row.is_selected) === 1,
    note: row.note,
    totalPrice: unitPrice === null ? null : Math.round(qty * unitPrice * 100) / 100,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function getQuote(id: string): SupplierQuote {
  const row = getDb().prepare(`${QUOTE_SELECT} WHERE q.id = ? AND q.deleted_at IS NULL`).get(id) as unknown as QuoteRow | undefined
  if (!row) throw new AppError('报价不存在')
  return mapQuote(row)
}

export function listQuotes(filter: { supplierId?: string; projectId?: string } = {}): SupplierQuote[] {
  const where: string[] = []
  const params: unknown[] = []
  if (filter.supplierId) {
    where.push('q.supplier_id = ?')
    params.push(filter.supplierId)
  }
  if (filter.projectId) {
    where.push('q.project_id = ?')
    params.push(filter.projectId)
  }
  const sql = `${QUOTE_SELECT} WHERE q.deleted_at IS NULL${where.length ? ` AND ${where.join(' AND ')}` : ''} ORDER BY q.material_name, q.unit_price IS NULL, q.unit_price`
  return (getDb().prepare(sql).all(...params) as unknown as QuoteRow[]).map(mapQuote)
}

export function saveQuote(
  input: {
    id?: string
    supplierId: string
    projectId?: string | null
    materialName: string
    spec?: string | null
    qty?: number
    unit?: string | null
    unitPrice?: number | null
    leadDays?: number | null
    validUntil?: string | null
    note?: string | null
  },
  now: Date = new Date()
): SupplierQuote {
  getSupplier(input.supplierId)
  const materialName = requiredText(input.materialName, '物料名称')
  const qty = nonNegative(input.qty ?? 0, '数量')
  let unitPrice: number | null = null
  if (input.unitPrice !== undefined && input.unitPrice !== null) {
    if (!Number.isFinite(input.unitPrice) || input.unitPrice < 0) throw new AppError('单价必须是不小于 0 的数字')
    unitPrice = Math.round(input.unitPrice * 100) / 100
  }
  let leadDays: number | null = null
  if (input.leadDays !== undefined && input.leadDays !== null) {
    if (!Number.isInteger(input.leadDays) || input.leadDays < 0) throw new AppError('交期天数必须是整数')
    leadDays = input.leadDays
  }
  const projectId = assertProject(input.projectId)
  const db = getDb()
  const nowIso = now.toISOString()
  if (input.id) {
    getQuote(input.id)
    db.prepare(
      `UPDATE supplier_quotes SET supplier_id = ?, project_id = ?, material_name = ?, spec = ?, qty = ?, unit = ?,
        unit_price = ?, lead_days = ?, valid_until = ?, note = ?, updated_at = ? WHERE id = ?`
    ).run(input.supplierId, projectId, materialName, clean(input.spec), qty, clean(input.unit), unitPrice, leadDays, clean(input.validUntil), clean(input.note), nowIso, input.id)
    return getQuote(input.id)
  }
  const id = randomUUID()
  db.prepare(
    `INSERT INTO supplier_quotes
      (id, supplier_id, project_id, material_name, spec, qty, unit, unit_price, lead_days, valid_until, is_selected, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
  ).run(id, input.supplierId, projectId, materialName, clean(input.spec), qty, clean(input.unit), unitPrice, leadDays, clean(input.validUntil), clean(input.note), nowIso, nowIso)
  return getQuote(id)
}

export function selectQuote(id: string, selected: boolean, now: Date = new Date()): SupplierQuote {
  const quote = getQuote(id)
  const db = getDb()
  const nowIso = now.toISOString()
  const run = db.transaction(() => {
    if (selected) {
      // 只对同一项目、同一物料/规格的报价做“选中”互斥，不跨物料比价
      db.prepare(
        `UPDATE supplier_quotes SET is_selected = 0, updated_at = ?
         WHERE id <> ? AND material_name = ? AND IFNULL(spec, '') = ? AND IFNULL(project_id, '') = ?`
      ).run(nowIso, id, quote.materialName, quote.spec ?? '', quote.projectId ?? '')
    }
    db.prepare('UPDATE supplier_quotes SET is_selected = ?, updated_at = ? WHERE id = ?').run(selected ? 1 : 0, nowIso, id)
  })
  run()
  return getQuote(id)
}

export function removeQuote(id: string): void {
  const now = new Date().toISOString()
  const db = getDb()
  const run = db.transaction(() => {
    const before = getQuote(id)
    const info = db.prepare('UPDATE supplier_quotes SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now, now, id)
    if (info.changes === 0) throw new AppError('报价不存在')
    audit('supplier_quote', id, 'archive', 'suppliers', before as unknown as Record<string, unknown>, null, now)
  })
  run()
}

const TRACKING_STATUS = ['pending', 'partial', 'received', 'delayed', 'cancelled'] as const

interface TrackingRow {
  id: string
  purchase_order_id: string | null
  supplier_id: string | null
  supplier_name: string | null
  project_id: string | null
  po_no: string | null
  material_name: string
  spec: string | null
  ordered_qty: number
  received_qty: number
  unit: string | null
  unit_price: number | null
  expected_date: string | null
  status: string
  note: string | null
  created_at: string
  updated_at: string
}

const TRACKING_SELECT = `SELECT t.*, s.name AS supplier_name FROM purchase_trackings t
  LEFT JOIN suppliers s ON s.id = t.supplier_id`

function mapTracking(row: TrackingRow): PurchaseTracking {
  return {
    id: row.id,
    purchaseOrderId: row.purchase_order_id,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    projectId: row.project_id,
    poNo: row.po_no,
    materialName: row.material_name,
    spec: row.spec,
    orderedQty: Number(row.ordered_qty),
    receivedQty: Number(row.received_qty),
    unit: row.unit,
    unitPrice: row.unit_price === null ? null : Number(row.unit_price),
    expectedDate: row.expected_date,
    status: assertEnum(row.status, TRACKING_STATUS, '采购跟踪状态', 'pending'),
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function getTracking(id: string): PurchaseTracking {
  const row = getDb().prepare(`${TRACKING_SELECT} WHERE t.id = ? AND t.deleted_at IS NULL`).get(id) as unknown as TrackingRow | undefined
  if (!row) throw new AppError('采购跟踪记录不存在')
  return mapTracking(row)
}

export function listPurchaseTrackings(): PurchaseTracking[] {
  return (getDb().prepare(`${TRACKING_SELECT} WHERE t.deleted_at IS NULL ORDER BY t.updated_at DESC`).all() as unknown as TrackingRow[]).map(mapTracking)
}

function deriveTrackingStatus(ordered: number, received: number, expectedDate: string | null, explicit?: string, today = localDateKey(new Date())): PurchaseTracking['status'] {
  if (explicit === 'cancelled') return 'cancelled'
  if (ordered > 0 && received + 1e-9 >= ordered) return 'received'
  if (received > 1e-9) return 'partial'
  if (expectedDate && expectedDate < today) return 'delayed'
  return 'pending'
}

export function savePurchaseTracking(
  input: {
    id?: string
    purchaseOrderId?: string | null
    supplierId?: string | null
    projectId?: string | null
    poNo?: string | null
    materialName: string
    spec?: string | null
    orderedQty: number
    receivedQty?: number
    unit?: string | null
    unitPrice?: number | null
    expectedDate?: string | null
    status?: string
    note?: string | null
  },
  now: Date = new Date()
): PurchaseTracking {
  const materialName = requiredText(input.materialName, '物料名称')
  const orderedQty = positive(input.orderedQty, '订购数量')
  const receivedQty = nonNegative(input.receivedQty ?? 0, '已到货数量')
  if (receivedQty > orderedQty + 1e-9) throw new AppError('已到货数量不能超过订购数量')
  const supplierId = clean(input.supplierId)
  if (supplierId) getSupplier(supplierId)
  const projectId = assertProject(input.projectId)
  let unitPrice: number | null = null
  if (input.unitPrice !== undefined && input.unitPrice !== null) {
    if (!Number.isFinite(input.unitPrice) || input.unitPrice < 0) throw new AppError('单价必须是不小于 0 的数字')
    unitPrice = Math.round(input.unitPrice * 100) / 100
  }
  const status = assertEnum(input.status, TRACKING_STATUS, '采购跟踪状态', deriveTrackingStatus(orderedQty, receivedQty, clean(input.expectedDate), undefined, localDateKey(now)))
  const db = getDb()
  const nowIso = now.toISOString()
  if (input.id) {
    getTracking(input.id)
    db.prepare(
      `UPDATE purchase_trackings SET purchase_order_id = ?, supplier_id = ?, project_id = ?, po_no = ?, material_name = ?,
        spec = ?, ordered_qty = ?, received_qty = ?, unit = ?, unit_price = ?, expected_date = ?, status = ?, note = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      clean(input.purchaseOrderId), supplierId, projectId, clean(input.poNo), materialName, clean(input.spec),
      orderedQty, receivedQty, clean(input.unit), unitPrice, clean(input.expectedDate), status, clean(input.note), nowIso, input.id
    )
    return getTracking(input.id)
  }
  const id = randomUUID()
  db.prepare(
    `INSERT INTO purchase_trackings
      (id, purchase_order_id, supplier_id, project_id, po_no, material_name, spec, ordered_qty, received_qty, unit, unit_price,
       expected_date, status, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, clean(input.purchaseOrderId), supplierId, projectId, clean(input.poNo), materialName, clean(input.spec),
    orderedQty, receivedQty, clean(input.unit), unitPrice, clean(input.expectedDate), status, clean(input.note), nowIso, nowIso
  )
  return getTracking(id)
}

export function receivePurchaseTracking(id: string, qty: number, now: Date = new Date()): PurchaseTracking {
  const current = getTracking(id)
  if (current.status === 'cancelled') throw new AppError('已取消的采购跟踪不能确认到货')
  const add = positive(qty, '本次到货数量')
  const nextReceived = Math.round((current.receivedQty + add) * 1000) / 1000
  if (nextReceived > current.orderedQty + 1e-9) {
    throw new AppError(`本次到货后累计 ${nextReceived} 会超过订购数量 ${current.orderedQty}`)
  }
  const status = deriveTrackingStatus(current.orderedQty, nextReceived, current.expectedDate, undefined, localDateKey(now))
  getDb()
    .prepare('UPDATE purchase_trackings SET received_qty = ?, status = ?, updated_at = ? WHERE id = ?')
    .run(nextReceived, status, now.toISOString(), id)
  // 到货确认与入库提示：不自动改库存余额，由仓库在库存页按原有流程入库
  return getTracking(id)
}

export function removePurchaseTracking(id: string): void {
  const now = new Date().toISOString()
  const db = getDb()
  const run = db.transaction(() => {
    const before = getTracking(id)
    const info = db.prepare('UPDATE purchase_trackings SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now, now, id)
    if (info.changes === 0) throw new AppError('采购跟踪记录不存在')
    audit('purchase_tracking', id, 'archive', 'suppliers', before as unknown as Record<string, unknown>, null, now)
  })
  run()
}

// ==================== P6-3 库存安全量、预留、盘点、齐套 ====================

export function listInventorySafety(): InventorySafetyRow[] {
  const rows = getDb()
    .prepare(
      `SELECT i.id AS item_id, i.name, i.spec, i.unit, i.qty, s.safety_qty, s.location, s.updated_at,
              COALESCE((SELECT SUM(r.qty) FROM inventory_reservations r
                        WHERE r.item_id = i.id AND r.status = 'active'), 0) AS reserved_qty,
              COALESCE((SELECT SUM(MAX(t.ordered_qty - t.received_qty, 0)) FROM purchase_trackings t
                        WHERE t.inventory_item_id = i.id AND t.deleted_at IS NULL AND t.status NOT IN ('cancelled', 'received')), 0) AS in_transit_qty
       FROM inventory_items i LEFT JOIN inventory_safety s ON s.item_id = i.id
       WHERE i.deleted_at IS NULL
       ORDER BY (s.safety_qty IS NOT NULL AND i.qty <= s.safety_qty) DESC, i.name`
    )
    .all() as unknown as {
    item_id: string
    name: string
    spec: string
    unit: string
    qty: number
    safety_qty: number | null
    location: string | null
    updated_at: string | null
    reserved_qty: number
    in_transit_qty: number
  }[]
  return rows.map((row) => {
    const qty = Number(row.qty)
    const safetyQty = row.safety_qty === null ? null : Number(row.safety_qty)
    const reservedQty = Number(row.reserved_qty)
    const availableQty = Math.round((qty - reservedQty) * 1000) / 1000
    const inTransitQty = Math.round(Number(row.in_transit_qty) * 1000) / 1000
    return {
      itemId: row.item_id,
      name: row.name,
      spec: row.spec,
      unit: row.unit,
      qty,
      safetyQty,
      location: row.location,
      reservedQty,
      availableQty,
      inTransitQty,
      // 现存量与可用量分别判定：现存量够但被项目预留占满时，可用量仍然偏低
      lowStock: safetyQty !== null && safetyQty > 0 && qty <= safetyQty,
      availableLow: safetyQty !== null && safetyQty > 0 && availableQty <= safetyQty,
      updatedAt: row.updated_at
    }
  })
}

export function setInventorySafety(
  input: { itemId: string; safetyQty: number; location?: string | null },
  now: Date = new Date()
): InventorySafetyRow {
  const item = getDb().prepare('SELECT id FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(input.itemId)
  if (!item) throw new AppError('库存材料不存在')
  const safetyQty = nonNegative(input.safetyQty, '安全库存量')
  const nowIso = now.toISOString()
  getDb()
    .prepare(
      `INSERT INTO inventory_safety (item_id, safety_qty, location, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(item_id) DO UPDATE SET safety_qty = excluded.safety_qty, location = excluded.location, updated_at = excluded.updated_at`
    )
    .run(input.itemId, safetyQty, clean(input.location), nowIso)
  const row = listInventorySafety().find((entry) => entry.itemId === input.itemId)
  if (!row) throw new AppError('库存安全量保存失败')
  return row
}

interface ReservationRow {
  id: string
  item_id: string
  item_name: string
  item_spec: string
  unit: string
  project_id: string | null
  project_code: string | null
  project_name: string | null
  qty: number
  status: string
  note: string | null
  created_at: string
  updated_at: string
}

const RESERVATION_SELECT = `SELECT r.*, i.name AS item_name, i.spec AS item_spec, i.unit, p.code AS project_code, p.name AS project_name
  FROM inventory_reservations r JOIN inventory_items i ON i.id = r.item_id
  LEFT JOIN projects p ON p.id = r.project_id
  WHERE i.deleted_at IS NULL`

function mapReservation(row: ReservationRow): InventoryReservation {
  return {
    id: row.id,
    itemId: row.item_id,
    itemName: row.item_name,
    itemSpec: row.item_spec,
    unit: row.unit,
    projectId: row.project_id,
    projectCode: row.project_code,
    projectName: row.project_name,
    qty: Number(row.qty),
    status: row.status === 'released' || row.status === 'fulfilled' ? row.status : 'active',
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function getReservation(id: string): InventoryReservation {
  const row = getDb().prepare(`${RESERVATION_SELECT} AND r.id = ?`).get(id) as unknown as ReservationRow | undefined
  if (!row) throw new AppError('库存预留不存在')
  return mapReservation(row)
}

export function listReservations(): InventoryReservation[] {
  return (getDb().prepare(`${RESERVATION_SELECT} ORDER BY CASE r.status WHEN 'active' THEN 0 ELSE 1 END, r.updated_at DESC`).all() as unknown as ReservationRow[]).map(mapReservation)
}

export function createReservation(
  input: { itemId: string; projectId?: string | null; qty: number; note?: string | null },
  now: Date = new Date()
): InventoryReservation {
  const db = getDb()
  const qty = positive(input.qty, '预留数量')
  const projectId = assertProject(input.projectId)
  const id = randomUUID()
  const nowIso = now.toISOString()
  // 可用量检查与写入放在同一个事务里，避免连点/并发造成超预留
  const run = db.transaction(() => {
    const item = db.prepare('SELECT id, name, spec, qty, unit FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(input.itemId) as
      | { id: string; name: string; spec: string; qty: number; unit: string }
      | undefined
    if (!item) throw new AppError('库存材料不存在')
    const activeRow = db.prepare("SELECT COALESCE(SUM(qty), 0) AS n FROM inventory_reservations WHERE item_id = ? AND status = 'active'").get(input.itemId) as { n: number }
    const available = Math.round((Number(item.qty) - Number(activeRow.n)) * 1000) / 1000
    if (qty > available + 1e-9) throw new AppError(`可用库存只有 ${available}${item.unit}，不能预留 ${qty}${item.unit}`)
    db.prepare(
      `INSERT INTO inventory_reservations (id, item_id, project_id, qty, status, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`
    ).run(id, input.itemId, projectId, qty, clean(input.note), nowIso, nowIso)
  })
  run()
  return getReservation(id)
}

export function setReservationStatus(id: string, status: 'active' | 'released' | 'fulfilled', now: Date = new Date()): InventoryReservation {
  const current = getReservation(id)
  if (status === 'active' && current.status === 'fulfilled') throw new AppError('已履约的预留不能重新激活')
  getDb().prepare('UPDATE inventory_reservations SET status = ?, updated_at = ? WHERE id = ?').run(status, now.toISOString(), id)
  return getReservation(id)
}

export function listStocktakes(): InventoryStocktake[] {
  const rows = getDb()
    .prepare(
      `SELECT t.*, i.name AS item_name, i.spec AS item_spec, i.unit
       FROM inventory_stocktakes t JOIN inventory_items i ON i.id = t.item_id
       WHERE i.deleted_at IS NULL
       ORDER BY t.created_at DESC LIMIT 200`
    )
    .all() as unknown as {
    id: string
    item_id: string
    item_name: string
    item_spec: string
    unit: string
    system_qty: number
    counted_qty: number
    diff_qty: number
    note: string | null
    created_at: string
  }[]
  return rows.map((row) => ({
    id: row.id,
    itemId: row.item_id,
    itemName: row.item_name,
    itemSpec: row.item_spec,
    unit: row.unit,
    systemQty: Number(row.system_qty),
    countedQty: Number(row.counted_qty),
    diffQty: Number(row.diff_qty),
    note: row.note,
    createdAt: row.created_at
  }))
}

export function createStocktake(input: { itemId: string; countedQty: number; note?: string | null }, now: Date = new Date()): InventoryStocktake {
  const db = getDb()
  const item = db.prepare('SELECT id, qty, name, spec, unit FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(input.itemId) as
    | { id: string; qty: number; name: string; spec: string; unit: string }
    | undefined
  if (!item) throw new AppError('库存材料不存在')
  const countedQty = nonNegative(input.countedQty, '实盘数量')
  const systemQty = Number(item.qty)
  const diffQty = Math.round((countedQty - systemQty) * 1000) / 1000
  const id = randomUUID()
  const nowIso = now.toISOString()
  const run = db.transaction(() => {
    db.prepare('INSERT INTO inventory_stocktakes (id, item_id, system_qty, counted_qty, diff_qty, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      id, input.itemId, systemQty, countedQty, diffQty, clean(input.note), nowIso
    )
    if (Math.abs(diffQty) > 1e-9) {
      // 走原库存更新入口，自动写 adjust 流水，不绕过原库存规则
      updateInventoryItem({ id: input.itemId, qty: countedQty })
    }
  })
  run()
  const row = listStocktakes().find((entry) => entry.id === id)
  if (!row) throw new AppError('盘点保存失败')
  return row
}

export function listKitProjects(): KitProjectRow[] {
  const rows = getDb()
    .prepare(
      `SELECT r.project_id, p.code AS project_code, p.name AS project_name,
              COUNT(DISTINCT r.item_id) AS reserved_count,
              SUM(CASE WHEN i.qty < (SELECT COALESCE(SUM(r2.qty), 0) FROM inventory_reservations r2
                                     WHERE r2.item_id = r.item_id AND r2.project_id = r.project_id AND r2.status = 'active') THEN 1 ELSE 0 END) AS shortage_count
       FROM inventory_reservations r
       JOIN inventory_items i ON i.id = r.item_id
       LEFT JOIN projects p ON p.id = r.project_id
       WHERE r.status = 'active' AND r.project_id IS NOT NULL AND i.deleted_at IS NULL AND p.deleted_at IS NULL
       GROUP BY r.project_id ORDER BY shortage_count DESC, p.code`
    )
    .all() as unknown as { project_id: string; project_code: string | null; project_name: string | null; reserved_count: number; shortage_count: number }[]
  return rows.map((row) => ({
    projectId: row.project_id,
    projectCode: row.project_code,
    projectName: row.project_name,
    reservedCount: Number(row.reserved_count),
    shortageCount: Number(row.shortage_count)
  }))
}

// ==================== P6-4 客户需求 ====================

const REQUIREMENT_STATUS: readonly RequirementStatus[] = ['pending', 'reviewing', 'confirmed', 'rejected']

interface RequirementRow {
  id: string
  customer_name: string
  project_id: string | null
  project_code: string | null
  project_name: string | null
  title: string
  requirement_text: string | null
  pending_params: string | null
  technical_note: string | null
  status: string
  created_at: string
  updated_at: string
}

const REQUIREMENT_SELECT = `SELECT c.*, p.code AS project_code, p.name AS project_name
  FROM customer_requirements c LEFT JOIN projects p ON p.id = c.project_id`

function mapRequirement(row: RequirementRow): CustomerRequirement {
  return {
    id: row.id,
    customerName: row.customer_name,
    projectId: row.project_id,
    projectCode: row.project_code,
    projectName: row.project_name,
    title: row.title,
    requirementText: row.requirement_text,
    pendingParams: row.pending_params,
    technicalNote: row.technical_note,
    status: assertEnum(row.status, REQUIREMENT_STATUS, '需求状态', 'pending'),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export function getRequirement(id: string): CustomerRequirement {
  const row = getDb().prepare(`${REQUIREMENT_SELECT} WHERE c.id = ? AND c.deleted_at IS NULL`).get(id) as unknown as RequirementRow | undefined
  if (!row) throw new AppError('客户需求不存在')
  return mapRequirement(row)
}

export function listRequirements(): CustomerRequirement[] {
  return (getDb().prepare(`${REQUIREMENT_SELECT} WHERE c.deleted_at IS NULL ORDER BY c.updated_at DESC`).all() as unknown as RequirementRow[]).map(mapRequirement)
}

export function saveRequirement(
  input: {
    id?: string
    customerName: string
    projectId?: string | null
    title: string
    requirementText?: string | null
    pendingParams?: string | null
    technicalNote?: string | null
    status?: string
  },
  now: Date = new Date()
): CustomerRequirement {
  const customerName = requiredText(input.customerName, '客户名称')
  const title = requiredText(input.title, '需求标题')
  const projectId = assertProject(input.projectId)
  const status = assertEnum(input.status, REQUIREMENT_STATUS, '需求状态', 'pending')
  const db = getDb()
  const nowIso = now.toISOString()
  if (input.id) {
    getRequirement(input.id)
    db.prepare(
      `UPDATE customer_requirements SET customer_name = ?, project_id = ?, title = ?, requirement_text = ?,
        pending_params = ?, technical_note = ?, status = ?, updated_at = ? WHERE id = ?`
    ).run(customerName, projectId, title, clean(input.requirementText), clean(input.pendingParams), clean(input.technicalNote), status, nowIso, input.id)
    return getRequirement(input.id)
  }
  const id = randomUUID()
  db.prepare(
    `INSERT INTO customer_requirements
      (id, customer_name, project_id, title, requirement_text, pending_params, technical_note, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, customerName, projectId, title, clean(input.requirementText), clean(input.pendingParams), clean(input.technicalNote), status, nowIso, nowIso)
  return getRequirement(id)
}

export function setRequirementStatus(id: string, status: RequirementStatus, now: Date = new Date()): CustomerRequirement {
  getRequirement(id)
  getDb().prepare('UPDATE customer_requirements SET status = ?, updated_at = ? WHERE id = ?').run(status, now.toISOString(), id)
  return getRequirement(id)
}

/** 需求转项目后回填关联，状态直接置「已确认」 */
export function linkRequirementProject(requirementId: string, projectId: string, now: Date = new Date()): CustomerRequirement {
  getRequirement(requirementId)
  const project = getDb().prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId)
  if (!project) throw new AppError('项目不存在或已删除')
  getDb()
    .prepare("UPDATE customer_requirements SET project_id = ?, status = 'confirmed', updated_at = ? WHERE id = ?")
    .run(projectId, now.toISOString(), requirementId)
  return getRequirement(requirementId)
}

export function removeRequirement(id: string): void {
  const now = new Date().toISOString()
  const db = getDb()
  const run = db.transaction(() => {
    const before = getRequirement(id)
    const info = db.prepare('UPDATE customer_requirements SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now, now, id)
    if (info.changes === 0) throw new AppError('客户需求不存在')
    audit('customer_requirement', id, 'archive', 'requirements', before as unknown as Record<string, unknown>, null, now)
  })
  run()
}

// ==================== P6-5 质量检验 ====================

const QUALITY_STATUS: readonly QualityStatus[] = ['planned', 'in_progress', 'failed', 'rectifying', 'rechecking', 'closed']

interface InspectionRow {
  id: string
  project_id: string | null
  project_code: string | null
  project_name: string | null
  title: string
  standard_note: string | null
  planned_date: string | null
  measured_value: string | null
  result_note: string | null
  status: string
  created_at: string
  updated_at: string
}

const INSPECTION_SELECT = `SELECT q.*, p.code AS project_code, p.name AS project_name
  FROM quality_inspections q LEFT JOIN projects p ON p.id = q.project_id`

function mapInspection(row: InspectionRow): QualityInspection {
  return {
    id: row.id,
    projectId: row.project_id,
    projectCode: row.project_code,
    projectName: row.project_name,
    title: row.title,
    standardNote: row.standard_note,
    plannedDate: row.planned_date,
    measuredValue: row.measured_value,
    resultNote: row.result_note,
    status: assertEnum(row.status, QUALITY_STATUS, '检验状态', 'planned'),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function getInspection(id: string): QualityInspection {
  const row = getDb().prepare(`${INSPECTION_SELECT} WHERE q.id = ? AND q.deleted_at IS NULL`).get(id) as unknown as InspectionRow | undefined
  if (!row) throw new AppError('质量检验记录不存在')
  return mapInspection(row)
}

export function listQualityInspections(): QualityInspection[] {
  return (getDb().prepare(`${INSPECTION_SELECT} WHERE q.deleted_at IS NULL ORDER BY q.updated_at DESC`).all() as unknown as InspectionRow[]).map(mapInspection)
}

function addQualityEvent(inspectionId: string, action: string, note: string | null, nowIso: string): void {
  getDb().prepare('INSERT INTO quality_events (inspection_id, action, note, created_at) VALUES (?, ?, ?, ?)').run(inspectionId, action, note, nowIso)
}

export function saveQualityInspection(
  input: {
    id?: string
    projectId?: string | null
    title: string
    standardNote?: string | null
    plannedDate?: string | null
    measuredValue?: string | null
    resultNote?: string | null
    status?: QualityStatus
  },
  now: Date = new Date()
): QualityInspection {
  const title = requiredText(input.title, '检验项目名称')
  const projectId = assertProject(input.projectId)
  const db = getDb()
  const nowIso = now.toISOString()
  if (input.id) {
    const current = getInspection(input.id)
    const nextStatus = input.status ?? current.status
    db.prepare(
      `UPDATE quality_inspections SET project_id = ?, title = ?, standard_note = ?, planned_date = ?, measured_value = ?,
        result_note = ?, status = ?, updated_at = ? WHERE id = ?`
    ).run(projectId, title, clean(input.standardNote), clean(input.plannedDate), clean(input.measuredValue), clean(input.resultNote), nextStatus, nowIso, input.id)
    if (nextStatus !== current.status) addQualityEvent(input.id, QUALITY_ACTION[nextStatus], clean(input.resultNote), nowIso)
    return getInspection(input.id)
  }
  const status = assertEnum(input.status, QUALITY_STATUS, '检验状态', 'planned')
  const id = randomUUID()
  db.prepare(
    `INSERT INTO quality_inspections
      (id, project_id, title, standard_note, planned_date, measured_value, result_note, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, projectId, title, clean(input.standardNote), clean(input.plannedDate), clean(input.measuredValue), clean(input.resultNote), status, nowIso, nowIso)
  addQualityEvent(id, QUALITY_ACTION[status], null, nowIso)
  return getInspection(id)
}

export function setQualityStatus(id: string, status: QualityStatus, note?: string | null, now: Date = new Date()): QualityInspection {
  const current = getInspection(id)
  const next = assertEnum(status, QUALITY_STATUS, '检验状态', 'planned')
  const nowIso = now.toISOString()
  const db = getDb()
  const run = db.transaction(() => {
    db.prepare('UPDATE quality_inspections SET status = ?, updated_at = ? WHERE id = ?').run(next, nowIso, id)
    addQualityEvent(id, QUALITY_ACTION[next], clean(note), nowIso)
    // 不合格 -> 整改 -> 复验 -> 关闭，按流程顺序记录事件；不自动生成正式质量判定
    void current
  })
  run()
  return getInspection(id)
}

export function listQualityEvents(inspectionId: string): QualityEvent[] {
  const rows = getDb().prepare('SELECT * FROM quality_events WHERE inspection_id = ? ORDER BY created_at DESC, id DESC').all(inspectionId) as unknown as {
    id: number
    inspection_id: string
    action: string
    note: string | null
    created_at: string
  }[]
  return rows.map((row) => ({ id: Number(row.id), inspectionId: row.inspection_id, action: row.action, note: row.note, createdAt: row.created_at }))
}

/** 一次取出全部质量事件（按发生时间正序），供统计口径使用，避免逐条查询 */
export function listAllQualityEvents(): QualityEvent[] {
  const rows = getDb().prepare('SELECT * FROM quality_events ORDER BY created_at ASC, id ASC').all() as unknown as {
    id: number
    inspection_id: string
    action: string
    note: string | null
    created_at: string
  }[]
  return rows.map((row) => ({ id: Number(row.id), inspectionId: row.inspection_id, action: row.action, note: row.note, createdAt: row.created_at }))
}

export function removeQualityInspection(id: string): void {
  const now = new Date().toISOString()
  const db = getDb()
  const run = db.transaction(() => {
    const before = getInspection(id)
    const info = db.prepare('UPDATE quality_inspections SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now, now, id)
    if (info.changes === 0) throw new AppError('质量检验记录不存在')
    audit('quality_inspection', id, 'archive', 'quality', before as unknown as Record<string, unknown>, null, now)
  })
  run()
}

// ==================== P6-6 售后管理 ====================

interface EquipmentRow {
  id: string
  customer_name: string
  project_id: string | null
  project_code: string | null
  project_name: string | null
  product_code: string | null
  serial_no: string | null
  installed_at: string | null
  note: string | null
  created_at: string
  updated_at: string
}

const EQUIPMENT_SELECT = `SELECT e.*, p.code AS project_code, p.name AS project_name
  FROM after_sales_equipment e LEFT JOIN projects p ON p.id = e.project_id`

function mapEquipment(row: EquipmentRow): AfterSalesEquipment {
  return {
    id: row.id,
    customerName: row.customer_name,
    projectId: row.project_id,
    projectCode: row.project_code,
    projectName: row.project_name,
    productCode: row.product_code,
    serialNo: row.serial_no,
    installedAt: row.installed_at,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function getEquipment(id: string): AfterSalesEquipment {
  const row = getDb().prepare(`${EQUIPMENT_SELECT} WHERE e.id = ? AND e.deleted_at IS NULL`).get(id) as unknown as EquipmentRow | undefined
  if (!row) throw new AppError('售后设备档案不存在')
  return mapEquipment(row)
}

export function listEquipment(): AfterSalesEquipment[] {
  return (getDb().prepare(`${EQUIPMENT_SELECT} WHERE e.deleted_at IS NULL ORDER BY e.updated_at DESC`).all() as unknown as EquipmentRow[]).map(mapEquipment)
}

export function saveEquipment(
  input: {
    id?: string
    customerName: string
    projectId?: string | null
    productCode?: string | null
    serialNo?: string | null
    installedAt?: string | null
    note?: string | null
  },
  now: Date = new Date()
): AfterSalesEquipment {
  const customerName = requiredText(input.customerName, '客户名称')
  const projectId = assertProject(input.projectId)
  const db = getDb()
  const nowIso = now.toISOString()
  if (input.id) {
    getEquipment(input.id)
    db.prepare(
      `UPDATE after_sales_equipment SET customer_name = ?, project_id = ?, product_code = ?, serial_no = ?,
        installed_at = ?, note = ?, updated_at = ? WHERE id = ?`
    ).run(customerName, projectId, clean(input.productCode), clean(input.serialNo), clean(input.installedAt), clean(input.note), nowIso, input.id)
    return getEquipment(input.id)
  }
  const id = randomUUID()
  db.prepare(
    `INSERT INTO after_sales_equipment
      (id, customer_name, project_id, product_code, serial_no, installed_at, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, customerName, projectId, clean(input.productCode), clean(input.serialNo), clean(input.installedAt), clean(input.note), nowIso, nowIso)
  return getEquipment(id)
}

/** 删除设备档案：同一事务内先级联软删其下未删工单（逐条写审计），再软删设备本身；全成或全败 */
export function removeEquipment(id: string): void {
  const now = new Date().toISOString()
  const db = getDb()
  const run = db.transaction(() => {
    const before = getEquipment(id)
    const childIds = (db.prepare('SELECT id FROM after_sales_work_orders WHERE equipment_id = ? AND deleted_at IS NULL ORDER BY created_at').all(id) as unknown as { id: string }[]).map(
      (row) => row.id
    )
    for (const workOrderId of childIds) {
      const childBefore = getWorkOrder(workOrderId)
      const childInfo = db.prepare('UPDATE after_sales_work_orders SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now, now, workOrderId)
      if (childInfo.changes === 0) throw new AppError('服务工单不存在')
      audit('after_sales_work_order', workOrderId, 'archive', 'aftersales', childBefore as unknown as Record<string, unknown>, null, now)
    }
    const info = db.prepare('UPDATE after_sales_equipment SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now, now, id)
    if (info.changes === 0) throw new AppError('售后设备档案不存在')
    audit('after_sales_equipment', id, 'archive', 'aftersales', before as unknown as Record<string, unknown>, null, now)
  })
  run()
}

const WORK_ORDER_STATUS: readonly WorkOrderStatus[] = ['open', 'in_progress', 'reviewing', 'closed']

interface WorkOrderRow {
  id: string
  equipment_id: string
  equipment_label: string
  title: string
  issue: string | null
  status: string
  technician: string | null
  parts_note: string | null
  resolution: string | null
  scheduled_date: string | null
  revisit_due: string | null
  revisit_note: string | null
  created_at: string
  updated_at: string
}

const WORK_ORDER_SELECT = `SELECT w.*, e.customer_name || ' · ' || IFNULL(e.serial_no, IFNULL(e.product_code, '未填编号')) AS equipment_label
  FROM after_sales_work_orders w JOIN after_sales_equipment e ON e.id = w.equipment_id AND e.deleted_at IS NULL`

function mapWorkOrder(row: WorkOrderRow): AfterSalesWorkOrder {
  return {
    id: row.id,
    equipmentId: row.equipment_id,
    equipmentLabel: row.equipment_label,
    title: row.title,
    issue: row.issue,
    status: assertEnum(row.status, WORK_ORDER_STATUS, '工单状态', 'open'),
    technician: row.technician,
    partsNote: row.parts_note,
    resolution: row.resolution,
    scheduledDate: row.scheduled_date,
    revisitDue: row.revisit_due,
    revisitNote: row.revisit_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function getWorkOrder(id: string): AfterSalesWorkOrder {
  const row = getDb().prepare(`${WORK_ORDER_SELECT} WHERE w.id = ? AND w.deleted_at IS NULL`).get(id) as unknown as WorkOrderRow | undefined
  if (!row) throw new AppError('服务工单不存在')
  return mapWorkOrder(row)
}

export function listWorkOrders(): AfterSalesWorkOrder[] {
  return (getDb().prepare(`${WORK_ORDER_SELECT} WHERE w.deleted_at IS NULL ORDER BY w.updated_at DESC`).all() as unknown as WorkOrderRow[]).map(mapWorkOrder)
}

function addWorkOrderEvent(workOrderId: string, action: string, note: string | null, nowIso: string): void {
  getDb().prepare('INSERT INTO after_sales_events (work_order_id, action, note, created_at) VALUES (?, ?, ?, ?)').run(workOrderId, action, note, nowIso)
}

export function saveWorkOrder(
  input: {
    id?: string
    equipmentId: string
    title: string
    issue?: string | null
    status?: WorkOrderStatus
    technician?: string | null
    partsNote?: string | null
    resolution?: string | null
    scheduledDate?: string | null
    revisitDue?: string | null
    revisitNote?: string | null
  },
  now: Date = new Date()
): AfterSalesWorkOrder {
  getEquipment(input.equipmentId)
  const title = requiredText(input.title, '工单标题')
  const db = getDb()
  const nowIso = now.toISOString()
  if (input.id) {
    const current = getWorkOrder(input.id)
    const nextStatus = assertEnum(input.status, WORK_ORDER_STATUS, '工单状态', current.status)
    db.prepare(
      `UPDATE after_sales_work_orders SET equipment_id = ?, title = ?, issue = ?, status = ?, technician = ?,
        parts_note = ?, resolution = ?, scheduled_date = ?, revisit_due = ?, revisit_note = ?, updated_at = ? WHERE id = ?`
    ).run(
      input.equipmentId, title, clean(input.issue), nextStatus, clean(input.technician), clean(input.partsNote), clean(input.resolution),
      clean(input.scheduledDate), clean(input.revisitDue), clean(input.revisitNote), nowIso, input.id
    )
    if (nextStatus !== current.status) addWorkOrderEvent(input.id, WORK_ORDER_ACTION[nextStatus], clean(input.resolution), nowIso)
    return getWorkOrder(input.id)
  }
  const status = assertEnum(input.status, WORK_ORDER_STATUS, '工单状态', 'open')
  const id = randomUUID()
  db.prepare(
    `INSERT INTO after_sales_work_orders
      (id, equipment_id, title, issue, status, technician, parts_note, resolution, scheduled_date, revisit_due, revisit_note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, input.equipmentId, title, clean(input.issue), status, clean(input.technician), clean(input.partsNote), clean(input.resolution),
    clean(input.scheduledDate), clean(input.revisitDue), clean(input.revisitNote), nowIso, nowIso
  )
  addWorkOrderEvent(id, WORK_ORDER_ACTION.open, null, nowIso)
  return getWorkOrder(id)
}

export function setWorkOrderStatus(id: string, status: WorkOrderStatus, note?: string | null, now: Date = new Date()): AfterSalesWorkOrder {
  getWorkOrder(id)
  const next = assertEnum(status, WORK_ORDER_STATUS, '工单状态', 'open')
  const nowIso = now.toISOString()
  const db = getDb()
  const run = db.transaction(() => {
    db.prepare('UPDATE after_sales_work_orders SET status = ?, updated_at = ? WHERE id = ?').run(next, nowIso, id)
    addWorkOrderEvent(id, WORK_ORDER_ACTION[next], clean(note), nowIso)
  })
  run()
  return getWorkOrder(id)
}

export function listWorkOrderEvents(workOrderId: string): AfterSalesEvent[] {
  const rows = getDb().prepare('SELECT * FROM after_sales_events WHERE work_order_id = ? ORDER BY created_at DESC, id DESC').all(workOrderId) as unknown as {
    id: number
    work_order_id: string
    action: string
    note: string | null
    created_at: string
  }[]
  return rows.map((row) => ({ id: Number(row.id), workOrderId: row.work_order_id, action: row.action, note: row.note, createdAt: row.created_at }))
}

/** 一次取出全部工单事件（按发生时间正序），仅主进程统计口径内部使用；渲染层改走 getWorkOrderEventStats 聚合接口 */
export function listAllWorkOrderEvents(): AfterSalesEvent[] {
  const rows = getDb().prepare('SELECT * FROM after_sales_events ORDER BY created_at ASC, id ASC').all() as unknown as {
    id: number
    work_order_id: string
    action: string
    note: string | null
    created_at: string
  }[]
  return rows.map((row) => ({ id: Number(row.id), workOrderId: row.work_order_id, action: row.action, note: row.note, createdAt: row.created_at }))
}

/** 主进程内部共用：把 after_sales_events 转成统计用的事件形状 */
export function listWorkOrderEventLikes(): EntityEventLike[] {
  return listAllWorkOrderEvents().map((event) => ({ entityId: event.workOrderId, action: event.action, createdAt: event.createdAt }))
}

/** 售后统计聚合：与导出口径统一，带设备关键字时走 resolveAfterSalesScope，其余走 filterWorkOrders 直通；前端不再拉全量事件 */
export function getWorkOrderEventStats(filter: WorkOrderFilterOptions = {}, eventLikes?: EntityEventLike[]): WorkOrderEventStats {
  const orders = filter.equipmentKeyword?.trim()
    ? resolveAfterSalesScope(listEquipment(), listWorkOrders(), filter).orders
    : filterWorkOrders(listWorkOrders(), filter)
  return summarizeWorkOrdersByEvents(orders, eventLikes ?? listWorkOrderEventLikes())
}

/** 只读诊断：返回 after_sales_events 全量动作计数，并在调用时对已关闭工单的未知动作打 warn 日志样本 */
export function getEventActionStats(): EventActionStatsResult {
  const db = getDb()
  const actions = (
    db.prepare('SELECT action, COUNT(*) AS count FROM after_sales_events GROUP BY action ORDER BY count DESC, action ASC').all() as unknown as { action: string; count: number }[]
  ).map((row) => ({ action: row.action, count: Number(row.count) }))
  const placeholders = KNOWN_WORK_ORDER_ACTIONS.map(() => '?').join(',')
  // 与 listWorkOrders / 导出汇总一致：只统计未归档工单，避免软删工单造成诊断与统计两个数字
  const unknownWhere = `w.deleted_at IS NULL AND w.status = 'closed' AND e.action NOT IN (${placeholders})`
  const closedUnknownActions = (
    db
      .prepare(
        `SELECT e.action, COUNT(*) AS count FROM after_sales_events e JOIN after_sales_work_orders w ON w.id = e.work_order_id
         WHERE ${unknownWhere} GROUP BY e.action ORDER BY count DESC, e.action ASC`
      )
      .all(...KNOWN_WORK_ORDER_ACTIONS) as unknown as { action: string; count: number }[]
  ).map((row) => ({ action: row.action, count: Number(row.count) }))
  if (closedUnknownActions.length > 0) {
    const samples = db
      .prepare(
        `SELECT e.work_order_id AS workOrderId, e.action, e.created_at AS createdAt FROM after_sales_events e
         JOIN after_sales_work_orders w ON w.id = e.work_order_id
         WHERE ${unknownWhere} ORDER BY e.created_at DESC, e.id DESC LIMIT 5`
      )
      .all(...KNOWN_WORK_ORDER_ACTIONS)
    logger.warn('已关闭工单存在未知动作事件', { counts: closedUnknownActions, samples })
  }
  return { actions, closedUnknownActions }
}

export function removeWorkOrder(id: string): void {
  const now = new Date().toISOString()
  const db = getDb()
  const run = db.transaction(() => {
    const before = getWorkOrder(id)
    const info = db.prepare('UPDATE after_sales_work_orders SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now, now, id)
    if (info.changes === 0) throw new AppError('服务工单不存在')
    audit('after_sales_work_order', id, 'archive', 'aftersales', before as unknown as Record<string, unknown>, null, now)
  })
  run()
}