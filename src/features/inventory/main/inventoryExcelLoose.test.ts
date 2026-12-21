import { mkdtemp, rm } from 'fs/promises'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ shell: { openPath: vi.fn() } }))
vi.mock('@features/inventory/main/inventoryRepo', () => ({ listInventory: () => [] }))
vi.mock('@features/settings/main/settingsService', () => ({
  getSettings: () => ({ inventoryExportDir: path.join(os.tmpdir(), 'inventory-test') })
}))
vi.mock('@main/utils/logger', () => ({ logger: { info: vi.fn(), error: vi.fn() } }))

import { loadExcelJs } from '@features/purchase/main/excelBase'
import { previewInventoryImport } from '@features/inventory/main/inventoryExcel'

let tempDir = ''

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), 'inventory-excel-'))
})

afterEach(async () => {
  if (tempDir) await rm(tempDir, { recursive: true, force: true })
})

describe('库存 Excel 非标准表头', () => {
  it('塔型 + 填料尺寸 + A/B 面数量能拆成两条独立规格', async () => {
    const ExcelJS = loadExcelJs()
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Sheet1')
    ws.addRow(['塔型', '填料尺寸', 'A面数量', 'B面数量'])
    ws.addRow(['KBL-100T', '915*1030', 248, 261])
    ws.addRow(['KBL-100T', '915*1030', 248, 261])
    ws.addRow(['KEDK-600T', '1220*2060', 13, 27])
    const file = path.join(tempDir, '库存填料尺寸表.xlsx')
    await wb.xlsx.writeFile(file)

    const preview = await previewInventoryImport(file)
    expect(preview.rows).toHaveLength(4)
    expect(preview.rows[0]).toMatchObject({
      name: '填料',
      spec: 'KBL-100T 915*1030 A面',
      qty: 248,
      note: null
    })
    expect(preview.rows[1]).toMatchObject({
      name: '填料',
      spec: 'KBL-100T 915*1030 B面',
      qty: 261,
      note: null
    })
    expect(preview.rows[2]).toMatchObject({ name: '填料', spec: 'KEDK-600T 1220*2060 A面', qty: 13 })
    expect(preview.rows[3]).toMatchObject({ name: '填料', spec: 'KEDK-600T 1220*2060 B面', qty: 27 })
    expect(preview.skipped).toBe(2)
    expect(preview.warnings.some((text) => text.includes('A 面 / B 面'))).toBe(true)
  })

  it('只有名称和数量时也先读出来，规格留空等用户补', async () => {
    const ExcelJS = loadExcelJs()
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Sheet1')
    ws.addRow(['材料名称', '数量'])
    ws.addRow(['填料', 10])
    const file = path.join(tempDir, '只有名称数量.xlsx')
    await wb.xlsx.writeFile(file)

    const preview = await previewInventoryImport(file)
    expect(preview.rows).toHaveLength(1)
    expect(preview.rows[0]).toMatchObject({ name: '填料', spec: '', qty: 10 })
    expect(preview.warnings.some((text) => text.includes('缺规格'))).toBe(true)
  })
})
