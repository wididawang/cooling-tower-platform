import path from 'path'
import os from 'os'
import { mkdtempSync, rmSync } from 'fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))
vi.mock('electron', () => ({ dialog: { showSaveDialog: vi.fn() } }))

import * as closure from './closureRepo'
import { listArchivedRecords, pageArchivedRecords, restoreArchivedRecord, restoreEquipmentWithWorkOrders } from './archiveRepo'
import { buildReportSummary, listEquipmentInRange, listQualityInspectionsInRange, listWorkOrdersInRange } from './reportsRepo'
import { smokeExportPath } from '@main/utils/smokeExport'
import { summarizeWorkOrdersByEvents } from '@shared/workOrderStats'
import { WORK_ORDER_ACTION } from '@shared/ledgerLabels'

let dir: string
let db: ShimDb
const at = (day: number, hour = 9): Date => new Date(2026, 11, day, hour, 0, 0, 0)

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-business-v113-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
})

afterEach(() => {
  delete process.env.KELDE_SMOKE_EXPORT_DIR
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('V1.13 N1 归档恢复顺序约束与批量恢复', () => {
  it('设备仍在归档时不能单独恢复其工单，报错且数据/审计不变；归档分页带出依赖标记', () => {
    const eq = closure.saveEquipment({ customerName: '华东化纤', serialNo: 'SN-001' }, at(1))
    const w1 = closure.saveWorkOrder({ equipmentId: eq.id, title: '风机异响' }, at(2))
    const w2 = closure.saveWorkOrder({ equipmentId: eq.id, title: '补水阀渗漏' }, at(3))
    closure.removeEquipment(eq.id)

    const page = pageArchivedRecords()
    const workOrderRows = page.items.filter((item) => item.entityType === 'after_sales_work_order')
    expect(workOrderRows).toHaveLength(2)
    expect(workOrderRows.every((item) => item.equipmentArchived === true && item.equipmentId === eq.id)).toBe(true)
    const equipmentRow = page.items.find((item) => item.entityType === 'after_sales_equipment')
    expect(equipmentRow?.archivedWorkOrderCount).toBe(2)
    const listed = listArchivedRecords().find((item) => item.entityType === 'after_sales_equipment' && item.id === eq.id)
    expect(listed?.archivedWorkOrderCount).toBe(2)
    const listedOrder = listArchivedRecords().find((item) => item.entityType === 'after_sales_work_order' && item.id === w1.id)
    expect(listedOrder?.equipmentArchived).toBe(true)

    expect(() => restoreArchivedRecord('after_sales_work_order', w1.id, at(19))).toThrow('请先恢复该工单所属的设备档案')

    const eqRow = db.prepare('SELECT deleted_at FROM after_sales_equipment WHERE id = ?').get(eq.id) as { deleted_at: string | null }
    expect(eqRow.deleted_at).toBeTruthy()
    const orderRows = db.prepare('SELECT id, deleted_at FROM after_sales_work_orders WHERE equipment_id = ?').all(eq.id) as { id: string; deleted_at: string | null }[]
    expect(orderRows.every((row) => Boolean(row.deleted_at))).toBe(true)
    const restoreAudits = db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action IN ('restore', 'restore-cascade')").get() as { n: number }
    expect(Number(restoreAudits.n)).toBe(0)
    expect(closure.listWorkOrders()).toEqual([])

    // 先恢复设备后仍可单独恢复某条工单（旧路径保留），单条恢复审计标记 restoredBy: single
    restoreArchivedRecord('after_sales_equipment', eq.id, at(19))
    restoreArchivedRecord('after_sales_work_order', w1.id, at(19))
    expect(closure.listWorkOrders().map((item) => item.id)).toEqual([w1.id])
    expect(w2.id).not.toBe(w1.id)
    const singleAudit = db
      .prepare("SELECT after_json FROM audit_events WHERE entity_type = 'after_sales_work_order' AND entity_id = ? AND action = 'restore'")
      .get(w1.id) as { after_json: string }
    expect(JSON.parse(singleAudit.after_json)).toEqual({ deleted_at: null, restoredBy: 'single' })
  })

  it('恢复设备后解除工单依赖标记，剩余归档工单可正常恢复', () => {
    const eq = closure.saveEquipment({ customerName: '恒泰新材料', serialNo: 'SN-002' }, at(1))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '配电箱跳闸' }, at(2))
    closure.removeEquipment(eq.id)
    restoreArchivedRecord('after_sales_equipment', eq.id, at(19))
    const page = pageArchivedRecords({ entityType: 'after_sales_work_order' })
    expect(page.items).toHaveLength(1)
    expect(page.items[0].equipmentArchived).toBe(false)
  })

  it('批量恢复设备及名下 2 条工单：全部可见，写 N+2 条审计（设备 1 + 工单 2 + restore-cascade 1）', () => {
    const eq = closure.saveEquipment({ customerName: '华东化纤', serialNo: 'SN-001' }, at(1))
    const other = closure.saveEquipment({ customerName: '常州新材', serialNo: 'SN-009' }, at(1))
    const w1 = closure.saveWorkOrder({ equipmentId: eq.id, title: '风机异响' }, at(2))
    const w2 = closure.saveWorkOrder({ equipmentId: eq.id, title: '补水阀渗漏' }, at(3))
    const keep = closure.saveWorkOrder({ equipmentId: other.id, title: '保持可见' }, at(4))
    closure.removeEquipment(eq.id)
    const archiveAuditsBefore = db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'archive'").get() as { n: number }

    const outcome = restoreEquipmentWithWorkOrders(eq.id, at(19))
    expect(outcome.equipmentId).toBe(eq.id)
    expect([...outcome.restoredWorkOrderIds].sort()).toEqual([w1.id, w2.id].sort())

    expect(closure.listEquipment().map((item) => item.id).sort()).toEqual([eq.id, other.id].sort())
    expect(closure.listWorkOrders().map((item) => item.id).sort()).toEqual([w1.id, w2.id, keep.id].sort())
    const archivedAfter = pageArchivedRecords()
    expect(archivedAfter.items.filter((item) => item.entityType === 'after_sales_work_order' || item.entityType === 'after_sales_equipment')).toEqual([])

    const audits = db
      .prepare("SELECT entity_type, entity_id, action FROM audit_events WHERE action IN ('restore', 'restore-cascade') ORDER BY action, entity_id")
      .all() as { entity_type: string; entity_id: string; action: string }[]
    expect(audits).toHaveLength(4)
    expect(audits.filter((row) => row.action === 'restore')).toHaveLength(3)
    expect(audits.filter((row) => row.action === 'restore').filter((row) => row.entity_type === 'after_sales_equipment')).toEqual([
      { entity_type: 'after_sales_equipment', entity_id: eq.id, action: 'restore' }
    ])
    expect(audits.filter((row) => row.action === 'restore' && row.entity_type === 'after_sales_work_order').map((row) => row.entity_id).sort()).toEqual([w1.id, w2.id].sort())
    expect(audits.filter((row) => row.action === 'restore-cascade')).toEqual([{ entity_type: 'after_sales_equipment', entity_id: eq.id, action: 'restore-cascade' }])
    // 归档审计保留，不删除历史
    const archiveAuditsAfter = db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'archive'").get() as { n: number }
    expect(Number(archiveAuditsAfter.n)).toBe(Number(archiveAuditsBefore.n))

    // 级联恢复审计语义：子工单标记 cascade，摘要记录恢复条数与完整工单列表
    const childRestores = db
      .prepare("SELECT entity_id, after_json FROM audit_events WHERE action = 'restore' AND entity_type = 'after_sales_work_order' ORDER BY entity_id")
      .all() as { entity_id: string; after_json: string }[]
    expect(childRestores.every((row) => JSON.parse(row.after_json).restoredBy === 'cascade')).toBe(true)
    const cascadeAudit = db.prepare("SELECT before_json, after_json FROM audit_events WHERE action = 'restore-cascade'").get() as {
      before_json: string
      after_json: string
    }
    const cascadeBefore = JSON.parse(cascadeAudit.before_json) as { archivedWorkOrderCount: number; archivedWorkOrderIds: string[] }
    const cascadeAfter = JSON.parse(cascadeAudit.after_json) as { restoredCount: number; restoredWorkOrderIds: string[] }
    expect(cascadeBefore.archivedWorkOrderCount).toBe(2)
    expect([...cascadeBefore.archivedWorkOrderIds].sort()).toEqual([w1.id, w2.id].sort())
    expect(cascadeAfter.restoredCount).toBe(2)
    expect([...cascadeAfter.restoredWorkOrderIds].sort()).toEqual([w1.id, w2.id].sort())
  })

  it('批量恢复正常路径：未被归档的设备不能重复恢复', () => {
    const eq = closure.saveEquipment({ customerName: '无锡机电', serialNo: 'SN-003' }, at(1))
    expect(() => restoreEquipmentWithWorkOrders(eq.id, at(19))).toThrow('该记录当前未归档')
    expect(() => restoreEquipmentWithWorkOrders('not-exist', at(19))).toThrow('归档记录不存在')
  })

  it('事务回滚：第二条工单恢复失败时，设备、第一条工单与全部审计一起回滚', () => {
    const eq = closure.saveEquipment({ customerName: '华东化纤', serialNo: 'SN-001' }, at(1))
    const w1 = closure.saveWorkOrder({ equipmentId: eq.id, title: '风机异响' }, at(2))
    const w2 = closure.saveWorkOrder({ equipmentId: eq.id, title: '补水阀渗漏' }, at(3))
    closure.removeEquipment(eq.id)

    db.exec(`CREATE TRIGGER block_work_order_restore BEFORE UPDATE OF deleted_at ON after_sales_work_orders
      WHEN OLD.id = '${w2.id}' BEGIN SELECT RAISE(ABORT, '模拟恢复工单失败'); END;`)
    expect(() => restoreEquipmentWithWorkOrders(eq.id, at(19))).toThrow()

    const eqRow = db.prepare('SELECT deleted_at FROM after_sales_equipment WHERE id = ?').get(eq.id) as { deleted_at: string | null }
    expect(eqRow.deleted_at).toBeTruthy()
    const rows = db.prepare('SELECT id, deleted_at FROM after_sales_work_orders WHERE equipment_id = ?').all(eq.id) as { id: string; deleted_at: string | null }[]
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => Boolean(row.deleted_at))).toBe(true)
    const restoreAudits = db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action IN ('restore', 'restore-cascade')").get() as { n: number }
    expect(Number(restoreAudits.n)).toBe(0)

    db.exec('DROP TRIGGER block_work_order_restore')
    const outcome = restoreEquipmentWithWorkOrders(eq.id, at(19))
    expect([...outcome.restoredWorkOrderIds].sort()).toEqual([w1.id, w2.id].sort())
    expect(closure.listWorkOrders()).toHaveLength(2)
  })
})

