import path from 'path'
import os from 'os'
import { mkdtempSync, rmSync } from 'fs'
import ExcelJS from 'exceljs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown, dialog: { showSaveDialog: vi.fn() } }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))
vi.mock('electron', () => ({ dialog: holder.dialog }))

import * as closure from './closureRepo'
import { exportAfterSalesExcel } from './ledgerExport'
import { buildReportSummary, exportReportExcel, listQualityInspectionsInRange, listWorkOrdersInRange } from './reportsRepo'
import { reportDetailSchema, reportFilterSchema } from './reportSchemas'
import { closeDaysCaliber } from '@shared/workOrderStats'
import { filterReportQualityInspections, filterQualityInspections, filterWorkOrders, localDayBounds } from '@shared/ledgerFilter'
import { logger } from '@main/utils/logger'
import type { WorkOrderEventStats } from '@shared/workOrderStats'

let dir: string
let db: ShimDb
const at = (day: number, hour = 9, minute = 0, second = 0): Date => new Date(2026, 11, day, hour, minute, second, 0)

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-business-v114-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
  holder.dialog.showSaveDialog.mockReset()
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function sheetRows(sheet: ExcelJS.Worksheet): Record<string, string | number>[] {
  const headers = (sheet.getRow(1).values as unknown[]).slice(1).map((value) => String(value ?? ''))
  const rows: Record<string, string | number>[] = []
  for (let index = 2; index <= sheet.rowCount; index += 1) {
    const values = (sheet.getRow(index).values as unknown[]).slice(1)
    const row: Record<string, string | number> = {}
    let hasValue = false
    headers.forEach((header, col) => {
      const value = values[col]
      const normalized = value instanceof Date ? value.toISOString() : typeof value === 'number' ? value : String(value ?? '')
      if (normalized !== '') hasValue = true
      row[header] = normalized
    })
    if (hasValue) rows.push(row)
  }
  return rows
}

async function readWorkbook(filePath: string): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(filePath)
  return workbook
}

describe('V1.14 P1/P2/P8 报表导出按卡片过滤与本地日期口径', () => {
  it('按指标导出：质量明细页只含当前卡片记录，xlsx 行数 == 明细条数，口径说明写明导出明细口径', async () => {
    // 00:10 / 23:50 / 次日 00:00（本地时间）分别验证跨 UTC 日期与起止含当天
    closure.saveQualityInspection({ title: '跨午夜不合格', status: 'failed' }, at(2, 0, 10))
    closure.saveQualityInspection({ title: '当天计划', status: 'planned' }, at(2, 23, 50))
    closure.saveQualityInspection({ title: '次日不合格', status: 'failed' }, at(3, 0, 0))

    const now = at(2, 23, 59, 59)
    const filter = { from: '2026-12-02', to: '2026-12-02' }
    const detail = listQualityInspectionsInRange(filter.from, filter.to, 'failed')
    expect(detail.map((row) => row.title)).toEqual(['跨午夜不合格'])
    const summary = buildReportSummary(now, filter)
    expect(summary.quality.failedCount).toBe(detail.length)

    const output = path.join(dir, 'report-quality.xlsx')
    holder.dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: output })
    await exportReportExcel(now, { ...filter, kind: 'quality', metric: 'failed' })
    const workbook = await readWorkbook(output)
    const qualityRows = sheetRows(workbook.getWorksheet('质量检验')!)
    expect(qualityRows).toHaveLength(detail.length)
    expect(qualityRows[0]?.检验项目).toBe('跨午夜不合格')

    const caliberRows = sheetRows(workbook.getWorksheet('口径说明')!)
    const caliber = caliberRows.find((row) => row.报表项 === '导出明细口径')
    expect(String(caliber?.数值)).toContain('质量检验 · 不合格（1 条）')
    expect(caliberRows.find((row) => row.报表项 === '筛选期间')?.数值).toBe('2026-12-02 ~ 2026-12-02')
  })

  it('按指标导出：售后回访到期明细页行数 == 卡片明细条数，且 SQL 汇总边界按本地日期换算', async () => {
    const eq = closure.saveEquipment({ customerName: '跨日客户', serialNo: 'SN-301' }, at(2, 0, 30))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '当天到期', status: 'open', revisitDue: '2026-12-02' }, at(2, 23, 30))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '明天到期', status: 'open', revisitDue: '2026-12-03' }, at(2, 23, 40))
    // 直接插入项目验证 SQL range('created_at') 使用 localDayBounds：本地 00:10 属于 12-02，不属于 12-01（UTC 是 12-01 16:10）
    const crossIso = at(2, 0, 10).toISOString()
    db.prepare(
      "INSERT INTO projects (id, code, name, customer, tower_type, status, remark, created_at, updated_at) VALUES ('p-cross', 'P-CROSS', '跨午夜项目', '科尔德', 'KBL-350T', '设计中', '', ?, ?)"
    ).run(crossIso, crossIso)

    const now = at(2, 23, 59, 59)
    const filter = { from: '2026-12-02', to: '2026-12-02' }
    const summary = buildReportSummary(now, filter)
    const detail = listWorkOrdersInRange(filter.from, filter.to, 'revisitDue', now)
    expect(detail.map((row) => row.title)).toEqual(['当天到期'])
    expect(summary.afterSales.revisitDue).toBe(detail.length)
    expect(summary.afterSales.equipmentCount).toBe(1)
    expect(summary.projects.total).toBe(1)
    expect(buildReportSummary(now, { from: '2026-12-01', to: '2026-12-01' }).projects.total).toBe(0)

    const output = path.join(dir, 'report-workorder.xlsx')
    holder.dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: output })
    await exportReportExcel(now, { ...filter, kind: 'workorder', metric: 'revisitDue' })
    const workbook = await readWorkbook(output)
    const workOrderRows = sheetRows(workbook.getWorksheet('售后工单')!)
    expect(workOrderRows).toHaveLength(detail.length)
    expect(workOrderRows[0]?.工单标题).toBe('当天到期')
    const caliber = sheetRows(workbook.getWorksheet('口径说明')!).find((row) => row.报表项 === '导出明细口径')
    expect(String(caliber?.数值)).toContain('售后工单 · 回访到期（1 条）')
  })

  it('回访到期跨午夜边界：same now 下卡片与明细一致，23:59:59 未到期、次日 00:00:00 到期', () => {
    const eq = closure.saveEquipment({ customerName: '边界客户', serialNo: 'SN-302' }, at(15))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '回访边界', status: 'open', revisitDue: '2026-12-20' }, at(16))

    const beforeMidnight = at(19, 23, 59, 59)
    expect(buildReportSummary(beforeMidnight, {}).afterSales.revisitDue).toBe(0)
    expect(listWorkOrdersInRange(null, null, 'revisitDue', beforeMidnight)).toHaveLength(0)

    const afterMidnight = at(20, 0, 0, 0)
    expect(buildReportSummary(afterMidnight, {}).afterSales.revisitDue).toBe(1)
    expect(listWorkOrdersInRange(null, null, 'revisitDue', afterMidnight)).toHaveLength(1)
  })
})

