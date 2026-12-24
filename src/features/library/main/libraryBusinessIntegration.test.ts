import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown as ShimDb }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as engineeringRepo from '@features/engineering/main/engineeringRepo'
import { buildScheme, generateFormalScheme } from '@features/selector/main/selectorService'
import {
  createOrder,
  getOrderDetail,
  getOrderLibraryContext
} from '@features/orders/main/orderService'
import {
  addLibraryFileVersionFromSource,
  getConfigurationLibraryContext,
  importLibraryFile,
  readConfigurationLibraryFileText,
  resolveLibraryFileForSystemOpen
} from '@features/library/main/libraryService'
import {
  addFolderBinding,
  createFolder,
  deleteLibraryFile,
  getLibraryFileVersions,
  listLibraryFiles,
  listFilesByConfigurationId
} from '@features/library/main/libraryRepo'
import { getSchemeGeneration, listLibraryUsageRefs } from '@features/library/main/libraryUsageRepo'
import {
  configureLibraryParser,
  processLibraryParseQueue,
  resetLibraryParserStateForTest
} from '@features/library/main/libraryParser'
import { resolveStoragePath } from '@features/library/main/libraryPaths'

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

function writeSource(relativeName: string, content: string | Buffer): string {
  sourceSeq += 1
  const target = path.join(sourceDir, `s${sourceSeq}`, relativeName)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, content)
  return target
}

function seedConfig(code = 'STD'): { configId: string; modelId: string } {
  modelSeq += 1
  const model = engineeringRepo.createModel({ modelCode: `KBL-100T-${modelSeq}` })
  const config = engineeringRepo.createConfig({
    towerModelId: model.id,
    configurationCode: code,
    configurationName: `配置 ${code}`,
    productCategory: 'closed'
  })
  engineeringRepo.saveSpec({
    configurationId: config.config.id,
    attributeKey: 'flow',
    attributeName: '冷却水量',
    attributeValue: '100',
    unit: 'm³/h'
  })
  engineeringRepo.addMaterial({
    configurationId: config.config.id,
    category: '冷却器',
    spec: '6×L-100',
    unit: '台',
    qtyPerTower: 6
  })
  engineeringRepo.addMaterial({
    configurationId: config.config.id,
    category: '板件',
    spec: '1000×1000×2',
    unit: '件',
    qtyPerTower: 4
  })
  return { configId: config.config.id, modelId: model.id }
}

async function importAndParse(folderId: string, name: string, content: string | Buffer) {
  const result = await importLibraryFile({ folderId, sourcePath: writeSource(name, content) }, rootDir)
  await processLibraryParseQueue()
  return result
}

async function flushParser(): Promise<void> {
  await processLibraryParseQueue()
}

