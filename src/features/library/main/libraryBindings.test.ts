import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown as ShimDb }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import {
  createConfig,
  createModel
} from '@features/engineering/main/engineeringRepo'
import {
  addFolderBinding,
  createFolder,
  deleteFolder,
  deleteLibraryFile,
  getFolder,
  listBindingsByConfigurationId,
  listBoundFolders,
  listFilesByConfigurationId,
  listLibraryFiles,
  moveFolder,
  removeFolderBinding,
  replaceFolderBindings,
  updateFolderBindingOptions
} from '@features/library/main/libraryRepo'
import {
  addLibraryFileVersionFromSource,
  getConfigurationLibraryContext,
  getLibraryFilesByConfigurationId,
  importLibraryFile,
  readConfigurationLibraryFileText,
  updateConfigurationLibraryBinding
} from '@features/library/main/libraryService'
import { configureLibraryParser, processLibraryParseQueue, resetLibraryParserStateForTest } from '@features/library/main/libraryParser'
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

function newConfiguration(code: string, name = `配置 ${code}`) {
  modelSeq += 1
  const model = createModel({ modelCode: `LCT-500-${modelSeq}` })
  const config = createConfig({
    towerModelId: model.id,
    configurationCode: code,
    configurationName: name
  })
  return { model, configId: config.config.id, config }
}

async function importText(folderId: string, name: string, content: string) {
  return importLibraryFile({ folderId, sourcePath: writeSource(name, content) }, rootDir)
}

function configureParser(): void {
  configureLibraryParser({
    getRootDir: () => rootDir,
    onUpdate: () => undefined,
    onLog: () => undefined
  })
}

