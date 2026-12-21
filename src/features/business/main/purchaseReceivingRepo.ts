import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { audit } from '@features/business/main/auditRepo'
import { getInventoryItem } from '@features/inventory/main/inventoryRepo'

const roundQty = (value: number): number => Math.round(value * 1000) / 1000

export interface PurchaseReceipt {
  id: string
  receiptNo: string
  trackingId: string
  qty: number
  receivedAt: string
  note: string | null
  createdAt: string
  status: 'posted' | 'reversed'
  reversedAt: string | null
  reversedBy: string | null
  reversalReason: string | null
  inventoryItemId: string | null
  inventoryItemName: string | null
  reversedQty: number
}

function normalizeUnit(unit: string | null | undefined): string {
  return (unit ?? '').trim().toLowerCase().replace(/[（(]/g, '(').replace(/[）)]/g, ')')
}

/** 从已确认采购单明细生成跟踪：每条明细唯一来源键，重复调用不重复建 */
export function generateTrackingsFromOrder(orderId: string, now: Date = new Date()): { created: number; existing: number } {
  const db = getDb()
  const nowIso = now.toISOString()
  let created = 0
  let existing = 0
  const run = db.transaction(() => {
    const order = db.prepare('SELECT * FROM purchase_orders WHERE id = ? AND deleted_at IS NULL').get(orderId) as
      | { id: string; code: string; status: string; project_id: string | null; model: string; workspace_id: string | null }
      | undefined
    if (!order) throw new AppError('采购单不存在')
    if (order.status !== 'confirmed') throw new AppError('只有已确认的采购单才能生成采购跟踪')
    const items = db
      .prepare('SELECT * FROM purchase_items WHERE order_id = ? AND deleted_at IS NULL ORDER BY seq, rowid')
      .all(orderId) as { id: string; name: string; spec: string | null; unit: string | null; qty: number; tower_model: string | null; note: string | null }[]
    if (items.length === 0) throw new AppError('采购单没有明细，无法生成跟踪')
    for (const item of items) {
      const sourceKey = `po:${orderId}:${item.id}`
      const found = db.prepare('SELECT id FROM purchase_trackings WHERE source_key = ?').get(sourceKey) as { id: string } | undefined
      if (found) {
        existing += 1
        continue
      }
      const orderedQty = Number(item.qty)
      if (!Number.isFinite(orderedQty) || orderedQty <= 0) continue
      const id = randomUUID()
      const itemNote = item.tower_model ? `${item.tower_model}${item.note ? ` · ${item.note}` : ''}` : item.note ?? null
      db.prepare(
        `INSERT INTO purchase_trackings
          (id, purchase_order_id, order_item_id, source_key, supplier_id, project_id, po_no, material_name, spec,
           ordered_qty, received_qty, unit, unit_price, expected_date, status, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, ?, NULL, NULL, 'pending', ?, ?, ?)`
      ).run(
        id,
        orderId,
        item.id,
        sourceKey,
        order.project_id,
        order.code,
        item.name,
        item.spec ?? null,
        orderedQty,
        item.unit ?? null,
        itemNote,
        nowIso,
        nowIso
      )
      audit('purchase_tracking', id, 'create_from_order', 'purchase', null, { purchaseOrderId: orderId, orderItemId: item.id, orderedQty }, nowIso)
      created += 1
    }
  })
  run()
  return { created, existing }
}

/**
 * 确认到货并入库：一条事务里写收货单/收货明细、累计到货数量、库存数量与入库流水。
 * 必须明确指定库存材料 id，不按名称猜测；同一 tracking 超收在应用层与数据库唯一键双重拦截。
 */