describe('V1.15 Q1 导出侧固定统计时间', () => {
  it('同一 now 下回访到期明细条数 == 导出行数：23:59:59 不含次日到期，次日 00:00:00 计入', async () => {
    const eq = closure.saveEquipment({ customerName: '导出边界客户', serialNo: 'SN-601' }, at(15))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '次日到期工单', status: 'open', revisitDue: '2026-12-20' }, at(16))

    // 本地 2026-12-19 23:59:59 / 2026-12-20 00:00:00（UTC+8 下即 15:59:59Z / 16:00:00Z）
    const before = new Date(2026, 11, 19, 23, 59, 59, 0).toISOString()
    const after = new Date(2026, 11, 20, 0, 0, 0, 0).toISOString()

    expect(reportFilterSchema.parse({ kind: 'workorder', metric: 'revisitDue', now: before })?.now).toBe(before)
    expect(reportFilterSchema.safeParse({ kind: 'workorder', metric: 'revisitDue' }).success).toBe(true)

    for (const [nowIso, expectedCount] of [
      [before, 0],
      [after, 1]
    ] as const) {
      const rows = listWorkOrdersInRange(null, null, 'revisitDue', new Date(nowIso))
      expect(rows).toHaveLength(expectedCount)

      const filter = reportFilterSchema.parse({ kind: 'workorder', metric: 'revisitDue', now: nowIso })!
      const output = path.join(dir, `report-revisit-${expectedCount}.xlsx`)
      holder.dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: output })
      await exportReportExcel(new Date(filter.now!), filter)
      const workbook = await readWorkbook(output)
      const workOrderRows = sheetRows(workbook.getWorksheet('售后工单')!)
      expect(workOrderRows).toHaveLength(rows.length)
      if (expectedCount > 0) expect(workOrderRows[0]?.工单标题).toBe('次日到期工单')
    }
  })
})

