import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown as ShimDb }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import { scanLibraryImportFolder } from './libraryFolderImport'
import { configureLibraryParser, processLibraryParseQueue, resetLibraryParserStateForTest } from './libraryParser'
import { importLibraryFile } from './libraryService'
import { createFolder } from './libraryRepo'
import { searchLibrary } from './librarySearch'
import { setAuditDirOverrideForTest } from '@main/utils/auditLog'

let dir: string
let rootDir: string
let sourceDir: string

function writeFile(base: string, relativePath: string, content: string | Buffer): string {
  const target = path.join(base, ...relativePath.split('/'))
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, content)
  return target
}

beforeEach(() => {
  resetLibraryParserStateForTest()
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-library-folder-import-'))
  rootDir = path.join(dir, 'library-storage')
  sourceDir = path.join(dir, '外部资料', '冷却塔')
  mkdirSync(rootDir, { recursive: true })
  mkdirSync(sourceDir, { recursive: true })
  const db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
  setAuditDirOverrideForTest(path.join(dir, 'audit-records'))
})

afterEach(async () => {
  try {
    await processLibraryParseQueue().catch(() => undefined)
  } catch {
    /* ignore */
  }
  resetLibraryParserStateForTest()
  setAuditDirOverrideForTest(null)
  try {
    holder.db?.close()
  } catch {
    /* ignore */
  }
  rmSync(dir, { recursive: true, force: true })
})