beforeEach(() => {
  resetLibraryParserStateForTest()
  sourceSeq = 0
  modelSeq = 0
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-library-business-'))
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

describe('第 6 阶段：选型、方案生成、订单生成统一读取配置关联资料', () => {
  it('智能选型读取关联资料并记录方案使用快照；四类解析状态处理正确；选型计算结果保持不变', async () => {
    const { configId } = seedConfig('STD')
    const baseline = await buildScheme(
      { configurationId: configId, towerQty: 5, customerName: '无锡测试客户', note: '回归基线' },
      { libraryRootDir: rootDir }
    )
    expect(baseline.library.context.files).toEqual([])
    expect(baseline.library.refs).toEqual([])
    expect(baseline.library.schemeId).toBeNull()
    expect(Number((holder.db.prepare('SELECT COUNT(*) AS n FROM scheme_generations').get() as { n: number }).n)).toBe(0)

    const rootFolder = createFolder({ name: '技术资料' })
    const childFolder = createFolder({ name: '规范', parentId: rootFolder.id })
    addFolderBinding(configId, rootFolder.id)

    const okFile = await importAndParse(rootFolder.id, '说明.txt', 'LCTERA 配置技术说明正文')
    const childFile = await importAndParse(childFolder.id, '规范.txt', '子目录规范正文')
    const failedFile = await importAndParse(rootFolder.id, '损坏.docx', 'not a valid docx')
    const unsupportedFile = await importAndParse(rootFolder.id, '总图.dwg', 'dwg binary')

    const scheme = await generateFormalScheme(
      { configurationId: configId, towerQty: 5, customerName: '无锡测试客户', note: '回归基线' },
      { libraryRootDir: rootDir }
    )

    // 原选型计算结果完全回归：行、公式步骤、合计均与无关联资料时一致
    expect(scheme.rows).toEqual(baseline.rows)
    expect(scheme.steps).toEqual(baseline.steps)
    expect(scheme.totalsByUnit).toEqual(baseline.totalsByUnit)
    expect(scheme.issues.filter((issue) => issue.level === 'error')).toEqual([])
    expect(scheme.issues.some((issue) => issue.code === 'LIBRARY_PARSE_FAILED' && issue.source === 'library')).toBe(true)
    expect(scheme.issues.some((issue) => issue.code === 'LIBRARY_UNSUPPORTED' && issue.source === 'library')).toBe(true)

    // 通过统一服务读取到 4 个有效文件，状态清晰
    expect(scheme.library.context.configurationId).toBe(configId)
    expect(scheme.library.context.files).toHaveLength(4)
    expect(new Map(scheme.library.context.files.map((file) => [file.name, file.parseStatus]))).toEqual(
      new Map([
        ['说明.txt', 'completed'],
        ['规范.txt', 'completed'],
        ['损坏.docx', 'failed'],
        ['总图.dwg', 'unsupported']
      ])
    )

    // 方案生成记录与资料引用快照：版本、checksum、状态、使用时间都可追溯
    expect(scheme.library.schemeId).toBeTruthy()
    expect(scheme.library.refs).toHaveLength(4)
    const refsByName = new Map(scheme.library.refs.map((ref) => [ref.fileName, ref]))
    for (const file of [okFile, childFile]) {
      const ref = refsByName.get(file.file.name)!
      const contextFile = scheme.library.context.files.find((item) => item.fileId === file.file.id)!
      expect(ref).toMatchObject({
        configurationId: configId,
        fileId: file.file.id,
        fileVersionId: contextFile.versionId,
        versionNumber: 1,
        checksum: file.file.checksum,
        parseStatus: 'completed',
        contentUsed: true,
        usedAt: scheme.library.generatedAt
      })
    }
    expect(refsByName.get(failedFile.file.name)).toMatchObject({ parseStatus: 'failed', contentUsed: false })
    expect(refsByName.get(unsupportedFile.file.name)).toMatchObject({ parseStatus: 'unsupported', contentUsed: false })

    const record = getSchemeGeneration(scheme.library.schemeId!)
    expect(record).toMatchObject({
      configurationId: configId,
      towerQty: 5,
      customerName: '无锡测试客户',
      note: '回归基线'
    })
    expect(record?.refs).toHaveLength(4)
    expect(record?.refs.every((ref) => ref.businessType === 'scheme' && ref.businessId === scheme.library.schemeId)).toBe(true)
    expect(JSON.stringify(record?.refs)).not.toMatch(/storageKey|storage_key|derivedKey|library-storage/)

    const okText = await readConfigurationLibraryFileText(configId, okFile.file.id, rootDir)
    expect(okText.status).toBe('completed')
    expect(okText.text).toContain('LCTERA 配置技术说明正文')
    const failedText = await readConfigurationLibraryFileText(configId, failedFile.file.id, rootDir)
    expect(failedText.status).toBe('failed')
    expect(failedText.text).toBeNull()
    expect(failedText.message).toBeTruthy()
    const unsupportedText = await readConfigurationLibraryFileText(configId, unsupportedFile.file.id, rootDir)
    expect(unsupportedText.status).toBe('unsupported')
    expect(unsupportedText.text).toBeNull()

    // 方案生成记录写入失败时整批回滚，不留下不完整的方案生成/资料引用快照
    const countSchemes = (): number =>
      Number((holder.db.prepare('SELECT COUNT(*) AS n FROM scheme_generations').get() as { n: number }).n)
    const countRefs = (): number =>
      Number((holder.db.prepare('SELECT COUNT(*) AS n FROM library_usage_refs').get() as { n: number }).n)
    const schemesBefore = countSchemes()
    const refsBefore = countRefs()
    holder.db.exec(
      "CREATE TRIGGER fail_scheme_usage_ref BEFORE INSERT ON library_usage_refs WHEN NEW.business_type = 'scheme' BEGIN SELECT RAISE(ABORT, 'injected scheme usage failure'); END;"
    )
    try {
      await expect(
        generateFormalScheme({ configurationId: configId, towerQty: 5 }, { libraryRootDir: rootDir })
      ).rejects.toThrow()
    } finally {
      holder.db.exec('DROP TRIGGER IF EXISTS fail_scheme_usage_ref')
    }
    expect(countSchemes()).toBe(schemesBefore)
    expect(countRefs()).toBe(refsBefore)
  })

  it('不同配置资料严格隔离；pending/processing/failed/unsupported 不冒充正文，流程不崩溃', async () => {
    const { configId: configA } = seedConfig('A')
    const { configId: configB } = seedConfig('B')
    const folderA = createFolder({ name: 'A 配置资料' })
    const folderB = createFolder({ name: 'B 配置资料' })
    addFolderBinding(configA, folderA.id)
    addFolderBinding(configB, folderB.id)

    const done = await importAndParse(folderA.id, 'A完成.txt', 'A 已完成正文')
    const pending = await importAndParse(folderA.id, 'A等待.txt', 'A 等待解析')
    const processing = await importAndParse(folderA.id, 'A处理中.txt', 'A 正在解析')
    const failed = await importAndParse(folderA.id, 'A损坏.docx', 'not a valid docx')
    const unsupported = await importAndParse(folderA.id, 'A图纸.dwg', 'dwg')
    const fileB = await importAndParse(folderB.id, 'B资料.txt', 'B 专属正文')

    // 模拟尚未完成解析的状态（当前版本、checksum 匹配，但 status 不是 completed）
    holder.db
      .prepare("UPDATE library_file_contents SET status = 'pending', derived_key = NULL WHERE file_id = ?")
      .run(pending.file.id)
    holder.db
      .prepare("UPDATE library_file_contents SET status = 'processing', derived_key = NULL WHERE file_id = ?")
      .run(processing.file.id)

    const schemeA = await buildScheme({ configurationId: configA, towerQty: 2 }, { libraryRootDir: rootDir })
    expect(schemeA.rows.map((row) => [row.spec, row.qty])).toEqual([
      ['6×L-100', 12],
      ['1000×1000×2', 8]
    ])
    expect(schemeA.issues.filter((issue) => issue.level === 'error')).toEqual([])
    const statusesA = new Map(schemeA.library.context.files.map((file) => [file.name, file.parseStatus]))
    expect(statusesA).toEqual(
      new Map([
        ['A完成.txt', 'completed'],
        ['A等待.txt', 'pending'],
        ['A处理中.txt', 'processing'],
        ['A损坏.docx', 'failed'],
        ['A图纸.dwg', 'unsupported']
      ])
    )
    expect(schemeA.library.context.files.some((file) => file.name === 'B资料.txt')).toBe(false)
    expect(schemeA.library.refs.find((ref) => ref.fileName === 'A完成.txt')?.contentUsed).toBe(true)
    expect(schemeA.library.refs.find((ref) => ref.fileName === 'A等待.txt')?.contentUsed).toBe(false)
    expect(schemeA.library.refs.find((ref) => ref.fileName === 'A处理中.txt')?.contentUsed).toBe(false)
    expect(schemeA.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(['LIBRARY_PARSE_PENDING', 'LIBRARY_PARSE_FAILED', 'LIBRARY_UNSUPPORTED'])
    )

    // 统一读取接口对未完成/失败/不支持格式给出明确状态，不伪造正文
    const pendingText = await readConfigurationLibraryFileText(configA, pending.file.id, rootDir)
    expect(pendingText).toMatchObject({ status: 'pending', text: null })
    expect(pendingText.message).toContain('等待解析')
    const processingText = await readConfigurationLibraryFileText(configA, processing.file.id, rootDir)
    expect(processingText).toMatchObject({ status: 'processing', text: null })
    const failedText = await readConfigurationLibraryFileText(configA, failed.file.id, rootDir)
    expect(failedText).toMatchObject({ status: 'failed', text: null })
    const unsupportedText = await readConfigurationLibraryFileText(configA, unsupported.file.id, rootDir)
    expect(unsupportedText).toMatchObject({ status: 'unsupported', text: null })

    // 配置 B 只读取自己的资料；也看不到 A 的资料
    const schemeB = await buildScheme({ configurationId: configB, towerQty: 2 }, { libraryRootDir: rootDir })
    expect(schemeB.library.context.files.map((file) => file.name)).toEqual(['B资料.txt'])
    expect(schemeB.library.refs.map((ref) => ref.fileName)).toEqual(['B资料.txt'])
    expect(schemeB.library.refs[0]).toMatchObject({
      configurationId: configB,
      fileId: fileB.file.id,
      checksum: fileB.file.checksum,
      contentUsed: true
    })
    expect(schemeB.library.refs.some((ref) => ref.fileId === done.file.id)).toBe(false)
    // 跨配置读取被拒绝
    await expect(readConfigurationLibraryFileText(configB, done.file.id, rootDir)).rejects.toThrow(/不在当前配置关联/)
    // 文件不在本配置关联目录时也不能读取
    await expect(readConfigurationLibraryFileText(configA, fileB.file.id, rootDir)).rejects.toThrow(/不在当前配置关联/)
  })

  it('方案历史快照不随资料更新或软删除变化；新方案读取新版本并排除软删除文件', async () => {
    const { configId } = seedConfig('HIS')
    const folder = createFolder({ name: '方案资料' })
    addFolderBinding(configId, folder.id)
    const imported = await importAndParse(folder.id, '技术规格.txt', '第一版技术规格正文')

    const first = await generateFormalScheme({ configurationId: configId, towerQty: 3 }, { libraryRootDir: rootDir })
    const firstRef = first.library.refs[0]!
    expect(firstRef).toMatchObject({
      fileId: imported.file.id,
      versionNumber: 1,
      checksum: imported.file.checksum,
      parseStatus: 'completed',
      contentUsed: true
    })
    const firstRecord = getSchemeGeneration(first.library.schemeId!)!

    // 新版本：新方案引用 V2 与新的 checksum；旧方案记录仍保持 V1
    const v2 = await addLibraryFileVersionFromSource(imported.file.id, writeSource('v2.txt', '第二版技术规格正文'), rootDir)
    await flushParser()
    const v2Version = getLibraryFileVersions(imported.file.id)[0]!
    expect(v2.storageKey).not.toBe(imported.file.storageKey)
    expect(v2Version.versionNumber).toBe(2)
    expect(v2Version.checksum).not.toBe(imported.file.checksum)
    const second = await generateFormalScheme({ configurationId: configId, towerQty: 3 }, { libraryRootDir: rootDir })
    const secondRef = second.library.refs[0]!
    expect(second.library.schemeId).not.toBe(first.library.schemeId)
    expect(secondRef).toMatchObject({
      fileId: imported.file.id,
      fileVersionId: v2Version.id,
      versionNumber: 2,
      checksum: v2Version.checksum,
      parseStatus: 'completed',
      contentUsed: true
    })
    const firstRecordAfterUpdate = getSchemeGeneration(first.library.schemeId!)!
    expect(firstRecordAfterUpdate.refs).toEqual(firstRecord.refs)
    expect(firstRecordAfterUpdate.refs[0]).toMatchObject({
      fileVersionId: firstRef.fileVersionId,
      versionNumber: 1,
      checksum: imported.file.checksum
    })

    // 文件软删除后新方案不再读取；历史方案引用不变
    deleteLibraryFile(imported.file.id)
    const third = await generateFormalScheme({ configurationId: configId, towerQty: 3 }, { libraryRootDir: rootDir })
    expect(third.library.context.files).toEqual([])
    expect(third.library.refs).toEqual([])
    expect(getSchemeGeneration(third.library.schemeId!)?.refs).toEqual([])
    expect(getSchemeGeneration(first.library.schemeId!)?.refs).toEqual(firstRecord.refs)
    expect(getSchemeGeneration(second.library.schemeId!)?.refs[0]?.checksum).toBe(v2Version.checksum)
    await expect(readConfigurationLibraryFileText(configId, imported.file.id, rootDir)).rejects.toThrow(/不在当前配置关联/)
  })

  it('客户订单：冻结资料引用快照、无配置订单明确返回空范围、切换配置实时重校验、事务失败不留下使用快照', async () => {
    const { configId: configA } = seedConfig('OA')
    const { configId: configB } = seedConfig('OB')
    const folderA = createFolder({ name: '订单A资料' })
    const folderB = createFolder({ name: '订单B资料' })
    addFolderBinding(configA, folderA.id)
    addFolderBinding(configB, folderB.id)
    const fileA = await importAndParse(folderA.id, 'A报价说明.txt', 'A 报价正文')
    const fileB = await importAndParse(folderB.id, 'B报价说明.txt', 'B 报价正文')

    const schemeCountBefore = (holder.db.prepare('SELECT COUNT(*) AS n FROM scheme_generations').get() as { n: number }).n
    const orderA = await createOrder(
      { customerName: '客户甲', note: 'A 订单', configurationId: configA, towerQty: 2 },
      { libraryRootDir: rootDir }
    )
    // 订单内部重算不额外产生方案生成记录；订单引用单独记录为 order 业务快照
    expect((holder.db.prepare('SELECT COUNT(*) AS n FROM scheme_generations').get() as { n: number }).n).toBe(schemeCountBefore)
    expect(orderA.libraryRefs).toHaveLength(1)
    const orderARef = orderA.libraryRefs[0]!
    expect(orderARef.fileVersionId).toBeTruthy()
    expect(orderARef).toMatchObject({
      businessType: 'order',
      businessId: orderA.order.id,
      configurationId: configA,
      fileId: fileA.file.id,
      versionNumber: 1,
      fileName: 'A报价说明.txt',
      checksum: fileA.file.checksum,
      parseStatus: 'completed',
      contentUsed: true
    })
    expect(orderA.libraryRefs[0]?.usedAt).toBeTruthy()
    expect(listLibraryUsageRefs('order', orderA.order.id)).toEqual(orderA.libraryRefs)
    expect(getOrderDetail(orderA.order.id).libraryRefs).toEqual(orderA.libraryRefs)
    expect(JSON.stringify(orderA.libraryRefs)).not.toMatch(/storageKey|storage_key|derivedKey|library-storage/)

    const orderB = await createOrder(
      { customerName: '客户乙', configurationId: configB, towerQty: 1 },
      { libraryRootDir: rootDir }
    )
    expect(orderB.libraryRefs.map((ref) => ref.fileName)).toEqual(['B报价说明.txt'])
    expect(orderB.libraryRefs[0]?.checksum).toBe(fileB.file.checksum)
    expect(getOrderDetail(orderA.order.id).libraryRefs.map((ref) => ref.fileId)).toEqual([fileA.file.id])

    // 订单 → 当前关联配置 → 配置关联资料库：按配置 A 读取，不读取 B 或全库
    const liveA = await getOrderLibraryContext(orderA.order.id, rootDir)
    expect(liveA.configurationId).toBe(configA)
    expect(liveA.message).toBeNull()
    expect(liveA.files.map((file) => file.name)).toEqual(['A报价说明.txt'])
    expect(liveA.bindings.map((binding) => binding.folderId)).toEqual([folderA.id])
    expect(JSON.stringify(liveA)).not.toMatch(/storageKey|storage_key|derivedKey|library-storage/)

    // 资料更新：历史订单引用保持 V1/旧 checksum；实时上下文重新校验到 V2
    const v2 = await addLibraryFileVersionFromSource(fileA.file.id, writeSource('A-v2.txt', 'A 第二版正文'), rootDir)
    await flushParser()
    const v2Version = getLibraryFileVersions(fileA.file.id)[0]!
    expect(v2.storageKey).not.toBe(fileA.file.storageKey)
    const frozen = getOrderDetail(orderA.order.id)
    expect(frozen.libraryRefs[0]).toMatchObject({
      versionNumber: 1,
      checksum: fileA.file.checksum,
      fileVersionId: orderARef.fileVersionId
    })
    const liveAfterUpdate = await getOrderLibraryContext(orderA.order.id, rootDir)
    expect(liveAfterUpdate.files[0]).toMatchObject({ versionNumber: 2, checksum: v2Version.checksum })

    // 资料软删除：历史订单引用仍保留，当前实时范围排除
    deleteLibraryFile(fileA.file.id)
    expect(getOrderDetail(orderA.order.id).libraryRefs[0]?.checksum).toBe(fileA.file.checksum)
    const liveAfterDelete = await getOrderLibraryContext(orderA.order.id, rootDir)
    expect(liveAfterDelete.files).toEqual([])

    // 模拟订单关联配置切换：实时范围按新的配置 ID 重新校验，不沿用旧的资料范围
    holder.db.prepare('UPDATE customer_orders SET configuration_id = ? WHERE id = ?').run(configB, orderA.order.id)
    const liveSwitched = await getOrderLibraryContext(orderA.order.id, rootDir)
    expect(liveSwitched.configurationId).toBe(configB)
    expect(liveSwitched.files.map((file) => file.name)).toEqual(['B报价说明.txt'])
    // 历史快照仍保留当时使用的配置 A 资料引用
    expect(getOrderDetail(orderA.order.id).libraryRefs.map((ref) => ref.fileName)).toEqual(['A报价说明.txt'])

    // 不能把订单 ID 当 configurationId
    await expect(buildScheme({ configurationId: orderA.order.id, towerQty: 1 }, { libraryRootDir: rootDir })).rejects.toThrow(
      /配置不存在/
    )
    await expect(getConfigurationLibraryContext(orderA.order.id, rootDir)).rejects.toThrow(/配置不存在/)

    // 无配置订单：明确返回空范围与提示，不能读取任何资料库文件
    const now = new Date().toISOString()
    holder.db
      .prepare(
        `INSERT INTO customer_orders (id, customer_name, note, status, tower_qty, configuration_id, created_at, updated_at)
         VALUES ('order-no-config', '无配置客户', NULL, 'draft', 1, NULL, ?, ?)`
      )
      .run(now, now)
    const noConfig = await getOrderLibraryContext('order-no-config', rootDir)
    expect(noConfig).toMatchObject({
      orderId: 'order-no-config',
      configurationId: null,
      bindings: [],
      files: [],
      skippedFiles: [],
      message: '订单未关联配置，没有配置关联资料'
    })
    await expect(getOrderLibraryContext('not-an-order', rootDir)).rejects.toThrow(/订单不存在/)
    await expect(createOrder({ customerName: '订单不存在配置', configurationId: 'missing-config', towerQty: 1 }, { libraryRootDir: rootDir })).rejects.toThrow(
      /配置不存在/
    )

    // 事务回滚：写入资料使用快照失败时，订单、订单快照、文件快照、使用引用全部不留下半成品
    const countOf = (table: string): number =>
      Number((holder.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n)
    const before = {
      orders: countOf('customer_orders'),
      snapshots: countOf('order_snapshots'),
      files: countOf('order_file_snapshots'),
      refs: countOf('library_usage_refs')
    }
    holder.db.exec(
      "CREATE TRIGGER fail_library_usage_ref BEFORE INSERT ON library_usage_refs BEGIN SELECT RAISE(ABORT, 'injected usage ref failure'); END;"
    )
    try {
      await expect(
        createOrder({ customerName: '事务回滚测试客户', configurationId: configB, towerQty: 1 }, { libraryRootDir: rootDir })
      ).rejects.toThrow()
    } finally {
      holder.db.exec('DROP TRIGGER IF EXISTS fail_library_usage_ref')
    }
    expect({
      orders: countOf('customer_orders'),
      snapshots: countOf('order_snapshots'),
      files: countOf('order_file_snapshots'),
      refs: countOf('library_usage_refs')
    }).toEqual(before)
    // 早早在参数校验阶段失败也不能产生任何订单/使用快照
    await expect(
      createOrder({ customerName: '   ', configurationId: configB, towerQty: 1 }, { libraryRootDir: rootDir })
    ).rejects.toThrow(/客户名称/)
    expect(countOf('customer_orders')).toBe(before.orders)
    expect(countOf('library_usage_refs')).toBe(before.refs)
  })

  it('CAD/Inventor 受管文件通过 fileId 安全读取；第 10 阶段方案只使用内置资料库；受管文件缺失跳过不崩溃', async () => {
    const { configId } = seedConfig('CAD')
    const folder = createFolder({ name: '图纸资料' })
    addFolderBinding(configId, folder.id)

    const dwg = await importAndParse(folder.id, '总装图.dwg', 'cad dwg data')
    const txt = await importAndParse(folder.id, '设计说明.txt', '受管设计说明正文')

    const scheme = await generateFormalScheme({ configurationId: configId, towerQty: 2 }, { libraryRootDir: rootDir })
    // 第 10 阶段：方案不再访问历史外部工程路径，统一说明走内置资料库（真实文件由 library.refs 记录 fileId/版本）
    expect(scheme.engineeringFiles.status).toBe('not_bound')
    expect(scheme.engineeringFiles.set).toBeNull()
    expect(scheme.engineeringFiles.entries).toEqual([])
    expect(scheme.engineeringFiles.note).toContain('内置资料库')
    expect(scheme.library.refs.map((ref) => ref.fileId)).toContain(dwg.file.id)

    // 资料库里的 CAD 文件作为元数据引用，状态 unsupported，不伪造解析文本
    const dwgMeta = scheme.library.context.files.find((file) => file.name === '总装图.dwg')
    expect(dwgMeta).toMatchObject({ parseStatus: 'unsupported', contentAvailable: false })
    expect(scheme.library.refs.find((ref) => ref.fileId === dwg.file.id)).toMatchObject({
      parseStatus: 'unsupported',
      contentUsed: false,
      versionNumber: 1,
      checksum: dwg.file.checksum
    })
    const dwgText = await readConfigurationLibraryFileText(configId, dwg.file.id, rootDir)
    expect(dwgText).toMatchObject({ status: 'unsupported', text: null })
    // 主进程内部按 fileId 定位受管文件，不把路径暴露给 Renderer
    const managedPath = await resolveLibraryFileForSystemOpen(dwg.file.id, rootDir)
    expect(existsSync(managedPath)).toBe(true)
    expect(path.resolve(managedPath).startsWith(path.resolve(rootDir))).toBe(true)
    expect(JSON.stringify(scheme.library)).not.toContain(rootDir)
    expect(JSON.stringify(scheme.library)).not.toMatch(/storageKey|storage_key|derivedKey|"files\//)

    // 受管文件被破坏/缺失：新方案进入 skippedFiles，读取明确报错，不影响其他资料与计算
    rmSync(resolveStoragePath(txt.file.storageKey, rootDir), { force: true })
    const missingScheme = await generateFormalScheme({ configurationId: configId, towerQty: 2 }, { libraryRootDir: rootDir })
    expect(missingScheme.library.context.files.map((file) => file.name)).toEqual(['总装图.dwg'])
    expect(missingScheme.library.context.skippedFiles).toEqual(
      expect.arrayContaining([expect.objectContaining({ fileId: txt.file.id, name: '设计说明.txt', reason: 'storage_missing' })])
    )
    expect(missingScheme.issues.some((issue) => issue.code === 'LIBRARY_STORAGE_MISSING' && issue.source === 'library')).toBe(true)
    expect(missingScheme.issues.filter((issue) => issue.level === 'error')).toEqual([])
    expect(missingScheme.rows.map((row) => [row.spec, row.qty])).toEqual([
      ['6×L-100', 12],
      ['1000×1000×2', 8]
    ])
    await expect(readConfigurationLibraryFileText(configId, txt.file.id, rootDir)).rejects.toThrow(/无法读取|缺失/)

    // 软删除的受管 CAD 文件不再出现在新方案；历史方案引用仍保留当时版本
    const oldSchemeId = scheme.library.schemeId!
    deleteLibraryFile(dwg.file.id)
    const afterDelete = await generateFormalScheme({ configurationId: configId, towerQty: 2 }, { libraryRootDir: rootDir })
    expect(afterDelete.library.context.files.some((file) => file.fileId === dwg.file.id)).toBe(false)
    expect(afterDelete.library.refs.some((ref) => ref.fileId === dwg.file.id)).toBe(false)
    expect(getSchemeGeneration(oldSchemeId)?.refs.some((ref) => ref.fileId === dwg.file.id)).toBe(true)
    await expect(readConfigurationLibraryFileText(configId, dwg.file.id, rootDir)).rejects.toThrow(/不在当前配置关联/)
    await expect(readConfigurationLibraryFileText(configId, 'missing-file-id', rootDir)).rejects.toThrow(/不在当前配置关联/)
    // 数据库中仍保留文件元数据/版本历史，未物理删除受管文件
    expect(listLibraryFiles(folder.id).some((file) => file.id === txt.file.id)).toBe(true)
    expect(
      (holder.db.prepare('SELECT deleted_at FROM library_files WHERE id = ?').get(dwg.file.id) as { deleted_at: string | null })
        .deleted_at
    ).toBeTruthy()
    expect(listLibraryFiles(folder.id).some((file) => file.id === dwg.file.id)).toBe(false)
    expect(listFilesByConfigurationId(configId).map((item) => item.fileId)).not.toContain(dwg.file.id)
  })
})