describe('V1.13 N2 报表卡片与明细对账闭环', () => {
  it('售后 3 张卡：设备档案、未完成工单、回访到期，卡片数字 == 各指标明细条数（含回访日期=今天）', () => {
    const e1 = closure.saveEquipment({ customerName: '华瑞化工', serialNo: 'SN-101' }, at(2))
    const e2 = closure.saveEquipment({ customerName: '恒泰新材料', serialNo: 'SN-102' }, at(4))
    closure.saveEquipment({ customerName: '区间外设备', serialNo: 'SN-103' }, at(16))

    const w1 = closure.saveWorkOrder({ equipmentId: e1.id, title: '到期未关闭', revisitDue: '2026-12-10' }, at(3))
    const w2 = closure.saveWorkOrder({ equipmentId: e1.id, title: '到期但已关闭', status: 'closed', revisitDue: '2026-12-10' }, at(4))
    const w3 = closure.saveWorkOrder({ equipmentId: e2.id, title: '进行中无回访', status: 'in_progress' }, at(5))
    const w4 = closure.saveWorkOrder({ equipmentId: e2.id, title: '已关闭未来回访', status: 'closed', revisitDue: '2026-12-25' }, at(6))
    const w5 = closure.saveWorkOrder({ equipmentId: e2.id, title: '未关闭未来回访', revisitDue: '2026-12-25' }, at(7))
    const w6 = closure.saveWorkOrder({ equipmentId: e1.id, title: '今天回访到期', revisitDue: '2026-12-19' }, at(8))
    closure.saveWorkOrder({ equipmentId: e1.id, title: '区间外工单', revisitDue: '2026-12-01' }, at(1))

    const filter = { from: '2026-12-02', to: '2026-12-15' }
    const now = at(19, 10)
    const summary = buildReportSummary(now, filter)

    const equipmentDetail = listEquipmentInRange(filter.from, filter.to)
    const openDetail = listWorkOrdersInRange(filter.from, filter.to, 'open', now)
    const revisitDetail = listWorkOrdersInRange(filter.from, filter.to, 'revisitDue', now)
    const allDetail = listWorkOrdersInRange(filter.from, filter.to, undefined, now)

    expect(summary.afterSales.equipmentCount).toBe(equipmentDetail.length)
    expect(summary.afterSales.equipmentCount).toBe(2)
    expect(equipmentDetail.map((item) => item.id).sort()).toEqual([e1.id, e2.id].sort())

    expect(summary.afterSales.openOrders).toBe(openDetail.length)
    expect(summary.afterSales.openOrders).toBe(4)
    expect(openDetail.map((item) => item.id).sort()).toEqual([w1.id, w3.id, w5.id, w6.id].sort())
    expect(openDetail.map((item) => item.id)).not.toContain(w2.id)
    expect(openDetail.map((item) => item.id)).not.toContain(w4.id)

    expect(summary.afterSales.revisitDue).toBe(revisitDetail.length)
    expect(summary.afterSales.revisitDue).toBe(2)
    expect(revisitDetail.map((item) => item.id).sort()).toEqual([w1.id, w6.id].sort())
    expect(revisitDetail.map((item) => item.id)).not.toContain(w2.id)
    expect(revisitDetail.map((item) => item.id)).not.toContain(w4.id)
    expect(revisitDetail.map((item) => item.id)).not.toContain(w5.id)

    expect(allDetail).toHaveLength(6)

    // 跨天边界：把 today 挪到回访日期前一天，w6 不再算到期，汇总与明细同步变化
    const beforeDue = buildReportSummary(at(18, 10), filter)
    const revisitDetailBefore = listWorkOrdersInRange(filter.from, filter.to, 'revisitDue', at(18, 10))
    expect(beforeDue.afterSales.revisitDue).toBe(revisitDetailBefore.length)
    expect(beforeDue.afterSales.revisitDue).toBe(1)
    expect(revisitDetailBefore.map((item) => item.id)).toEqual([w1.id])
  })

  it('质量 4 张卡：总数、未关闭（不含不合格）、不合格、已关闭，卡片数字 == 各指标明细条数', () => {
    const q1 = closure.saveQualityInspection({ title: '计划中', status: 'planned' }, at(3))
    const q2 = closure.saveQualityInspection({ title: '检验中', status: 'in_progress' }, at(4))
    const q3 = closure.saveQualityInspection({ title: '不合格单', status: 'failed' }, at(5))
    const q4 = closure.saveQualityInspection({ title: '已关闭合格', status: 'closed' }, at(6))
    const q5 = closure.saveQualityInspection({ title: '整改中', status: 'rectifying' }, at(7))
    closure.saveQualityInspection({ title: '复验中', status: 'rechecking' }, at(16))

    const filter = { from: '2026-12-02', to: '2026-12-15' }
    const summary = buildReportSummary(at(19, 10), filter)
    const total = listQualityInspectionsInRange(filter.from, filter.to, 'total')
    const open = listQualityInspectionsInRange(filter.from, filter.to, 'open')
    const failed = listQualityInspectionsInRange(filter.from, filter.to, 'failed')
    const closed = listQualityInspectionsInRange(filter.from, filter.to, 'closed')
    const all = listQualityInspectionsInRange(filter.from, filter.to)

    expect(summary.quality.total).toBe(total.length)
    expect(summary.quality.total).toBe(5)
    expect(all).toHaveLength(5)

    expect(summary.quality.openCount).toBe(open.length)
    expect(summary.quality.openCount).toBe(3)
    expect(open.map((item) => item.id).sort()).toEqual([q1.id, q2.id, q5.id].sort())
    expect(open.map((item) => item.id)).not.toContain(q3.id)

    expect(summary.quality.failedCount).toBe(failed.length)
    expect(summary.quality.failedCount).toBe(1)
    expect(failed.map((item) => item.id)).toEqual([q3.id])

    expect(summary.quality.closedCount).toBe(closed.length)
    expect(summary.quality.closedCount).toBe(1)
    expect(closed.map((item) => item.id)).toEqual([q4.id])
  })
})

