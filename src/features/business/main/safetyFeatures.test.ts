import path from 'path'
import os from 'os'
import { mkdtempSync, rmSync } from 'fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import { createInventoryItem, getInventoryItem, listInventory, removeInventoryItem } from '@features/inventory/main/inventoryRepo'
import * as closure from './closureRepo'
import { listArchivedRecords, restoreArchivedRecord } from './archiveRepo'
import { receiveTrackingToInventory, reverseReceiptToInventory, generateTrackingsFromOrder, listPurchaseReceipts, listReceivingDiscrepancies } from './purchaseReceivingRepo'
import { computeBomKit } from './bomKitRepo'
import { listModels, upsertModel } from '@features/models/main/modelRepo'
import {
  backfillModelLinks,
  exportModelCandidatesCsv,
  importModelMappingsCsv,
  listModelBackfillBatches,
  rollbackModelBatch,
  scanModelCandidates
} from '@features/models/main/modelGovernance'

let dir: string
let db: ShimDb
const now = (day: number): Date => new Date(2026, 11, day, 10, 0, 0, 0)

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-safety-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
})
afterEach(() => {
  holder.db = null
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('归档保留历史业务', () => {
  it('归档供应商不删除报价，可在归档列表找回并恢复', () => {
    const supplier = closure.saveSupplier({ name: '华东电机' }, now(1))
    const quote = closure.saveQuote({ supplierId: supplier.id, materialName: '风机电机', unitPrice: 1200 }, now(1))
    closure.removeSupplier(supplier.id)
    expect(closure.listSuppliers().some((item) => item.id === supplier.id)).toBe(false)
    const kept = closure.listQuotes({ supplierId: supplier.id })
    expect(kept.some((item) => item.id === quote.id)).toBe(true)
    const archived = listArchivedRecords('supplier')
    expect(archived.some((item) => item.id === supplier.id)).toBe(true)
    restoreArchivedRecord('supplier', supplier.id)
    expect(closure.listSuppliers().some((item) => item.id === supplier.id)).toBe(true)
    const audit = db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE entity_type = 'supplier' AND entity_id = ?").get(supplier.id) as { n: number }
    expect(Number(audit.n)).toBeGreaterThanOrEqual(2)
  })
})

describe('采购收货入库闭环', () => {
  it('从确认采购单幂等生成跟踪，收货事务累加库存，防超收', () => {
    const orderId = 'po-1'
    db.prepare(
      "INSERT INTO purchase_orders (id, code, model, status, created_at, updated_at) VALUES (?, 'PO-001', 'KBL-350T', 'confirmed', ?, ?)"
    ).run(orderId, now(1).toISOString(), now(1).toISOString())
    db.prepare(
      "INSERT INTO purchase_items (id, order_id, seq, category, name, spec, unit, qty, created_at) VALUES ('it-1', ?, 1, '电气', '电机', '7.5kW', '台', 3, ?)"
    ).run(orderId, now(1).toISOString())
    const first = generateTrackingsFromOrder(orderId, now(1))
    expect(first.created).toBe(1)
    const second = generateTrackingsFromOrder(orderId, now(1))
    expect(second).toMatchObject({ created: 0, existing: 1 })
    const tracking = closure.listPurchaseTrackings()[0]
    const item = createInventoryItem({ name: '电机', spec: '7.5kW', unit: '台', qty: 2 })
    const r1 = receiveTrackingToInventory({ trackingId: tracking.id, qty: 2, inventoryItemId: item.id }, now(2))
    expect(r1.trackingStatus).toBe('partial')
    expect(r1.inventoryQty).toBe(4)
    const r2 = receiveTrackingToInventory({ trackingId: tracking.id, qty: 1, inventoryItemId: item.id }, now(3))
    expect(r2.trackingStatus).toBe('received')
    expect(r2.inventoryQty).toBe(5)
    expect(listPurchaseReceipts(tracking.id)).toHaveLength(2)
    expect(() => receiveTrackingToInventory({ trackingId: tracking.id, qty: 1, inventoryItemId: item.id }, now(4))).toThrow('超过订购数量')
    const safety = closure.listInventorySafety().find((row) => row.itemId === item.id)
    expect(safety?.inTransitQty).toBe(0)
  })
})

describe('V1.3 数据安全整改', () => {
  it('库存材料只归档不物理删除：有库存不能归档，归档后流水保留且可恢复', () => {
    const item = createInventoryItem({ name: '填料', spec: '915*1030', unit: '片', qty: 5 })
    expect(() => removeInventoryItem(item.id)).toThrow('不能归档')
    const empty = createInventoryItem({ name: '空材料', spec: 'A', unit: '件', qty: 0 })
    removeInventoryItem(empty.id)
    expect(getInventoryItem(empty.id)).toBeNull()
    expect(listInventory().some((row) => row.id === empty.id)).toBe(false)
    expect(listArchivedRecords('inventory_item').some((row) => row.id === empty.id)).toBe(true)
    restoreArchivedRecord('inventory_item', empty.id)
    expect(listInventory().some((row) => row.id === empty.id)).toBe(true)
  })

  
  it('收货可冲销：回减库存与跟踪到货量，保留原记录且防重复冲销', () => {
    db.prepare("INSERT INTO purchase_orders (id, code, model, status, created_at, updated_at) VALUES ('po-rev', 'PO-REV', 'KBL-350T', 'confirmed', ?, ?)").run(now(1).toISOString(), now(1).toISOString())
    db.prepare("INSERT INTO purchase_items (id, order_id, seq, category, name, spec, unit, qty, created_at) VALUES ('it-rev', 'po-rev', 1, '电气', '电机', '11kW', '台', 3, ?)").run(now(1).toISOString())
    generateTrackingsFromOrder('po-rev', now(1))
    const tracking = closure.listPurchaseTrackings().find((row) => row.purchaseOrderId === 'po-rev')!
    const item = createInventoryItem({ name: '电机', spec: '11kW', unit: '台', qty: 0 })
    receiveTrackingToInventory({ trackingId: tracking.id, qty: 2, inventoryItemId: item.id }, now(2))
    const receipt = listPurchaseReceipts(tracking.id)[0]
    expect(receipt.status).toBe('posted')
    expect(receipt.inventoryItemName).toBe('电机')
    const reversed = reverseReceiptToInventory({ receiptId: receipt.id, reason: '录错' }, now(3))
    expect(reversed.inventoryQty).toBe(0)
    expect(reversed.trackingReceivedQty).toBe(0)
    expect(reversed.trackingStatus).toBe('pending')
    expect(listPurchaseReceipts(tracking.id)[0].status).toBe('reversed')
    expect(() => reverseReceiptToInventory({ receiptId: receipt.id }, now(4))).toThrow('已经冲销')
    expect((db.prepare("SELECT COUNT(*) AS n FROM inventory_movements WHERE source_type = 'purchase_receipt_reversal'").get() as { n: number }).n).toBe(1)
  })
})

describe('型号主数据治理', () => {
  it('只读扫描未关联写法，人工确认后回填并保留原文本和审计', () => {
    const model = upsertModel({ modelCode: 'KBL-350T' })
    db.prepare("INSERT INTO material_cards (id, tower_model, created_at, updated_at) VALUES ('mc-1', 'kbl 350t', ?, ?)").run(
      now(1).toISOString(),
      now(1).toISOString()
    )
    const candidates = scanModelCandidates()
    expect(candidates.some((group) => group.rawTexts.includes('kbl 350t'))).toBe(true)
    const result = backfillModelLinks([{ rawText: 'kbl 350t', modelId: model.id }], now(2))
    expect(result.updatedRows).toBe(1)
    const row = db.prepare("SELECT tower_model, model_id FROM material_cards WHERE id = 'mc-1'").get() as { tower_model: string; model_id: string }
    expect(row.tower_model).toBe('kbl 350t')
    expect(row.model_id).toBe(model.id)
    expect(scanModelCandidates().some((group) => group.rawTexts.includes('kbl 350t'))).toBe(false)
    expect(listModels().some((entry) => entry.id === model.id)).toBe(true)
  })

  it('回填记录旧 model_id 批次，可回滚，CSV 导出后可导入映射', () => {
    db.prepare("INSERT INTO material_cards (id, tower_model, created_at, updated_at) VALUES ('mc-rb', 'KBL 500T', ?, ?)").run(now(1).toISOString(), now(1).toISOString())
    const created = backfillModelLinks([{ rawText: 'KBL 500T', createModelCode: 'KBL-500T' }], now(2))
    expect(created.createdModels).toEqual(['KBL-500T'])
    expect(created.updatedRows).toBe(1)
    const batch = listModelBackfillBatches()[0]
    expect(batch.itemCount).toBe(1)
    const row1 = db.prepare("SELECT model_id FROM material_cards WHERE id = 'mc-rb'").get() as { model_id: string | null }
    expect(row1.model_id).toBeTruthy()
    const rolled = rollbackModelBatch(created.batchId, now(3))
    expect(rolled.restored).toBe(1)
    expect((db.prepare("SELECT model_id FROM material_cards WHERE id = 'mc-rb'").get() as { model_id: string | null }).model_id).toBeNull()
    expect(listModelBackfillBatches()[0].rolledBackAt).toBeTruthy()
    expect(() => rollbackModelBatch(created.batchId, now(4))).toThrow('已经回滚')

    db.prepare("INSERT INTO material_cards (id, tower_model, created_at, updated_at) VALUES ('mc-csv', 'kbl-350t', ?, ?)").run(now(1).toISOString(), now(1).toISOString())
    const csv = exportModelCandidatesCsv()
    expect(csv).toContain('kbl-350t')
    const imported = importModelMappingsCsv('rawText,targetModelCode\nkbl-350t,KBL-500T', now(4))
    expect(imported.updatedRows).toBe(1)
  })
})

describe('V1.17 采购收货幂等、单位换算、部分冲销与齐套口径', () => {
  function seedOrder(code: string, unit: string, qty: number): string {
    const orderId = `po-${code}`
    db.prepare("INSERT INTO purchase_orders (id, code, model, status, created_at, updated_at) VALUES (?, ?, 'KBL-350T', 'confirmed', ?, ?)").run(
      orderId,
      code,
      now(1).toISOString(),
      now(1).toISOString()
    )
    db.prepare("INSERT INTO purchase_items (id, order_id, seq, category, name, spec, unit, qty, created_at) VALUES (?, ?, 1, '电气', '电机', '7.5kW', ?, ?, ?)").run(
      `it-${code}`,
      orderId,
      unit,
      qty,
      now(1).toISOString()
    )
    generateTrackingsFromOrder(orderId, now(1))
    return closure.listPurchaseTrackings().find((row) => row.purchaseOrderId === orderId)!.id
  }

  it('同一幂等键重复提交只入库一次，返回第一次回执', () => {
    const trackingId = seedOrder('PO-IDEM', '台', 3)
    const item = createInventoryItem({ name: '电机', spec: '7.5kW', unit: '台', qty: 0 })
    const first = receiveTrackingToInventory({ trackingId, qty: 2, inventoryItemId: item.id, idempotencyKey: 'req-001' }, now(2))
    const second = receiveTrackingToInventory({ trackingId, qty: 2, inventoryItemId: item.id, idempotencyKey: 'req-001' }, now(3))
    expect(first.idempotent).toBeUndefined()
    expect(second.idempotent).toBe(true)
    expect(second.receipt.id).toBe(first.receipt.id)
    expect(getInventoryItem(item.id)?.qty).toBe(2)
    expect(listPurchaseReceipts(trackingId)).toHaveLength(1)
  })

  it('单位不一致阻止自动入库，人工确认换算数量与说明后按换算量入库', () => {
    const trackingId = seedOrder('PO-UNIT', '箱', 2)
    const item = createInventoryItem({ name: '电机', spec: '7.5kW', unit: '台', qty: 0 })
    expect(() => receiveTrackingToInventory({ trackingId, qty: 1, inventoryItemId: item.id }, now(2))).toThrow('单位不一致')
    expect(getInventoryItem(item.id)?.qty).toBe(0)
    expect(() => receiveTrackingToInventory({ trackingId, qty: 1, inventoryItemId: item.id, conversion: { inventoryQty: 2, note: '' } }, now(2))).toThrow('换算说明')
    const ok = receiveTrackingToInventory({ trackingId, qty: 1, inventoryItemId: item.id, conversion: { inventoryQty: 2, note: '1 箱 = 2 台' } }, now(2))
    expect(ok.inventoryQty).toBe(2)
    expect(ok.trackingReceivedQty).toBe(1)
    const move = db.prepare("SELECT qty, note FROM inventory_movements WHERE source_type = 'purchase_receipt_item'").get() as { qty: number; note: string }
    expect(move.qty).toBe(2)
    expect(move.note).toContain('1 箱 = 2 台')
    const tracking = closure.listPurchaseTrackings().find((row) => row.id === trackingId)
    expect(tracking?.status).toBe('partial')
  })

  it('部分冲销按数量回减库存与到货量，保留回执并可继续冲销剩余', () => {
    const trackingId = seedOrder('PO-PART', '台', 3)
    const item = createInventoryItem({ name: '电机', spec: '7.5kW', unit: '台', qty: 0 })
    const received = receiveTrackingToInventory({ trackingId, qty: 3, inventoryItemId: item.id }, now(2))
    const part = reverseReceiptToInventory({ receiptId: received.receipt.id, qty: 1, reason: '少收 1 台' }, now(3))
    expect(part.reversedQty).toBe(1)
    expect(part.trackingReceivedQty).toBe(2)
    expect(part.trackingStatus).toBe('partial')
    expect(part.inventoryQty).toBe(2)
    expect(listPurchaseReceipts(trackingId)[0]).toMatchObject({ status: 'posted', reversedQty: 1 })
    const rest = reverseReceiptToInventory({ receiptId: received.receipt.id, reason: '剩余退回' }, now(4))
    expect(rest.reversedQty).toBe(2)
    expect(rest.inventoryQty).toBe(0)
    expect(rest.trackingReceivedQty).toBe(0)
    expect(listPurchaseReceipts(trackingId)[0].status).toBe('reversed')
    const reversals = db.prepare('SELECT COUNT(*) AS n FROM purchase_receipt_reversals WHERE receipt_id = ?').get(received.receipt.id) as { n: number }
    expect(Number(reversals.n)).toBe(2)
    expect(() => reverseReceiptToInventory({ receiptId: received.receipt.id }, now(5))).toThrow('已经冲销')
  })

  it('收货差异报表列出待收数量，齐套区分现存可用/已分配/待检/在途', () => {
    const trackingId = seedOrder('PO-KIT', '台', 5)
    const item = createInventoryItem({ name: '电机', spec: '7.5kW', unit: '台', qty: 4 })
    receiveTrackingToInventory({ trackingId, qty: 2, inventoryItemId: item.id }, now(2))
    const discrepancy = listReceivingDiscrepancies().find((row) => row.trackingId === trackingId)
    expect(discrepancy).toMatchObject({ orderedQty: 5, receivedQty: 2, pendingQty: 3, status: 'partial' })

    db.prepare("INSERT INTO projects (id, code, name, customer, tower_type, tower_groups, status, remark, created_at, updated_at) VALUES ('p-kit', 'PRJ-KIT', '齐套测试', '', 'KBL-350T', NULL, 'active', '', ?, ?)").run(
      now(1).toISOString(),
      now(1).toISOString()
    )
    db.prepare("INSERT INTO materials (id, category, tower_model, name, spec, unit, qty_per_tower, created_at, updated_at) VALUES ('m-kit', '电气', 'KBL-350T', '电机', '7.5kW', '台', 2, ?, ?)").run(
      now(1).toISOString(),
      now(1).toISOString()
    )
    db.prepare("INSERT INTO inventory_reservations (id, item_id, project_id, qty, status, created_at, updated_at) VALUES ('r-kit', ?, 'p-kit', 1, 'active', ?, ?)").run(
      item.id,
      now(1).toISOString(),
      now(1).toISOString()
    )
    const kit = computeBomKit('p-kit')
    const line = kit.lines.find((entry) => entry.name === '电机')!
    expect(line.required).toBe(2)
    expect(line.reservedOwn).toBe(1)
    expect(line.allocated).toBe(1)
    expect(line.stockAvailable).toBe(5)
    expect(line.pendingInspection).toBe(0)
    expect(line.inTransit).toBe(3)
  })
})