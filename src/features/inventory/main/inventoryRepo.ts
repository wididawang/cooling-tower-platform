import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { normalizeKey } from '@features/inventory/main/inventoryKey'
import { audit } from '@features/business/main/auditRepo'
import type {
  InventoryItem,
  InventoryMovement,
  InventoryMovementKind,
  InventoryOrderUsage,
  InventoryQuery
} from '@features/inventory/types'

interface InventoryRow {
  id: string
  name: string
  spec: string
  unit: string
  qty: number
  note: string | null
  created_at: string
  updated_at: string
  deleted_at?: string | null
}

function mapItem(row: InventoryRow): InventoryItem {
  return {
    id: row.id,
    name: row.name,
    spec: row.spec,
    unit: row.unit,
    qty: row.qty,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000
}

/** 写一条库存流水；数量前后由调用方算好，流水本身不再改库存 */
function insertMovement(input: {
  itemId: string
  kind: InventoryMovementKind
  qty: number
  beforeQty: number
  afterQty: number
  orderId?: string | null
  note?: string | null
}): void {
  getDb()
    .prepare(
      `INSERT INTO inventory_movements (id, item_id, kind, qty, before_qty, after_qty, order_id, note, created_at)
       VALUES (@id, @itemId, @kind, @qty, @beforeQty, @afterQty, @orderId, @note, @now)`
    )
    .run({
      id: randomUUID(),
      itemId: input.itemId,
      kind: input.kind,
      qty: roundQty(input.qty),
      beforeQty: roundQty(input.beforeQty),
      afterQty: roundQty(input.afterQty),
      orderId: input.orderId ?? null,
      note: input.note?.trim() || null,
      now: new Date().toISOString()
    })
}

export function listInventory(query: InventoryQuery = {}): InventoryItem[] {
  const keyword = query.keyword?.trim()
  const db = getDb()
  if (!keyword) {
    return (
      db
        .prepare('SELECT * FROM inventory_items WHERE deleted_at IS NULL ORDER BY updated_at DESC, name')
        .all() as InventoryRow[]
    ).map(mapItem)
  }
  const rows = db
    .prepare(
      `SELECT * FROM inventory_items
       WHERE deleted_at IS NULL AND (name LIKE @kw ESCAPE '\\' OR spec LIKE @kw ESCAPE '\\' OR IFNULL(note, '') LIKE @kw ESCAPE '\\')
       ORDER BY updated_at DESC, name`
    )
    .all({ kw: `%${keyword.replace(/[\\%_]/g, (char) => `\\${char}`)}%` }) as InventoryRow[]
  return rows.map(mapItem)
}

export function getInventoryItem(id: string, includeArchived = false): InventoryItem | null {
  const row = getDb()
    .prepare(`SELECT * FROM inventory_items WHERE id = ?${includeArchived ? '' : ' AND deleted_at IS NULL'}`)
    .get(id) as InventoryRow | undefined
  return row ? mapItem(row) : null
}

export function findInventoryByKey(name: string, spec: string): InventoryItem | null {
  const rows = listInventory()
  const key = normalizeKey(name, spec)
  const hit = rows.find((item) => normalizeKey(item.name, item.spec) === key)
  return hit ?? null
}

export function createInventoryItem(input: {
  name: string
  spec: string
  unit?: string
  qty: number
  note?: string
}): InventoryItem {
  const db = getDb()
  const name = input.name.trim()
  const spec = input.spec.trim()
  if (!name) throw new AppError('材料名称不能为空')
  if (!spec) throw new AppError('材料规格不能为空')
  if (findInventoryByKey(name, spec)) throw new AppError('仓库里已经有这个材料（名称 + 规格相同），直接改数量就行')
  const id = randomUUID()
  const now = new Date().toISOString()
  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO inventory_items (id, name, spec, unit, qty, note, created_at, updated_at)
       VALUES (@id, @name, @spec, @unit, @qty, @note, @now, @now)`
    ).run({
      id,
      name,
      spec,
      unit: input.unit?.trim() ?? '',
      qty: input.qty,
      note: input.note?.trim() || null,
      now
    })
    insertMovement({
      itemId: id,
      kind: 'in',
      qty: input.qty,
      beforeQty: 0,
      afterQty: input.qty,
      note: input.note ?? '新建库存'
    })
  })
  run()
  return getInventoryItem(id) as InventoryItem
}

export function updateInventoryItem(input: {
  id: string
  name?: string
  spec?: string
  unit?: string
  qty?: number
  note?: string | null
}): InventoryItem {
  const current = getInventoryItem(input.id)
  if (!current) throw new AppError('库存材料不存在，可能已被删掉')
  const name = input.name === undefined ? current.name : input.name.trim()
  const spec = input.spec === undefined ? current.spec : input.spec.trim()
  if (!name) throw new AppError('材料名称不能为空')
  if (!spec) throw new AppError('材料规格不能为空')
  const duplicate = findInventoryByKey(name, spec)
  if (duplicate && duplicate.id !== input.id) throw new AppError('仓库里已经有这个材料（名称 + 规格相同）')
  const nextQty = input.qty === undefined ? current.qty : input.qty
  const delta = roundQty(nextQty - current.qty)
  const db = getDb()
  const run = db.transaction(() => {
    db.prepare(
      `UPDATE inventory_items
       SET name = @name, spec = @spec, unit = @unit, qty = @qty, note = @note, updated_at = @now
       WHERE id = @id`
    ).run({
      id: input.id,
      name,
      spec,
      unit: input.unit === undefined ? current.unit : input.unit.trim(),
      qty: nextQty,
      note: input.note === undefined ? current.note : input.note?.trim() || null,
      now: new Date().toISOString()
    })
    if (Math.abs(delta) > 1e-9) {
      insertMovement({
        itemId: input.id,
        kind: 'adjust',
        qty: delta,
        beforeQty: current.qty,
        afterQty: nextQty,
        note: '手工修改库存数量'
      })
    }
  })
  run()
  return getInventoryItem(input.id) as InventoryItem
}

/** 归档库存材料：不物理删除，库存流水和历史收货记录原样保留 */
export function removeInventoryItem(id: string, now: Date = new Date()): void {
  const db = getDb()
  const nowIso = now.toISOString()
  const run = db.transaction(() => {
    const item = db.prepare('SELECT * FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(id) as InventoryRow | undefined
    if (!item) throw new AppError('库存材料不存在，可能已被删掉')
    if (Math.abs(Number(item.qty)) > 1e-9) {
      throw new AppError(`库存数量还有 ${item.qty}${item.unit}，不能归档；请先出库或把数量调整为 0`)
    }
    const reserved = db.prepare("SELECT COALESCE(SUM(qty), 0) AS n FROM inventory_reservations WHERE item_id = ? AND status = 'active'").get(id) as { n: number }
    if (Number(reserved.n) > 1e-9) throw new AppError(`还有生效预留 ${reserved.n}${item.unit}，请先释放或完成预留后再归档`)
    const transit = db
      .prepare("SELECT COUNT(*) AS n FROM purchase_trackings WHERE inventory_item_id = ? AND deleted_at IS NULL AND status NOT IN ('cancelled', 'received')")
      .get(id) as { n: number }
    if (Number(transit.n) > 0) throw new AppError('还有未完成入库或在途的采购跟踪引用这个材料，请先处理后归档')
    db.prepare('UPDATE inventory_items SET deleted_at = ?, updated_at = ? WHERE id = ?').run(nowIso, nowIso, id)
    audit('inventory_item', id, 'archive', 'inventory', { deleted_at: null, name: item.name, spec: item.spec }, { deleted_at: nowIso }, nowIso)
  })
  run()
}

/**
 * 扣减库存：只有当前数量够才扣，扣完记时间。
 * 返回扣完之后的剩余数量，界面用来显示「用后剩余」。
 */
export function consumeInventory(
  items: { itemId: string; qty: number }[],
  orderId?: string | null
): { itemId: string; remaining: number }[] {
  const db = getDb()
  const results: { itemId: string; remaining: number }[] = []
  const run = db.transaction(() => {
    for (const item of items) {
      if (!Number.isFinite(item.qty) || item.qty <= 0) continue
      const current = getInventoryItem(item.itemId)
      if (!current) throw new AppError('库存材料不存在，可能已被删掉')
      if (current.qty + 1e-9 < item.qty) {
        throw new AppError(`仓库里「${current.name} ${current.spec}」只剩 ${current.qty}${current.unit}，不够扣 ${item.qty}`)
      }
      const remaining = roundQty(current.qty - item.qty)
      db.prepare('UPDATE inventory_items SET qty = @qty, updated_at = @now WHERE id = @id').run({
        id: item.itemId,
        qty: remaining,
        now: new Date().toISOString()
      })
      insertMovement({
        itemId: item.itemId,
        kind: 'out',
        qty: -item.qty,
        beforeQty: current.qty,
        afterQty: remaining,
        orderId,
        note: orderId ? '采购清单使用库存' : '手工出库'
      })
      results.push({ itemId: item.itemId, remaining })
    }
  })
  run()
  return results
}

/** 一张采购单目前净用掉、还没退回的库存 */
export function orderInventoryUsage(orderId: string): InventoryOrderUsage[] {
  const rows = getDb()
    .prepare(
      `SELECT i.id AS itemId, i.name, i.spec, i.unit,
              ROUND(-SUM(m.qty), 3) AS qty
       FROM inventory_movements m
       JOIN inventory_items i ON i.id = m.item_id
       WHERE m.order_id = @orderId AND m.kind IN ('out', 'return')
       GROUP BY i.id, i.name, i.spec, i.unit
       HAVING -SUM(m.qty) > 0.0001
       ORDER BY i.name, i.spec`
    )
    .all({ orderId }) as InventoryOrderUsage[]
  return rows
}

/**
 * 把这张采购单用掉的库存退回仓库，重复调用不会重复退：
 * 按 out/return 的净额算，已经退过的部分不再加。
 */
export function returnOrderInventory(orderId: string): { returned: number; items: InventoryOrderUsage[] } {
  const db = getDb()
  const items: InventoryOrderUsage[] = []
  const run = db.transaction(() => {
    for (const usage of orderInventoryUsage(orderId)) {
      const current = getInventoryItem(usage.itemId)
      if (!current) continue
      const nextQty = roundQty(current.qty + usage.qty)
      db.prepare('UPDATE inventory_items SET qty = @qty, updated_at = @now WHERE id = @id').run({
        id: usage.itemId,
        qty: nextQty,
        now: new Date().toISOString()
      })
      insertMovement({
        itemId: usage.itemId,
        kind: 'return',
        qty: usage.qty,
        beforeQty: current.qty,
        afterQty: nextQty,
        orderId,
        note: '采购单退回库存'
      })
      items.push(usage)
    }
  })
  run()
  return { returned: items.length, items }
}

/** 库存流水：默认按时间倒序，最多 500 条 */
export function listInventoryMovements(itemId?: string, limit = 200): InventoryMovement[] {
  const db = getDb()
  const capped = Math.min(Math.max(Math.trunc(limit), 1), 500)
  const rows = db
    .prepare(
      `SELECT m.id, m.item_id AS itemId, m.kind, m.qty, m.before_qty AS beforeQty,
              m.after_qty AS afterQty, m.order_id AS orderId, m.note, m.created_at AS createdAt,
              i.name AS itemName, i.spec AS itemSpec, i.unit, o.code AS orderCode
       FROM inventory_movements m
       JOIN inventory_items i ON i.id = m.item_id
       LEFT JOIN purchase_orders o ON o.id = m.order_id
       WHERE (@itemId IS NULL OR m.item_id = @itemId)
       ORDER BY m.created_at DESC, m.rowid DESC
       LIMIT @limit`
    )
    .all({ itemId: itemId ?? null, limit: capped }) as InventoryMovement[]
  return rows
}
