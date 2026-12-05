import { randomUUID } from 'crypto'
import { getDb } from '../db'
import type {
  ItemSource,
  Material,
  MaterialQuery,
  MaterialUpsertInput,
  PurchaseCreateInput,
  PurchaseItem,
  PurchaseItemInput,
  PurchaseItemPatch,
  PurchaseMetaPatch,
  PurchaseOrder,
  PurchaseOrderDetail,
  PurchaseStatus
} from '../../shared/types'

interface MaterialRow {
  id: string
  category: string
  tower_model: string
  name: string
  spec: string
  unit: string
  qty_per_tower: number | null
  note: string | null
  source: string | null
  created_at: string
  updated_at: string
}

interface OrderRow {
  id: string
  code: string
  model: string
  customer: string | null
  project_id: string | null
  workspace_id: string | null
  tower_qty: number
  status: string
  source_files: string | null
  note: string | null
  ship_date: string | null
  ship_address: string | null
  contact_phone: string | null
  order_date: string | null
  created_at: string
  updated_at: string
  item_count: number
}

interface ItemRow {
  id: string
  order_id: string
  seq: number
  category: string
  name: string
  spec: string
  unit: string | null
  qty: number
  source_kind: string
  evidence: string | null
  conflict: string | null
  note: string | null
  material_id: string | null
}

const ITEM_SOURCES: ItemSource[] = ['template', 'history', 'library', 'contract', 'ai', 'manual']

function toSource(value: string): ItemSource {
  return ITEM_SOURCES.includes(value as ItemSource) ? (value as ItemSource) : 'manual'
}

function toStatus(value: string): PurchaseStatus {
  return value === 'confirmed' || value === 'history' ? value : 'draft'
}

