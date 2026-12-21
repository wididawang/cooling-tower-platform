import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CoolingProductSaveInput } from '@features/products/types'
import { AppError } from '@main/utils/result'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as repo from './productRepo'

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-product-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  // 迁移 0023 会灌入 12 条初始产品，这里清空让用例从确定的空档案开始
  db.prepare('DELETE FROM cooling_products').run()
  db.prepare('DELETE FROM product_change_logs').run()
  db.prepare('DELETE FROM product_import_batches').run()
  holder.db = db
})

afterEach(() => {
  holder.db = null
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function input(partial: Partial<CoolingProductSaveInput> = {}): CoolingProductSaveInput {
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

function count(sql: string): number {
  return Number((db.prepare(sql).get() as { n: number }).n)
}

describe('产品档案与修改记录', () => {
  it('新增产品：字段落库、空值保持 NULL、写入 create 修改记录', () => {
    const saved = repo.saveCoolingProduct(input())
    expect(saved.productCode).toBe('KLD-CCT-10-100T')
    expect(saved.status).toBe('active')
    expect(saved.nominalTonnage).toBe(100)
    expect(saved.coolingCapacity).toBe('100m³/h')
    expect(saved.sprayPump).toBeNull()
    expect(saved.longHeatAreaM2).toBeNull()
    expect(saved.sourceFile).toBeNull()
    expect(saved.createdAt).toBeTruthy()

    const logs = repo.listProductChangeLogs('KLD-CCT-10-100T')
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ action: 'create', newValue: '闭式横流塔 10# 100T', source: 'manual' })
  })

  it('编辑产品：只记录真正变化的字段，前后值可追溯', () => {
    repo.saveCoolingProduct(input())
    repo.saveCoolingProduct(input({ coolingCapacity: '105m³/h', longPipeLengthMm: 4800, sprayPump: 'IRG80-100' }))

    const updated = repo.getCoolingProduct('KLD-CCT-10-100T')
    expect(updated?.coolingCapacity).toBe('105m³/h')
    expect(updated?.longPipeLengthMm).toBe(4800)
    expect(updated?.sprayPump).toBe('IRG80-100')
    expect(updated?.shortPipeLengthMm).toBeNull()

    const manualLogs = repo.listProductChangeLogs('KLD-CCT-10-100T').filter((log) => log.action === 'manual')
    expect(manualLogs.map((log) => log.fieldLabel).sort()).toEqual(['冷却量', '长管长度', '喷淋泵'].sort())
    const capacityLog = manualLogs.find((log) => log.fieldLabel === '冷却量')
    expect(capacityLog).toMatchObject({ oldValue: '100m³/h', newValue: '105m³/h' })
    const pumpLog = manualLogs.find((log) => log.fieldLabel === '喷淋泵')
    expect(pumpLog).toMatchObject({ oldValue: '', newValue: 'IRG80-100' })

    // 内容无变化的再次保存不产生新日志
    const before = repo.listProductChangeLogs('KLD-CCT-10-100T').length
    repo.saveCoolingProduct(updated as unknown as CoolingProductSaveInput)
    expect(repo.listProductChangeLogs('KLD-CCT-10-100T')).toHaveLength(before)
  })

  it('保存校验：非法编号、空型号、非正吨位被拒绝', () => {
    expect(() => repo.saveCoolingProduct(input({ productCode: 'a' }))).toThrow(AppError)
    expect(() => repo.saveCoolingProduct(input({ productCode: '含中文' }))).toThrow(AppError)
    expect(() => repo.saveCoolingProduct(input({ modelLabel: '  ' }))).toThrow(AppError)
    expect(() => repo.saveCoolingProduct(input({ nominalTonnage: 0 }))).toThrow(AppError)
  })

  it('停用/启用：状态切换并记录日志，档案保留', () => {
    repo.saveCoolingProduct(input())
    const disabled = repo.setCoolingProductStatus('KLD-CCT-10-100T', 'disabled')
    expect(disabled.status).toBe('disabled')
    expect(repo.listProductChangeLogs('KLD-CCT-10-100T')[0]).toMatchObject({ action: 'disable', oldValue: '在用', newValue: '停用' })
    const enabled = repo.setCoolingProductStatus('KLD-CCT-10-100T', 'active')
    expect(enabled.status).toBe('active')
    expect(repo.listProductChangeLogs('KLD-CCT-10-100T')[0]).toMatchObject({ action: 'enable' })
  })

  it('删除产品：档案删除，修改记录保留 delete 日志，详情报错', () => {
    repo.saveCoolingProduct(input())
    repo.removeCoolingProduct('KLD-CCT-10-100T')
    expect(repo.getCoolingProduct('KLD-CCT-10-100T')).toBeNull()
    expect(repo.listProductChangeLogs('KLD-CCT-10-100T')[0]).toMatchObject({ action: 'delete' })
    expect(() => repo.getCoolingProductDetail('KLD-CCT-10-100T')).toThrow(AppError)
  })

  it('列表筛选：关键字 / 系列 / 状态 / 类别组合生效', () => {
    repo.saveCoolingProduct(input())
    repo.saveCoolingProduct(input({ productCode: 'KLD-CCT-40-450T', modelLabel: '40#', nominalTonnage: 450, series: '闭式横流塔', actualTotalHeatAreaM2: 520 }))
    repo.saveCoolingProduct(input({ productCode: 'KLD-CCT-K-250T', modelLabel: 'K-250', nominalTonnage: 250, series: '开式冷却塔', category: '开式冷却塔', sprayPump: '开式泵组' }))
    repo.setCoolingProductStatus('KLD-CCT-K-250T', 'disabled')

    expect(repo.listCoolingProducts().map((item) => item.productCode)).toEqual([
      'KLD-CCT-10-100T',
      'KLD-CCT-40-450T',
      'KLD-CCT-K-250T'
    ])
    expect(repo.listCoolingProducts({ series: '开式冷却塔' }).map((item) => item.productCode)).toEqual(['KLD-CCT-K-250T'])
    expect(repo.listCoolingProducts({ status: 'active' })).toHaveLength(2)
    expect(repo.listCoolingProducts({ status: 'disabled' }).map((item) => item.productCode)).toEqual(['KLD-CCT-K-250T'])
    expect(repo.listCoolingProducts({ keyword: '开式泵组' }).map((item) => item.productCode)).toEqual(['KLD-CCT-K-250T'])
    expect(repo.listCoolingProducts({ keyword: '450' }).map((item) => item.productCode)).toEqual(['KLD-CCT-40-450T'])
    expect(repo.listCoolingProducts('40#').map((item) => item.productCode)).toEqual(['KLD-CCT-40-450T'])
    expect(repo.listProductSeries()).toEqual(['开式冷却塔', '闭式横流塔'])
  })
})

describe('Excel 导入事务与策略', () => {
  it('upsert：已存在型号只更新非空字段且记差异日志，新型号新增，批次落库', () => {
    repo.saveCoolingProduct(input({ sprayPump: '原泵', fan: '原风机', actualTotalHeatAreaM2: 100 }))
    const existingRow = input({
      productCode: 'KLD-CCT-10-100T',
      sprayPump: null, // Excel 空白：不覆盖数据库已有值
      fan: '新风机',
      actualTotalHeatAreaM2: 102.5
    })
    const newRow = input({ productCode: 'KLD-CCT-20-200T', modelLabel: '20#', nominalTonnage: 200, productName: '闭式横流塔 20# 200T', fan: '20T风机' })

    const outcome = repo.applyProductImport(
      [
        { ...existingRow, rowNumber: 5 },
        { ...newRow, rowNumber: 6 }
      ],
      {
        fileName: '典型产品参数.xlsx',
        filePath: 'G:/x/典型产品参数.xlsx',
        sheetName: '典型产品参数',
        strategy: 'upsert',
        totalRows: 3,
        skipped: 0,
        errors: 1,
        operator: '测试员',
        backupFile: 'D:/backup/pre-import.db'
      }
    )
    expect(outcome).toMatchObject({ created: 1, updated: 1, skipped: 0, errors: 1 })

    const existing = repo.getCoolingProduct('KLD-CCT-10-100T')
    expect(existing?.sprayPump).toBe('原泵')
    expect(existing?.fan).toBe('新风机')
    expect(existing?.actualTotalHeatAreaM2).toBe(102.5)
    expect(existing?.sourceFile).toBe('典型产品参数.xlsx')
    expect(existing?.sourceSheet).toBe('典型产品参数')
    expect(existing?.sourceRow).toBe(5)
    expect(existing?.updatedBy).toBe('测试员')

    const created = repo.getCoolingProduct('KLD-CCT-20-200T')
    expect(created?.fan).toBe('20T风机')
    expect(created?.sprayPump).toBeNull()

    const importLogs = repo.listProductChangeLogs('KLD-CCT-10-100T').filter((log) => log.action === 'import')
    expect(importLogs.map((log) => log.fieldLabel).sort()).toEqual(['实际总散热面积', '风机'].sort())
    expect(importLogs[0]?.source).toBe('excel:典型产品参数.xlsx')

    const batches = repo.listImportBatches()
    expect(batches).toHaveLength(1)
    expect(batches[0]).toMatchObject({
      fileName: '典型产品参数.xlsx',
      sheetName: '典型产品参数',
      strategy: 'upsert',
      totalRows: 3,
      createdCount: 1,
      updatedCount: 1,
      skippedCount: 0,
      errorCount: 1,
      operator: '测试员',
      backupFile: 'D:/backup/pre-import.db'
    })
  })

  it('仅新增策略跳过已存在型号；仅更新策略跳过不存在型号', () => {
    repo.saveCoolingProduct(input())
    const rows = [input({ fan: '新风机' }), input({ productCode: 'KLD-CCT-20-200T', modelLabel: '20#', nominalTonnage: 200 })]

    const onlyCreate = repo.applyProductImport(
      rows.map((row) => ({ ...row })),
      { fileName: 'a.xlsx', filePath: 'a', sheetName: 'S', strategy: 'create', totalRows: 2, skipped: 0, errors: 0 }
    )
    expect(onlyCreate).toMatchObject({ created: 1, updated: 0, skipped: 1 })
    expect(repo.getCoolingProduct('KLD-CCT-10-100T')?.fan).toBeNull()
    expect(repo.getCoolingProduct('KLD-CCT-20-200T')).not.toBeNull()

    const onlyUpdate = repo.applyProductImport(
      [input({ fan: '再改风机' }), input({ productCode: 'KLD-CCT-30-300T', modelLabel: '30#', nominalTonnage: 300 })],
      { fileName: 'b.xlsx', filePath: 'b', sheetName: 'S', strategy: 'update', totalRows: 2, skipped: 0, errors: 0 }
    )
    expect(onlyUpdate).toMatchObject({ created: 0, updated: 1, skipped: 1 })
    expect(repo.getCoolingProduct('KLD-CCT-10-100T')?.fan).toBe('再改风机')
    expect(repo.getCoolingProduct('KLD-CCT-30-300T')).toBeNull()
  })

  it('重复编号或校验失败整批回滚，不留下半截数据与批次', () => {
    expect(() =>
      repo.applyProductImport(
        [
          { ...input({ productCode: 'KLD-CCT-10-100T' }), rowNumber: 1 },
          { ...input({ productCode: 'KLD-CCT-10-100T' }), rowNumber: 2 }
        ],
        { fileName: 'dup.xlsx', filePath: 'dup', sheetName: 'S', strategy: 'upsert', totalRows: 2, skipped: 0, errors: 0 }
      )
    ).toThrow(AppError)
    expect(count('SELECT COUNT(*) AS n FROM cooling_products')).toBe(0)
    expect(count('SELECT COUNT(*) AS n FROM product_import_batches')).toBe(0)

    expect(() =>
      repo.applyProductImport(
        [
          { ...input({ productCode: 'KLD-CCT-OK-100T' }), rowNumber: 1 },
          { ...input({ productCode: 'KLD-CCT-BAD-0T', modelLabel: 'BAD', nominalTonnage: 0 }), rowNumber: 2 }
        ],
        { fileName: 'bad.xlsx', filePath: 'bad', sheetName: 'S', strategy: 'upsert', totalRows: 2, skipped: 0, errors: 0 }
      )
    ).toThrow(AppError)
    expect(count('SELECT COUNT(*) AS n FROM cooling_products')).toBe(0)
    expect(count('SELECT COUNT(*) AS n FROM product_import_batches')).toBe(0)
  })
})