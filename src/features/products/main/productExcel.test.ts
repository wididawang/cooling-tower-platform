import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CoolingProductSaveInput } from '@features/products/types'
import { loadExcelJs } from '@features/purchase/main/excelBase'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import { buildProductCode, listProductImportSheets, parseProductSheet, previewCoolingProductExcel } from './productExcel'
import * as repo from './productRepo'

let dir: string
let db: ShimDb
let xlsxFile: string

const HEADER = ['塔型', '名义吨位（T）', '冷却量（m³/h）', '长管长度（mm）', '实际总散热面积（m²）', '风机', '喷淋泵', '备注']

async function writeWorkbook(file: string): Promise<void> {
  const ExcelJS = loadExcelJs()
  const workbook = new ExcelJS.Workbook()
  const notes = workbook.addWorksheet('说明')
  notes.getCell('A1').value = '本表为测试用产品参数表，说明页没有表头。'
  const sheet = workbook.addWorksheet('典型产品参数')
  sheet.addRow(['闭式横流塔典型产品参数表'])
  sheet.mergeCells('A1:H1')
  sheet.addRow(HEADER)
  // 第 3 行：完整参数，喷淋泵留空
  sheet.addRow(['10#', 100, '100m³/h', 4800, 102.5, 'F-10', null, '样机备注'])
  // 第 4 行：缺塔型 → 错误行
  sheet.addRow([null, 150, '150m³/h', null, null, null, null, null])
  // 第 5 行：部分单元格空白 → 保持 null
  sheet.addRow(['20#', 200, '200m³/h', null, null, 'F-20', 'P-20', null])
  // 第 6 行：与第 3 行同塔型同吨位 → 重复编号错误行
  sheet.addRow(['10#', 100, '99m³/h', null, null, null, null, null])
  await workbook.xlsx.writeFile(file)
}

beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-product-excel-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  db.prepare('DELETE FROM cooling_products').run()
  db.prepare('DELETE FROM product_change_logs').run()
  db.prepare('DELETE FROM product_import_batches').run()
  holder.db = db
  xlsxFile = path.join(dir, '典型产品参数.xlsx')
  await writeWorkbook(xlsxFile)
})

