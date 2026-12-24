import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown as ShimDb }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as engineeringRepo from '@features/engineering/main/engineeringRepo'
import { buildScheme, generateFormalScheme } from '@features/selector/main/selectorService'
import { createOrder, getOrderDetail } from '@features/orders/main/orderService'
import { importLibraryFile } from '@features/library/main/libraryService'
import { addFolderBinding, createFolder } from '@features/library/main/libraryRepo'
import { getSchemeGeneration } from '@features/library/main/libraryUsageRepo'
import {
  configureLibraryParser,
  processLibraryParseQueue,
  resetLibraryParserStateForTest
} from '@features/library/main/libraryParser'

let dir: string
let dbPath: string
let rootDir: string
let sourceDir: string
let sourceSeq = 0
let modelSeq = 0

function openDb(): ShimDb {
  const db = new ShimDb(dbPath)
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
  return db
}

function writeSource(name: string, content: string): string {
  sourceSeq += 1
  const target = path.join(sourceDir, `s${sourceSeq}`, name)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, content)
  return target
}

function seedConfig(): string {
  modelSeq += 1
  const model = engineeringRepo.createModel({ modelCode: `BND-100T-${modelSeq}` })
  const config = engineeringRepo.createConfig({
    towerModelId: model.id,
    configurationCode: 'STD',
    configurationName: '边界验证配置',
    productCategory: 'closed'
  })
  engineeringRepo.addMaterial({
    configurationId: config.config.id,
    category: '冷却器',
    spec: '6×L-100',
    unit: '台',
    qtyPerTower: 6
  })
  return config.config.id
}

async function importAndParse(folderId: string, name: string, content: string) {
  const result = await importLibraryFile({ folderId, sourcePath: writeSource(name, content) }, rootDir)
  await processLibraryParseQueue()
  return result
}

function countSchemeGenerations(): number {
  return Number((holder.db.prepare('SELECT COUNT(*) AS n FROM scheme_generations').get() as { n: number }).n)
}

function countUsageRefs(businessType?: 'scheme' | 'order'): number {
  if (businessType) {
    return Number(
      (
        holder.db
          .prepare('SELECT COUNT(*) AS n FROM library_usage_refs WHERE business_type = ?')
          .get(businessType) as { n: number }
      ).n
    )
  }
  return Number((holder.db.prepare('SELECT COUNT(*) AS n FROM library_usage_refs').get() as { n: number }).n)
}

beforeEach(() => {
  resetLibraryParserStateForTest()
  sourceSeq = 0
  modelSeq = 0
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-scheme-boundary-'))
  dbPath = path.join(dir, 'test.db')
  rootDir = path.join(dir, 'library-storage')
  sourceDir = path.join(dir, 'external-source')
  mkdirSync(rootDir, { recursive: true })
  mkdirSync(sourceDir, { recursive: true })
  openDb()
  configureLibraryParser({
    getRootDir: () => rootDir,
    onUpdate: () => undefined,
    onLog: () => undefined
  })
})

afterEach(async () => {
  await processLibraryParseQueue().catch(() => undefined)
  resetLibraryParserStateForTest()
  try {
    holder.db?.close()
  } catch {
    /* ignore */
  }
  rmSync(dir, { recursive: true, force: true })
})

