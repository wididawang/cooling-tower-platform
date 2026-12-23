import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as engineeringRepo from '@features/engineering/main/engineeringRepo'
import { saveFileBinding, scanFileSet } from '@features/engineering/main/fileSetRepo'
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

function bindFiles(configId: string): { cadMain: string; cadDir: string; invDir: string } {
  const root = path.join(dir, '工程资料')
  const cadDir = path.join(root, 'CAD')
  const invDir = path.join(root, 'Inventor')
  mkdirSync(cadDir, { recursive: true })
  mkdirSync(invDir, { recursive: true })
  const cadMain = path.join(cadDir, '总图.dwg')
  writeFileSync(cadMain, 'dwf')
  writeFileSync(path.join(invDir, '总装.iam'), 'iam')
  saveFileBinding({
    configurationId: configId,
    sourceRoot: root,
    cadDirectory: cadDir,
    cadMainFile: cadMain,
    inventorDirectory: invDir,
    inventorAssemblyFile: path.join(invDir, '总装.iam')
  })
  scanFileSet(configId)
  return { cadMain, cadDir, invDir }
}

describe('P4 客户订单', () => {
  it('保存草稿：冻结配置、规格、用料与计算快照；列表按客户/型号/日期/状态筛选；没有订单编号', () => {
    const { configId } = seedConfig()
    const created = createOrder({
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

  it('有错误级异常（单台用量为空）：允许存草稿，不允许确认；补齐用量后新建订单可确认', () => {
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
    const draft = createOrder({ customerName: '客户甲', configurationId: cfg.config.id, towerQty: 3 })
    expect(draft.order.status).toBe('draft')
    expect(draft.order.errorCount).toBeGreaterThan(0)
    expect(draft.issues.some((issue) => issue.code === 'QTY_MISSING' && issue.level === 'error')).toBe(true)
    expect(() => confirmOrder(draft.order.id)).toThrow(/错误级异常/)
    expect(() =>
      createOrder({ customerName: '客户甲', configurationId: cfg.config.id, towerQty: 3, confirm: true })
    ).toThrow(/错误级异常/)

    // 补齐用量（自动生成新配置版本）后，旧草稿仍保留原错误，新订单可确认
    engineeringRepo.updateMaterial({
      id: material.id,
      configurationId: cfg.config.id,
      category: '冷却器',
      spec: '6×L-200',
      unit: '台',
      qtyPerTower: 6
    })
    const ok = createOrder({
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

  it('历史订单快照不变：之后改工程资料库不影响旧订单；复制为新订单按当前资料库重算，不覆盖旧单', () => {
    const { configId } = seedConfig()
    const original = createOrder({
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
    const copied = duplicateOrder(original.order.id)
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

  it('草稿修改：改数量/删除/手动添加后确认；已确认或已取消只读；取消订单不可再确认', () => {
    const { configId } = seedConfig()
    const draft = createOrder({ customerName: '客户丙', configurationId: configId, towerQty: 2 })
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

  it('工程文件位置快照：保存原始路径与下单时状态；文件之后丢失只提示，不改历史路径，且阻止确认', () => {
    const { configId } = seedConfig()
    const { cadMain } = bindFiles(configId)
    const draft = createOrder({ customerName: '客户丁', configurationId: configId, towerQty: 1 })
    expect(draft.files.map((file) => file.fileType).sort()).toEqual([
      'cad_directory',
      'cad_main',
      'inventor_assembly',
      'inventor_directory',
      'source_root'
    ])
    expect(draft.files.every((file) => file.fileExistsAtOrderTime && file.existsNow)).toBe(true)
    const cadMainSnapshot = draft.files.find((file) => file.fileType === 'cad_main')!
    expect(cadMainSnapshot.originalFilePath).toBe(cadMain)

    unlinkSync(cadMain)
    const afterLost = getOrderDetail(draft.order.id)
    const lost = afterLost.files.find((file) => file.fileType === 'cad_main')!
    expect(lost.fileExistsAtOrderTime).toBe(true)
    expect(lost.existsNow).toBe(false)
    // 历史路径仍是原始路径，不替换
    expect(lost.originalFilePath).toBe(cadMain)
    expect(afterLost.engineering.set?.cadMainFile).toBe(cadMain)
    expect(() => confirmOrder(draft.order.id)).toThrow(/工程文件找不到/)
  })
})