import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import ExcelJS from 'exceljs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as engineeringRepo from '@features/engineering/main/engineeringRepo'
import { createOrder } from './orderService'
import { defaultOrderExcelName, exportCustomerOrderExcel } from './orderExport'

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-order-export-'))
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

function workbookText(workbook: ExcelJS.Workbook): string {
  const parts: string[] = []
  workbook.eachSheet((sheet) => {
    sheet.eachRow((row) => {
      const values = Array.isArray(row.values) ? row.values : []
      for (const value of values) {
        if (value !== null && value !== undefined) parts.push(String(value))
      }
    })
  })
  return parts.join('|')
}

describe('P4 客户订单 Excel 导出（只写 Excel，不复制工程文件）', () => {
  it('导出复用采购清单模板：含客户/型号/台数/分组物料/人工调整备注，输出目录不多出文件', async () => {
    const model = engineeringRepo.createModel({ modelCode: 'KBL-100T' })
    const cfg = engineeringRepo.createConfig({
      towerModelId: model.id,
      configurationCode: 'STD',
      configurationName: '标准配置',
      productCategory: 'closed'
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

    const draft = await createOrder({ customerName: '无锡测试客户', note: '月底交付', configurationId: cfg.config.id, towerQty: 2 })
    const firstRowId = draft.calculation.base.rows.find((row) => row.spec === '6×L-100')!.rowId
    const order = await createOrder({
      customerName: '无锡测试客户',
      note: '月底交付',
      configurationId: cfg.config.id,
      towerQty: 2,
      adjustments: {
        qtyEdits: { [firstRowId]: 15 },
        removedRowIds: [],
        addedRows: [{ id: 'manual-1', category: '弯头', spec: 'DN80', unit: '件', qty: 3, note: '现场加装' }]
      }
    })
    const outDir = path.join(dir, '导出')
    mkdirSync(outDir, { recursive: true })
    const target = path.join(outDir, defaultOrderExcelName(order))
    const saved = await exportCustomerOrderExcel(order.order.id, target)
    expect(saved).toBe(target)
    expect(existsSync(target)).toBe(true)
    // 只写出一个 xlsx，没有复制任何工程文件，也没有残留临时文件
    expect(readdirSync(outDir)).toEqual([path.basename(target)])

    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(readFileSync(target) as unknown as ArrayBuffer)
    const text = workbookText(workbook)
    // 模板沿用旧采购单：客户名显示为拼音
    expect(text).toContain('WUXICESHIKEHU')
    expect(text).toContain('KBL-100T')
    expect(text).toContain('6×L-100')
    expect(text).toContain('1000×1000×2')
    expect(text).toContain('冷却器')
    expect(text).toContain('板件')
    expect(text).toContain('弯头')
    expect(text).toContain('DN80')
    expect(text).toContain('月底交付')
    expect(text).toContain('人工调整')
    // 人工改过数量的行导出调整后数量 15，而不是系统值 12
    expect(text).toContain('15')
    expect(defaultOrderExcelName(order)).toBe('KBL-100T-2台-无锡测试客户-采购清单.xlsx')
  })
})