describe('V1.15 Q2 诊断通道与导出汇总口径一致', () => {
  it('已关闭工单的未知动作只计未软删工单，warn 样本不含软删工单', () => {
    const eq = closure.saveEquipment({ customerName: '软删口径客户', serialNo: 'SN-602' }, at(1))
    const insertClosedWithUnknown = (id: string, title: string, deletedAt: string | null): void => {
      db.prepare(
        "INSERT INTO after_sales_work_orders (id, equipment_id, title, status, created_at, updated_at, deleted_at) VALUES (?, ?, ?, 'closed', ?, ?, ?)"
      ).run(id, eq.id, title, at(2).toISOString(), at(5).toISOString(), deletedAt)
      db.prepare("INSERT INTO after_sales_events (work_order_id, action, note, created_at) VALUES (?, '复核关闭', NULL, ?)").run(id, at(4).toISOString())
    }
    insertClosedWithUnknown('w-live-unknown', '未删关闭工单', null)
    insertClosedWithUnknown('w-archived-unknown', '软删关闭工单', at(6).toISOString())

    const stats = closure.getWorkOrderEventStats({}) as WorkOrderEventStats
    expect(stats.unknownActions).toEqual({ 复核关闭: 1 })

    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    const diagnostic = closure.getEventActionStats()
    expect(diagnostic.closedUnknownActions).toEqual([{ action: '复核关闭', count: 1 }])
    expect(warnSpy).toHaveBeenCalledTimes(1)
    const meta = warnSpy.mock.calls[0]?.[1] as { counts: { action: string; count: number }[]; samples: { workOrderId: string }[] }
    expect(meta.counts).toEqual([{ action: '复核关闭', count: 1 }])
    expect(meta.samples.map((sample) => sample.workOrderId)).toEqual(['w-live-unknown'])
    warnSpy.mockRestore()
  })
})

describe('V1.15 Q3 导出 kind 契约', () => {
  it('导出 schema 拒绝 equipment，明细 schema 仍支持设备档案', () => {
    expect(reportFilterSchema.safeParse({ kind: 'equipment' }).success).toBe(false)
    expect(reportFilterSchema.safeParse({ kind: 'equipment', metric: 'equipment' }).success).toBe(false)
    expect(reportFilterSchema.safeParse(undefined).success).toBe(true)
    expect(reportFilterSchema.safeParse({ kind: 'quality', metric: 'failed', now: '2026-12-19T15:59:59.000Z' }).success).toBe(true)
    expect(reportFilterSchema.safeParse({ kind: 'quality', metric: 'revisitDue' }).success).toBe(false)
    expect(reportDetailSchema.safeParse({ kind: 'equipment', metric: 'equipment' }).success).toBe(true)
  })
})

describe('V1.15 Q5 报表汇总 SQL 与纯函数跨路径口径一致', () => {
  it('未关闭工单与不合格检验：SQL 独立计数 == 报表汇总 == 纯函数筛选', () => {
    const eq = closure.saveEquipment({ customerName: '跨路径客户', serialNo: 'SN-701' }, at(1))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '当天未完成1', status: 'open' }, at(2, 10))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '当天未完成2', status: 'in_progress' }, at(2, 11))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '当天已关闭', status: 'closed' }, at(2, 12))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '次日未完成', status: 'open' }, at(3, 0, 0))
    closure.saveQualityInspection({ title: '当天不合格', status: 'failed' }, at(2, 10))
    closure.saveQualityInspection({ title: '当天已关闭', status: 'closed' }, at(2, 11))
    closure.saveQualityInspection({ title: '次日不合格', status: 'failed' }, at(3, 0, 0))

    const range = { from: '2026-12-02', to: '2026-12-02' }
    const bounds = localDayBounds(range)
    const summary = buildReportSummary(at(2, 23, 59, 59), range)

    const sqlWorkOrderOpen = db
      .prepare("SELECT COUNT(*) AS n FROM after_sales_work_orders WHERE deleted_at IS NULL AND status <> 'closed' AND created_at >= ? AND created_at < ?")
      .get(bounds.fromIso, bounds.toIso) as { n: number }
    const pureWorkOrderOpen = filterWorkOrders(closure.listWorkOrders(), { dateRange: range }).filter((row) => row.status !== 'closed')
    expect(Number(sqlWorkOrderOpen.n)).toBe(2)
    expect(summary.afterSales.openOrders).toBe(Number(sqlWorkOrderOpen.n))
    expect(pureWorkOrderOpen).toHaveLength(Number(sqlWorkOrderOpen.n))

    const sqlQualityFailed = db
      .prepare("SELECT COUNT(*) AS n FROM quality_inspections WHERE deleted_at IS NULL AND status = 'failed' AND created_at >= ? AND created_at < ?")
      .get(bounds.fromIso, bounds.toIso) as { n: number }
    const pureQualityFailed = filterQualityInspections(closure.listQualityInspections(), { dateRange: range }).filter((row) => row.status === 'failed')
    expect(Number(sqlQualityFailed.n)).toBe(1)
    expect(summary.quality.failedCount).toBe(Number(sqlQualityFailed.n))
    expect(pureQualityFailed).toHaveLength(Number(sqlQualityFailed.n))
  })
})

