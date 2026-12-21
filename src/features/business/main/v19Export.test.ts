import path from 'path'
import os from 'os'
import { mkdtempSync, rmSync, existsSync } from 'fs'
import ExcelJS from 'exceljs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown, savePath: '' as string, canceled: false }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))
vi.mock('electron', () => ({
  dialog: {
    showSaveDialog: vi.fn(async () => (holder.canceled ? { canceled: true } : { canceled: false, filePath: holder.savePath }))
  }
}))

import * as closure from './closureRepo'
import { exportAfterSalesExcel, exportQualityExcel } from './ledgerExport'

let dir: string
let db: ShimDb
const at = (day: number, hour = 9): Date => new Date(2026, 11, day, hour, 0, 0, 0)

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-ledger-'))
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

async function readBook(file: string): Promise<ExcelJS.Workbook> {
  const book = new ExcelJS.Workbook()
  await book.xlsx.readFile(file)
  return book
}

describe('V1.9 台账导出链路（IPC 实现 → Excel 文件）', () => {
  it('售后导出写出设备档案、服务工单与汇总，数据来自数据库', async () => {
    const eq = closure.saveEquipment({ customerName: '华东化纤', productCode: 'KBL-350T', serialNo: 'SN-001', installedAt: '2026-11-01' }, at(1))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '风机异响', status: 'closed', technician: '张工' }, at(2))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '补水阀渗漏', status: 'in_progress' }, at(3))
    const result = await exportAfterSalesExcel(at(18, 10))
    expect(result.canceled).toBeUndefined()
    expect(result.file).toBe(holder.savePath)
    expect(existsSync(holder.savePath)).toBe(true)
    const book = await readBook(holder.savePath)
    expect(book.worksheets.map((sheet) => sheet.name)).toEqual(['汇总', '设备档案', '服务工单'])
    const equipmentSheet = book.getWorksheet('设备档案')!
    expect(equipmentSheet.getRow(2).getCell(1).value).toBe('华东化纤')
    expect(equipmentSheet.getRow(2).getCell(6).value).toBe(2)
    expect(equipmentSheet.getRow(2).getCell(7).value).toBe(1)
    const orderSheet = book.getWorksheet('服务工单')!
    const orders = new Map<string, { status: string; technician: string }>()
    for (let row = 2; row <= orderSheet.rowCount; row += 1) {
      orders.set(String(orderSheet.getRow(row).getCell(2).value), {
        status: String(orderSheet.getRow(row).getCell(3).value),
        technician: String(orderSheet.getRow(row).getCell(4).value)
      })
    }
    expect(orders.get('风机异响')).toEqual({ status: '已关闭', technician: '张工' })
    expect(orders.get('补水阀渗漏')?.status).toBe('维修中')
  })

  it('质量导出写出检验记录与状态汇总', async () => {
    closure.saveQualityInspection({ title: '焊缝外观检查', plannedDate: '2026-12-20' }, at(1))
    const failed = closure.saveQualityInspection({ title: '填料厚度抽检', measuredValue: '12.1mm' }, at(2))
    closure.setQualityStatus(failed.id, 'in_progress', null, at(2, 10))
    closure.setQualityStatus(failed.id, 'failed', '偏薄', at(3))
    const result = await exportQualityExcel(at(18, 10))
    expect(result.file).toBe(holder.savePath)
    const book = await readBook(holder.savePath)
    expect(book.worksheets.map((sheet) => sheet.name)).toEqual(['汇总', '检验记录'])
    const detail = book.getWorksheet('检验记录')!
    expect(detail.rowCount).toBe(3)
    const records = new Map<string, { status: string; measured: string }>()
    for (let row = 2; row <= detail.rowCount; row += 1) {
      records.set(String(detail.getRow(row).getCell(3).value), {
        status: String(detail.getRow(row).getCell(4).value),
        measured: String(detail.getRow(row).getCell(7).value)
      })
    }
    expect(records.get('焊缝外观检查')?.status).toBe('检验计划')
    expect(records.get('填料厚度抽检')).toEqual({ status: '不合格', measured: '12.1mm' })
  })

  it('取消保存对话框时不写文件', async () => {
    holder.canceled = true
    const result = await exportQualityExcel(at(18, 10))
    expect(result).toEqual({ file: null, canceled: true })
    expect(existsSync(holder.savePath)).toBe(false)
  })
})