import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import {
  cancelOrder,
  confirmOrder,
  createOrder,
  duplicateOrder,
  getOrderDetail,
  listOrders,
  updateDraftOrder
} from './orderService'

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-orders-'))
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

let seq = 0
function uid(prefix: string): string {
  seq += 1
  return `${prefix}-${seq}`
}

const NOW = '2026-12-26T00:00:00.000Z'

/** 型号级造数：塔型 → 用料卡 → 明细 */
function seedModel(input: { modelCode: string; materials?: { category: string; spec: string; unit: string; qtyPerTower: number | null }[] }) {
  const modelId = uid('model')
  db.prepare(
    `INSERT INTO tower_models (id, model_code, norm_key, status, note, created_at, updated_at)
     VALUES (?, ?, ?, 'active', NULL, ?, ?)`
  ).run(modelId, input.modelCode, input.modelCode.toUpperCase(), NOW, NOW)

  const cardId = uid('card')
  db.prepare(
    `INSERT INTO material_cards (id, tower_model, kind, model_id, note, created_at, updated_at)
     VALUES (?, ?, 'closed', ?, NULL, ?, ?)`
  ).run(cardId, input.modelCode, modelId, NOW, NOW)

  for (const row of input.materials ?? []) {
    db.prepare(
      `INSERT INTO materials (id, category, tower_model, name, spec, unit, qty_per_tower,
                              qty_blank_confirmed, card_id, model_id, sort_order, source, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, 'manual', NULL, ?, ?)`
    ).run(uid('mat'), row.category, input.modelCode, row.category, row.spec, row.unit, row.qtyPerTower, cardId, modelId, NOW, NOW)
  }
  return { modelId }
}

/** 改某型号一条物料的单台用量 */
function updateMaterialQty(modelCode: string, spec: string, qtyPerTower: number | null) {
  db.prepare(
    `UPDATE materials SET qty_per_tower = ?, updated_at = ? WHERE spec = ? AND tower_model = ?`
  ).run(qtyPerTower, NOW, spec, modelCode)
}

/** 加一条物料 */
function addMaterial(modelCode: string, row: { category: string; spec: string; unit: string; qtyPerTower: number | null }) {
  db.prepare(
    `INSERT INTO materials (id, category, tower_model, name, spec, unit, qty_per_tower,
                            qty_blank_confirmed, card_id, model_id, sort_order, source, note, created_at, updated_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, 0, mc.id, mc.model_id, 0, 'manual', NULL, ?, ?
     FROM material_cards mc WHERE mc.tower_model = ? AND mc.deleted_at IS NULL`
  ).run(uid('mat'), row.category, modelCode, row.category, row.spec, row.unit, row.qtyPerTower, NOW, NOW, modelCode)
}

