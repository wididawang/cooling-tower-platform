import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import type {
  ItemSource,
  Material,
  MaterialQuery,
  MaterialUpsertInput,
  PurchaseCreateInput,
  PurchaseDeletedEntry,
  PurchaseGroup,
  PurchaseItem,
  PurchaseItemInput,
  PurchaseItemPatch,
  PurchaseMetaPatch,
  PurchaseOrder,
  PurchaseOrderDetail,
  PurchaseStatus,
  PurchaseUndoResult
} from '@shared/types'
import { CATEGORY_ORDER, normalizeCategory } from '@features/purchase/main/categories'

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
  groups_json: string | null
  deleted_at: string | null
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
  created_at: string
  deleted_at: string | null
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
    category: normalizeCategory(row.category),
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
      `SELECT o.*, (SELECT COUNT(*) FROM purchase_items i WHERE i.order_id = o.id AND i.deleted_at IS NULL) AS item_count
       FROM purchase_orders o WHERE o.deleted_at IS NULL ORDER BY o.created_at DESC`
    )
    .all() as OrderRow[]
  return rows.map(mapOrder)
}

function getOrder(id: string): PurchaseOrder | null {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT o.*, (SELECT COUNT(*) FROM purchase_items i WHERE i.order_id = o.id AND i.deleted_at IS NULL) AS item_count
       FROM purchase_orders o WHERE o.id = ? AND o.deleted_at IS NULL`
    )
    .get(id) as OrderRow | undefined
  return row ? mapOrder(row) : null
}

function listItems(orderId: string): PurchaseItem[] {
  const db = getDb()
  const rows = db
    .prepare('SELECT * FROM purchase_items WHERE order_id = ? AND deleted_at IS NULL ORDER BY seq ASC, rowid ASC')
    .all(orderId) as ItemRow[]
  return rows.map(mapItem)
}

export function getOrderDetail(id: string): PurchaseOrderDetail {
  const order = getOrder(id)
  if (!order) throw new Error('订单不存在')
  const items = listItems(id)
  return { order, items, groups: buildGroups(id, items) }
}

function defaultGroups(): PurchaseGroup[] {
  return CATEGORY_ORDER.map((category) => ({ key: category, name: category }))
}

function parseGroups(raw: string | null): PurchaseGroup[] | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    const list: PurchaseGroup[] = []
    for (const row of parsed) {
      if (!row || typeof row !== 'object') continue
      const item = row as { key?: unknown; name?: unknown }
      const key = typeof item.key === 'string' ? item.key.trim() : ''
      if (!key) continue
      const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : key
      list.push({ key, name })
    }
    return list.length > 0 ? list : null
  } catch {
    return null
  }
}

/** 订单的组件分组：存过就按存的顺序；老订单按模板 13 组在前，数据里多出来的组补在后面 */
function buildGroups(orderId: string, items: PurchaseItem[]): PurchaseGroup[] {
  const row = getDb().prepare('SELECT groups_json FROM purchase_orders WHERE id = ?').get(orderId) as
    | { groups_json: string | null }
    | undefined
  const stored = parseGroups(row?.groups_json ?? null)
  if (stored) return stored
  const groups = defaultGroups()
  const known = new Set(groups.map((group) => group.key))
  for (const item of items) {
    const key = normalizeCategory(item.category)
    if (known.has(key)) continue
    known.add(key)
    groups.push({ key, name: key })
  }
  return groups
}

/** 保存组件分组（顺序 + 显示名），只改这一列，不动明细 */
export function updateGroups(orderId: string, groups: PurchaseGroup[]): PurchaseGroup[] {
  const db = getDb()
  const cleaned = cleanGroups(groups)
  recordChange(orderId, '调整组件', () => {
    db.prepare('UPDATE purchase_orders SET groups_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(cleaned),
      new Date().toISOString(),
      orderId
    )
  })
  return cleaned
}

const GROUP_TEMPLATE_KEY = 'purchase.groupTemplate'

/** 默认组件模板：新订单直接套用，省得每单重调一遍 */
export function readGroupTemplate(): PurchaseGroup[] | null {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(GROUP_TEMPLATE_KEY) as
    | { value: string }
    | undefined
  return parseGroups(row?.value ?? null)
}

export function saveGroupTemplate(groups: PurchaseGroup[]): PurchaseGroup[] {
  const cleaned = cleanGroups(groups)
  getDb()
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(GROUP_TEMPLATE_KEY, JSON.stringify(cleaned))
  return cleaned
}

function cleanGroups(groups: PurchaseGroup[]): PurchaseGroup[] {
  const cleaned: PurchaseGroup[] = []
  const seen = new Set<string>()
  for (const group of groups) {
    const key = group.key.trim()
    const name = group.name.trim()
    if (!key || !name || seen.has(key)) continue
    seen.add(key)
    cleaned.push({ key, name })
  }
  if (cleaned.length === 0) throw new Error('至少要保留一个组件')
  return cleaned
}

/** 删掉一个组件：明细打软删除、组从列表里摘掉（界面会先让用户确认），现场留给撤销 */
export function removeGroup(orderId: string, key: string): void {
  const db = getDb()
  const items = listItems(orderId)
  const groups = buildGroups(orderId, items)
  if (groups.filter((group) => group.key !== key).length === 0) throw new Error('至少要保留一个组件')
  const removed = items.filter((item) => normalizeCategory(item.category) === key)
  recordChange(orderId, `删除组件「${groups.find((group) => group.key === key)?.name ?? key}」`, () => {
    const remove = db.transaction(() => {
      softDeleteItems(removed.map((item) => item.id))
      const next = groups.filter((group) => group.key !== key)
      db.prepare('UPDATE purchase_orders SET groups_json = ?, updated_at = ? WHERE id = ?').run(
        JSON.stringify(next),
        new Date().toISOString(),
        orderId
      )
    })
    remove()
  })
}

/** 按「组件顺序 + seq」把整单明细排成一条线，排序只在这条线上动，再回写 seq */
function orderItems(orderId: string, items: PurchaseItem[]): PurchaseItem[] {
  const ordered: PurchaseItem[] = []
  const used = new Set<string>()
  for (const group of buildGroups(orderId, items)) {
    for (const item of items) {
      if (used.has(item.id) || normalizeCategory(item.category) !== group.key) continue
      ordered.push(item)
      used.add(item.id)
    }
  }
  for (const item of items) {
    if (!used.has(item.id)) ordered.push(item)
  }
  return ordered
}

function writeSeq(ordered: PurchaseItem[], categoryOfMoved?: { id: string; category: string }): void {
  const db = getDb()
  const rewrite = db.transaction(() => {
    const statement = db.prepare('UPDATE purchase_items SET seq = ? WHERE id = ?')
    ordered.forEach((item, at) => statement.run(at + 1, item.id))
    if (categoryOfMoved) {
      db.prepare('UPDATE purchase_items SET category = ? WHERE id = ?').run(
        categoryOfMoved.category,
        categoryOfMoved.id
      )
    }
  })
  rewrite()
}

/** 同一组件内上移/下移一行 */
export function moveItem(id: string, dir: 'up' | 'down'): void {
  const row = getDb().prepare('SELECT * FROM purchase_items WHERE id = ?').get(id) as ItemRow | undefined
  if (!row || row.deleted_at) throw new Error('明细行不存在')
  const ordered = orderItems(row.order_id, listItems(row.order_id))
  const index = ordered.findIndex((item) => item.id === id)
  const target = dir === 'up' ? index - 1 : index + 1
  if (index < 0 || target < 0 || target >= ordered.length) return
  if (normalizeCategory(ordered[target].category) !== normalizeCategory(ordered[index].category)) return
  const moved = ordered[index]
  ordered[index] = ordered[target]
  ordered[target] = moved
  recordChange(row.order_id, '调整行顺序', () => writeSeq(ordered))
}

/** 拖到某一行前面；跨组件拖时这行跟着目标换组件 */
export function moveItemTo(id: string, targetId: string): void {
  if (id === targetId) return
  const row = getDb().prepare('SELECT * FROM purchase_items WHERE id = ?').get(id) as ItemRow | undefined
  if (!row || row.deleted_at) throw new Error('明细行不存在')
  const ordered = orderItems(row.order_id, listItems(row.order_id))
  const from = ordered.findIndex((item) => item.id === id)
  if (from < 0) return
  const [moved] = ordered.splice(from, 1)
  const to = ordered.findIndex((item) => item.id === targetId)
  if (to < 0) return
  const targetCategory = normalizeCategory(ordered[to].category)
  ordered.splice(to, 0, moved)
  const category = normalizeCategory(moved.category)
  recordChange(row.order_id, '拖动行位置', () =>
    writeSeq(ordered, category === targetCategory ? undefined : { id: moved.id, category: targetCategory })
  )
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
  const template = readGroupTemplate()
  db.prepare(
    `INSERT INTO purchase_orders (id, code, model, customer, project_id, workspace_id, tower_qty, status, source_files, note, groups_json, created_at, updated_at)
     VALUES (@id, @code, @model, @customer, NULL, NULL, @qty, 'draft', @sourceFiles, @note, @groups, @now, @now)`
  ).run({
    id,
    code,
    model: input.model,
    customer: input.customer?.trim() || null,
    qty: input.towerQty && input.towerQty > 0 ? input.towerQty : 1,
    note: input.note?.trim() || null,
    sourceFiles: input.sourceFiles?.length ? JSON.stringify(input.sourceFiles) : '[]',
    groups: template ? JSON.stringify(template) : null,
    now
  })
  return getOrderDetail(id)
}

export function removeOrder(id: string): void {
  const db = getDb()
  const order = getOrder(id)
  if (!order) return
  recordChange(id, '删除订单', () => {
    const now = new Date().toISOString()
    db.prepare('UPDATE purchase_orders SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, id)
  })
}

export function setOrderStatus(id: string, status: PurchaseStatus): PurchaseOrder {
  const db = getDb()
  recordChange(id, '修改订单状态', () => {
    db.prepare('UPDATE purchase_orders SET status = ?, updated_at = ? WHERE id = ?').run(
      status,
      new Date().toISOString(),
      id
    )
  })
  const order = getOrder(id)
  if (!order) throw new Error('订单不存在')
  return order
}

export function updateOrderMeta(patch: PurchaseMetaPatch): PurchaseOrder {
  const db = getDb()
  const row = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(patch.id) as OrderRow | undefined
  if (!row || row.deleted_at) throw new Error('订单不存在')
  recordChange(patch.id, '修改订单信息', () => {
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
  recordChange(input.orderId, '添加 1 行明细', () => {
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
  })
  const row = db.prepare('SELECT * FROM purchase_items WHERE id = ?').get(id) as ItemRow
  return mapItem(row)
}

export function updateItem(patch: PurchaseItemPatch): PurchaseItem {
  const db = getDb()
  const row = db.prepare('SELECT * FROM purchase_items WHERE id = ?').get(patch.id) as ItemRow | undefined
  if (!row || row.deleted_at) throw new Error('明细行不存在')
  recordChange(row.order_id, '修改明细', () => {
    db.prepare(
      `UPDATE purchase_items SET qty = @qty, spec = @spec, name = @name, unit = @unit, category = @category,
       note = @note, conflict = @conflict, source_kind = @source WHERE id = @id`
    ).run({
      id: patch.id,
      qty: patch.qty ?? row.qty,
      spec: patch.spec ?? row.spec,
      name: patch.name ?? row.name,
      unit: patch.unit === undefined ? row.unit : patch.unit,
      category: patch.category ?? row.category,
      note: patch.note === undefined ? row.note : patch.note,
      conflict: patch.conflict === undefined ? row.conflict : patch.conflict,
      source: patch.sourceKind ?? row.source_kind
    })
    db.prepare('UPDATE purchase_orders SET updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      row.order_id
    )
  })
  return mapItem(db.prepare('SELECT * FROM purchase_items WHERE id = ?').get(patch.id) as ItemRow)
}

/** 撤销/重做用整单快照：订单一行 + 明细全量，改动前存一份、改动后再存一份，回退就是整张还原 */
interface OrderSnapshot {
  order: OrderRow
  items: ItemRow[]
}

interface UndoEntry {
  orderId: string
  label: string
  before: OrderSnapshot
  after: OrderSnapshot
}

const UNDO_LIMIT = 10
const undoStack: UndoEntry[] = []
const redoStack: UndoEntry[] = []

function pushUndo(entry: UndoEntry): void {
  undoStack.push(entry)
  while (undoStack.length > UNDO_LIMIT) undoStack.shift()
  redoStack.length = 0
}

function readSnapshot(orderId: string): OrderSnapshot {
  const db = getDb()
  const order = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(orderId) as OrderRow | undefined
  if (!order) throw new Error('订单不存在')
  const items = db
    .prepare('SELECT * FROM purchase_items WHERE order_id = ? ORDER BY seq ASC, rowid ASC')
    .all(orderId) as ItemRow[]
  return { order, items }
}

function restoreSnapshot(snapshot: OrderSnapshot): boolean {
  const db = getDb()
  const order = snapshot.order
  if (!db.prepare('SELECT 1 FROM purchase_orders WHERE id = ?').get(order.id)) return false
  const run = db.transaction(() => {
    db.prepare(
      `UPDATE purchase_orders SET code = @code, model = @model, customer = @customer, project_id = @projectId,
       workspace_id = @workspaceId, tower_qty = @qty, status = @status, source_files = @sourceFiles, note = @note,
       ship_date = @shipDate, ship_address = @shipAddress, contact_phone = @phone, order_date = @orderDate,
       groups_json = @groups, deleted_at = @deletedAt, created_at = @createdAt, updated_at = @updatedAt
       WHERE id = @id`
    ).run({
      id: order.id,
      code: order.code,
      model: order.model,
      customer: order.customer,
      projectId: order.project_id,
      workspaceId: order.workspace_id,
      qty: order.tower_qty,
      status: order.status,
      sourceFiles: order.source_files,
      note: order.note,
      shipDate: order.ship_date,
      shipAddress: order.ship_address,
      phone: order.contact_phone,
      orderDate: order.order_date,
      groups: order.groups_json,
      deletedAt: order.deleted_at,
      createdAt: order.created_at,
      updatedAt: order.updated_at
    })
    db.prepare('DELETE FROM purchase_items WHERE order_id = ?').run(order.id)
    const insert = db.prepare(
      `INSERT INTO purchase_items (id, order_id, seq, category, name, spec, unit, qty, source_kind,
       evidence, conflict, note, material_id, created_at, deleted_at)
       VALUES (@id, @orderId, @seq, @category, @name, @spec, @unit, @qty, @source,
       @evidence, @conflict, @note, @materialId, @createdAt, @deletedAt)`
    )
    for (const item of snapshot.items) {
      insert.run({
        id: item.id,
        orderId: item.order_id,
        seq: item.seq,
        category: item.category,
        name: item.name,
        spec: item.spec,
        unit: item.unit,
        qty: item.qty,
        source: item.source_kind,
        evidence: item.evidence,
        conflict: item.conflict,
        note: item.note,
        materialId: item.material_id,
        createdAt: item.created_at,
        deletedAt: item.deleted_at
      })
    }
  })
  run()
  return true
}

/** 包一次改动：改前改后各存一张快照，撤销直接回到改前 */
function recordChange(orderId: string, label: string, action: () => void): void {
  const before = readSnapshot(orderId)
  action()
  pushUndo({ orderId, label, before, after: readSnapshot(orderId) })
}

function softDeleteItems(ids: string[]): void {
  const statement = getDb().prepare('UPDATE purchase_items SET deleted_at = ? WHERE id = ?')
  const now = new Date().toISOString()
  for (const id of ids) statement.run(now, id)
}

export function removeItem(id: string): void {
  const db = getDb()
  const row = db.prepare('SELECT * FROM purchase_items WHERE id = ?').get(id) as ItemRow | undefined
  if (!row || row.deleted_at) return
  recordChange(row.order_id, '删除 1 行明细', () => {
    softDeleteItems([id])
    db.prepare('UPDATE purchase_orders SET updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      row.order_id
    )
  })
}

/** 撤销上一步：整单还原到操作前 */
export function undoDelete(): PurchaseUndoResult | null {
  const entry = undoStack[undoStack.length - 1]
  if (!entry) return null
  if (!restoreSnapshot(entry.before)) {
    undoStack.length = 0
    redoStack.length = 0
    return null
  }
  undoStack.pop()
  redoStack.push(entry)
  return { orderId: entry.orderId, label: entry.label, remaining: undoStack.length }
}

/** 重做：把撤销掉的那一步重新做一遍 */
export function redoDelete(): PurchaseUndoResult | null {
  const entry = redoStack[redoStack.length - 1]
  if (!entry) return null
  if (!restoreSnapshot(entry.after)) {
    undoStack.length = 0
    redoStack.length = 0
    return null
  }
  redoStack.pop()
  undoStack.push(entry)
  return { orderId: entry.orderId, label: entry.label, remaining: undoStack.length }
}

/** 最近删除：订单在前、单行在后，最多各 30 条；顺手清掉超过 30 天的 */
export function listDeleted(): PurchaseDeletedEntry[] {
  const db = getDb()
  purgeExpired()
  const orders = db
    .prepare(
      `SELECT o.id, o.code, o.model, o.customer, o.deleted_at,
        (SELECT COUNT(*) FROM purchase_items i WHERE i.order_id = o.id) AS n
       FROM purchase_orders o WHERE o.deleted_at IS NOT NULL ORDER BY o.deleted_at DESC LIMIT 30`
    )
    .all() as { id: string; code: string; model: string; customer: string | null; deleted_at: string; n: number }[]
  const items = db
    .prepare(
      `SELECT i.id, i.order_id, i.category, i.spec, i.name, i.qty, i.deleted_at, o.code, o.model
       FROM purchase_items i JOIN purchase_orders o ON o.id = i.order_id
       WHERE i.deleted_at IS NOT NULL AND o.deleted_at IS NULL ORDER BY i.deleted_at DESC LIMIT 30`
    )
    .all() as {
    id: string
    order_id: string
    category: string
    spec: string
    name: string
    qty: number
    deleted_at: string
    code: string
    model: string
  }[]
  const result: PurchaseDeletedEntry[] = orders.map((row) => ({
    kind: 'order',
    id: row.id,
    label: `订单 ${row.code} ${row.model}${row.customer ? ` · ${row.customer}` : ''}`,
    detail: `含 ${row.n} 行明细`,
    deletedAt: row.deleted_at
  }))
  for (const row of items) {
    result.push({
      kind: 'item',
      id: row.id,
      label: `${row.code} ${row.model} · ${normalizeCategory(row.category)} ${row.spec || row.name}`,
      detail: `数量 ${row.qty}`,
      deletedAt: row.deleted_at
    })
  }
  return result
}

export function restoreDeleted(kind: 'order' | 'item', id: string): void {
  const db = getDb()
  if (kind === 'order') {
    db.prepare('UPDATE purchase_orders SET deleted_at = NULL WHERE id = ?').run(id)
    return
  }
  const row = db.prepare('SELECT * FROM purchase_items WHERE id = ?').get(id) as ItemRow | undefined
  if (!row) return
  db.prepare('UPDATE purchase_items SET deleted_at = NULL WHERE id = ?').run(id)
  const key = normalizeCategory(row.category)
  const groups = buildGroups(row.order_id, listItems(row.order_id))
  if (!groups.some((group) => group.key === key)) {
    db.prepare('UPDATE purchase_orders SET groups_json = ? WHERE id = ?').run(
      JSON.stringify([...groups, { key, name: key }]),
      row.order_id
    )
  }
}

/** 最近删除保留 30 天，过期的从库里清掉（先清订单，再清单行） */
function purgeExpired(): void {
  const db = getDb()
  const before = new Date(Date.now() - 30 * 86400000).toISOString()
  const orders = db
    .prepare('SELECT id FROM purchase_orders WHERE deleted_at IS NOT NULL AND deleted_at < ?')
    .all(before) as { id: string }[]
  const purge = db.transaction(() => {
    for (const order of orders) {
      db.prepare('DELETE FROM purchase_items WHERE order_id = ?').run(order.id)
      db.prepare('DELETE FROM purchase_orders WHERE id = ?').run(order.id)
    }
    db.prepare('DELETE FROM purchase_items WHERE deleted_at IS NOT NULL AND deleted_at < ?').run(before)
  })
  purge()
}

/** 彻底删除：从库里清掉，事后不能恢复 */
export function purgeDeleted(kind: 'order' | 'item', id: string): void {
  const db = getDb()
  if (kind === 'order') {
    const run = db.transaction(() => {
      db.prepare('DELETE FROM purchase_items WHERE order_id = ?').run(id)
      db.prepare('DELETE FROM purchase_orders WHERE id = ? AND deleted_at IS NOT NULL').run(id)
    })
    run()
    return
  }
  db.prepare('DELETE FROM purchase_items WHERE id = ? AND deleted_at IS NOT NULL').run(id)
}

/** 用资料库标准用量重算草稿行（保留手工行，替换上次自动生成的行） */
export function replaceDraftItems(orderId: string, items: PurchaseItemInput[]): void {
  const db = getDb()
  recordChange(orderId, '按资料库生成草稿', () => {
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
  })
}

export function recordAnalysisRun(inputPath: string, model: string | null, summary: string): void {
  const db = getDb()
  db.prepare(
    `INSERT INTO analysis_runs (id, order_id, input_path, mode, status, summary, created_at)
     VALUES (?, NULL, ?, 'rule', 'done', ?, ?)`
  ).run(randomUUID(), inputPath, `${model ?? '未识别'}｜${summary}`, new Date().toISOString())
}

interface HistoryItemRow {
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
       WHERE o.status = 'history' AND o.model = ? AND o.deleted_at IS NULL AND i.deleted_at IS NULL
       ORDER BY o.created_at DESC`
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
