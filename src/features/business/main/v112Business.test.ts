import path from 'path'
import os from 'os'
import { mkdtempSync, rmSync } from 'fs'
import ExcelJS from 'exceljs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown, savePath: '', canceled: false, defaultPath: '' }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))
vi.mock('electron', () => ({
  dialog: {
    showSaveDialog: vi.fn(async (options?: { defaultPath?: string }) => {
      holder.defaultPath = options?.defaultPath ?? ''
      return holder.canceled ? { canceled: true } : { canceled: false, filePath: holder.savePath }
    })
  }
}))

import * as closure from './closureRepo'
import { listArchivedRecords, restoreArchivedRecord } from './archiveRepo'
import { buildReportSummary, listQualityInspectionsInRange, listWorkOrdersInRange } from './reportsRepo'
import { exportAfterSalesExcel, exportQualityExcel } from './ledgerExport'

let dir: string
let db: ShimDb
const at = (day: number, hour = 9): Date => new Date(2026, 11, day, hour, 0, 0, 0)

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-business-v112-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
  holder.canceled = false
  holder.savePath = path.join(dir, 'out.xlsx')
  holder.defaultPath = ''
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

async function readBook(file: string): Promise<ExcelJS.Workbook> {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile(file)
  return book
}

const cellText = (sheet: ExcelJS.Worksheet, row: number, col: number): string => String(sheet.getRow(row).getCell(col).value ?? '')

describe('V1.12 O2 删除设备级联归档工单', () => {
  it('删 1 台设备：设备及名下 2 条工单同时软删，写 3 条 archive 审计，其它设备不受影响', () => {
    const eq = closure.saveEquipment({ customerName: '华东化纤', serialNo: 'SN-001' }, at(1))
    const other = closure.saveEquipment({ customerName: '常州新材', serialNo: 'SN-002' }, at(1))
    const w1 = closure.saveWorkOrder({ equipmentId: eq.id, title: '风机异响' }, at(2))
    const w2 = closure.saveWorkOrder({ equipmentId: eq.id, title: '补水阀渗漏' }, at(3))
    const w3 = closure.saveWorkOrder({ equipmentId: other.id, title: '配电箱故障' }, at(4))

    closure.removeEquipment(eq.id)

    expect(closure.listEquipment().map((item) => item.id)).toEqual([other.id])
    expect(closure.listWorkOrders().map((item) => item.id)).toEqual([w3.id])

    const rows = db.prepare('SELECT id, deleted_at FROM after_sales_work_orders WHERE equipment_id = ?').all(eq.id) as { id: string; deleted_at: string | null }[]
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => Boolean(row.deleted_at))).toBe(true)
    const eqRow = db.prepare('SELECT deleted_at FROM after_sales_equipment WHERE id = ?').get(eq.id) as { deleted_at: string | null }
    expect(eqRow.deleted_at).toBeTruthy()

    const audits = db
      .prepare("SELECT entity_type, entity_id FROM audit_events WHERE source_module = 'aftersales' AND action = 'archive' ORDER BY entity_type, entity_id")
      .all() as { entity_type: string; entity_id: string }[]
    expect(audits).toHaveLength(3)
    expect(audits.filter((row) => row.entity_type === 'after_sales_work_order').map((row) => row.entity_id).sort()).toEqual([w1.id, w2.id].sort())
    expect(audits.filter((row) => row.entity_type === 'after_sales_equipment').map((row) => row.entity_id)).toEqual([eq.id])

    // 事件日志保留，归档记录里三样都能看到并可恢复
    expect(closure.listWorkOrderEvents(w1.id).length).toBeGreaterThan(0)
    const archived = listArchivedRecords()
    expect(archived.filter((item) => item.entityType === 'after_sales_work_order')).toHaveLength(2)
    expect(archived.filter((item) => item.entityType === 'after_sales_equipment')).toHaveLength(1)
  })

  it('归档后可在归档记录恢复：先恢复设备再恢复工单，列表重新可见', () => {
    const eq = closure.saveEquipment({ customerName: '华东化纤', serialNo: 'SN-001' }, at(1))
    const w1 = closure.saveWorkOrder({ equipmentId: eq.id, title: '风机异响' }, at(2))
    closure.removeEquipment(eq.id)
    expect(closure.listWorkOrders()).toEqual([])

    restoreArchivedRecord('after_sales_equipment', eq.id, at(19))
    restoreArchivedRecord('after_sales_work_order', w1.id, at(19))
    expect(closure.listEquipment().map((item) => item.id)).toEqual([eq.id])
    expect(closure.listWorkOrders().map((item) => item.id)).toEqual([w1.id])
  })

  it('事务回滚：设备软删那一步失败时，前面级联的工单软删和审计全部回滚', () => {
    const eq = closure.saveEquipment({ customerName: '华东化纤', serialNo: 'SN-001' }, at(1))
    const w1 = closure.saveWorkOrder({ equipmentId: eq.id, title: '风机异响' }, at(2))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '补水阀渗漏' }, at(3))

    db.exec(`CREATE TRIGGER block_equipment_archive BEFORE UPDATE OF deleted_at ON after_sales_equipment
      WHEN NEW.deleted_at IS NOT NULL BEGIN SELECT RAISE(ABORT, '模拟设备归档失败'); END;`)

    expect(() => closure.removeEquipment(eq.id)).toThrow()

    const orders = db.prepare('SELECT id, deleted_at FROM after_sales_work_orders WHERE equipment_id = ?').all(eq.id) as { id: string; deleted_at: string | null }[]
    expect(orders).toHaveLength(2)
    expect(orders.every((row) => row.deleted_at === null)).toBe(true)
    const eqRow = db.prepare('SELECT deleted_at FROM after_sales_equipment WHERE id = ?').get(eq.id) as { deleted_at: string | null }
    expect(eqRow.deleted_at).toBeNull()
    const archiveAudits = db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'archive'").get() as { n: number }
    expect(Number(archiveAudits.n)).toBe(0)
    expect(closure.listWorkOrders().map((item) => item.id)).toContain(w1.id)

    // 移除故障触发器后可以正常归档
    db.exec('DROP TRIGGER block_equipment_archive')
    closure.removeEquipment(eq.id)
    expect(closure.listEquipment()).toEqual([])
    expect(closure.listWorkOrders()).toEqual([])
  })
})