describe('P4 客户订单', () => {
  it('保存草稿：冻结型号、单台用料与计算快照；列表按客户/型号/日期/状态筛选；没有订单编号', async () => {
    const { modelId } = seedModel({
      modelCode: 'KBL-100T',
      materials: [
        { category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 6 },
        { category: '板件', spec: '1000×1000×2', unit: '件', qtyPerTower: 4 }
      ]
    })
    const created = await createOrder({
      customerName: '无锡测试客户',
      note: '月底交付',
      modelId,
      towerQty: 5
    })

    expect(created.order.status).toBe('draft')
    expect(created.order.customerName).toBe('无锡测试客户')
    expect(created.order.towerQty).toBe(5)
    expect(Object.keys(created.order)).not.toContain('code')
    expect(Object.keys(created.order)).not.toContain('orderCode')
    expect(created.model.modelCode).toBe('KBL-100T')
    // 没有人工调整时最终结果就是系统计算
    expect(created.calculation.final.rows.map((row) => [row.spec, row.qty])).toEqual([
      ['6×L-100', 30],
      ['1000×1000×2', 20]
    ])
    expect(created.calculation.base.rows).toHaveLength(2)

    const all = listOrders()
    expect(all).toHaveLength(1)
    expect(all[0]?.rowCount).toBe(2)
    expect(listOrders({ keyword: '无锡' })).toHaveLength(1)
    expect(listOrders({ keyword: '不存在的客户' })).toHaveLength(0)
    expect(listOrders({ modelCode: 'KBL-100T' })).toHaveLength(1)
    expect(listOrders({ modelCode: 'KBL-200T' })).toHaveLength(0)
    expect(listOrders({ status: 'draft' })).toHaveLength(1)
    expect(listOrders({ status: 'confirmed' })).toHaveLength(0)
    const today = new Date()
    const text = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    expect(listOrders({ from: text, to: text })).toHaveLength(1)
    expect(listOrders({ to: '2000-01-01' })).toHaveLength(0)
  })

  it('有错误级异常（单台用量为空）：允许存草稿，不允许确认；补齐用量后新建订单可确认', async () => {
    const { modelId } = seedModel({
      modelCode: 'KBL-200T',
      materials: [{ category: '冷却器', spec: '6×L-200', unit: '台', qtyPerTower: null }]
    })
    const draft = await createOrder({ customerName: '客户甲', modelId, towerQty: 3 })
    expect(draft.order.status).toBe('draft')
    expect(draft.order.errorCount).toBeGreaterThan(0)
    expect(draft.issues.some((issue) => issue.code === 'QTY_MISSING' && issue.level === 'error')).toBe(true)
    expect(() => confirmOrder(draft.order.id)).toThrow(/错误级异常/)
    await expect(
      createOrder({ customerName: '客户甲', modelId, towerQty: 3, confirm: true })
    ).rejects.toThrow(/错误级异常/)

    // 补齐用量后，旧草稿仍保留原错误，新订单可确认
    updateMaterialQty('KBL-200T', '6×L-200', 6)
    const ok = await createOrder({
      customerName: '客户甲',
      modelId,
      towerQty: 3,
      confirm: true
    })
    expect(ok.order.status).toBe('confirmed')
    expect(ok.order.confirmedAt).not.toBeNull()
    expect(ok.calculation.final.rows[0]?.qty).toBe(18)
    // 旧草稿快照不变
    expect(getOrderDetail(draft.order.id).issues.some((issue) => issue.code === 'QTY_MISSING')).toBe(true)
  })

  it('历史订单快照不变：之后改工程资料库不影响旧订单；复制为新订单按当前资料库重算，不覆盖旧单', async () => {
    const { modelId } = seedModel({
      modelCode: 'KBL-300T',
      materials: [
        { category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 6 },
        { category: '板件', spec: '1000×1000×2', unit: '件', qtyPerTower: 4 }
      ]
    })
    const original = await createOrder({
      customerName: '客户乙',
      note: '原单',
      modelId,
      towerQty: 2,
      confirm: true
    })
    expect(original.calculation.final.rows.map((row) => row.qty)).toEqual([12, 8])

    // 改资料：冷却器单台用量 6 → 10，并新增一条物料
    updateMaterialQty('KBL-300T', '6×L-100', 10)
    addMaterial('KBL-300T', { category: '弯头', spec: 'DN100', unit: '件', qtyPerTower: 2 })

    // 旧订单仍只读展示原快照
    const old = getOrderDetail(original.order.id)
    expect(old.calculation.final.rows.map((row) => [row.spec, row.qty])).toEqual([
      ['6×L-100', 12],
      ['1000×1000×2', 8]
    ])
    expect(old.rawMaterials).toHaveLength(2)
    expect(old.order.status).toBe('confirmed')

    // 复制为新订单：按当前资料库重算（单台用量 10×2=20，加 2 条弯头），新建草稿，旧单不变
    const copied = await duplicateOrder(original.order.id)
    expect(copied.order.id).not.toBe(original.order.id)
    expect(copied.order.status).toBe('draft')
    expect(copied.calculation.final.rows).toHaveLength(3)
    expect(copied.calculation.final.rows.map((row) => [row.spec, row.qty])).toEqual(
      expect.arrayContaining([
        ['6×L-100', 20],
        ['1000×1000×2', 8],
        ['DN100', 4]
      ])
    )
    expect(copied.order.note).toContain('复制自')
    expect(getOrderDetail(original.order.id).calculation.final.rows).toHaveLength(2)
  })

  it('图纸冻结进快照：建单后资料库增删图纸不影响历史订单图纸清单', async () => {
    const { modelId } = seedModel({
      modelCode: 'KBL-250T',
      materials: [{ category: '冷却器', spec: '6×L-250', unit: '台', qtyPerTower: 6 }]
    })
    const folderId = uid('folder')
    db.prepare(
      `INSERT INTO library_folders (id, parent_id, name, created_at, updated_at, deleted_at)
       VALUES (?, NULL, 'CAD图纸', ?, ?, NULL)`
    ).run(folderId, NOW, NOW)
    const addDrawing = (name: string) => {
      const fileId = uid('file')
      db.prepare(
        `INSERT INTO library_files (id, folder_id, name, extension, mime_type, file_size, checksum, storage_key, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, 'dwg', NULL, 999, 'sha-x', ?, ?, ?, NULL)`
      ).run(fileId, folderId, name, `library/files/${fileId}`, NOW, NOW)
      db.prepare(
        `INSERT INTO library_file_versions (id, file_id, version_number, checksum, storage_key, file_size, created_at)
         VALUES (?, ?, 2, 'sha-x', ?, 999, ?)`
      ).run(uid('ver'), fileId, `library/files/${fileId}`, NOW)
      return fileId
    }
    const drawingId = addDrawing('KBL-250T-总图.dwg')

    const created = await createOrder({ customerName: '客户丁', modelId, towerQty: 1, confirm: true })
    expect(created.libraryFiles.map((file) => file.name)).toEqual(['KBL-250T-总图.dwg'])
    expect(created.libraryFiles[0]?.fileId).toBe(drawingId)
    expect(created.libraryFiles[0]?.versionNumber).toBe(2)
    const frozenRows = db
      .prepare('SELECT COUNT(*) AS n FROM order_file_snapshots WHERE snapshot_id = ?')
      .get(created.snapshotId) as { n: number }
    expect(frozenRows.n).toBe(1)

    // 资料库变化：删掉原图、新增另一张
    db.prepare('UPDATE library_files SET deleted_at = ? WHERE id = ?').run(NOW, drawingId)
    addDrawing('KBL-250T-新图.dwg')

    const old = getOrderDetail(created.order.id)
    expect(old.libraryFiles.map((file) => file.name)).toEqual(['KBL-250T-总图.dwg'])
    expect(old.libraryFiles[0]?.fileId).toBe(drawingId)
  })

  it('草稿修改：改数量/删除/手动添加后确认；已确认或已取消只读；取消订单不可再确认', async () => {
    const { modelId } = seedModel({
      modelCode: 'KBL-400T',
      materials: [
        { category: '冷却器', spec: '6×L-400', unit: '台', qtyPerTower: 6 },
        { category: '板件', spec: '1000×1000×2', unit: '件', qtyPerTower: 4 }
      ]
    })
    const draft = await createOrder({ customerName: '客户丙', modelId, towerQty: 2 })
    const rows = draft.calculation.base.rows
    const first = rows[0]!
    const second = rows[1]!
    const updated = updateDraftOrder({
      orderId: draft.order.id,
      adjustments: {
        qtyEdits: { [first.rowId]: 50 },
        removedRowIds: [second.rowId],
        addedRows: [
          { id: 'manual-1', category: '弯头', name: undefined, spec: 'DN80', unit: '件', qty: 9, note: '现场加装' }
        ]
      }
    })
    const finalRows = updated.calculation.final.rows
    expect(finalRows.find((row) => row.rowId === first.rowId)?.qty).toBe(50)
    expect(finalRows.some((row) => row.rowId === second.rowId)).toBe(false)
    const manual = finalRows.find((row) => row.origin === 'manual')
    expect(manual?.spec).toBe('DN80')
    expect(manual?.qty).toBe(9)
    expect(manual?.edited).toBe(false)

    const confirmed = confirmOrder(draft.order.id)
    expect(confirmed.order.status).toBe('confirmed')
    expect(() =>
      updateDraftOrder({ orderId: draft.order.id, adjustments: { qtyEdits: {}, removedRowIds: [], addedRows: [] } })
    ).toThrow(/只有草稿订单可以修改/)
    expect(() => confirmOrder(draft.order.id)).toThrow(/已经确认/)

    const cancelled = cancelOrder(draft.order.id)
    expect(cancelled.order.status).toBe('cancelled')
    expect(cancelled.order.cancelledAt).not.toBeNull()
    expect(() => confirmOrder(draft.order.id)).toThrow(/已取消/)
    expect(() => cancelOrder(draft.order.id)).toThrow(/已经取消/)
    // 取消后快照仍可读
    expect(getOrderDetail(draft.order.id).calculation.final.rows).toHaveLength(2)
  })
})
