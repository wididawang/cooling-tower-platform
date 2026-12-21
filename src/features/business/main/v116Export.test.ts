import path from 'path'
import os from 'os'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import ExcelJS from 'exceljs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown, savePath: '', canceled: false }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))
vi.mock('electron', () => ({
  dialog: {
    showSaveDialog: vi.fn(async () => (holder.canceled ? { canceled: true } : { canceled: false, filePath: holder.savePath }))
  }
}))

import * as closure from './closureRepo'
import { collectAfterSalesExportData, collectQualityExportData, exportAfterSalesExcel, exportQualityExcel } from './ledgerExport'
import { buildReportExportWorkbook, collectReportExportData, exportReportExcel } from './reportsRepo'

let dir: string
let db: ShimDb
const at = (day: number, hour = 9, minute = 0): Date => new Date(2026, 11, day, hour, minute, 0, 0)

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-v116-export-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
  holder.canceled = false
  holder.savePath = path.join(dir, 'out.xlsx')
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

async function readBook(file: string): Promise<ExcelJS.Workbook> {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile(file)
  return book
}

describe('V1.16 O4 导出快照与原子写盘', () => {
  it('三个导出在保存对话框取消时不读取业务数据', async () => {
    holder.canceled = true
    holder.db = null
    await expect(exportAfterSalesExcel(at(18, 10))).resolves.toEqual({ file: null, canceled: true })
    await expect(exportQualityExcel(at(18, 10))).resolves.toEqual({ file: null, canceled: true })
    await expect(exportReportExcel(at(18, 10))).resolves.toEqual({ file: null, canceled: true })
  })

  it('目标文件不可写时三个导出均抛错，既有 Excel 内容不变且无临时文件残留', async () => {
    closure.saveEquipment({ customerName: '写入保护客户', serialNo: 'SN-900' }, at(1))
    closure.saveQualityInspection({ title: '写入保护检验', status: 'failed' }, at(1))
    const outDir = path.join(dir, 'out')
    mkdirSync(outDir)
    const target = path.join(outDir, '已存在.xlsx')
    writeFileSync(target, 'EXISTING-EXCEL-BYTES', 'utf8')
    chmodSync(target, 0o444)
    holder.savePath = target
    try {
      await expect(exportAfterSalesExcel(at(18, 10))).rejects.toThrow(/没有写入权限|占用/)
      expect(readFileSync(target, 'utf8')).toBe('EXISTING-EXCEL-BYTES')
      await expect(exportQualityExcel(at(18, 10))).rejects.toThrow(/没有写入权限|占用/)
      expect(readFileSync(target, 'utf8')).toBe('EXISTING-EXCEL-BYTES')
      await expect(exportReportExcel(at(18, 10))).rejects.toThrow(/没有写入权限|占用/)
      expect(readFileSync(target, 'utf8')).toBe('EXISTING-EXCEL-BYTES')
      expect(readdirSync(outDir)).toEqual(['已存在.xlsx'])
    } finally {
      chmodSync(target, 0o666)
    }
  })

  it('固定数据集下售后与质量收集快照的汇总数字和明细条数一致', async () => {
    const eq = closure.saveEquipment({ customerName: '快照客户', serialNo: 'SN-116' }, at(1))
    const closed = closure.saveWorkOrder({ equipmentId: eq.id, title: '已关闭工单', status: 'closed' }, at(2))
    closure.setWorkOrderStatus(closed.id, 'closed', '完成', at(2, 12))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '未关闭工单', status: 'open', revisitDue: '2026-12-03' }, at(2))
    closure.saveQualityInspection({ title: '不合格项', status: 'failed' }, at(2))
    closure.saveQualityInspection({ title: '计划项', status: 'planned' }, at(2))

    const afterSales = collectAfterSalesExportData({ status: 'closed' })
    expect(afterSales.scope.orders.map((order) => order.title)).toEqual(['已关闭工单'])
    expect(afterSales.scope.filtered).toBe(true)
    expect(afterSales.stats.total).toBe(afterSales.scope.orders.length)
    expect(afterSales.stats.closed).toBe(1)

    const quality = collectQualityExportData({ status: 'failed' })
    expect(quality.filtered).toBe(true)
    expect(quality.records.map((record) => record.title)).toEqual(['不合格项'])
  })

  it('报表收集快照：卡片数字与明细数组一致，按指标导出时口径说明条数等于 sheet 行数', async () => {
    const eq = closure.saveEquipment({ customerName: '报表快照客户', serialNo: 'SN-117' }, at(1))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '已关闭', status: 'closed' }, at(2))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '回访到期', status: 'open', revisitDue: '2026-12-02' }, at(2))
    closure.saveQualityInspection({ title: '不合格', status: 'failed' }, at(2))
    closure.saveQualityInspection({ title: '计划', status: 'planned' }, at(2))
    closure.saveQualityInspection({ title: '次日不合格', status: 'failed' }, at(3))

    const now = at(2, 23, 59)
    const period = { from: '2026-12-02', to: '2026-12-02' }
    const all = collectReportExportData(now, period)
    expect(all.summary.quality.total).toBe(all.qualityRows.length)
    expect(all.summary.quality.failedCount).toBe(all.qualityRows.filter((row) => row.status === 'failed').length)
    expect(all.summary.afterSales.openOrders).toBe(all.workOrderRows.filter((row) => row.status !== 'closed').length)
    expect(all.summary.afterSales.revisitDue).toBe(
      all.workOrderRows.filter((row) => row.status !== 'closed' && Boolean(row.revisitDue) && String(row.revisitDue) <= '2026-12-02').length
    )

    const data = collectReportExportData(now, { ...period, kind: 'workorder', metric: 'revisitDue' })
    expect(data.workOrderRows).toHaveLength(1)
    expect(data.exportDetailValue).toContain('售后工单 · 回访到期（1 条）')

    const output = path.join(dir, 'report-check.xlsx')
    holder.savePath = output
    await exportReportExcel(now, { ...period, kind: 'workorder', metric: 'revisitDue' })
    expect(existsSync(output)).toBe(true)
    const workbook = await readBook(output)
    expect(sheetRows(workbook.getWorksheet('售后工单')!)).toHaveLength(data.workOrderRows.length)
    const caliberRows = sheetRows(workbook.getWorksheet('口径说明')!)
    expect(caliberRows.find((row) => row.报表项 === '导出明细口径')?.数值).toBe(data.exportDetailValue)
    expect(sheetRows(buildReportExportWorkbook(data, now).getWorksheet('售后工单')!)).toHaveLength(data.workOrderRows.length)
  })
})