describe('整个文件夹递归导入扫描（主进程）', () => {
  it('递归扫描保留多级目录层级：子文件夹由浅到深、文件带相对路径与目标目录；只扫描不复制', async () => {
    writeFile(sourceDir, '方形塔/图纸/塔体.dwg', 'DWG-CONTENT')
    writeFile(sourceDir, '方形塔/参数/产品参数.xlsx', 'XLSX-CONTENT')
    writeFile(sourceDir, '圆形塔/说明书.pdf', 'PDF-CONTENT')
    mkdirSync(path.join(sourceDir, '空目录'), { recursive: true })
    writeFile(sourceDir, '根目录说明.txt', 'root readme')

    const plan = await scanLibraryImportFolder(sourceDir, rootDir)
    expect(plan.rootPath).toBe(path.resolve(sourceDir))
    expect(plan.rootName).toBe('冷却塔')
    expect(plan.totalFolders).toBe(5)
    expect(plan.totalFiles).toBe(4)
    expect(plan.skipped).toEqual([])
    expect(plan.folders).toEqual(['方形塔', '圆形塔', '空目录', '方形塔/参数', '方形塔/图纸'].sort((left, right) => {
      const depthDiff = left.split('/').length - right.split('/').length
      return depthDiff !== 0 ? depthDiff : left.localeCompare(right, 'zh-CN')
    }))
    // 每一层的相对路径都使用正斜杠，父目录字段能对应到已建/将建的文件夹
    const byPath = new Map(plan.files.map((file) => [file.relativePath, file]))
    expect(byPath.get('方形塔/图纸/塔体.dwg')).toMatchObject({
      parentRelativePath: '方形塔/图纸',
      name: '塔体.dwg',
      size: Buffer.byteLength('DWG-CONTENT')
    })
    expect(byPath.get('根目录说明.txt')?.parentRelativePath).toBe('')
    expect([...plan.files].every((file) => !file.relativePath.includes('\\'))).toBe(true)
    // 扫描不移动/不删除原始文件，也不在受管目录预复制
    expect(readFileSync(path.join(sourceDir, '方形塔', '图纸', '塔体.dwg'), 'utf8')).toBe('DWG-CONTENT')
    expect(existsSync(path.join(sourceDir, '空目录'))).toBe(true)
    expect(existsSync(path.join(rootDir, 'files'))).toBe(false)
  })

  it('安全限制：拒绝符号链接/联接点、资料库受管目录内部内容，并限制深度/文件数/文件夹数', async () => {
    const outside = path.join(dir, '外部秘密目录')
    mkdirSync(outside, { recursive: true })
    writeFile(outside, 'secret.txt', 'should-not-be-imported')
    writeFile(sourceDir, '正常文件.txt', 'normal')
    writeFile(sourceDir, '深层/a/b/c/deep.txt', 'deep')
    writeFile(sourceDir, '分支二/notes.md', 'notes')
    writeFile(sourceDir, '分支三/notes2.md', 'notes2')

    // Windows 下目录联接点无需管理员权限；创建失败时跳过该断言，不掩盖其他安全限制
    let linkCreated = false
    try {
      symlinkSync(outside, path.join(sourceDir, '链接目录'), 'junction')
      linkCreated = true
    } catch {
      linkCreated = false
    }
    // 受管存储放在源目录内部时，内部条目必须被跳过
    const innerRoot = path.join(sourceDir, '内部受管库')
    mkdirSync(innerRoot, { recursive: true })
    writeFile(innerRoot, 'managed.txt', 'managed')
    const planInner = await scanLibraryImportFolder(sourceDir, innerRoot)
    expect(planInner.files.some((file) => file.relativePath.includes('内部受管库'))).toBe(false)
    expect(planInner.skipped.some((item) => item.relativePath === '内部受管库')).toBe(true)
    if (linkCreated) {
      expect(planInner.files.some((file) => file.relativePath.includes('链接目录'))).toBe(false)
      expect(planInner.skipped.some((item) => item.relativePath === '链接目录' && item.reason.includes('符号链接'))).toBe(true)
      expect(planInner.files.some((file) => file.relativePath.includes('secret'))).toBe(false)
    }

    const depthLimited = await scanLibraryImportFolder(sourceDir, rootDir, { maxDepth: 2 })
    expect(depthLimited.skipped.some((item) => item.reason.includes('层级超过'))).toBe(true)
    const filesLimited = await scanLibraryImportFolder(sourceDir, rootDir, { maxFiles: 1 })
    expect(filesLimited.files.length).toBe(1)
    expect(filesLimited.skipped.some((item) => item.reason.includes('文件数量超过上限'))).toBe(true)
    const foldersLimited = await scanLibraryImportFolder(sourceDir, rootDir, { maxFolders: 1 })
    expect(foldersLimited.folders.length).toBe(1)
    expect(foldersLimited.skipped.some((item) => item.reason.includes('子文件夹数量超过上限'))).toBe(true)
  })

  it('非法来源拒绝：文件不是文件夹、资料库受管目录本身、空路径', async () => {
    const notFolder = writeFile(sourceDir, 'single.txt', 'x')
    await expect(scanLibraryImportFolder(notFolder, rootDir)).rejects.toThrow(/只能选择文件夹/)
    const insideLibrary = path.join(rootDir, 'nested')
    mkdirSync(insideLibrary, { recursive: true })
    await expect(scanLibraryImportFolder(insideLibrary, rootDir)).rejects.toThrow(/受管存储目录/)
    await expect(scanLibraryImportFolder('', rootDir)).rejects.toThrow(/请选择要导入的文件夹/)
    await expect(scanLibraryImportFolder(path.join(dir, '不存在目录'), rootDir)).rejects.toThrow(/不存在或无法访问/)
  })

  it('整夹导入闭环：按扫描计划创建目录并逐项走现有受管导入，保留层级、正文可检索、原文件不受影响', async () => {
    configureLibraryParser({
      getRootDir: () => rootDir,
      onUpdate: () => undefined,
      onLog: () => undefined
    })
    writeFile(sourceDir, '方形塔/图纸/塔体说明.txt', '方形塔图纸说明：填料厚度 200mm，塔体高度 4.8m')
    writeFile(sourceDir, '方形塔/参数/产品参数.md', '# 参数\n填料厚度 250mm 适用于高湿工况')
    writeFile(sourceDir, '圆形塔/说明书.txt', '圆形塔说明书：运行重量与基础载荷要求')

    const plan = await scanLibraryImportFolder(sourceDir, rootDir)
    expect(plan.totalFiles).toBe(3)
    const folderIds = new Map<string, string>()
    const baseRoot = createFolder({ name: plan.rootName })
    folderIds.set('', baseRoot.id)
    for (const rel of plan.folders) {
      const slash = rel.lastIndexOf('/')
      const parentRel = slash >= 0 ? rel.slice(0, slash) : ''
      const name = slash >= 0 ? rel.slice(slash + 1) : rel
      const parentId = folderIds.get(parentRel)
      expect(parentId).toBeTruthy()
      const folder = createFolder({ name, parentId })
      folderIds.set(rel, folder.id)
    }
    for (const file of plan.files) {
      const folderId = folderIds.get(file.parentRelativePath)
      expect(folderId).toBeTruthy()
      const sourcePath = path.join(plan.rootPath, ...file.relativePath.split('/'))
      const result = await importLibraryFile({ folderId: folderId as string, sourcePath }, rootDir)
      expect(result.renamed).toBe(false)
    }
    await processLibraryParseQueue()

    const result = searchLibrary({ scope: 'all', keyword: '填料厚度' })
    expect(result.total).toBe(2)
    expect(result.items.map((item) => item.folderPath).sort()).toEqual(
      ['冷却塔 / 方形塔 / 图纸', '冷却塔 / 方形塔 / 参数'].sort()
    )
    const all = searchLibrary({ scope: 'all' })
    expect(all.total).toBe(3)
    expect(all.items.find((item) => item.file.name === '说明书.txt')?.folderPath).toBe('冷却塔 / 圆形塔')

    // 扫描与导入不改动原始文件
    expect(readFileSync(path.join(sourceDir, '方形塔', '图纸', '塔体说明.txt'), 'utf8')).toContain('填料厚度 200mm')
    expect(readFileSync(path.join(sourceDir, '圆形塔', '说明书.txt'), 'utf8')).toContain('基础载荷')
  })
})