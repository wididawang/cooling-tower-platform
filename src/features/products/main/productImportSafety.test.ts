import { mkdirSync, mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadExcelJs } from '@features/purchase/main/excelBase'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'
import type { FakeDatabase } from '../../../test/fakeBetterSqlite3'

const state = vi.hoisted(() => ({
  db: null as unknown as ShimDb,
  dbPath: '',
  backupDir: ''
}))

vi.mock('better-sqlite3', async () => ({
  default: (await import('../../../test/fakeBetterSqlite3')).FakeDatabase
}))
vi.mock('@main/db', () => ({ getDb: () => state.db }))
vi.mock('@main/utils/paths', () => ({ getBackupDir: () => state.backupDir }))
vi.mock('@main/utils/logger', () => ({ logger: { info: () => {}, warn: () => {}, error: () => {} } }))

import { applyProductImportFromFile } from '@features/products/main/productService'
import { createVerifiedImportBackup } from '@features/products/main/productImportBackup'
import { getCoolingProduct, listImportBatches, saveCoolingProduct } from '@features/products/main/productRepo'
import type { CoolingProductSaveInput } from '@features/products/types'

let dir: string
let xlsxFile: string
let integrityFlag: typeof FakeDatabase

const HEADER = ['塔型', '名义吨位（T）', '冷却量（m³/h）', '长管长度（mm）', '实际总散热面积（m²）', '风机', '喷淋泵', '备注']

async function writeWorkbook(file: string, row: (string | number | null)[]): Promise<void> {
  const ExcelJS = loadExcelJs()
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('典型产品参数')
  sheet.addRow(['闭式横流塔典型产品参数表'])
  sheet.addRow(HEADER)
  sheet.addRow(row)
  await workbook.xlsx.writeFile(file)
}

function count(sql: string): number {
  return Number((state.db.prepare(sql).get() as { n: number }).n)
}

function seedInput(partial: Partial<CoolingProductSaveInput> = {}): CoolingProductSaveInput {
  return {
    productCode: 'KLD-CCT-10-100T',
    modelLabel: '10#',
    category: '闭式横流塔',
    series: '闭式横流塔',
    productName: '闭式横流塔 10# 100T',
    nominalTonnage: 100,
    coolingCapacity: '100m³/h',
    coilGroupCount: null,
    coilDiameterMm: null,
    longPipeLengthMm: null,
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
    sprayPump: null,
    fan: '原风机',
    fillerDimensions: null,
    fillerQuantity: null,
    sprayHeadCount: null,
    pvcBoardDimensions: null,
    pvcBoardQuantity: null,
    note: null,
    ...partial
  }
}

beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-product-import-'))
  state.dbPath = path.join(dir, 'test.db')
  state.backupDir = path.join(dir, 'backups')
  mkdirSync(state.backupDir, { recursive: true })
  state.db = new ShimDb(state.dbPath)
  state.db.pragma('foreign_keys = ON')
  applyMigrations(state.db)
  const raw = state.db as unknown as { backup: (target: string) => Promise<void> }
  raw.backup = async (target: string) => {
    await new Promise<void>((resolve, reject) => {
      try {
        state.db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`)
        resolve()
      } catch (error) {
        reject(error)
      }
    })
  }
  state.db.prepare('DELETE FROM cooling_products').run()
  state.db.prepare('DELETE FROM product_change_logs').run()
  state.db.prepare('DELETE FROM product_import_batches').run()
  seedInput()
  saveCoolingProduct(seedInput())
  xlsxFile = path.join(dir, 'import.xlsx')
  await writeWorkbook(xlsxFile, ['10#', 100, '100m³/h', null, null, null, 'P-10', null])
  integrityFlag = (await import('../../../test/fakeBetterSqlite3')).FakeDatabase
  integrityFlag.integrityResult = 'ok'
})

afterEach(() => {
  integrityFlag.integrityResult = 'ok'
  state.db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('TASK-03 产品 Excel 导入必须有成功备份', () => {
  it('backup provider reject 时不写产品表、批次和修改日志', async () => {
    const before = {
      products: count('SELECT COUNT(*) AS n FROM cooling_products'),
      batches: count('SELECT COUNT(*) AS n FROM product_import_batches'),
      logs: count('SELECT COUNT(*) AS n FROM product_change_logs')
    }
    await expect(
      applyProductImportFromFile(
        { file: xlsxFile, sheetName: '典型产品参数', strategy: 'upsert' },
        {
          backupProvider: {
            createBackup: async () => {
              throw new Error('磁盘空间不足')
            }
          }
        }
      )
    ).rejects.toThrow(/磁盘空间不足/)
    expect(count('SELECT COUNT(*) AS n FROM cooling_products')).toBe(before.products)
    expect(count('SELECT COUNT(*) AS n FROM product_import_batches')).toBe(before.batches)
    expect(count('SELECT COUNT(*) AS n FROM product_change_logs')).toBe(before.logs)
    expect(getCoolingProduct('KLD-CCT-10-100T')?.sprayPump).toBeNull()
    expect(listImportBatches()).toHaveLength(0)
  })

  it('backup 返回空路径时拒绝导入，数据不变', async () => {
    await expect(
      applyProductImportFromFile(
        { file: xlsxFile, sheetName: '典型产品参数', strategy: 'upsert' },
        { backupProvider: { createBackup: async () => '   ' } }
      )
    ).rejects.toThrow(/备份未成功/)
    expect(getCoolingProduct('KLD-CCT-10-100T')?.sprayPump).toBeNull()
    expect(listImportBatches()).toHaveLength(0)
  })

  it('默认备份 integrity_check 失败时不写产品表', async () => {
    integrityFlag.integrityResult = 'corrupt'
    const logsBefore = count('SELECT COUNT(*) AS n FROM product_change_logs')
    await expect(
      applyProductImportFromFile({ file: xlsxFile, sheetName: '典型产品参数', strategy: 'upsert' })
    ).rejects.toThrow(/备份失败/)
    expect(getCoolingProduct('KLD-CCT-10-100T')?.sprayPump).toBeNull()
    expect(listImportBatches()).toHaveLength(0)
    expect(count('SELECT COUNT(*) AS n FROM product_change_logs')).toBe(logsBefore)
    // 失败不留正式备份文件
    const leftovers = (await import('fs')).readdirSync(state.backupDir).filter((name) => name.endsWith('.db'))
    expect(leftovers).toEqual([])
  })

  it('备份成功后导入：批次/日志落库，已有非空值保留、NULL/空白保持 NULL', async () => {
    const backupFile = await createVerifiedImportBackup()
    expect((await import('fs')).existsSync(backupFile)).toBe(true)

    const outcome = await applyProductImportFromFile(
      { file: xlsxFile, sheetName: '典型产品参数', strategy: 'upsert' },
      { backupProvider: { createBackup: async () => backupFile } }
    )
    expect(outcome).toMatchObject({ created: 0, updated: 1 })
    const product = getCoolingProduct('KLD-CCT-10-100T')
    // 表格风机为空 → 已有非空值保留
    expect(product?.fan).toBe('原风机')
    expect(product?.sprayPump).toBe('P-10')
    expect(product?.longPipeLengthMm).toBeNull()
    expect(product?.actualTotalHeatAreaM2).toBeNull()
    expect(listImportBatches()).toHaveLength(1)
    expect(listImportBatches()[0]?.backupFile).toBe(backupFile)
    expect(count("SELECT COUNT(*) AS n FROM product_change_logs WHERE action = 'import'")).toBeGreaterThan(0)
  })
})