describe('V1.13 N4 关闭动作归一化与统计聚合', () => {
  it('关闭事件兼容集：默认口径认「关闭工单」和旧数据「关闭」，其它模糊/未知 action 不算并计入估算样本', () => {
    const base = { id: 'w1', status: 'closed', createdAt: at(2, 9).toISOString(), updatedAt: at(10, 9).toISOString() }
    const exact = summarizeWorkOrdersByEvents([base], [{ entityId: 'w1', action: WORK_ORDER_ACTION.closed, createdAt: at(3, 9).toISOString() }])
    expect(exact.avgCloseDays).toBe(1)
    expect(exact.eventSamples).toBe(1)
    expect(exact.estimatedSamples).toBe(0)

    const legacy = summarizeWorkOrdersByEvents([base], [{ entityId: 'w1', action: '关闭', createdAt: at(4, 9).toISOString() }])
    expect(legacy.avgCloseDays).toBe(2)
    expect(legacy.eventSamples).toBe(1)
    expect(legacy.estimatedSamples).toBe(0)

    const fuzzy = summarizeWorkOrdersByEvents([base], [{ entityId: 'w1', action: '复核关闭', createdAt: at(3, 9).toISOString() }])
    expect(fuzzy.avgCloseDays).toBe(8)
    expect(fuzzy.eventSamples).toBe(0)
    expect(fuzzy.estimatedSamples).toBe(1)

    // 质量等其它模块传入自己的关闭 action 时只认该常量，不套用工单兼容集
    const custom = summarizeWorkOrdersByEvents(
      [base],
      [
        { entityId: 'w1', action: WORK_ORDER_ACTION.closed, createdAt: at(3, 9).toISOString() },
        { entityId: 'w1', action: '检验关闭', createdAt: at(5, 9).toISOString() }
      ],
      '检验关闭'
    )
    expect(custom.avgCloseDays).toBe(3)
    expect(custom.eventSamples).toBe(1)
  })

  it('getWorkOrderEventStats 按台账筛选聚合：设备/状态/关键字/期间与 filterWorkOrders 列表口径一致，结果等于事件口径', () => {
    const e1 = closure.saveEquipment({ customerName: '华瑞化工', serialNo: 'SN-201' }, at(1))
    const e2 = closure.saveEquipment({ customerName: '恒泰新材料', serialNo: 'SN-202' }, at(1))
    const w1 = closure.saveWorkOrder({ equipmentId: e1.id, title: '风机异响' }, at(2))
    closure.setWorkOrderStatus(w1.id, 'closed', '更换轴承', at(4))
    closure.saveWorkOrder({ equipmentId: e1.id, title: '补水阀渗漏' }, at(3))
    const w3 = closure.saveWorkOrder({ equipmentId: e2.id, title: '配电箱跳闸' }, at(5))
    closure.setWorkOrderStatus(w3.id, 'closed', '紧固接线', at(7))

    const all = closure.getWorkOrderEventStats({})
    expect(all.total).toBe(3)
    expect(all.open).toBe(1)
    expect(all.closed).toBe(2)
    expect(all.avgCloseDays).toBe(2)
    expect(all.eventSamples).toBe(2)
    expect(all.estimatedSamples).toBe(0)

    const byEquipment = closure.getWorkOrderEventStats({ equipmentId: e1.id })
    expect(byEquipment.total).toBe(2)
    expect(byEquipment.open).toBe(1)
    expect(byEquipment.closed).toBe(1)
    expect(byEquipment.avgCloseDays).toBe(2)
    expect(byEquipment.eventSamples).toBe(1)

    const closedOnly = closure.getWorkOrderEventStats({ status: 'closed' })
    expect(closedOnly.total).toBe(2)
    expect(closedOnly.closed).toBe(2)
    expect(closedOnly.avgCloseDays).toBe(2)

    const byKeyword = closure.getWorkOrderEventStats({ keyword: '风机' })
    expect(byKeyword.total).toBe(1)
    expect(byKeyword.avgCloseDays).toBe(2)

    const inRange = closure.getWorkOrderEventStats({ dateRange: { from: '2026-12-05', to: '2026-12-06' } })
    expect(inRange.total).toBe(1)
    expect(inRange.closed).toBe(1)
    expect(inRange.avgCloseDays).toBe(2)

    // 与台账列表同一筛选的条数一致
    expect(byEquipment.total).toBe(closure.listWorkOrders().filter((order) => order.equipmentId === e1.id).length)
    expect(byKeyword.total).toBe(closure.listWorkOrders().filter((order) => order.title.includes('风机')).length)
  })
})

describe('V1.13 N3 冒烟导出钩子构建期隔离', () => {
  it('未开冒烟构建（__KELDE_SMOKE__ 为 false/未定义）时即使设置了 KELDE_SMOKE_EXPORT_DIR 也返回 null，走正常保存对话框', () => {
    process.env.KELDE_SMOKE_EXPORT_DIR = dir
    expect(smokeExportPath(path.join(dir, '科尔德服务台账.xlsx'))).toBeNull()
    const g = globalThis as Record<string, unknown>
    g.__KELDE_SMOKE__ = false
    expect(smokeExportPath(path.join(dir, '科尔德服务台账.xlsx'))).toBeNull()
    g.__KELDE_SMOKE__ = true
    expect(smokeExportPath(path.join(dir, '科尔德服务台账.xlsx'))).toBe(path.join(dir, '科尔德服务台账.xlsx'))
    delete g.__KELDE_SMOKE__
  })
})