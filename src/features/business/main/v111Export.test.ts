import path from 'path'
import os from 'os'
import { mkdtempSync, rmSync, existsSync } from 'fs'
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
import { exportAfterSalesExcel, exportQualityExcel } from './ledgerExport'

let dir: string
let db: ShimDb
const at = (day: number, hour = 9): Date => new Date(2026, 11, day, hour, 0, 0, 0)

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-ledger-v111-'))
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

function cellText(sheet: ExcelJS.Worksheet, row: number, col: number): string {
  return String(sheet.getRow(row).getCell(col).value ?? '')
}

describe('V1.11 按当前筛选导出台账', () => {
  it('售后按状态筛选只导出命中工单和对应设备，汇总写明筛选条件', async () => {
    const eq1 = closure.saveEquipment({ customerName: '华东化纤', serialNo: 'SN-001' }, at(1))
    const eq2 = closure.saveEquipment({ customerName: '常州新材', serialNo: 'SN-002' }, at(1))
    closure.saveWorkOrder({ equipmentId: eq1.id, title: '风机异响', status: 'closed', technician: '张工' }, at(2))
    closure.saveWorkOrder({ equipmentId: eq1.id, title: '补水阀渗漏', status: 'in_progress' }, at(3))
    closure.saveWorkOrder({ equipmentId: eq2.id, title: '配电箱故障', status: 'open', technician: '王工' }, at(4))

    const result = await exportAfterSalesExcel(at(19, 10), { status: 'closed' })
    expect(result.file).toBe(holder.savePath)
    const book = await readBook(holder.savePath)

    const orderSheet = book.getWorksheet('服务工单')!
    expect(orderSheet.rowCount).toBe(2)
    expect(cellText(orderSheet, 2, 2)).toBe('风机异响')

    const eqSheet = book.getWorksheet('设备档案')!
    expect(eqSheet.rowCount).toBe(2)
    expect(cellText(eqSheet, 2, 1)).toBe('华东化纤')

    const summary = book.getWorksheet('汇总')!
    expect(cellText(summary, 3, 1)).toBe('筛选条件')
    expect(cellText(summary, 3, 2)).toBe('状态：已关闭')
    expect(cellText(summary, 4, 3)).toBe('按当前筛选统计')
  })

  it('售后按关键字筛选导出，设备只留命中工单关联的设备', async () => {
    const eq1 = closure.saveEquipment({ customerName: '华东化纤', serialNo: 'SN-001' }, at(1))
    const eq2 = closure.saveEquipment({ customerName: '常州新材', serialNo: 'SN-002' }, at(1))
    closure.saveWorkOrder({ equipmentId: eq1.id, title: '风机异响', technician: '张工' }, at(2))
    closure.saveWorkOrder({ equipmentId: eq2.id, title: '配电箱故障', technician: '王工' }, at(3))

    const result = await exportAfterSalesExcel(at(19, 10), { keyword: '王工' })
    expect(result.file).toBe(holder.savePath)
    const book = await readBook(holder.savePath)
    expect(book.getWorksheet('服务工单')!.rowCount).toBe(2)
    expect(cellText(book.getWorksheet('服务工单')!, 2, 2)).toBe('配电箱故障')
    expect(book.getWorksheet('设备档案')!.rowCount).toBe(2)
    expect(cellText(book.getWorksheet('设备档案')!, 2, 1)).toBe('常州新材')
    expect(cellText(book.getWorksheet('汇总')!, 3, 2)).toBe('关键字：王工')
  })

  it('质量按关键字筛选导出只写命中记录', async () => {
    closure.saveQualityInspection({ title: '风机叶轮动平衡', measuredValue: '4.5mm/s' }, at(1))
    closure.saveQualityInspection({ title: '壳体焊缝检查', measuredValue: '合格' }, at(2))

    const result = await exportQualityExcel(at(19, 10), { keyword: '动平衡' })
    expect(result.file).toBe(holder.savePath)
    const book = await readBook(holder.savePath)
    const detail = book.getWorksheet('检验记录')!
    expect(detail.rowCount).toBe(2)
    expect(cellText(detail, 2, 3)).toBe('风机叶轮动平衡')
    const summary = book.getWorksheet('汇总')!
    expect(cellText(summary, 3, 1)).toBe('筛选条件')
    expect(cellText(summary, 3, 2)).toBe('关键字：动平衡')
    expect(cellText(summary, 4, 2)).toBe('1')
  })

  it('带筛选条件时取消保存也不写文件', async () => {
    closure.saveQualityInspection({ title: '壳体焊缝检查' }, at(1))
    holder.canceled = true
    const result = await exportQualityExcel(at(19, 10), { status: 'planned' })
    expect(result).toEqual({ file: null, canceled: true })
    expect(existsSync(holder.savePath)).toBe(false)
  })

  it('默认文件名：无筛选不带 _当前筛选，带筛选带 _当前筛选（V1.12 O7）', async () => {
    closure.saveEquipment({ customerName: '华东化纤', serialNo: 'SN-001' }, at(1))
    closure.saveQualityInspection({ title: '壳体焊缝检查' }, at(1))

    await exportAfterSalesExcel(at(19, 10))
    expect(holder.defaultPath).toBe('科尔德售后服务台账_20261219.xlsx')
    expect(holder.defaultPath).not.toContain('_当前筛选')

    await exportAfterSalesExcel(at(19, 10), { status: 'open' })
    expect(holder.defaultPath).toBe('科尔德售后服务台账_当前筛选_20261219.xlsx')

    await exportQualityExcel(at(19, 10))
    expect(holder.defaultPath).toBe('科尔德质量检验台账_20261219.xlsx')

    await exportQualityExcel(at(19, 10), { keyword: '焊缝' })
    expect(holder.defaultPath).toBe('科尔德质量检验台账_当前筛选_20261219.xlsx')
  })

  it('设备档案关键字导出：命中设备都进设备档案（含无工单设备），工单只留命中设备的（V1.12 O1）', async () => {
    const eq1 = closure.saveEquipment({ customerName: '华东化纤', serialNo: 'SN-001' }, at(1))
    const eq2 = closure.saveEquipment({ customerName: '常州新材', serialNo: 'SN-002' }, at(1))
    const eq3 = closure.saveEquipment({ customerName: '华东备用机', serialNo: 'SN-003' }, at(1))
    closure.saveWorkOrder({ equipmentId: eq1.id, title: '风机异响', technician: '张工' }, at(2))
    closure.saveWorkOrder({ equipmentId: eq1.id, title: '补水阀渗漏', technician: '李工' }, at(3))
    closure.saveWorkOrder({ equipmentId: eq2.id, title: '配电箱故障', technician: '王工' }, at(4))

    const result = await exportAfterSalesExcel(at(19, 10), { equipmentKeyword: '华东' })
    expect(result.file).toBe(holder.savePath)
    expect(holder.defaultPath).toContain('_当前筛选')
    const book = await readBook(holder.savePath)

    const eqSheet = book.getWorksheet('设备档案')!
    expect(eqSheet.rowCount).toBe(3)
    const names = [cellText(eqSheet, 2, 1), cellText(eqSheet, 3, 1)].sort()
    expect(names).toEqual(['华东化纤', '华东备用机'].sort())
    expect(names).not.toContain('常州新材')

    const orderSheet = book.getWorksheet('服务工单')!
    expect(orderSheet.rowCount).toBe(3)
    expect([cellText(orderSheet, 2, 2), cellText(orderSheet, 3, 2)].sort()).toEqual(['补水阀渗漏', '风机异响'])

    const summary = book.getWorksheet('汇总')!
    expect(cellText(summary, 3, 1)).toBe('筛选条件')
    expect(cellText(summary, 3, 2)).toBe('设备关键字：华东')
    expect(eq1.id).not.toBe(eq3.id)
  })

  it('tab 切换口径：工单 tab 带筛选后切设备 tab 导出不带工单筛选，设备关键字只缩小设备范围，清空后恢复全量（V1.12 O7）', async () => {
    const eq1 = closure.saveEquipment({ customerName: '华东化纤', serialNo: 'SN-001' }, at(1))
    const eq2 = closure.saveEquipment({ customerName: '常州新材', serialNo: 'SN-002' }, at(1))
    const o1 = closure.saveWorkOrder({ equipmentId: eq1.id, title: '风机异响', technician: '张工' }, at(2))
    closure.saveWorkOrder({ equipmentId: eq1.id, title: '补水阀渗漏', technician: '李工' }, at(3))
    closure.saveWorkOrder({ equipmentId: eq2.id, title: '配电箱故障', technician: '王工' }, at(4))
    closure.setWorkOrderStatus(o1.id, 'closed', null, at(5))

    // 工单 tab 筛选：设备=常州新材 + 状态=待处理 + 关键字=配电，只导 1 单 1 设备
    await exportAfterSalesExcel(at(19, 10), { equipmentId: eq2.id, status: 'open', keyword: '配电' })
    let book = await readBook(holder.savePath)
    expect(book.getWorksheet('设备档案')!.rowCount).toBe(2)
    expect(book.getWorksheet('服务工单')!.rowCount).toBe(2)
    expect(holder.defaultPath).toContain('_当前筛选')

    // 切到设备 tab（未输入关键字）：页面传 { equipmentKeyword: '' }，不继承工单 tab 的筛选，导出全量
    await exportAfterSalesExcel(at(19, 10), { equipmentKeyword: '' })
    book = await readBook(holder.savePath)
    expect(book.getWorksheet('设备档案')!.rowCount).toBe(3)
    expect(book.getWorksheet('服务工单')!.rowCount).toBe(4)
    const summary = book.getWorksheet('汇总')!
    expect(cellText(summary, 3, 1)).not.toBe('筛选条件')
    expect(holder.defaultPath).not.toContain('_当前筛选')

    // 设备 tab 搜「华东」：只留命中设备 eq1 和它的全部工单（含已关闭的 o1、含标题不含“配电”的）
    await exportAfterSalesExcel(at(19, 10), { equipmentKeyword: '华东' })
    book = await readBook(holder.savePath)
    expect(book.getWorksheet('设备档案')!.rowCount).toBe(2)
    const orderSheet = book.getWorksheet('服务工单')!
    expect(orderSheet.rowCount).toBe(3)
    expect([cellText(orderSheet, 2, 2), cellText(orderSheet, 3, 2)].sort()).toEqual(['风机异响', '补水阀渗漏'].sort())
    expect(cellText(book.getWorksheet('汇总')!, 3, 2)).toBe('设备关键字：华东')
  })

  it('平均关闭天数按首次关闭事件计算；缺关闭事件的历史工单回退估算并在口径里标含估算（V1.12 O4）', async () => {
    const eq = closure.saveEquipment({ customerName: '华东化纤', serialNo: 'SN-001' }, at(1))
    const w1 = closure.saveWorkOrder({ equipmentId: eq.id, title: '已关闭A', status: 'open' }, at(2, 9))
    closure.setWorkOrderStatus(w1.id, 'closed', null, at(5, 9)) // 3 天
    const w2 = closure.saveWorkOrder({ equipmentId: eq.id, title: '已关闭B', status: 'open' }, at(2, 9))
    closure.setWorkOrderStatus(w2.id, 'closed', null, at(3, 21)) // 1.5 天

    await exportAfterSalesExcel(at(19, 10))
    let summary = (await readBook(holder.savePath)).getWorksheet('汇总')!
    const avgRow = (): number => {
      for (let row = 2; row <= summary.rowCount; row++) if (cellText(summary, row, 1) === '平均关闭天数') return row
      return -1
    }
    expect(avgRow()).toBeGreaterThan(0)
    expect(summary.getRow(avgRow()).getCell(2).value).toBe(2.3) // (3 + 1.5) / 2 = 2.25 → 2.3
    expect(cellText(summary, avgRow(), 3)).toContain('首次关闭事件')
    expect(cellText(summary, avgRow(), 3)).not.toContain('含估算')

    // 模拟历史数据：直接改成已关闭但没有关闭事件，回退 createdAt → updatedAt（10 天）估算并标注
    const w3 = closure.saveWorkOrder({ equipmentId: eq.id, title: '历史已关闭', status: 'open' }, at(2, 9))
    db.prepare("UPDATE after_sales_work_orders SET status = 'closed', updated_at = ? WHERE id = ?").run(at(12, 9).toISOString(), w3.id)

    await exportAfterSalesExcel(at(19, 10))
    summary = (await readBook(holder.savePath)).getWorksheet('汇总')!
    expect(summary.getRow(avgRow()).getCell(2).value).toBe(4.8) // (3 + 1.5 + 10) / 3 = 4.833 → 4.8
    expect(cellText(summary, avgRow(), 3)).toContain('含估算：1 条')
  })
})