export function receiveTrackingToInventory(
  input: {
    trackingId: string
    qty: number
    inventoryItemId: string
    receiptNo?: string | null
    receivedAt?: string | null
    note?: string | null
    /** 幂等键：同一键重复提交只返回第一次的收货结果，不重复入库 */
    idempotencyKey?: string | null
    /** 采购单位与库存单位不一致时，人工确认后的换算入库数量与说明 */
    conversion?: { inventoryQty: number; note: string } | null
  },
  now: Date = new Date()
): { receipt: PurchaseReceipt; trackingReceivedQty: number; trackingStatus: string; inventoryQty: number; idempotent?: boolean } {
  const db = getDb()
  const qty = Math.round(input.qty * 1000) / 1000
  if (!Number.isFinite(qty) || qty <= 0) throw new AppError('本次到货数量必须大于 0')
  const nowIso = now.toISOString()
  const receivedAt = input.receivedAt?.trim() || nowIso
  const receiptNo = input.receiptNo?.trim() || `RC-${nowIso.replace(/[-:.TZ]/g, '').slice(0, 14)}-${Math.floor(Math.random() * 900 + 100)}`
  const idempotencyKey = input.idempotencyKey?.trim() || null
  let result: { receipt: PurchaseReceipt; trackingReceivedQty: number; trackingStatus: string; inventoryQty: number; idempotent?: boolean } | null = null
  const run = db.transaction(() => {
    if (idempotencyKey) {
      const existing = db.prepare('SELECT id FROM purchase_receipts WHERE idempotency_key = ?').get(idempotencyKey) as { id: string } | undefined
      if (existing) {
        const row = db.prepare('SELECT tracking_id FROM purchase_receipts WHERE id = ?').get(existing.id) as { tracking_id: string }
        const currentTracking = db.prepare('SELECT received_qty, status FROM purchase_trackings WHERE id = ?').get(row.tracking_id) as
          | { received_qty: number; status: string }
          | undefined
        const item = db.prepare('SELECT item_id FROM purchase_receipt_items WHERE receipt_id = ? LIMIT 1').get(existing.id) as { item_id: string } | undefined
        const inventory = item ? getInventoryItem(item.item_id) : null
        const receipt = listPurchaseReceipts(row.tracking_id).find((entry) => entry.id === existing.id)
        if (receipt) {
          result = {
            receipt,
            trackingReceivedQty: Number(currentTracking?.received_qty ?? 0),
            trackingStatus: currentTracking?.status ?? 'pending',
            inventoryQty: inventory?.qty ?? 0,
            idempotent: true
          }
          return
        }
      }
    }
    const tracking = db.prepare('SELECT * FROM purchase_trackings WHERE id = ? AND deleted_at IS NULL').get(input.trackingId) as
      | {
          id: string
          purchase_order_id: string | null
          order_item_id: string | null
          supplier_id: string | null
          ordered_qty: number
          received_qty: number
          status: string
          material_name: string
          spec: string | null
          unit: string | null
        }
      | undefined
    if (!tracking) throw new AppError('采购跟踪记录不存在')
    if (tracking.status === 'cancelled') throw new AppError('已取消的采购跟踪不能确认到货')
    const ordered = Number(tracking.ordered_qty)
    const already = Number(tracking.received_qty)
    const nextReceived = roundQty(already + qty)
    if (nextReceived > ordered + 1e-9) throw new AppError(`本次到货后累计 ${nextReceived} 会超过订购数量 ${ordered}`)
    const inventory = getInventoryItem(input.inventoryItemId)
    if (!inventory) throw new AppError('入库目标库存材料不存在')
    const trackingUnit = normalizeUnit(tracking.unit)
    const inventoryUnit = normalizeUnit(inventory.unit)
    let inventoryDelta = qty
    if (trackingUnit && inventoryUnit && trackingUnit !== inventoryUnit) {
      const conversion = input.conversion
      if (!conversion) {
        throw new AppError(`单位不一致：到货单位「${tracking.unit}」与库存单位「${inventory.unit}」不同，已阻止自动入库；请人工确认换算数量与说明后再入库`)
      }
      inventoryDelta = Math.round(conversion.inventoryQty * 1000) / 1000
      if (!Number.isFinite(inventoryDelta) || inventoryDelta <= 0) throw new AppError('换算后的入库数量必须大于 0')
      if (!conversion.note.trim()) throw new AppError('单位换算必须填写换算说明')
    }
    const receiptId = randomUUID()
    const receiptItemId = randomUUID()
    const nextQty = roundQty(inventory.qty + inventoryDelta)
    const nextStatus = ordered > 0 && nextReceived + 1e-9 >= ordered ? 'received' : 'partial'

    db.prepare(
      `INSERT INTO purchase_receipts (id, receipt_no, tracking_id, purchase_order_id, order_item_id, supplier_id, qty, received_at, inspector, note, created_at, idempotency_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'local', ?, ?, ?)`
    ).run(receiptId, receiptNo, tracking.id, tracking.purchase_order_id, tracking.order_item_id, tracking.supplier_id, qty, receivedAt, input.note?.trim() || null, nowIso, idempotencyKey)

    // 先写库存流水：唯一索引 (source_type, source_id, item_id) 挡住同一条收货明细重复入库
    const movementId = randomUUID()
    const conversionNote =
      inventoryDelta !== qty
        ? `；单位换算 ${qty}${tracking.unit ?? ''} → ${inventoryDelta}${inventory.unit}：${input.conversion?.note.trim() ?? ''}`
        : ''
    db.prepare(
      `INSERT INTO inventory_movements (id, item_id, kind, qty, before_qty, after_qty, order_id, note, created_at, source_type, source_id)
       VALUES (?, ?, 'in', ?, ?, ?, ?, ?, ?, 'purchase_receipt_item', ?)`
    ).run(
      movementId,
      inventory.id,
      inventoryDelta,
      inventory.qty,
      nextQty,
      tracking.purchase_order_id,
      `采购收货入库 ${receiptNo} · ${tracking.material_name}${conversionNote}`,
      nowIso,
      receiptItemId
    )
    db.prepare('UPDATE inventory_items SET qty = ?, updated_at = ? WHERE id = ?').run(nextQty, nowIso, inventory.id)
    db.prepare(
      `INSERT INTO purchase_receipt_items (id, receipt_id, tracking_id, item_id, qty, unit, movement_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(receiptItemId, receiptId, tracking.id, inventory.id, inventoryDelta, tracking.unit, movementId, nowIso)
    db.prepare('UPDATE purchase_trackings SET received_qty = ?, status = ?, inventory_item_id = ?, updated_at = ? WHERE id = ?').run(
      nextReceived,
      nextStatus,
      inventory.id,
      nowIso,
      tracking.id
    )
    audit(
      'purchase_tracking',
      tracking.id,
      'receive_to_inventory',
      'purchase',
      { receivedQty: already, inventoryQty: inventory.qty },
      { receivedQty: nextReceived, inventoryQty: nextQty, receiptId, receiptNo, inventoryItemId: inventory.id, ...(inventoryDelta !== qty ? { conversion: { receivedQty: qty, inventoryDelta, note: input.conversion?.note.trim() } } : {}) },
      nowIso
    )
    result = {
      receipt: {
        id: receiptId,
        receiptNo,
        trackingId: tracking.id,
        qty,
        receivedAt,
        note: input.note?.trim() || null,
        createdAt: nowIso,
        status: 'posted',
        reversedAt: null,
        reversedBy: null,
        reversalReason: null,
        inventoryItemId: inventory.id,
        inventoryItemName: inventory.name,
        reversedQty: 0
      },
      trackingReceivedQty: nextReceived,
      trackingStatus: nextStatus,
      inventoryQty: nextQty
    }
  })
  run()
  if (!result) throw new AppError('收货入库失败')
  return result
}

export function listPurchaseReceipts(trackingId?: string): PurchaseReceipt[] {
  const rows = getDb()
    .prepare(
      `SELECT r.id, r.receipt_no, r.tracking_id, r.qty, r.received_at, r.note, r.created_at,
              r.status, r.reversed_at, r.reversed_by, r.reversal_reason, r.reversed_qty,
              ri.item_id AS inventory_item_id, i.name AS inventory_item_name
       FROM purchase_receipts r
       LEFT JOIN purchase_receipt_items ri ON ri.receipt_id = r.id
       LEFT JOIN inventory_items i ON i.id = ri.item_id
       WHERE (? IS NULL OR r.tracking_id = ?) ORDER BY r.received_at DESC, r.rowid DESC LIMIT 500`
    )
    .all(trackingId ?? null, trackingId ?? null) as unknown as {
    id: string
    receipt_no: string
    tracking_id: string
    qty: number
    received_at: string
    note: string | null
    created_at: string
    status: string | null
    reversed_at: string | null
    reversed_by: string | null
    reversal_reason: string | null
    reversed_qty: number | null
    inventory_item_id: string | null
    inventory_item_name: string | null
  }[]
  return rows.map((row) => ({
    id: row.id,
    receiptNo: row.receipt_no,
    trackingId: row.tracking_id,
    qty: Number(row.qty),
    receivedAt: row.received_at,
    note: row.note,
    createdAt: row.created_at,
    status: row.status === 'reversed' ? 'reversed' : 'posted',
    reversedAt: row.reversed_at,
    reversedBy: row.reversed_by,
    reversalReason: row.reversal_reason,
    inventoryItemId: row.inventory_item_id,
    inventoryItemName: row.inventory_item_name,
    reversedQty: Number(row.reversed_qty ?? 0)
  }))
}

/** 冲销已入库的收货：支持整单或部分数量冲销，追加负向库存流水与冲销明细，并回减跟踪累计到货量 */
export function reverseReceiptToInventory(input: { receiptId: string; reason?: string | null; qty?: number | null }, now: Date = new Date()): {
  receiptId: string
  reversedQty: number
  trackingReceivedQty: number
  trackingStatus: string
  inventoryQty: number
} {
  const db = getDb()
  const nowIso = now.toISOString()
  const reason = input.reason?.trim() || null
  let result: { receiptId: string; reversedQty: number; trackingReceivedQty: number; trackingStatus: string; inventoryQty: number } | null = null
  const run = db.transaction(() => {
    const receipt = db.prepare('SELECT * FROM purchase_receipts WHERE id = ?').get(input.receiptId) as
      | { id: string; receipt_no: string; tracking_id: string; purchase_order_id: string | null; qty: number; status: string; reversed_qty: number; reversed_at: string | null }
      | undefined
    if (!receipt) throw new AppError('收货记录不存在')
    const originalQty = Number(receipt.qty)
    const alreadyReversed = Number(receipt.reversed_qty ?? 0)
    const remaining = roundQty(originalQty - alreadyReversed)
    if (receipt.status === 'reversed' || remaining <= 1e-9) throw new AppError('这笔收货已经冲销过了，不能重复冲销')
    const requested = input.qty == null ? remaining : roundQty(Number(input.qty))
    if (!Number.isFinite(requested) || requested <= 0) throw new AppError('冲销数量必须大于 0')
    if (requested > remaining + 1e-9) throw new AppError(`冲销数量 ${requested} 超过可冲销数量 ${remaining}`)
    const full = requested >= remaining - 1e-9
    const items = db.prepare('SELECT * FROM purchase_receipt_items WHERE receipt_id = ?').all(receipt.id) as {
      id: string
      item_id: string
      qty: number
    }[]
    if (items.length === 0) throw new AppError('收货记录没有明细，无法冲销')
    const reversalId = randomUUID()
    let lastInventoryQty = 0
    let firstMovementId: string | null = null
    let totalReduced = 0
    for (const item of items) {
      const inventory = getInventoryItem(item.item_id)
      if (!inventory) throw new AppError('入库的库存材料已归档或不存在，请先恢复该材料再冲销')
      const itemQty = Number(item.qty)
      const priorReduced = roundQty((itemQty * alreadyReversed) / originalQty)
      const reduceQty = full ? roundQty(itemQty - priorReduced) : roundQty((itemQty * requested) / originalQty)
      if (inventory.qty + 1e-9 < reduceQty) {
        throw new AppError(`库存不足：${inventory.name} 现有 ${inventory.qty}${inventory.unit}，冲销这笔收货需要 ${reduceQty}${inventory.unit}；请先用库存调整补足再冲销`)
      }
      const nextQty = roundQty(inventory.qty - reduceQty)
      const movementId = randomUUID()
      if (!firstMovementId) firstMovementId = movementId
      db.prepare(
        `INSERT INTO inventory_movements (id, item_id, kind, qty, before_qty, after_qty, order_id, note, created_at, source_type, source_id)
         VALUES (?, ?, 'out', ?, ?, ?, ?, ?, ?, 'purchase_receipt_reversal', ?)`
      ).run(
        movementId,
        item.item_id,
        -reduceQty,
        inventory.qty,
        nextQty,
        receipt.purchase_order_id,
        `冲销采购收货 ${receipt.receipt_no}${full ? '' : `（部分 ${requested}${trackingUnitOf(receipt.tracking_id)}）`}${reason ? ` · ${reason}` : ''}`,
        nowIso,
        reversalId
      )
      db.prepare('UPDATE inventory_items SET qty = ?, updated_at = ? WHERE id = ?').run(nextQty, nowIso, item.item_id)
      lastInventoryQty = nextQty
      totalReduced += reduceQty
    }
    db.prepare(
      `INSERT INTO purchase_receipt_reversals (id, receipt_id, qty, reason, reversed_by, inventory_movement_id, created_at)
       VALUES (?, ?, ?, ?, 'local', ?, ?)`
    ).run(reversalId, receipt.id, requested, reason, firstMovementId, nowIso)
    const nextReversed = roundQty(alreadyReversed + requested)
    const nextReceiptStatus = full ? 'reversed' : 'posted'
    db.prepare(
      `UPDATE purchase_receipts SET status = ?, reversed_qty = ?, reversed_at = ?, reversed_by = 'local', reversal_reason = ?, reversal_movement_id = ?
       WHERE id = ? AND status = 'posted'`
    ).run(nextReceiptStatus, nextReversed, full ? nowIso : receipt.reversed_at ?? null, reason, firstMovementId, receipt.id)
    const tracking = db.prepare('SELECT id, ordered_qty, received_qty, status, deleted_at FROM purchase_trackings WHERE id = ?').get(receipt.tracking_id) as
      | { id: string; ordered_qty: number; received_qty: number; status: string; deleted_at: string | null }
      | undefined
    let nextReceived = 0
    let nextStatus = 'pending'
    if (tracking) {
      const ordered = Number(tracking.ordered_qty)
      const beforeReceived = Number(tracking.received_qty)
      nextReceived = Math.max(0, roundQty(beforeReceived - requested))
      nextStatus = tracking.status === 'cancelled' ? 'cancelled' : nextReceived <= 0 ? 'pending' : ordered > 0 && nextReceived + 1e-9 >= ordered ? 'received' : 'partial'
      db.prepare('UPDATE purchase_trackings SET received_qty = ?, status = ?, updated_at = ? WHERE id = ?').run(nextReceived, nextStatus, nowIso, tracking.id)
      audit(
        'purchase_tracking',
        tracking.id,
        full ? 'reverse_receipt' : 'reverse_receipt_partial',
        'purchase',
        { receivedQty: beforeReceived, status: tracking.status, inventoryQty: lastInventoryQty + totalReduced },
        { receivedQty: nextReceived, status: nextStatus, inventoryQty: lastInventoryQty, receiptId: receipt.id, reversedQty: requested, full, reason },
        nowIso
      )
    }
    result = { receiptId: receipt.id, reversedQty: requested, trackingReceivedQty: nextReceived, trackingStatus: nextStatus, inventoryQty: lastInventoryQty }
  })
  run()
  if (!result) throw new AppError('冲销收货失败')
  return result
}

function trackingUnitOf(trackingId: string): string {
  const row = getDb().prepare('SELECT unit FROM purchase_trackings WHERE id = ?').get(trackingId) as { unit: string | null } | undefined
  return row?.unit ?? ''
}

/** 收货差异报表：按跟踪记录汇总订购、已收、可冲销与差异数量 */
export function listReceivingDiscrepancies(): {
  trackingId: string
  poNo: string | null
  materialName: string
  spec: string | null
  unit: string | null
  orderedQty: number
  receivedQty: number
  reversedQty: number
  pendingQty: number
  status: string
  expectedDate: string | null
}[] {
  const rows = getDb()
    .prepare(
      `SELECT t.id, t.po_no, t.material_name, t.spec, t.unit, t.ordered_qty, t.received_qty, t.status, t.expected_date,
              COALESCE((SELECT SUM(r.qty) FROM purchase_receipts r WHERE r.tracking_id = t.id AND r.status = 'reversed'), 0) AS reversed_qty
       FROM purchase_trackings t WHERE t.deleted_at IS NULL
       ORDER BY CASE WHEN t.ordered_qty > t.received_qty + 1e-9 THEN 0 ELSE 1 END, t.expected_date IS NULL, t.expected_date, t.updated_at DESC
       LIMIT 500`
    )
    .all() as unknown as {
    id: string
    po_no: string | null
    material_name: string
    spec: string | null
    unit: string | null
    ordered_qty: number
    received_qty: number
    status: string
    expected_date: string | null
    reversed_qty: number
  }[]
  return rows.map((row) => ({
    trackingId: row.id,
    poNo: row.po_no,
    materialName: row.material_name,
    spec: row.spec,
    unit: row.unit,
    orderedQty: Number(row.ordered_qty),
    receivedQty: Number(row.received_qty),
    reversedQty: Number(row.reversed_qty),
    pendingQty: Math.max(0, roundQty(Number(row.ordered_qty) - Number(row.received_qty))),
    status: row.status,
    expectedDate: row.expected_date
  }))
}