describe('方案预览与正式方案生成的记录边界（实际数据库计数）', () => {
  it('页面初始化（默认 buildScheme 预览）不新增 scheme_generations 和 scheme 类型资料引用', async () => {
    const configId = seedConfig()
    const folder = createFolder({ name: '技术资料' })
    addFolderBinding(configId, folder.id)
    await importAndParse(folder.id, '说明.txt', '预览读取正文')

    const preview = await buildScheme({ configurationId: configId, towerQty: 2, customerName: '预览客户' }, { libraryRootDir: rootDir })
    expect(preview.library.schemeId).toBeNull()
    expect(preview.library.refs).toHaveLength(1)
    expect(countSchemeGenerations()).toBe(0)
    expect(countUsageRefs('scheme')).toBe(0)
    expect(countUsageRefs()).toBe(0)
  })

  it('自动预览（显式 recordUsage=false）不新增 scheme_generations 和 scheme 类型资料引用', async () => {
    const configId = seedConfig()
    const folder = createFolder({ name: '预览资料' })
    addFolderBinding(configId, folder.id)
    await importAndParse(folder.id, '预览.txt', '自动预览正文')

    for (let index = 0; index < 3; index += 1) {
      const preview = await buildScheme(
        { configurationId: configId, towerQty: 2, customerName: '自动预览客户' },
        { libraryRootDir: rootDir, recordUsage: false }
      )
      expect(preview.library.schemeId).toBeNull()
      expect(preview.rows.map((row) => [row.spec, row.qty])).toEqual([['6×L-100', 12]])
    }
    expect(countSchemeGenerations()).toBe(0)
    expect(countUsageRefs('scheme')).toBe(0)
  })

  it('页面重复加载不新增正式方案记录：正式生成后重复预览/刷新始终只保留 1 条正式记录', async () => {
    const configId = seedConfig()
    const folder = createFolder({ name: '刷新资料' })
    addFolderBinding(configId, folder.id)
    await importAndParse(folder.id, '刷新.txt', '刷新正文')

    const formal = await generateFormalScheme({ configurationId: configId, towerQty: 2, customerName: '刷新客户' }, { libraryRootDir: rootDir })
    expect(formal.library.schemeId).toBeTruthy()
    expect(countSchemeGenerations()).toBe(1)
    expect(countUsageRefs('scheme')).toBe(1)

    // 模拟刷新/重新打开方案页：多次预览读取都不新增正式方案记录
    for (let index = 0; index < 4; index += 1) {
      const reload = await buildScheme(
        { configurationId: configId, towerQty: 2, customerName: '刷新客户' },
        { libraryRootDir: rootDir }
      )
      expect(reload.library.schemeId).toBeNull()
    }
    expect(countSchemeGenerations()).toBe(1)
    expect(countUsageRefs('scheme')).toBe(1)
    expect(getSchemeGeneration(formal.library.schemeId!)?.refs).toHaveLength(1)
  })

  it('用户主动生成方案恰好新增一条方案记录，恰好写入对应数量的 scheme 资料引用', async () => {
    const configId = seedConfig()
    const folder = createFolder({ name: '正式资料' })
    const child = createFolder({ name: '子目录', parentId: folder.id })
    addFolderBinding(configId, folder.id)
    await importAndParse(folder.id, '正式说明.txt', '正式说明正文')
    await importAndParse(child.id, '正式规范.txt', '正式规范正文')

    const beforeSchemes = countSchemeGenerations()
    const beforeRefs = countUsageRefs('scheme')
    const formal = await generateFormalScheme(
      { configurationId: configId, towerQty: 3, customerName: '正式客户', note: '主动生成' },
      { libraryRootDir: rootDir }
    )

    expect(countSchemeGenerations()).toBe(beforeSchemes + 1)
    expect(countUsageRefs('scheme')).toBe(beforeRefs + 2)
    const schemeId = formal.library.schemeId!
    expect(schemeId).toBeTruthy()
    const record = getSchemeGeneration(schemeId)!
    expect(record).toMatchObject({ configurationId: configId, towerQty: 3, customerName: '正式客户', note: '主动生成' })
    expect(record.refs).toHaveLength(2)
    expect(record.refs.every((ref) => ref.businessType === 'scheme' && ref.businessId === schemeId)).toBe(true)
    const rows = holder.db
      .prepare("SELECT business_type, business_id, configuration_id, file_name, version_number, parse_status, content_used FROM library_usage_refs WHERE business_type = 'scheme' ORDER BY file_name")
      .all() as Array<Record<string, unknown>>
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.business_id === schemeId && row.configuration_id === configId)).toBe(true)
    expect(rows.map((row) => [row.file_name, row.version_number, row.parse_status, row.content_used])).toEqual(
      expect.arrayContaining([
        ['正式说明.txt', 1, 'completed', 1],
        ['正式规范.txt', 1, 'completed', 1]
      ])
    )
    expect(countUsageRefs('order')).toBe(0)
  })

  it('订单内部重算不新增 scheme 记录；订单保存仍写入 order 类型资料引用', async () => {
    const configId = seedConfig()
    const folder = createFolder({ name: '订单资料' })
    addFolderBinding(configId, folder.id)
    const file = await importAndParse(folder.id, '订单说明.txt', '订单引用正文')

    const schemeBefore = countSchemeGenerations()
    const schemeRefsBefore = countUsageRefs('scheme')
    const orderRefsBefore = countUsageRefs('order')
    const order = await createOrder(
      { customerName: '订单边界客户', configurationId: configId, towerQty: 2 },
      { libraryRootDir: rootDir }
    )

    // 订单内部 buildScheme(recordUsage:false) 不产生 scheme_generations，也不写 scheme 类型引用
    expect(countSchemeGenerations()).toBe(schemeBefore)
    expect(countUsageRefs('scheme')).toBe(schemeRefsBefore)
    // 订单正式保存写入 order 类型引用，绑定到订单 ID 而不是方案 ID
    expect(countUsageRefs('order')).toBe(orderRefsBefore + 1)
    const orderRows = holder.db
      .prepare("SELECT business_type, business_id, configuration_id, file_id, file_name, version_number, checksum, parse_status, content_used FROM library_usage_refs WHERE business_type = 'order'")
      .all() as Array<Record<string, unknown>>
    expect(orderRows).toHaveLength(1)
    expect(orderRows[0]).toMatchObject({
      business_type: 'order',
      business_id: order.order.id,
      configuration_id: configId,
      file_id: file.file.id,
      file_name: '订单说明.txt',
      version_number: 1,
      checksum: file.file.checksum,
      parse_status: 'completed',
      content_used: 1
    })
    expect(getOrderDetail(order.order.id).libraryRefs).toHaveLength(1)
    expect(getOrderDetail(order.order.id).libraryRefs[0]?.businessType).toBe('order')
  })

  it('方案记录和资料引用事务失败时全部回滚：scheme_generations 与 library_usage_refs 都不留半成品', async () => {
    const configId = seedConfig()
    const folder = createFolder({ name: '回滚资料' })
    addFolderBinding(configId, folder.id)
    await importAndParse(folder.id, '回滚.txt', '回滚正文')

    // 先有 1 条正式历史，确认失败不会影响已有数据
    const existing = await generateFormalScheme({ configurationId: configId, towerQty: 2, customerName: '已有方案' }, { libraryRootDir: rootDir })
    const beforeSchemes = countSchemeGenerations()
    const beforeRefs = countUsageRefs('scheme')
    expect(beforeSchemes).toBe(1)
    expect(beforeRefs).toBe(1)

    holder.db.exec(
      "CREATE TRIGGER fail_scheme_formal_ref BEFORE INSERT ON library_usage_refs WHEN NEW.business_type = 'scheme' BEGIN SELECT RAISE(ABORT, 'injected scheme ref failure'); END;"
    )
    try {
      await expect(
        generateFormalScheme({ configurationId: configId, towerQty: 2, customerName: '失败方案' }, { libraryRootDir: rootDir })
      ).rejects.toThrow()
    } finally {
      holder.db.exec('DROP TRIGGER IF EXISTS fail_scheme_formal_ref')
    }

    expect(countSchemeGenerations()).toBe(beforeSchemes)
    expect(countUsageRefs('scheme')).toBe(beforeRefs)
    expect(getSchemeGeneration(existing.library.schemeId!)?.refs).toHaveLength(1)
    const failedRows = holder.db
      .prepare("SELECT COUNT(*) AS n FROM scheme_generations WHERE customer_name = '失败方案'")
      .get() as { n: number }
    expect(Number(failedRows.n)).toBe(0)
    // 回滚后预览仍然可用
    const preview = await buildScheme({ configurationId: configId, towerQty: 2, customerName: '回滚后预览' }, { libraryRootDir: rootDir })
    expect(preview.library.schemeId).toBeNull()
    expect(countSchemeGenerations()).toBe(beforeSchemes)
  })
})