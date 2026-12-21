import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PurchaseItemInput } from '@shared/types'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

// vi.mock 会被提升到 import 之前，holder 必须用 vi.hoisted 一起提升；
// 这样仓库模块加载时拿到的 getDb 才指向每个用例新建的测试库。
const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as repo from './purchaseRepo'
// 采购跟踪生成函数实际位于 business 的 purchaseReceivingRepo；测试走真实业务函数，不手写 purchase_trackings
import { generateTrackingsFromOrder } from '@features/business/main/purchaseReceivingRepo'

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-purchase-'))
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

function newOrder(towerQty = 1) {
  return repo.createOrder({ model: 'KBL-100T', towerQty })
}

describe('采购仓库主流程', () => {
  it('建单：订单号按 PO-YYYYMMDD-NN，明细为空，分组套用默认 13 组', () => {
    const detail = newOrder(3)
    expect(detail.order.code).toMatch(/^PO-\d{8}-\d{2}$/)
    expect(detail.order.code.endsWith('-01')).toBe(true)
    expect(detail.items).toEqual([])
    expect(detail.groups).toHaveLength(13)
    expect(detail.groups[0]).toEqual({ key: '板件', name: '板件' })
    expect(detail.groups[12]).toEqual({ key: '进出管径', name: '进出管径' })
  })

  it('同一天建第二单，序号递增到 -02', () => {
    newOrder()
    const second = newOrder()
    expect(second.order.code.endsWith('-02')).toBe(true)
    expect(repo.listOrders()).toHaveLength(2)
  })

  it('加行后改数量：明细里的 qty 按单台×台数写入并更新', () => {
    const detail = newOrder(3)
    // 4 件/台 × 3 台 = 12 件
    const item = repo.addItem({
      orderId: detail.order.id,
      category: '板件',
      name: '侧板',
      spec: '1000×1000×2',
      unit: '件',
      qty: 12
    })
    expect(item.qty).toBe(12)

    // 改成 5 件/台 × 3 台 = 15 件
    const updated = repo.updateItem({ id: item.id, qty: 15 })
    expect(updated.qty).toBe(15)
    expect(repo.getOrderDetail(detail.order.id).items[0]?.qty).toBe(15)
  })

  it('删除一行后能在最近删除里找到，撤销后原行回来', () => {
    const detail = newOrder()
    const item = repo.addItem({
      orderId: detail.order.id,
      category: '板件',
      name: '侧板',
      spec: '1000×1000×2',
      unit: '件',
      qty: 1
    })

    repo.removeItem(item.id)
    expect(repo.getOrderDetail(detail.order.id).items).toHaveLength(0)
    expect(repo.listDeleted()).toHaveLength(1)

    const result = repo.undoDelete(detail.order.id)
    expect(result).not.toBeNull()
    expect(result?.label).toBe('删除 1 行明细')
    expect(repo.getOrderDetail(detail.order.id).items).toHaveLength(1)
    expect(repo.listDeleted()).toHaveLength(0)
  })

  it('最近删除里的单行可以直接恢复', () => {
    const detail = newOrder()
    const item = repo.addItem({
      orderId: detail.order.id,
      category: '板件',
      name: '侧板',
      spec: '1000×1000×2',
      unit: '件',
      qty: 1
    })

    repo.removeItem(item.id)
    expect(repo.listDeleted()).toHaveLength(1)
    repo.restoreDeleted('item', item.id)
    expect(repo.getOrderDetail(detail.order.id).items).toHaveLength(1)
    expect(repo.listDeleted()).toHaveLength(0)
  })

  it('没有可撤销的改动时返回 null，不抛错', () => {
    const detail = newOrder()
    expect(repo.undoDelete(detail.order.id)).toBeNull()
  })

  it('数量单位不合规的行写不进去（1.5 件）', () => {
    const detail = newOrder()
    expect(() =>
      repo.addItem({
        orderId: detail.order.id,
        category: '板件',
        name: '侧板',
        spec: '1000×1000×2',
        unit: '件',
        qty: 1.5
      })
    ).toThrow()
  })

  it('订单软删除：列表里消失、最近删除里出现，恢复后回列表', () => {
    const detail = newOrder()
    const id = detail.order.id

    repo.removeOrder(id)
    expect(repo.listOrders().some((order) => order.id === id)).toBe(false)
    expect(repo.listDeleted()).toHaveLength(1)

    repo.restoreDeleted('order', id)
    expect(repo.listOrders().some((order) => order.id === id)).toBe(true)
    expect(repo.listDeleted()).toHaveLength(0)
  })

  it('多塔型：两个塔型各灌各的明细，按 towerModel 能分开取', () => {
    const detail = repo.createOrder({
      model: 'KBL-100T 1台 + KBL-200T 2台',
      towerQty: 3,
      towers: [
        { model: 'KBL-100T', qty: 1 },
        { model: 'KBL-200T', qty: 2 }
      ]
    })
    const orderId = detail.order.id

    const row = (name: string, qty: number): PurchaseItemInput => ({
      orderId,
      category: '板件',
      name,
      spec: '1000×1000×2',
      unit: '件',
      qty,
      sourceKind: 'library'
    })

    repo.replaceTowerDraftItems(orderId, 'KBL-100T', [row('100T 侧板', 2)], 1)
    repo.replaceTowerDraftItems(orderId, 'KBL-200T', [row('200T 侧板', 4)], 2)

    // 同一塔型重算时，上一次的自动行要软删掉，不能叠加成两行
    repo.replaceTowerDraftItems(orderId, 'KBL-100T', [row('100T 侧板-新', 3)], 1)

    const items = repo.getOrderDetail(orderId).items
    expect(items).toHaveLength(2)
    expect(new Set(items.map((item) => item.towerModel))).toEqual(new Set(['KBL-100T', 'KBL-200T']))
    expect(items.find((item) => item.towerModel === 'KBL-100T')?.qty).toBe(3)
    expect(items.find((item) => item.towerModel === 'KBL-200T')?.qty).toBe(4)
  })

  it('已生成跟踪的采购单不能彻底删除，归档后跟踪仍在', () => {
    const t = new Date().toISOString()
    db.prepare("INSERT INTO purchase_orders (id, code, model, status, created_at, updated_at) VALUES ('po-del', 'PO-DEL', 'KBL-350T', 'confirmed', ?, ?)").run(t, t)
    db.prepare("INSERT INTO purchase_items (id, order_id, seq, category, name, spec, unit, qty, created_at) VALUES ('it-del', 'po-del', 1, '电气', '电机', '7.5kW', '台', 1, ?)").run(t)
    db.prepare("INSERT INTO purchase_trackings (id, purchase_order_id, material_name, ordered_qty, status, created_at, updated_at) VALUES ('trk-del', 'po-del', '电机', 1, 'pending', ?, ?)").run(t, t)
    repo.removeOrder('po-del')
    expect(() => repo.purgeDeleted('order', 'po-del')).toThrow('不能彻底删除')
    expect((db.prepare("SELECT COUNT(*) AS n FROM purchase_trackings WHERE purchase_order_id = 'po-del'").get() as { n: number }).n).toBe(1)
  })

  it('通过业务函数 generateTrackingsFromOrder 从已确认采购单生成跟踪，软删归档后跟踪仍在且禁止彻底删除', () => {
    const detail = repo.createOrder({ model: 'KBL-350T', towerQty: 1 })
    repo.addItem({
      orderId: detail.order.id,
      category: '电气',
      name: '电机',
      spec: '7.5kW',
      unit: '台',
      qty: 1
    })
    repo.setOrderStatus(detail.order.id, 'confirmed')

    const first = generateTrackingsFromOrder(detail.order.id, new Date('2026-12-19T02:00:00.000Z'))
    expect(first).toEqual({ created: 1, existing: 0 })
    const second = generateTrackingsFromOrder(detail.order.id, new Date('2026-12-19T03:00:00.000Z'))
    expect(second).toEqual({ created: 0, existing: 1 })

    repo.removeOrder(detail.order.id)
    expect(() => repo.purgeDeleted('order', detail.order.id)).toThrow('不能彻底删除')
    expect((db.prepare('SELECT COUNT(*) AS n FROM purchase_trackings WHERE purchase_order_id = ?').get(detail.order.id) as { n: number }).n).toBe(1)
  })
})