function parseFiles(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function mapMaterial(row: MaterialRow): Material {
  return {
    id: row.id,
    category: row.category,
    towerModel: row.tower_model,
    name: row.name,
    spec: row.spec,
    unit: row.unit,
    qtyPerTower: row.qty_per_tower,
    note: row.note,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function mapOrder(row: OrderRow): PurchaseOrder {
  return {
    id: row.id,
    code: row.code,
    model: row.model,
    customer: row.customer,
    projectId: row.project_id,
    workspaceId: row.workspace_id,
    towerQty: row.tower_qty,
    status: toStatus(row.status),
    sourceFiles: parseFiles(row.source_files),
    note: row.note,
    shipDate: row.ship_date,
    shipAddress: row.ship_address,
    contactPhone: row.contact_phone,
    orderDate: row.order_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    itemCount: row.item_count
  }
}

function mapItem(row: ItemRow): PurchaseItem {
  return {
    id: row.id,
    orderId: row.order_id,
    seq: row.seq,
    category: row.category,
    name: row.name,
    spec: row.spec,
    unit: row.unit,
    qty: row.qty,
    sourceKind: toSource(row.source_kind),
    evidence: row.evidence,
    conflict: row.conflict,
    note: row.note,
    materialId: row.material_id
  }
}

export function listMaterials(query: MaterialQuery = {}): Material[] {
  const db = getDb()
  const where: string[] = []
  const params: Record<string, unknown> = {}
  if (query.towerModel) {
    where.push('tower_model = @towerModel')
    params.towerModel = query.towerModel
  }
  if (query.category) {
    where.push('category = @category')
    params.category = query.category
  }
  if (query.keyword) {
    where.push('(name LIKE @kw OR spec LIKE @kw OR note LIKE @kw)')
    params.kw = `%${query.keyword}%`
  }
  const sql = `SELECT * FROM materials ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY tower_model, category, spec`
  return (db.prepare(sql).all(params) as MaterialRow[]).map(mapMaterial)
}

export function listMaterialModels(): string[] {
  const db = getDb()
  const rows = db.prepare('SELECT DISTINCT tower_model AS model FROM materials ORDER BY tower_model').all() as {
    model: string
  }[]
  return rows.map((row) => row.model)
}

export function upsertMaterial(input: MaterialUpsertInput): Material {
  const db = getDb()
  const now = new Date().toISOString()
  const name = input.name?.trim() || `${input.category} ${input.spec}`.trim()
  const existing = db
    .prepare('SELECT * FROM materials WHERE category = ? AND tower_model = ? AND spec = ?')
    .get(input.category, input.towerModel, input.spec) as MaterialRow | undefined
  if (existing) {
    db.prepare(
      `UPDATE materials SET name = @name, unit = @unit, qty_per_tower = @qty, note = @note,
       source = @source, updated_at = @now WHERE id = @id`
    ).run({
      id: existing.id,
      name,
      unit: input.unit ?? existing.unit,
      qty: input.qtyPerTower ?? existing.qty_per_tower,
      note: input.note ?? existing.note,
      source: input.source ?? existing.source,
      now
    })
    const row = db.prepare('SELECT * FROM materials WHERE id = ?').get(existing.id) as MaterialRow
    return mapMaterial(row)
  }
  const id = randomUUID()
  db.prepare(
    `INSERT INTO materials (id, category, tower_model, name, spec, unit, qty_per_tower, note, source, created_at, updated_at)
     VALUES (@id, @category, @model, @name, @spec, @unit, @qty, @note, @source, @now, @now)`
  ).run({
    id,
    category: input.category,
    model: input.towerModel,
    name,
    spec: input.spec,
    unit: input.unit ?? '',
    qty: input.qtyPerTower ?? null,
    note: input.note ?? null,
    source: input.source ?? '手工',
    now
  })
  return mapMaterial(db.prepare('SELECT * FROM materials WHERE id = ?').get(id) as MaterialRow)
}

export function removeMaterial(id: string): void {
  getDb().prepare('DELETE FROM materials WHERE id = ?').run(id)
}

export function listOrders(): PurchaseOrder[] {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT o.*, (SELECT COUNT(*) FROM purchase_items i WHERE i.order_id = o.id) AS item_count
       FROM purchase_orders o ORDER BY o.created_at DESC`
    )
    .all() as OrderRow[]
  return rows.map(mapOrder)
}

export function getOrder(id: string): PurchaseOrder | null {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT o.*, (SELECT COUNT(*) FROM purchase_items i WHERE i.order_id = o.id) AS item_count
       FROM purchase_orders o WHERE o.id = ?`
    )
    .get(id) as OrderRow | undefined
  return row ? mapOrder(row) : null
}

export function listItems(orderId: string): PurchaseItem[] {
  const db = getDb()
  const rows = db
    .prepare('SELECT * FROM purchase_items WHERE order_id = ? ORDER BY seq ASC, rowid ASC')
    .all(orderId) as ItemRow[]
  return rows.map(mapItem)
}

export function getOrderDetail(id: string): PurchaseOrderDetail {
  const order = getOrder(id)
  if (!order) throw new Error('订单不存在')
  return { order, items: listItems(id) }
}

function nextCode(): string {
  const db = getDb()
  const today = new Date()
  const ymd = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`
  const prefix = `PO-${ymd}-`
  const row = db
    .prepare('SELECT code FROM purchase_orders WHERE code LIKE ? ORDER BY code DESC LIMIT 1')
    .get(`${prefix}%`) as { code: string } | undefined
  const last = row ? Number(row.code.slice(prefix.length)) : 0
  return `${prefix}${String(last + 1).padStart(2, '0')}`
}

export function createOrder(input: PurchaseCreateInput): PurchaseOrderDetail {
  const db = getDb()
  const id = randomUUID()
  const now = new Date().toISOString()
  const code = nextCode()
  db.prepare(
    `INSERT INTO purchase_orders (id, code, model, customer, project_id, workspace_id, tower_qty, status, source_files, note, created_at, updated_at)
     VALUES (@id, @code, @model, @customer, NULL, NULL, @qty, 'draft', '[]', @note, @now, @now)`
  ).run({
    id,
    code,
    model: input.model,
    customer: input.customer?.trim() || null,
    qty: input.towerQty && input.towerQty > 0 ? input.towerQty : 1,
    note: input.note?.trim() || null,
    now
  })
  return getOrderDetail(id)
}

export function removeOrder(id: string): void {
  const db = getDb()
  db.prepare('DELETE FROM purchase_items WHERE order_id = ?').run(id)
  db.prepare('DELETE FROM purchase_orders WHERE id = ?').run(id)
}

export function setOrderStatus(id: string, status: PurchaseStatus): PurchaseOrder {  const db = getDb()
  db.prepare('UPDATE purchase_orders SET status = ?, updated_at = ? WHERE id = ?').run(
    status,
    new Date().toISOString(),
    id
  )
  const order = getOrder(id)
  if (!order) throw new Error('订单不存在')
  return order
}

export function updateOrderMeta(patch: PurchaseMetaPatch): PurchaseOrder {
  const db = getDb()
  const row = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(patch.id) as OrderRow | undefined
  if (!row) throw new Error('订单不存在')
  db.prepare(
    `UPDATE purchase_orders SET model = @model, customer = @customer, tower_qty = @qty, note = @note,
     ship_date = @shipDate, ship_address = @shipAddress, contact_phone = @phone, order_date = @orderDate,
     updated_at = @now WHERE id = @id`
  ).run({
    id: patch.id,
    model: patch.model === undefined ? row.model : patch.model,
    customer: patch.customer === undefined ? row.customer : patch.customer,
    qty: patch.towerQty ?? row.tower_qty,
    note: patch.note === undefined ? row.note : patch.note,
    shipDate: patch.shipDate === undefined ? row.ship_date : patch.shipDate,
    shipAddress: patch.shipAddress === undefined ? row.ship_address : patch.shipAddress,
    phone: patch.contactPhone === undefined ? row.contact_phone : patch.contactPhone,
    orderDate: patch.orderDate === undefined ? row.order_date : patch.orderDate,
    now: new Date().toISOString()
  })
  const order = getOrder(patch.id)
  if (!order) throw new Error('订单不存在')
  return order
}

function nextSeq(orderId: string): number {
  const db = getDb()
  const row = db.prepare('SELECT MAX(seq) AS maxSeq FROM purchase_items WHERE order_id = ?').get(orderId) as {
    maxSeq: number | null
  }
  return (row.maxSeq ?? 0) + 1
}

export function addItem(input: PurchaseItemInput): PurchaseItem {
  const db = getDb()
  const id = randomUUID()
  const now = new Date().toISOString()
  db.prepare(
    `INSERT INTO purchase_items (id, order_id, seq, category, name, spec, unit, qty, source_kind, evidence, conflict, note, material_id, created_at)
     VALUES (@id, @orderId, @seq, @category, @name, @spec, @unit, @qty, @source, NULL, NULL, @note, @materialId, @now)`
  ).run({
    id,
    orderId: input.orderId,
    seq: nextSeq(input.orderId),
    category: input.category,
    name: input.name,
    spec: input.spec,
    unit: input.unit ?? '件',
    qty: input.qty && input.qty > 0 ? input.qty : 0,
    source: input.sourceKind ?? 'manual',
    note: input.note ?? null,
    materialId: input.materialId ?? null,
    now
  })
  db.prepare('UPDATE purchase_orders SET updated_at = ? WHERE id = ?').run(now, input.orderId)
  const row = db.prepare('SELECT * FROM purchase_items WHERE id = ?').get(id) as ItemRow
  return mapItem(row)
}

export function updateItem(patch: PurchaseItemPatch): PurchaseItem {
  const db = getDb()
  const row = db.prepare('SELECT * FROM purchase_items WHERE id = ?').get(patch.id) as ItemRow | undefined
  if (!row) throw new Error('明细行不存在')
  db.prepare(
    `UPDATE purchase_items SET qty = @qty, spec = @spec, name = @name, unit = @unit,
     note = @note, conflict = @conflict, source_kind = @source WHERE id = @id`
  ).run({
    id: patch.id,
    qty: patch.qty ?? row.qty,
    spec: patch.spec ?? row.spec,
    name: patch.name ?? row.name,
    unit: patch.unit === undefined ? row.unit : patch.unit,
    note: patch.note === undefined ? row.note : patch.note,
    conflict: patch.conflict === undefined ? row.conflict : patch.conflict,
    source: patch.sourceKind ?? row.source_kind
  })
  db.prepare('UPDATE purchase_orders SET updated_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    row.order_id
  )
  return mapItem(db.prepare('SELECT * FROM purchase_items WHERE id = ?').get(patch.id) as ItemRow)
}

export function removeItem(id: string): void {
  getDb().prepare('DELETE FROM purchase_items WHERE id = ?').run(id)
}

/** 用资料库标准用量重算草稿行（保留手工行，替换上次自动生成的行） */
export function replaceDraftItems(orderId: string, items: PurchaseItemInput[]): void {
  const db = getDb()
  const now = new Date().toISOString()
  db.prepare(
    "DELETE FROM purchase_items WHERE order_id = ? AND source_kind IN ('library','ai','history','template')"
  ).run(orderId)
  for (const item of items) {
    db.prepare(
      `INSERT INTO purchase_items (id, order_id, seq, category, name, spec, unit, qty, source_kind, evidence, conflict, note, material_id, created_at)
       VALUES (@id, @orderId, @seq, @category, @name, @spec, @unit, @qty, @source, @evidence, @conflict, @note, @materialId, @now)`
    ).run({
      id: randomUUID(),
      orderId,
      seq: nextSeq(orderId),
      category: item.category,
      name: item.name,
      spec: item.spec,
      unit: item.unit ?? '件',
      qty: item.qty ?? 0,
      source: item.sourceKind ?? 'library',
      evidence: item.evidence ?? null,
      conflict: item.conflict ?? null,
      note: item.note ?? null,
      materialId: item.materialId ?? null,
      now
    })
  }
  db.prepare('UPDATE purchase_orders SET updated_at = ? WHERE id = ?').run(now, orderId)
}

export function listHistoryOrders(model: string): PurchaseOrderDetail[] {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT o.*, (SELECT COUNT(*) FROM purchase_items i WHERE i.order_id = o.id) AS item_count
       FROM purchase_orders o WHERE o.status = 'history' AND o.model = ? ORDER BY o.created_at DESC`
    )
    .all(model) as OrderRow[]
  return rows.map((row) => ({ order: mapOrder(row), items: listItems(row.id) }))
}

export function recordAnalysisRun(inputPath: string, model: string | null, summary: string): void {
  const db = getDb()
  db.prepare(
    `INSERT INTO analysis_runs (id, order_id, input_path, mode, status, summary, created_at)
     VALUES (?, NULL, ?, 'rule', 'done', ?, ?)`
  ).run(randomUUID(), inputPath, `${model ?? '未识别'}｜${summary}`, new Date().toISOString())
}

export interface HistoryItemRow {
  orderCode: string
  customer: string | null
  category: string
  spec: string
  qty: number
}

export function listHistoryItems(model: string): HistoryItemRow[] {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT o.code AS order_code, o.customer, i.category, i.spec, i.qty
       FROM purchase_orders o JOIN purchase_items i ON i.order_id = o.id
       WHERE o.status = 'history' AND o.model = ? ORDER BY o.created_at DESC`
    )
    .all(model) as { order_code: string; customer: string | null; category: string; spec: string; qty: number }[]
  return rows.map((row) => ({
    orderCode: row.order_code,
    customer: row.customer,
    category: row.category,
    spec: row.spec,
    qty: row.qty
  }))
}