beforeEach(() => {
  resetLibraryParserStateForTest()
  sourceSeq = 0
  modelSeq = 0
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-library-bindings-'))
  dbPath = path.join(dir, 'test.db')
  rootDir = path.join(dir, 'library-storage')
  sourceDir = path.join(dir, 'external-source')
  mkdirSync(rootDir, { recursive: true })
  mkdirSync(sourceDir, { recursive: true })
  openDb()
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

describe('配置关联资料库文件夹（tower_configurations.id → project_library_bindings.project_id）', () => {
  it('关联、重复拒绝、多文件夹、跨配置隔离、移除不删资料，批量事务失败回滚', async () => {
    const { configId: configA } = newConfiguration('STD')
    const { configId: configB } = newConfiguration('PRO')
    const folderRoot = createFolder({ name: '项目资料' })
    const folderChild = createFolder({ name: '子目录', parentId: folderRoot.id })
    const folderGrand = createFolder({ name: '深层目录', parentId: folderChild.id })
    const folderOther = createFolder({ name: '其他目录' })
    const folderDeleted = createFolder({ name: '待删除目录' })

    const rootFile = await importText(folderRoot.id, '根文件.txt', '根内容')
    await importText(folderChild.id, '子文件.txt', '子内容')
    await importText(folderGrand.id, '深层文件.txt', '深层内容')
    await importText(folderOther.id, '其他文件.txt', '其他内容')

    expect(listBindingsByConfigurationId(configA)).toEqual([])
    expect(listBoundFolders(configA)).toEqual([])

    // 正常关联一个文件夹：project_id 存的是 tower_configurations.id
    const added = addFolderBinding(configA, folderRoot.id)
    expect(added.projectId).toBe(configA)
    expect(added.folderId).toBe(folderRoot.id)
    expect(added.includeSubfolders).toBe(true)
    const rawRow = holder.db
      .prepare('SELECT project_id, folder_id FROM project_library_bindings WHERE id = ?')
      .get(added.id) as { project_id: string; folder_id: string }
    expect(rawRow).toEqual({ project_id: configA, folder_id: folderRoot.id })

    // 重复关联同一文件夹被拒绝
    expect(() => addFolderBinding(configA, folderRoot.id)).toThrow(/已经关联/)
    expect(listBindingsByConfigurationId(configA)).toHaveLength(1)

    // 不存在的配置 ID / 文件夹 ID / 已删除文件夹
    expect(() => addFolderBinding('not-a-config-id', folderRoot.id)).toThrow(/配置不存在/)
    expect(() => listBoundFolders('not-a-config-id')).toThrow(/配置不存在/)
    expect(() => listFilesByConfigurationId('not-a-config-id')).toThrow(/配置不存在/)
    expect(() => addFolderBinding(configA, 'not-a-folder-id')).toThrow(/不存在或已删除/)
    deleteFolder(folderDeleted.id)
    expect(() => addFolderBinding(configA, folderDeleted.id)).toThrow(/不存在或已删除/)

    // 一个配置关联多个文件夹；查看路径与数量（含子目录递归）
    addFolderBinding(configA, folderOther.id)
    const boundA = listBoundFolders(configA)
    expect(boundA).toHaveLength(2)
    const rootBound = boundA.find((item) => item.folderId === folderRoot.id)
    const otherBound = boundA.find((item) => item.folderId === folderOther.id)
    expect(rootBound).toMatchObject({
      configurationId: configA,
      folderName: '项目资料',
      folderPath: '项目资料',
      folderDeleted: false,
      activeFileCount: 3,
      includeSubfolders: true
    })
    expect(otherBound).toMatchObject({ folderName: '其他目录', folderPath: '其他目录', activeFileCount: 1 })

    // 不同配置之间关联相互隔离；同一文件夹可以分别关联到不同配置
    addFolderBinding(configB, folderRoot.id)
    expect(listBindingsByConfigurationId(configB).map((item) => item.folderId)).toEqual([folderRoot.id])
    expect(listBindingsByConfigurationId(configA).map((item) => item.folderId).sort()).toEqual(
      [folderRoot.id, folderOther.id].sort()
    )
    // 同一配置允许同时关联父目录与子目录（后续查询会按文件去重）
    addFolderBinding(configA, folderChild.id)
    expect(listBoundFolders(configA)).toHaveLength(3)
    removeFolderBinding(configA, folderChild.id)

    // 移除关联只删关联记录，不删文件夹和资料
    removeFolderBinding(configA, folderOther.id)
    expect(listBindingsByConfigurationId(configA).map((item) => item.folderId)).toEqual([folderRoot.id])
    expect(getFolder(folderOther.id).name).toBe('其他目录')
    expect(listLibraryFiles(folderOther.id)).toHaveLength(1)
    expect(listBindingsByConfigurationId(configB).map((item) => item.folderId)).toEqual([folderRoot.id])

    // 批量保存：替换为 [深层目录, 其他目录]
    const replaced = replaceFolderBindings(configA, [folderGrand.id, folderOther.id])
    expect(replaced.map((item) => item.folderId).sort()).toEqual([folderGrand.id, folderOther.id].sort())
    expect(listBoundFolders(configA).map((item) => item.folderId).sort()).toEqual(
      [folderGrand.id, folderOther.id].sort()
    )
    // 文件夹/文件未受影响
    expect(getFolder(folderRoot.id).name).toBe('项目资料')
    expect(listLibraryFiles(folderRoot.id).map((file) => file.id)).toEqual([rootFile.file.id])

    // 批量保存失败：重复项、不存在文件夹、已删除文件夹，均回滚且保留原关联
    const before = listBindingsByConfigurationId(configA).map((item) => item.folderId).sort()
    expect(() => replaceFolderBindings(configA, [folderOther.id, folderOther.id])).toThrow(/重复/)
    expect(before).toEqual([folderGrand.id, folderOther.id].sort())
    expect(() => replaceFolderBindings(configA, [folderOther.id, 'missing-folder'])).toThrow(/不存在或已删除/)
    expect(listBindingsByConfigurationId(configA).map((item) => item.folderId).sort()).toEqual(before)
    expect(() => replaceFolderBindings(configA, [folderOther.id, folderDeleted.id])).toThrow(/不存在或已删除/)
    expect(listBindingsByConfigurationId(configA).map((item) => item.folderId).sort()).toEqual(before)

    // 清空关联
    expect(replaceFolderBindings(configA, [])).toEqual([])
    expect(listBoundFolders(configA)).toEqual([])
    // 其他配置仍保持隔离
    expect(listBindingsByConfigurationId(configB).map((item) => item.folderId)).toEqual([folderRoot.id])
  })
it('设置是否包含子目录：仅读取直属/递归切换，批量保存保留各文件夹选项，异常不改原关联', async () => {
    const { configId } = newConfiguration('SUB')
    const folderRoot = createFolder({ name: '项目资料' })
    const folderChild = createFolder({ name: '子目录', parentId: folderRoot.id })
    const folderOther = createFolder({ name: '其他目录' })
    const folderNew = createFolder({ name: '新增目录' })
    await importText(folderRoot.id, '根文件.txt', '根内容')
    await importText(folderChild.id, '子文件.txt', '子内容')
    await importText(folderOther.id, '其他文件.txt', '其他内容')

    // 默认包含子目录
    addFolderBinding(configId, folderRoot.id)
    expect(listBoundFolders(configId).find((item) => item.folderId === folderRoot.id)).toMatchObject({
      includeSubfolders: true,
      activeFileCount: 2
    })
    expect(listFilesByConfigurationId(configId).map((item) => item.name).sort()).toEqual(['子文件.txt', '根文件.txt'].sort())

    // 切换为仅当前文件夹：统计与资料范围都只包含直属文件
    const updated = updateConfigurationLibraryBinding({
      configurationId: configId,
      folderId: folderRoot.id,
      includeSubfolders: false
    })
    expect(updated.find((item) => item.folderId === folderRoot.id)).toMatchObject({
      includeSubfolders: false,
      activeFileCount: 1
    })
    expect(listFilesByConfigurationId(configId).map((item) => item.name)).toEqual(['根文件.txt'])

    // 再切回包含子目录
    updateFolderBindingOptions(configId, folderRoot.id, { includeSubfolders: true })
    expect(listFilesByConfigurationId(configId)).toHaveLength(2)

    // 另一个文件夹以不含子目录方式关联，各文件夹设置互不影响
    addFolderBinding(configId, folderOther.id, { includeSubfolders: false })
    expect(
      listBoundFolders(configId).find((item) => item.folderId === folderRoot.id)?.includeSubfolders
    ).toBe(true)
    expect(
      listBoundFolders(configId).find((item) => item.folderId === folderOther.id)?.includeSubfolders
    ).toBe(false)

    // 将父文件夹设为仅当前文件夹，另一个文件夹仍保持原设置
    updateConfigurationLibraryBinding({ configurationId: configId, folderId: folderRoot.id, includeSubfolders: false })
    expect(listFilesByConfigurationId(configId).map((item) => item.name).sort()).toEqual(
      ['其他文件.txt', '根文件.txt'].sort()
    )

    // 批量保存未显式改变选项时保留已有关联文件夹的子目录设置；新关联文件夹默认包含子目录
    replaceFolderBindings(configId, [folderRoot.id, folderOther.id, folderNew.id])
    const afterBatch = listBoundFolders(configId)
    expect(afterBatch.find((item) => item.folderId === folderRoot.id)?.includeSubfolders).toBe(false)
    expect(afterBatch.find((item) => item.folderId === folderOther.id)?.includeSubfolders).toBe(false)
    expect(afterBatch.find((item) => item.folderId === folderNew.id)?.includeSubfolders).toBe(true)

    // 按文件夹覆盖选项：只改指定文件夹，其余保持
    replaceFolderBindings(configId, [folderRoot.id, folderOther.id, folderNew.id], {
      includeSubfoldersByFolder: { [folderRoot.id]: true, [folderOther.id]: false }
    })
    const afterOverride = listBoundFolders(configId)
    expect(afterOverride.find((item) => item.folderId === folderRoot.id)?.includeSubfolders).toBe(true)
    expect(afterOverride.find((item) => item.folderId === folderOther.id)?.includeSubfolders).toBe(false)
    expect(afterOverride.find((item) => item.folderId === folderNew.id)?.includeSubfolders).toBe(true)

    // 批量保存失败回滚：原关联和原有子目录设置都不变
    expect(() =>
      replaceFolderBindings(configId, [folderRoot.id, folderOther.id, 'missing-folder'], {
        includeSubfoldersByFolder: { [folderRoot.id]: false }
      })
    ).toThrow(/不存在或已删除/)
    const afterFailure = listBoundFolders(configId)
    expect(afterFailure.find((item) => item.folderId === folderRoot.id)).toMatchObject({ includeSubfolders: true })
    expect(afterFailure.find((item) => item.folderId === folderOther.id)).toMatchObject({ includeSubfolders: false })

    // 异常场景：未关联的文件夹、已删除文件夹、不存在的配置
    expect(() => updateFolderBindingOptions('missing-config', folderRoot.id, { includeSubfolders: true })).toThrow(/配置不存在/)
    expect(() => updateFolderBindingOptions(configId, 'missing-folder', { includeSubfolders: true })).toThrow(/不存在或已删除/)
    const unbound = createFolder({ name: '未关联目录' })
    expect(() => updateFolderBindingOptions(configId, unbound.id, { includeSubfolders: false })).toThrow(/尚未关联/)
    deleteFolder(folderNew.id)
    expect(() => updateFolderBindingOptions(configId, folderNew.id, { includeSubfolders: false })).toThrow(/不存在或已删除/)
  })
})

describe('配置关联资料库：递归查询范围与动态目录关系', () => {
  it('直属/子目录/多层目录、新建目录与新文件自动纳入、文件夹移动、软删除排除、结果去重与当前版本', async () => {
    const { configId } = newConfiguration('REC')
    const folderRoot = createFolder({ name: '项目资料' })
    const folderChild = createFolder({ name: '子目录', parentId: folderRoot.id })
    const folderGrand = createFolder({ name: '深层目录', parentId: folderChild.id })
    const folderUnbound = createFolder({ name: '其他目录' })

    const rootFile = await importText(folderRoot.id, '根文件.txt', '根内容')
    const childFile = await importText(folderChild.id, '子文件.txt', '子内容')
    const grandFile = await importText(folderGrand.id, '深层文件.txt', '深层内容')
    await importText(folderUnbound.id, '其他文件.txt', '其他内容')

    addFolderBinding(configId, folderRoot.id)
    const initial = listFilesByConfigurationId(configId)
    expect(initial.map((item) => item.name).sort()).toEqual(['深层文件.txt', '子文件.txt', '根文件.txt'].sort())
    const grandRecord = initial.find((item) => item.fileId === grandFile.file.id)
    expect(grandRecord).toMatchObject({
      folderId: folderGrand.id,
      folderName: '深层目录',
      folderPath: '项目资料 / 子目录 / 深层目录',
      versionNumber: 1,
      checksum: grandFile.file.checksum
    })
    expect(initial.some((item) => item.name === '其他文件.txt')).toBe(false)

    // 新建子目录并导入文件：无需重新关联，自动纳入
    const folderNew = createFolder({ name: '新增目录', parentId: folderChild.id })
    const newFile = await importText(folderNew.id, '新文件.txt', '新内容')
    expect(listFilesByConfigurationId(configId).map((item) => item.fileId)).toContain(newFile.file.id)
    expect(listFilesByConfigurationId(configId)).toHaveLength(4)

    // 直接向已关联目录导入新文件：自动纳入
    const rootFile2 = await importText(folderRoot.id, '根目录新增.txt', '根新增')
    expect(listFilesByConfigurationId(configId)).toHaveLength(5)

    // 同一配置同时关联父目录和子目录：结果按文件去重
    addFolderBinding(configId, folderChild.id)
    const deduped = listFilesByConfigurationId(configId)
    expect(deduped).toHaveLength(5)
    expect(new Set(deduped.map((item) => item.fileId)).size).toBe(5)
    removeFolderBinding(configId, folderChild.id)

    // 子目录移动到未关联目录：范围自动按当前目录关系收缩；移动回来后恢复
    moveFolder(folderChild.id, folderUnbound.id)
    expect(listFilesByConfigurationId(configId).map((item) => item.name).sort()).toEqual(
      ['根文件.txt', '根目录新增.txt'].sort()
    )
    moveFolder(folderChild.id, folderRoot.id)
    expect(listFilesByConfigurationId(configId)).toHaveLength(5)
    expect(
      listFilesByConfigurationId(configId).find((item) => item.fileId === childFile.file.id)?.folderPath
    ).toBe('项目资料 / 子目录')

    // 关联文件夹本身被移动：路径更新、关联仍有效，但仍只读取该目录子树
    moveFolder(folderRoot.id, folderUnbound.id)
    const movedRoot = listFilesByConfigurationId(configId)
    expect(movedRoot).toHaveLength(5)
    expect(movedRoot.find((item) => item.fileId === rootFile.file.id)?.folderPath).toBe('其他目录 / 项目资料')
    expect(movedRoot.some((item) => item.name === '其他文件.txt')).toBe(false)
    expect(listBoundFolders(configId)[0].folderPath).toBe('其他目录 / 项目资料')

    // 当前版本：给根文件上传 V2 后，查询返回 V2 的版本号和 SHA-256
    const v2Source = writeSource('根文件.txt', '第二版根内容')
    const updatedRoot = await addLibraryFileVersionFromSource(rootFile.file.id, v2Source, rootDir)
    const afterVersion = listFilesByConfigurationId(configId).find((item) => item.fileId === rootFile.file.id)
    expect(afterVersion).toMatchObject({
      versionNumber: 2,
      checksum: updatedRoot.checksum,
      fileSize: Buffer.byteLength('第二版根内容')
    })
    expect(afterVersion?.checksum).not.toBe(rootFile.file.checksum)

    // 软删除文件后排除
    deleteLibraryFile(newFile.file.id)
    expect(listFilesByConfigurationId(configId).some((item) => item.fileId === newFile.file.id)).toBe(false)
    expect(listFilesByConfigurationId(configId)).toHaveLength(4)

    // 软删除子目录（deleteFolder 会同时软删除目录内文件）后排除
    deleteFolder(folderGrand.id, { confirmNonEmpty: true })
    expect(listFilesByConfigurationId(configId).some((item) => item.fileId === grandFile.file.id)).toBe(false)
    expect(listFilesByConfigurationId(configId)).toHaveLength(3)

    // 关联文件夹被软删除（即使目录内部文件仍为有效记录），目录绑定标记失效且不再返回其中资料
    const now = new Date().toISOString()
    holder.db.prepare('UPDATE library_folders SET deleted_at = ? WHERE id = ?').run(now, folderRoot.id)
    expect(listFilesByConfigurationId(configId)).toEqual([])
    const boundAfterDelete = listBoundFolders(configId)
    expect(boundAfterDelete[0]).toMatchObject({ folderId: folderRoot.id, folderDeleted: true, activeFileCount: 0 })
    expect(() => listLibraryFiles(folderRoot.id)).toThrow(/不存在或已删除/)
    expect(() => addFolderBinding(configId, folderRoot.id)).toThrow(/不存在或已删除/)
    expect(listFilesByConfigurationId(configId).some((item) => item.fileId === rootFile2.file.id)).toBe(false)
  })
})

describe('统一配置资料读取服务：安全输出、解析状态与受管文件缺失处理', () => {
  it('返回当前有效版本与解析状态；不暴露 storage_key/绝对路径；安全读取文本；跨配置和失效文件拒绝', async () => {
    const { configId: configA } = newConfiguration('SVC-A')
    const { configId: configB } = newConfiguration('SVC-B')
    const folderRoot = createFolder({ name: '服务资料' })
    const folderChild = createFolder({ name: '子目录', parentId: folderRoot.id })
    const folderOther = createFolder({ name: '未关联目录' })

    // 先导入（解析服务尚未配置，保持 pending），随后统一配置解析服务并跑队列
    const okFile = await importText(folderRoot.id, '已完成.txt', '已完成正文 A')
    const okChild = await importText(folderChild.id, '子目录完成.txt', '子目录正文 B')
    const badSource = writeSource('损坏文档.docx', 'not a docx')
    const failedFile = await importLibraryFile({ folderId: folderRoot.id, sourcePath: badSource }, rootDir)
    const legacyFile = await importLibraryFile(
      { folderId: folderRoot.id, sourcePath: writeSource('旧版.doc', 'legacy binary') },
      rootDir
    )
    const otherFile = await importText(folderOther.id, '未关联.txt', '未关联内容')

    configureParser()
    await processLibraryParseQueue()

    addFolderBinding(configA, folderRoot.id)
    const context = await getConfigurationLibraryContext(configA, rootDir)
    expect(context.configurationId).toBe(configA)
    expect(context.bindings).toHaveLength(1)
    expect(context.skippedFiles).toEqual([])
    expect(context.files).toHaveLength(4)

    const okRecord = context.files.find((item) => item.fileId === okFile.file.id)
    expect(okRecord).toMatchObject({
      name: '已完成.txt',
      extension: 'txt',
      versionNumber: 1,
      checksum: okFile.file.checksum,
      folderId: folderRoot.id,
      folderName: '服务资料',
      folderPath: '服务资料',
      parseStatus: 'completed',
      parseError: null,
      contentAvailable: true
    })
    expect(context.files.find((item) => item.fileId === okChild.file.id)).toMatchObject({
      folderPath: '服务资料 / 子目录',
      parseStatus: 'completed',
      contentAvailable: true
    })
    const failedRecord = context.files.find((item) => item.fileId === failedFile.file.id)
    expect(failedRecord).toMatchObject({ parseStatus: 'failed', contentAvailable: false })
    expect(failedRecord?.parseError).toContain('损坏')
    const legacyRecord = context.files.find((item) => item.fileId === legacyFile.file.id)
    expect(legacyRecord).toMatchObject({ parseStatus: 'unsupported', contentAvailable: false })
    expect(legacyRecord?.parseError).toContain('旧版 Office')
    // 未关联目录里的文件不在结果中
    expect(context.files.some((item) => item.fileId === otherFile.file.id)).toBe(false)

    // 安全输出：不包含受管存储绝对路径、storage_key、derived_key 或 storageKey 字段
    const serialized = JSON.stringify(context.files)
    expect(serialized).not.toContain(rootDir)
    expect(serialized).not.toContain('storageKey')
    expect(serialized).not.toContain('storage_key')
    expect(serialized).not.toContain('derivedKey')
    expect(serialized).not.toContain('files/')
    expect(Object.keys(okRecord ?? {})).not.toContain('storageKey')

    // getLibraryFilesByConfigurationId 与 context.files 一致
    const direct = await getLibraryFilesByConfigurationId(configA, rootDir)
    expect(direct.map((item) => item.fileId).sort()).toEqual(context.files.map((item) => item.fileId).sort())

    // 安全读取解析文本
    const okText = await readConfigurationLibraryFileText(configA, okFile.file.id, rootDir)
    expect(okText).toMatchObject({
      configurationId: configA,
      fileId: okFile.file.id,
      name: '已完成.txt',
      versionNumber: 1,
      checksum: okFile.file.checksum,
      status: 'completed',
      text: '已完成正文 A',
      message: null
    })
    const childText = await readConfigurationLibraryFileText(configA, okChild.file.id, rootDir)
    expect(childText.text).toBe('子目录正文 B')
    const failedText = await readConfigurationLibraryFileText(configA, failedFile.file.id, rootDir)
    expect(failedText).toMatchObject({ status: 'failed', text: null })
    expect(failedText.message).toContain('损坏')
    const legacyText = await readConfigurationLibraryFileText(configA, legacyFile.file.id, rootDir)
    expect(legacyText).toMatchObject({ status: 'unsupported', text: null })
    expect(legacyText.message).toContain('旧版 Office')

    // 不属于当前配置关联范围 / 跨配置读取 / 不存在的 ID 均拒绝
    await expect(readConfigurationLibraryFileText(configA, otherFile.file.id, rootDir)).rejects.toThrow(
      /不在当前配置关联的有效资料范围内/
    )
    await expect(readConfigurationLibraryFileText(configB, okFile.file.id, rootDir)).rejects.toThrow(
      /不在当前配置关联的有效资料范围内/
    )
    await expect(readConfigurationLibraryFileText('missing-config', okFile.file.id, rootDir)).rejects.toThrow(
      /配置不存在/
    )
    await expect(readConfigurationLibraryFileText(configA, '../bad-file', rootDir)).rejects.toThrow(
      /不在当前配置关联的有效资料范围内/
    )

    // 软删除文件后不再出现在有效资料中，也不能读取
    deleteLibraryFile(okChild.file.id)
    const afterDelete = await getConfigurationLibraryContext(configA, rootDir)
    expect(afterDelete.files.some((item) => item.fileId === okChild.file.id)).toBe(false)
    await expect(readConfigurationLibraryFileText(configA, okChild.file.id, rootDir)).rejects.toThrow(
      /不在当前配置关联的有效资料范围内/
    )

    // 历史版本解析状态不能冒充当前版本已解析
    const foreignVersion = holder.db
      .prepare('SELECT id FROM library_file_versions WHERE file_id = ? LIMIT 1')
      .get(legacyFile.file.id) as { id: string }
    holder.db
      .prepare('UPDATE library_file_contents SET file_version_id = ? WHERE file_id = ?')
      .run(foreignVersion.id, okFile.file.id)
    const staleContext = await getConfigurationLibraryContext(configA, rootDir)
    const staleRecord = staleContext.files.find((item) => item.fileId === okFile.file.id)
    expect(staleRecord).toMatchObject({ parseStatus: 'pending', parseError: null, contentAvailable: false })
    const staleText = await readConfigurationLibraryFileText(configA, okFile.file.id, rootDir)
    expect(staleText).toMatchObject({ status: 'pending', text: null })
    expect(staleText.message).toContain('等待解析')

    // 受管文件缺失：从有效资料中排除并进入 skippedFiles，读取给出明确错误
    const okPath = resolveStoragePath(okFile.file.storageKey, rootDir)
    rmSync(okPath)
    const missingContext = await getConfigurationLibraryContext(configA, rootDir)
    expect(missingContext.files.some((item) => item.fileId === okFile.file.id)).toBe(false)
    expect(missingContext.skippedFiles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ fileId: okFile.file.id, name: '已完成.txt', reason: 'storage_missing' })
      ])
    )
    await expect(readConfigurationLibraryFileText(configA, okFile.file.id, rootDir)).rejects.toThrow(
      /无法读取资料|缺失|不存在/
    )

    // 受管文件大小与当前版本记录不一致：同样排除并标记
    const legacyPath = resolveStoragePath(legacyFile.file.storageKey, rootDir)
    writeFileSync(legacyPath, 'tampered-size-content-longer-than-record')
    const mismatchContext = await getConfigurationLibraryContext(configA, rootDir)
    expect(mismatchContext.files.some((item) => item.fileId === legacyFile.file.id)).toBe(false)
    expect(mismatchContext.skippedFiles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ fileId: legacyFile.file.id, reason: 'storage_size_mismatch' })
      ])
    )
  })
})