describe('V1.14 P5 未知动作可观测性', () => {
  it('回退估算的工单未知动作计入 unknownActions 与口径文字；只读诊断返回全量 action 计数并 warn 样本', () => {
    const eq = closure.saveEquipment({ customerName: '未知动作客户', serialNo: 'SN-401' }, at(1))
    const createdIso = at(2).toISOString()
    const updatedIso = at(5).toISOString()
    db.prepare(
      "INSERT INTO after_sales_work_orders (id, equipment_id, title, status, created_at, updated_at) VALUES ('w-unknown', ?, '历史关闭工单', 'closed', ?, ?)"
    ).run(eq.id, createdIso, updatedIso)
    db.prepare("INSERT INTO after_sales_events (work_order_id, action, note, created_at) VALUES ('w-unknown', '复核关闭', NULL, ?)").run(at(4).toISOString())

    const stats = closure.getWorkOrderEventStats({}) as WorkOrderEventStats
    expect(stats.estimatedSamples).toBe(1)
    expect(stats.unknownActions).toEqual({ 复核关闭: 1 })
    expect(closeDaysCaliber(stats)).toContain('（未知动作：复核关闭×1）')

    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    const diagnostic = closure.getEventActionStats()
    expect(diagnostic.actions).toContainEqual({ action: '复核关闭', count: 1 })
    expect(diagnostic.closedUnknownActions).toEqual([{ action: '复核关闭', count: 1 }])
    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(warnSpy.mock.calls[0]?.[0]).toContain('未知动作')
    warnSpy.mockRestore()
  })

  it('没有未知动作时不打 warn，诊断返回空数组', () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    const diagnostic = closure.getEventActionStats()
    expect(diagnostic).toEqual({ actions: [], closedUnknownActions: [] })
    expect(warnSpy).not.toHaveBeenCalled()
    warnSpy.mockRestore()
  })
})

describe('V1.14 P6 统计与导出口径统一', () => {
  it('设备关键字筛选下统计与导出汇总都只算命中设备的工单，保留设备档案逐台统计', async () => {
    const e1 = closure.saveEquipment({ customerName: '华瑞化工', serialNo: 'SN-501' }, at(1))
    const e2 = closure.saveEquipment({ customerName: '恒泰新材', serialNo: 'SN-502' }, at(1))
    const w1 = closure.saveWorkOrder({ equipmentId: e1.id, title: '华瑞风机' }, at(2))
    closure.setWorkOrderStatus(w1.id, 'closed', '换轴承', at(4))
    const w2 = closure.saveWorkOrder({ equipmentId: e2.id, title: '恒泰水泵' }, at(2))
    closure.setWorkOrderStatus(w2.id, 'closed', '换密封', at(6))

    const stats = closure.getWorkOrderEventStats({ equipmentKeyword: '华瑞' })
    expect(stats.total).toBe(1)
    expect(stats.closed).toBe(1)
    expect(stats.avgCloseDays).toBe(2)

    const output = path.join(dir, 'ledger-equipment-keyword.xlsx')
    holder.dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: output })
    await exportAfterSalesExcel(at(19), { equipmentKeyword: '华瑞' })
    const workbook = await readWorkbook(output)
    const summary = sheetRows(workbook.getWorksheet('汇总')!)
    expect(summary.find((row) => row.指标 === '服务工单')?.数值).toBe(1)
    expect(String(summary.find((row) => row.指标 === '筛选条件')?.数值)).toContain('设备关键字：华瑞')
    expect(String(summary.find((row) => row.指标 === '平均关闭天数')?.口径)).toBe(closeDaysCaliber(stats))
    expect(sheetRows(workbook.getWorksheet('设备档案')!)).toHaveLength(1)
    expect(sheetRows(workbook.getWorksheet('服务工单')!)).toHaveLength(1)
  })
})

describe('V1.14 P1 质量指标明细导出与纯函数同源', () => {
  it('filterReportQualityInspections 与导出共用筛选', () => {
    const rows = [
      { id: 'q1', status: 'failed' as const, createdAt: at(2, 0, 10).toISOString() },
      { id: 'q2', status: 'failed' as const, createdAt: at(3, 0, 0).toISOString() }
    ] as unknown as Parameters<typeof filterReportQualityInspections>[0]
    expect(filterReportQualityInspections(rows, { from: '2026-12-02', to: '2026-12-02', metric: 'failed' }).map((row) => row.id)).toEqual(['q1'])
  })
})