describe('V1.12 O6 报表与台账口径打通', () => {
  it('区间明细按创建时间筛选（起止含当天），汇总、明细、导出行数一致', async () => {
    const eq = closure.saveEquipment({ customerName: '华东化纤', serialNo: 'SN-001' }, at(1))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '区间内待处理' }, at(3))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '区间内已关闭', status: 'closed' }, at(4))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '区间外工单' }, at(10))
    closure.saveQualityInspection({ title: '区间内检验A' }, at(3))
    closure.saveQualityInspection({ title: '区间内检验B', status: 'failed' }, at(5))
    closure.saveQualityInspection({ title: '区间外检验' }, at(12))

    const filter = { from: '2026-12-02', to: '2026-12-06' }
    const summary = buildReportSummary(at(19, 10), filter)
    const qualityDetail = listQualityInspectionsInRange(filter.from, filter.to)
    const orderDetail = listWorkOrdersInRange(filter.from, filter.to)

    expect(summary.quality.total).toBe(2)
    expect(summary.quality.failedCount).toBe(1)
    expect(qualityDetail.map((item) => item.title).sort()).toEqual(['区间内检验A', '区间内检验B'])
    expect(orderDetail.map((item) => item.title).sort()).toEqual(['区间内已关闭', '区间内待处理'])
    expect(summary.afterSales.openOrders).toBe(orderDetail.filter((item) => item.status !== 'closed').length)
    expect(summary.afterSales.openOrders).toBe(1)

    // 质量：按区间导出台账，明细页行数 == 下钻明细行数，筛选说明写期间
    await exportQualityExcel(at(19, 10), { dateRange: filter })
    expect(holder.defaultPath).toContain('_当前筛选')
    const qBook = await readBook(holder.savePath)
    expect(qBook.getWorksheet('检验记录')!.rowCount - 1).toBe(qualityDetail.length)
    expect(cellText(qBook.getWorksheet('汇总')!, 3, 2)).toBe('期间：2026-12-02 ~ 2026-12-06')

    // 售后：按区间导出台账，工单 sheet 行数 == 下钻明细行数
    await exportAfterSalesExcel(at(19, 10), { dateRange: filter })
    expect(holder.defaultPath).toContain('_当前筛选')
    const aBook = await readBook(holder.savePath)
    expect(aBook.getWorksheet('服务工单')!.rowCount - 1).toBe(orderDetail.length)
    expect(cellText(aBook.getWorksheet('汇总')!, 3, 2)).toBe('期间：2026-12-02 ~ 2026-12-06')

    // 无期间时仍为全量口径
    expect(buildReportSummary(at(19, 10), {}).quality.total).toBe(3)
    expect(listWorkOrdersInRange(null, null)).toHaveLength(3)
    expect(listQualityInspectionsInRange(undefined, undefined)).toHaveLength(3)
  })

  it('只填开始或只填结束也能正确截半段', () => {
    closure.saveQualityInspection({ title: '月初' }, at(1))
    closure.saveQualityInspection({ title: '月中' }, at(10))
    closure.saveQualityInspection({ title: '月末' }, at(20))
    expect(listQualityInspectionsInRange('2026-12-05', null).map((item) => item.title).sort()).toEqual(['月中', '月末'])
    expect(listQualityInspectionsInRange(null, '2026-12-15').map((item) => item.title).sort()).toEqual(['月初', '月中'].sort())
    expect(listQualityInspectionsInRange('2026-12-11', '2026-12-19')).toEqual([])
  })
})