import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as engineeringRepo from '@features/engineering/main/engineeringRepo'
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

function seedConfig(): { configId: string; modelId: string } {
  const model = engineeringRepo.createModel({ modelCode: 'KBL-100T' })
  const cfg = engineeringRepo.createConfig({
    towerModelId: model.id,
    configurationCode: 'STD',
    configurationName: '标准配置',
    productCategory: 'closed'
  })
  engineeringRepo.saveSpec({
    configurationId: cfg.config.id,
    attributeKey: 'flow',
    attributeName: '冷却水量',
    attributeValue: '100',
    unit: 'm³/h'
  })
  engineeringRepo.addMaterial({
    configurationId: cfg.config.id,
    category: '冷却器',
    spec: '6×L-100',
    unit: '台',
    qtyPerTower: 6
  })
  engineeringRepo.addMaterial({
    configurationId: cfg.config.id,
    category: '板件',
    spec: '1000×1000×2',
    unit: '件',
    qtyPerTower: 4
  })
  return { configId: cfg.config.id, modelId: model.id }
}

describe('P4 客户订单', () => {
  it('保存草稿：冻结配置、规格、用料与计算快照；列表按客户/型号/日期/状态筛选；没有订单编号', async () => {
    const { configId } = seedConfig()
    const created = await createOrder({
      customerName: '无锡测试客户',
      note: '月底交付',
      configurationId: configId,
      towerQty: 5
    })

    expect(created.order.status).toBe('draft')
    expect(created.order.customerName).toBe('无锡测试客户')
    expect(created.order.towerQty).toBe(5)
    expect(Object.keys(created.order)).not.toContain('code')
    expect(Object.keys(created.order)).not.toContain('orderCode')
    expect(created.configuration.modelCode).toBe('KBL-100T')
    expect(created.revision?.revisionCode).toBeTruthy()
    expect(created.specs.map((spec) => spec.attributeName)).toEqual(['冷却水量'])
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
    const model = engineeringRepo.createModel({ modelCode: 'KBL-200T' })
    const cfg = engineeringRepo.createConfig({
      towerModelId: model.id,
      configurationCode: 'STD',
      configurationName: '缺用量配置',
      productCategory: 'closed'
    })
    const cfgDetail = engineeringRepo.addMaterial({
      configurationId: cfg.config.id,
      category: '冷却器',
      spec: '6×L-200',
      unit: '台',
      qtyPerTower: null
    })
    const material = cfgDetail.materials[0]!
    const draft = await createOrder({ customerName: '客户甲', configurationId: cfg.config.id, towerQty: 3 })
    expect(draft.order.status).toBe('draft')
    expect(draft.order.errorCount).toBeGreaterThan(0)
    expect(draft.issues.some((issue) => issue.code === 'QTY_MISSING' && issue.level === 'error')).toBe(true)
    expect(() => confirmOrder(draft.order.id)).toThrow(/错误级异常/)
    await expect(
      createOrder({ customerName: '客户甲', configurationId: cfg.config.id, towerQty: 3, confirm: true })
    ).rejects.toThrow(/错误级异常/)

    // 补齐用量（自动生成新配置版本）后，旧草稿仍保留原错误，新订单可确认
    engineeringRepo.updateMaterial({
      id: material.id,
      configurationId: cfg.config.id,
      category: '冷却器',
      spec: '6×L-200',
      unit: '台',
      qtyPerTower: 6
    })
    const ok = await createOrder({
      customerName: '客户甲',
      configurationId: cfg.config.id,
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
    const { configId } = seedConfig()
    const original = await createOrder({
      customerName: '客户乙',
      note: '原单',
      configurationId: configId,
      towerQty: 2,
      confirm: true
    })
    expect(original.calculation.final.rows.map((row) => row.qty)).toEqual([12, 8])
    const originalRevision = original.revision?.revisionCode

    // 改资料：冷却器单台用量 6 → 10，并新增一条物料
    const detailBefore = engineeringRepo.getConfigDetail(configId)
    const cooler = detailBefore.materials.find((row) => row.category === '冷却器')!
    engineeringRepo.updateMaterial({
      id: cooler.id,
      configurationId: configId,
      category: '冷却器',
      spec: '6×L-100',
      unit: '台',
      qtyPerTower: 10
    })
    engineeringRepo.addMaterial({
      configurationId: configId,
      category: '弯头',
      spec: 'DN100',
      unit: '件',
      qtyPerTower: 2
    })

    // 旧订单仍只读展示原快照
    const old = getOrderDetail(original.order.id)
    expect(old.calculation.final.rows.map((row) => [row.spec, row.qty])).toEqual([
      ['6×L-100', 12],
      ['1000×1000×2', 8]
    ])
    expect(old.revision?.revisionCode).toBe(originalRevision)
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

  it('草稿修改：改数量/删除/手动添加后确认；已确认或已取消只读；取消订单不可再确认', async () => {
    const { configId } = seedConfig()
    const draft = await createOrder({ customerName: '客户丙', configurationId: configId, towerQty: 2 })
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

  it('第 10 阶段：新订单不再冻结外部文件路径；历史路径快照仅归档展示，不访问磁盘且不阻止确认', async () => {
    const { configId } = seedConfig()
    const draft = await createOrder({ customerName: '客户丁', configurationId: configId, towerQty: 1 })
    expect(draft.files).toEqual([])
    expect(draft.engineering.set).toBeNull()
    expect(draft.libraryRefs).toEqual([])

    // 模拟历史订单留下的外部路径快照：读取时只归档展示，不 stat 不存在的盘符
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO order_file_snapshots (
         id, snapshot_id, file_type, original_directory, original_file_path, file_name,
         revision, file_exists_at_order_time, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'legacy-file-snapshot-1',
      draft.snapshotId,
      'cad_main',
      'Z:\\不存在的历史工程目录\\CAD',
      'Z:\\不存在的历史工程目录\\CAD\\总图.dwg',
      '总图.dwg',
      'V1',
      1,
      now
    )
    const detail = getOrderDetail(draft.order.id)
    expect(detail.files).toHaveLength(1)
    expect(detail.files[0]).toMatchObject({
      fileType: 'cad_main',
      originalFilePath: 'Z:\\不存在的历史工程目录\\CAD\\总图.dwg',
      fileExistsAtOrderTime: true,
      existsNow: false,
      archived: true
    })
    // 历史外部路径不再阻止订单确认
    expect(() => confirmOrder(draft.order.id)).not.toThrow()
    expect(getOrderDetail(draft.order.id).order.status).toBe('confirmed')
  })
})