afterEach(() => {
  holder.db = null
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function baseInput(partial: Partial<CoolingProductSaveInput>): CoolingProductSaveInput {
  return {
    productCode: 'KLD-CCT-10-100T',
    modelLabel: '10#',
    category: '闭式横流塔',
    series: '闭式横流塔',
    productName: '闭式横流塔 10# 100T',
    nominalTonnage: 100,
    coolingCapacity: '90m³/h',
    coilGroupCount: null,
    coilDiameterMm: null,
    longPipeLengthMm: 4800,
    shortPipeLengthMm: null,
    coilPipeCount: null,
    singleRowPipeCount: null,
    elbowSpec: null,
    elbowCount: null,
    longHeatAreaM2: null,
    shortHeatAreaM2: null,
    elbowHeatAreaM2: null,
    actualTotalHeatAreaM2: null,
    actualAreaPerTonM2: null,
    formulaHeatAreaM2: null,
    outerDimensions: null,
    auxiliaryDimensions: null,
    sprayPump: '原有泵',
    fan: null,
    fillerDimensions: null,
    fillerQuantity: null,
    sprayHeadCount: null,
    pvcBoardDimensions: null,
    pvcBoardQuantity: null,
    note: null,
    ...partial
  }
}

describe('产品编号生成', () => {
  it('由塔型 + 吨位生成稳定编号', () => {
    expect(buildProductCode('10#', 100)).toBe('KLD-CCT-10-100T')
    expect(buildProductCode('50#-B', 500)).toBe('KLD-CCT-50-B-500T')
    expect(buildProductCode('K-250', 250.4)).toBe('KLD-CCT-K-250-250T')
  })
})

describe('工作簿与工作表识别', () => {
  it('只把包含「塔型 + 名义吨位」表头的工作表当作候选，默认选「典型产品参数」', async () => {
    const sheets = await listProductImportSheets(xlsxFile)
    expect(sheets).toEqual([{ name: '典型产品参数', headerRow: 2, rowCount: 4 }])

    const parsed = await parseProductSheet(xlsxFile)
    expect(parsed.sheetName).toBe('典型产品参数')
    expect(parsed.totalRows).toBe(4)
    expect(parsed.rows.map((row) => row.rowNumber)).toEqual([3, 5])
    expect(parsed.invalidRows.map((row) => row.rowNumber)).toEqual([4, 6])
    expect(parsed.invalidRows[0]?.message).toContain('缺少有效塔型或名义吨位')
    expect(parsed.invalidRows[1]?.message).toContain('产品编号重复')
  })

  it('解析结果逐字段对应：空单元格保持 null，不补 0 不带默认值', async () => {
    const parsed = await parseProductSheet(xlsxFile)
    const first = parsed.rows[0]
    expect(first.input).toMatchObject({
      productCode: 'KLD-CCT-10-100T',
      modelLabel: '10#',
      nominalTonnage: 100,
      category: '闭式横流塔',
      series: '闭式横流塔',
      productName: '闭式横流塔 10# 100T',
      coolingCapacity: '100m³/h',
      longPipeLengthMm: 4800,
      actualTotalHeatAreaM2: 102.5,
      fan: 'F-10',
      sprayPump: null,
      coilGroupCount: null,
      shortHeatAreaM2: null,
      pvcBoardQuantity: null,
      note: '样机备注'
    })
    expect(first).toMatchObject({ sourceFile: '典型产品参数.xlsx', sourceSheet: '典型产品参数', sourceRow: 3 })

    const second = parsed.rows[1]
    expect(second.input).toMatchObject({
      productCode: 'KLD-CCT-20-200T',
      modelLabel: '20#',
      nominalTonnage: 200,
      coolingCapacity: '200m³/h',
      longPipeLengthMm: null,
      actualTotalHeatAreaM2: null,
      fan: 'F-20',
      sprayPump: 'P-20',
      note: null
    })
  })
})

describe('导入预览', () => {
  it('空档案：合法行全部为新增，错误行计入 errors 并给出警告', async () => {
    const preview = await previewCoolingProductExcel(xlsxFile)
    expect(preview).toMatchObject({ file: '典型产品参数.xlsx', sheetName: '典型产品参数', strategy: 'upsert', creates: 2, updates: 0, skipped: 0, errors: 2 })
    expect(preview.rows.map((row) => [row.productCode, row.action, row.changedFields])).toEqual([
      ['KLD-CCT-10-100T', 'create', []],
      ['KLD-CCT-20-200T', 'create', []]
    ])
    expect(preview.warnings.some((item) => item.includes('第 4 行'))).toBe(true)
    expect(preview.warnings.some((item) => item.includes('第 6 行'))).toBe(true)
  })

  it('已存在型号：只列出真正变化的字段，空白单元格不算变化（不覆盖已有值）', async () => {
    repo.saveCoolingProduct(baseInput({}))

    const preview = await previewCoolingProductExcel(xlsxFile, undefined, 'upsert')
    expect(preview).toMatchObject({ creates: 1, updates: 1, skipped: 0, errors: 2 })
    const updateRow = preview.rows.find((row) => row.productCode === 'KLD-CCT-10-100T')
    expect(updateRow?.action).toBe('update')
    expect(updateRow?.changedFields.slice().sort()).toEqual(['冷却量', '实际总散热面积', '风机', '备注'].sort())
    // Excel 空白但数据库已有值 → 不列出、不覆盖
    expect(updateRow?.changedFields).not.toContain('喷淋泵')
    // 两边一致 → 不列出
    expect(updateRow?.changedFields).not.toContain('长管长度')
  })

  it('策略切换：仅新增跳过已存在型号，仅更新跳过不存在型号', async () => {
    repo.saveCoolingProduct(baseInput({}))

    const onlyCreate = await previewCoolingProductExcel(xlsxFile, undefined, 'create')
    expect(onlyCreate).toMatchObject({ creates: 1, updates: 0, skipped: 1, errors: 2 })
    expect(onlyCreate.rows.map((row) => row.productCode)).toEqual(['KLD-CCT-20-200T'])
    expect(onlyCreate.warnings.some((item) => item.includes('仅新增策略下跳过'))).toBe(true)

    const onlyUpdate = await previewCoolingProductExcel(xlsxFile, undefined, 'update')
    expect(onlyUpdate).toMatchObject({ creates: 0, updates: 1, skipped: 1, errors: 2 })
    expect(onlyUpdate.rows.map((row) => row.productCode)).toEqual(['KLD-CCT-10-100T'])
    expect(onlyUpdate.warnings.some((item) => item.includes('仅更新策略下跳过'))).toBe(true)
  })

  it('预览不改动数据库：执行前后产品数量与修改记录一致', async () => {
    const before = (db.prepare('SELECT COUNT(*) AS n FROM cooling_products').get() as { n: number }).n
    await previewCoolingProductExcel(xlsxFile,
      undefined,
      'upsert')
    const after = (db.prepare('SELECT COUNT(*) AS n FROM cooling_products').get() as { n: number }).n
    expect(after).toBe(before)
    expect((db.prepare('SELECT COUNT(*) AS n FROM product_change_logs').get() as { n: number }).n).toBe(0)
  })
})