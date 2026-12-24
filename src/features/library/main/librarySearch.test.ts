import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import ExcelJS from 'exceljs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'
import { buildDocx, buildPptx, buildSimplePdf } from './libraryFixtures'

const holder = vi.hoisted(() => ({ db: null as unknown as ShimDb }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import {
  addLibraryFileVersionFromSource,
  createFolderService,
  deleteLibraryFileService,
  deleteFolderService,
  importLibraryFile,
  moveFolderService,
  moveLibraryFileService,
  renameFolderService,
  renameLibraryFileService,
  restoreLibraryFileService
} from '@features/library/main/libraryService'
import {
  configureLibraryParser,
  processLibraryParseQueue,
  resetLibraryParserStateForTest
} from '@features/library/main/libraryParser'
import {
  createFolder,
  deleteLibraryFile,
  moveFolder,
  restoreLibraryFile
} from '@features/library/main/libraryRepo'
import {
  ensureLibrarySearchIndex,
  rebuildLibrarySearchIndex,
  refreshLibrarySearchNames,
  searchLibrary,
  syncLibrarySearchFile
} from '@features/library/main/librarySearch'
import { resolveStoragePath } from '@features/library/main/libraryPaths'
import { setAuditDirOverrideForTest } from '@main/utils/auditLog'
import type { LibrarySearchResult } from '@features/library/types'

let dir: string
let rootDir: string
let sourceDir: string
let auditDir: string

async function buildXlsxWithCell(keyword: string): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('技术参数')
  sheet.addRow(['项目', '参数'])
  sheet.addRow(['备注', keyword])
  const data = await workbook.xlsx.writeBuffer()
  return Buffer.from(data as ArrayBuffer)
}

function writeSource(relativeName: string, content: string | Buffer): string {
  const target = path.join(sourceDir, relativeName)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, content)
  return target
}

function configureParser(): void {
  configureLibraryParser({
    getRootDir: () => rootDir,
    onUpdate: () => undefined,
    onLog: () => undefined
  })
}

function ids(result: LibrarySearchResult): string[] {
  return result.items.map((item) => item.file.id)
}

beforeEach(() => {
  resetLibraryParserStateForTest()
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-library-search-'))
  rootDir = path.join(dir, 'library-storage')
  sourceDir = path.join(dir, 'external-source')
  auditDir = path.join(dir, 'audit-records')
  mkdirSync(rootDir, { recursive: true })
  mkdirSync(sourceDir, { recursive: true })
  const db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
  setAuditDirOverrideForTest(auditDir)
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

describe('资料库全文检索（FTS5 trigram）', () => {
  it('多格式正文检索：TXT/MD/PDF/DOCX/XLSX/XLSM/PPTX 命中正文并返回来源、摘要与路径；范围/类型/排序/分页生效', async () => {
    configureParser()
    const root = createFolder({ name: '技术资料' })
    const square = createFolder({ name: '方形冷却塔', parentId: root.id })
    const drawings = createFolder({ name: '图纸', parentId: square.id })
    const other = createFolder({ name: '其他项目' })
    const keyword = '填料厚度'
    const imported = []
    imported.push(
      await importLibraryFile(
        { folderId: square.id, sourcePath: writeSource('规格说明_甲.txt', `选型说明：${keyword}采用 200mm PVC 片，设计工况 32℃`) },
        rootDir
      )
    )
    imported.push(
      await importLibraryFile(
        { folderId: drawings.id, sourcePath: writeSource('安装手册.md', `# 安装\n${keyword}检查与更换周期 24 个月`) },
        rootDir
      )
    )
    imported.push(
      await importLibraryFile(
        { folderId: square.id, sourcePath: writeSource('产品参数.xlsx', await buildXlsxWithCell(`${keyword} 300mm`)) },
        rootDir
      )
    )
    imported.push(
      await importLibraryFile(
        { folderId: other.id, sourcePath: writeSource('报价参数.xlsm', await buildXlsxWithCell(`${keyword} 100mm`)) },
        rootDir
      )
    )
    imported.push(
      await importLibraryFile(
        { folderId: square.id, sourcePath: writeSource('设计说明.docx', await buildDocx(`第三章 ${keyword} 与配水系统`)) },
        rootDir
      )
    )
    imported.push(
      await importLibraryFile(
        { folderId: other.id, sourcePath: writeSource('技术汇报.pptx', await buildPptx(`第二页 ${keyword} 选型结论`)) },
        rootDir
      )
    )
    const pdfKeyword = 'FILLTHICKNESS2026'
    imported.push(
      await importLibraryFile(
        { folderId: drawings.id, sourcePath: writeSource('产品样册.pdf', buildSimplePdf(`KELDE ${pdfKeyword} CATALOG`)) },
        rootDir
      )
    )
    const cad = await importLibraryFile(
      { folderId: drawings.id, sourcePath: writeSource('塔体总装图.dwg', Buffer.from('DWG-BINARY-CONTENT-9421')) },
      rootDir
    )
    imported.push(cad)
    await processLibraryParseQueue()

    // 1) 中文正文关键词：文件名都不含“填料厚度”，仍能按正文找到 6 个文件
    const all = searchLibrary({ scope: 'all', keyword, pageSize: 50 })
    expect(all.total).toBe(6)
    expect(all.indexDegraded).toBe(false)
    expect(all.stats).toMatchObject({ total: 8, completed: 7, unsupported: 1, failed: 0, pending: 0 })
    const names = all.items.map((item) => item.file.name).sort()
    expect(names).toEqual(['产品参数.xlsx', '安装手册.md', '报价参数.xlsm', '技术汇报.pptx', '规格说明_甲.txt', '设计说明.docx'].sort())
    for (const item of all.items) {
      expect(item.matchSources).toContain('content')
      expect(item.snippet).toContain(keyword)
      expect(item.versionNumber).toBe(1)
    }
    const mdItem = all.items.find((item) => item.file.name === '安装手册.md')
    expect(mdItem?.folderPath).toBe('技术资料 / 方形冷却塔 / 图纸')
    expect(mdItem?.folderName).toBe('图纸')
    const xlsxItem = all.items.find((item) => item.file.name === '产品参数.xlsx')
    expect(xlsxItem?.folderPath).toBe('技术资料 / 方形冷却塔')
    // 类型分面基于整个范围（不受关键词影响）
    expect(all.facets.find((facet) => facet.extension === 'dwg')?.count).toBe(1)
    expect(all.facets.find((facet) => facet.extension === 'xlsx')?.count).toBe(1)

    // 2) 2 个字符关键词（小于 trigram 3 字符）回退 LIKE，同样命中正文
    const short = searchLibrary({ scope: 'all', keyword: '填料', pageSize: 50 })
    expect(short.total).toBe(6)

    // 3) 英文 3+ 字符关键词命中 PDF 正文
    const pdf = searchLibrary({ scope: 'all', keyword: pdfKeyword })
    expect(pdf.total).toBe(1)
    expect(pdf.items[0].file.id).toBe(imported[6].file.id)
    expect(pdf.items[0].snippet).toContain(pdfKeyword)

    // 4) 范围：当前文件夹 / 子文件夹 / 全部资料
    const folderOnly = searchLibrary({ scope: 'folder', folderId: square.id, keyword })
    expect(folderOnly.total).toBe(3)
    expect(folderOnly.items.map((item) => item.file.name).sort()).toEqual(['产品参数.xlsx', '规格说明_甲.txt', '设计说明.docx'].sort())
    const subtree = searchLibrary({ scope: 'subtree', folderId: root.id, keyword })
    expect(subtree.total).toBe(4)
    expect(subtree.items.every((item) => item.folderPath.startsWith('技术资料'))).toBe(true)
    const allFromSquare = searchLibrary({ scope: 'all', folderId: square.id, keyword })
    expect(allFromSquare.total).toBe(6)
    expect(allFromSquare.scope).toBe('all')

    // 5) 类型筛选
    const onlyXlsx = searchLibrary({ scope: 'all', keyword, extension: 'xlsx' })
    expect(onlyXlsx.total).toBe(1)
    expect(onlyXlsx.items[0].file.name).toBe('产品参数.xlsx')
    const onlyNoExt = searchLibrary({ scope: 'all', extension: '__none__' })
    expect(onlyNoExt.total).toBe(0)

    // 6) 文件夹名称检索 + 文件名检索
    const folderSearch = searchLibrary({ scope: 'all', keyword: '方形冷却塔' })
    expect(folderSearch.total).toBe(6)
    expect(folderSearch.items.every((item) => item.matchSources.includes('folder'))).toBe(true)
    const nameSearch = searchLibrary({ scope: 'all', keyword: '塔体总装图' })
    expect(nameSearch.total).toBe(1)
    expect(nameSearch.items[0].file.id).toBe(cad.file.id)
    expect(nameSearch.items[0].matchSources).toEqual(['name'])
    expect(nameSearch.items[0].snippet).toBeNull()

    // 7) 未解析/不支持格式：可按名称找到；正文关键词不会误命中
    const dwgContent = searchLibrary({ scope: 'all', keyword: 'DWG-BINARY-CONTENT-9421' })
    expect(dwgContent.total).toBe(0)
    expect(dwgContent.stats.unsupported).toBe(1)

    // 8) 排序与分页
    const byNameAsc = searchLibrary({ scope: 'all', keyword, sort: 'name', order: 'asc' })
    const namesAsc = byNameAsc.items.map((item) => item.file.name)
    expect([...namesAsc].sort((left, right) => left.localeCompare(right, 'zh-CN'))).toEqual(namesAsc)
    const page1 = searchLibrary({ scope: 'all', keyword, sort: 'name', order: 'asc', page: 1, pageSize: 2 })
    const page2 = searchLibrary({ scope: 'all', keyword, sort: 'name', order: 'asc', page: 2, pageSize: 2 })
    expect(page1.total).toBe(6)
    expect(page1.items).toHaveLength(2)
    expect(page2.items).toHaveLength(2)
    expect(ids(page1).some((id) => ids(page2).includes(id))).toBe(false)
    const tooFar = searchLibrary({ scope: 'all', keyword, page: 99, pageSize: 2 })
    expect(tooFar.page).toBe(3)
    expect(tooFar.items.length).toBeGreaterThan(0)

    // 9) 最近添加视图：跨全部资料，按创建时间倒序
    const recent = searchLibrary({ view: 'recent' })
    expect(recent.total).toBe(8)
    expect(recent.scope).toBe('all')
    const created = recent.items.map((item) => item.file.createdAt)
    expect([...created].sort().reverse()).toEqual(created)

    // 10) 无关键词返回范围全部文件（浏览模式）
    const browse = searchLibrary({ scope: 'folder', folderId: drawings.id })
    expect(browse.total).toBe(3)
    expect(browse.items.every((item) => item.matchSources.length === 0)).toBe(true)
  })

  it('版本升级/重命名/移动/软删除/恢复同步索引：不返回旧版本正文，恢复后重新可搜', async () => {
    configureParser()
    const folderA = createFolder({ name: '旧归档' })
    const folderB = createFolder({ name: '新归档' })
    const imported = await importLibraryFile(
      { folderId: folderA.id, sourcePath: writeSource('设备说明.txt', '第一版正文：冷却塔填料厚度 150mm') },
      rootDir
    )
    await processLibraryParseQueue()
    expect(searchLibrary({ scope: 'all', keyword: '填料厚度' }).total).toBe(1)

    // 版本升级：新版本正文不含旧关键词，旧正文必须从索引清除
    const newVersionSource = writeSource('设备说明_v2.txt', '第二版正文：更换为玻璃钢材质，耐温 80℃')
    await addLibraryFileVersionFromSource(imported.file.id, newVersionSource, rootDir)
    // 新版本解析前：旧版本正文已清空，搜索旧关键词不再命中
    expect(searchLibrary({ scope: 'all', keyword: '填料厚度' }).total).toBe(0)
    expect(searchLibrary({ scope: 'all', keyword: '玻璃钢材质' }).total).toBe(0)
    await processLibraryParseQueue()
    const v2 = searchLibrary({ scope: 'all', keyword: '玻璃钢材质' })
    expect(v2.total).toBe(1)
    expect(v2.items[0].versionNumber).toBe(2)
    expect(v2.items[0].snippet).toContain('玻璃钢材质')
    expect(searchLibrary({ scope: 'all', keyword: '填料厚度' }).total).toBe(0)

    // 重命名同步：新名称可被文件名检索
    await renameLibraryFileService(imported.file.id, '设备说明_玻璃钢版本.txt')
    const renamed = searchLibrary({ scope: 'all', keyword: '玻璃钢版本' })
    expect(renamed.total).toBe(1)
    expect(renamed.items[0].matchSources).toEqual(['name'])
    const afterRenameContent = searchLibrary({ scope: 'all', keyword: '玻璃钢材质' })
    expect(afterRenameContent.total).toBe(1)
    expect(afterRenameContent.items[0].matchSources).toEqual(['content'])

    // 移动同步：文件夹路径更新
    await moveLibraryFileService(imported.file.id, folderB.id)
    const moved = searchLibrary({ scope: 'all', keyword: '玻璃钢材质' })
    expect(moved.items[0].folderPath).toBe('新归档')

    // 文件夹重命名：路径变化同步到索引
    await renameFolderService(folderB.id, '新归档-已改名')
    expect(searchLibrary({ scope: 'all', keyword: '已改名' }).items[0]?.folderPath).toBe('新归档-已改名')
    expect(searchLibrary({ scope: 'all', keyword: '玻璃钢材质' }).items[0]?.folderPath).toBe('新归档-已改名')

    // 软删除：从结果排除
    await deleteLibraryFileService(imported.file.id)
    expect(searchLibrary({ scope: 'all', keyword: '玻璃钢材质' }).total).toBe(0)
    expect(searchLibrary({ scope: 'all', keyword: '玻璃钢版本' }).total).toBe(0)
    expect(searchLibrary({ scope: 'all' }).total).toBe(0)

    // 恢复：按当前完成版本恢复正文索引
    await restoreLibraryFileService(imported.file.id, rootDir)
    const restored = searchLibrary({ scope: 'all', keyword: '玻璃钢材质' })
    expect(restored.total).toBe(1)
    expect(restored.items[0].file.id).toBe(imported.file.id)
    expect(restored.items[0].versionNumber).toBe(2)
    expect(restored.items[0].snippet).toContain('玻璃钢材质')
    expect(searchLibrary({ scope: 'all', keyword: '玻璃钢版本' }).total).toBe(1)

    // 文件本体（含历史版本）仍在受管存储中
    expect(existsSync(resolveStoragePath(imported.file.storageKey, rootDir))).toBe(true)
  })

  it('索引缺失/损坏/版本不一致：查询降级为名称/文件夹匹配并提示；启动自检与手动重建可从原始数据恢复', async () => {
    configureParser()
    const folder = createFolder({ name: '标准规范' })
    const file = await importLibraryFile(
      { folderId: folder.id, sourcePath: writeSource('规范.txt', '正文关键词：逆流式冷却塔飘水率控制要求') },
      rootDir
    )
    await processLibraryParseQueue()
    expect(searchLibrary({ scope: 'all', keyword: '飘水率' }).total).toBe(1)

    // 1) 索引行被清空：ensure 自动重建，内容检索恢复
    holder.db.exec('DELETE FROM library_search_fts')
    expect(searchLibrary({ scope: 'all', keyword: '飘水率' }).total).toBe(0)
    const state1 = await ensureLibrarySearchIndex(rootDir)
    expect(state1.rebuilt).toBe(true)
    expect(state1.reason).toContain('数量')
    expect(state1.indexed).toBe(1)
    expect(searchLibrary({ scope: 'all', keyword: '飘水率' }).total).toBe(1)

    // 2) 版本校验值不一致：ensure 检测到并重建
    holder.db.prepare("UPDATE library_search_fts SET version_checksum = 'stale'").run()
    const state2 = await ensureLibrarySearchIndex(rootDir)
    expect(state2.rebuilt).toBe(true)
    expect(state2.reason).toContain('版本')
    expect(searchLibrary({ scope: 'all', keyword: '飘水率' }).total).toBe(1)

    // 3) 当前版本已解析但正文为空（索引丢正文）：ensure 检测并重建
    holder.db.prepare("UPDATE library_search_fts SET body = ''").run()
    const state3 = await ensureLibrarySearchIndex(rootDir)
    expect(state3.rebuilt).toBe(true)
    expect(state3.reason).toContain('正文')
    expect(searchLibrary({ scope: 'all', keyword: '飘水率' }).total).toBe(1)

    // 4) 索引表被删：查询不崩溃，回退名称/文件夹匹配并标记降级；重建后恢复
    holder.db.exec('DROP TABLE library_search_fts')
    const degraded = searchLibrary({ scope: 'all', keyword: '飘水率' })
    expect(degraded.indexDegraded).toBe(true)
    expect(degraded.indexMessage).not.toBeNull()
    expect(degraded.total).toBe(0)
    // 名称检索仍可用（即使索引表不存在）
    const byName = searchLibrary({ scope: 'all', keyword: '规范' })
    expect(byName.indexDegraded).toBe(true)
    expect(byName.total).toBe(1)
    // 写路径同步索引失败不抛出（索引异常不影响原始文件与业务记录）
    expect(() => syncLibrarySearchFile(file.file.id)).not.toThrow()

    const state4 = await ensureLibrarySearchIndex(rootDir)
    expect(state4.rebuilt).toBe(true)
    expect(searchLibrary({ scope: 'all', keyword: '飘水率' }).total).toBe(1)
    expect(searchLibrary({ scope: 'all', keyword: '飘水率' }).indexDegraded).toBe(false)

    // 5) 手动全量重建：可重复执行，不修改受管文件
    const before = readFileSync(resolveStoragePath(file.file.storageKey, rootDir))
    const rebuilt = await rebuildLibrarySearchIndex(rootDir)
    expect(rebuilt).toEqual({ indexed: 1, failed: 0 })
    expect(readFileSync(resolveStoragePath(file.file.storageKey, rootDir))).toEqual(before)
    expect(searchLibrary({ scope: 'all', keyword: '逆流式冷却塔' }).total).toBe(1)

    // 6) 索引正常时 ensure 不重建
    const steady = await ensureLibrarySearchIndex(rootDir)
    expect(steady).toMatchObject({ rebuilt: false, indexed: 1, failed: 0 })
  })
})

describe('FTS5 trigram 短关键词、特殊字符与异常文件补充', () => {
  it('单字符/双字符/三字符以上中文、连续短语、英文、文件名与正文分别命中、特殊字符与空格多词 AND', async () => {
    configureParser()
    const folder = createFolder({ name: '补充检索资料' })
    const f1 = await importLibraryFile(
      {
        folderId: folder.id,
        sourcePath: writeSource('选型手册.txt', '冷却塔填料采用 PVC-200 型片材，设计工况 32℃，飘水率不大于 0.005%。')
      },
      rootDir
    )
    const f2 = await importLibraryFile(
      {
        folderId: folder.id,
        sourcePath: writeSource('设备#3说明.md', '逆流式冷却塔安装与调试说明，编号 A-01 / B_02，流量 100m³/h。')
      },
      rootDir
    )
    const f3 = await importLibraryFile(
      {
        folderId: folder.id,
        sourcePath: writeSource('参数记录.txt', '填料厚度 200mm；负荷 50% 运行；含特殊符号 (A+B) 与 下划线_test。')
      },
      rootDir
    )
    await processLibraryParseQueue()

    const q = (keyword: string): LibrarySearchResult => searchLibrary({ scope: 'all', keyword })
    const expectHit = (keyword: string, ids: string[]): LibrarySearchResult => {
      const res = q(keyword)
      expect(res.indexDegraded, `关键词 ${keyword} 不应触发索引降级`).toBe(false)
      expect(res.items.map((item) => item.file.id).sort()).toEqual([...ids].sort())
      return res
    }

    // 单字符中文（<3 字符走 LIKE 回退）
    expectHit('填', [f1.file.id, f3.file.id])
    expectHit('塔', [f1.file.id, f2.file.id])
    // 双字符中文（<3 字符走 LIKE 回退）
    expectHit('填料', [f1.file.id, f3.file.id])
    expectHit('冷却', [f1.file.id, f2.file.id])
    // 三字符及以上中文（FTS5 trigram MATCH）
    expectHit('冷却塔', [f1.file.id, f2.file.id])
    const threePlus = q('冷却塔')
    expect(threePlus.items.every((item) => item.matchSources.includes('content'))).toBe(true)
    expect(threePlus.items.find((item) => item.file.id === f1.file.id)?.snippet).toContain('冷却塔填料')
    // 连续短语
    const phrase = expectHit('冷却塔填料采用', [f1.file.id])
    expect(phrase.items[0].snippet).toContain('冷却塔填料采用')
    // 英文关键词（含连字符/数字）
    expectHit('PVC-200', [f1.file.id])
    expectHit('200mm', [f3.file.id])
    expectHit('A-01', [f2.file.id])
    // 特殊字符：百分号、下划线、括号加号
    expectHit('0.005%', [f1.file.id])
    expectHit('50%', [f3.file.id])
    expectHit('B_02', [f2.file.id])
    expectHit('(A+B)', [f3.file.id])
    expectHit('%', [f1.file.id, f3.file.id])
    // 空格分词为多词 AND：同时包含“填料”和“冷却塔”的只有 f1
    expectHit('填料 冷却塔', [f1.file.id])
    expectHit('填料 不存在的第二词', [])
    // 文件名命中 vs 正文命中分别标注来源
    const nameOnly = expectHit('选型手册', [f1.file.id])
    expect(nameOnly.items[0].matchSources).toEqual(['name'])
    expect(nameOnly.items[0].snippet).toBeNull()
    const bodyOnly = expectHit('片材', [f1.file.id])
    expect(bodyOnly.items[0].matchSources).toEqual(['content'])
    expect(bodyOnly.items[0].snippet).toContain('片材')
    const hashName = expectHit('设备#3', [f2.file.id])
    expect(hashName.items[0].matchSources).toEqual(['name'])

    // 软删除后从检索排除，恢复后重新命中
    await deleteLibraryFileService(f3.file.id)
    expect(q('填料').items.map((item) => item.file.id)).toEqual([f1.file.id])
    expect(q('50%').total).toBe(0)
    await restoreLibraryFileService(f3.file.id, rootDir)
    expect(q('填料').total).toBe(2)
    expect(q('50%').total).toBe(1)
  })

  it('解析失败文件：按文件名/类型可搜，正文关键词不误命中，状态统计可区分', async () => {
    configureParser()
    const folder = createFolder({ name: '异常文件' })
    const corrupt = await importLibraryFile(
      {
        folderId: folder.id,
        sourcePath: writeSource('损坏样本.pdf', Buffer.from('%PDF-1.4 broken content 12345'))
      },
      rootDir
    )
    const good = await importLibraryFile(
      { folderId: folder.id, sourcePath: writeSource('正常说明.txt', '正常正文包含风机电机功率参数 5.5kW') },
      rootDir
    )
    await processLibraryParseQueue()
    expect(holder.db.prepare('SELECT status FROM library_file_contents WHERE file_id = ?').get(corrupt.file.id)).toMatchObject({
      status: 'failed'
    })

    const byName = searchLibrary({ scope: 'all', keyword: '损坏样本' })
    expect(byName.total).toBe(1)
    expect(byName.items[0].file.id).toBe(corrupt.file.id)
    expect(byName.items[0].file.parseStatus).toBe('failed')
    expect(byName.items[0].matchSources).toEqual(['name'])

    // 损坏 PDF 中不可信的原始字节不被当作正文检索到
    expect(searchLibrary({ scope: 'all', keyword: 'broken content' }).total).toBe(0)
    // 类型筛选仍能找到解析失败的文件
    const pdfOnly = searchLibrary({ scope: 'all', extension: 'pdf' })
    expect(pdfOnly.total).toBe(1)
    expect(pdfOnly.stats.failed).toBe(1)
    expect(pdfOnly.stats.completed).toBe(1)
    // 正常文件正文可搜
    expect(searchLibrary({ scope: 'all', keyword: '风机电机' }).items[0].file.id).toBe(good.file.id)
    // 空结果时统计信息仍返回，前端据此区分“解析失败/未解析”和“没有匹配”
    const miss = searchLibrary({ scope: 'all', keyword: '损坏样本中不存在的正文词' })
    expect(miss.total).toBe(0)
    expect(miss.stats).toMatchObject({ total: 2, completed: 1, failed: 1 })
  })
})

describe('文件夹层级限制与恢复约束', () => {
  it('多级文件夹最多 12 级；移动不能超过层级上限；非法移动被拒绝', () => {
    let parentId: string | null = null
    const chain: string[] = []
    for (let depth = 1; depth <= 12; depth += 1) {
      const folder = createFolderService({ name: `第${depth}级`, parentId })
      chain.push(folder.id)
      parentId = folder.id
    }
    expect(() => createFolder({ name: '第13级', parentId: chain[11] })).toThrow(/层级不能超过 12 级/)

    // 在顶层建一个带 2 层的子树，移动到第 11 级下会超过 12 级
    const movingRoot = createFolder({ name: '待移动目录' })
    createFolder({ name: '待移动子目录', parentId: movingRoot.id })
    expect(() => moveFolder(movingRoot.id, chain[10])).toThrow(/超过 12 级/)
    // 移动到第 10 级下总层级 12，符合上限
    expect(moveFolderService(movingRoot.id, chain[9]).parentId).toBe(chain[9])
    // 不能移动到自身子目录
    const child = createFolder({ name: '子目录', parentId: movingRoot.id })
    expect(() => moveFolder(movingRoot.id, child.id)).toThrow(/子文件夹/)
    // 删除非空文件夹后目录树与索引同步
    const result = deleteFolderService(chain[0], { confirmNonEmpty: true })
    expect(result.deletedFolderIds.length).toBeGreaterThanOrEqual(2)
    expect(() => moveFolder(chain[1], null)).toThrow(/不存在|已删除/)
  })

  it('恢复软删除文件：原文件夹失效或同目录同名冲突时拒绝，不覆盖现有文件', async () => {
    configureParser()
    const folder = createFolder({ name: '归档' })
    const original = await importLibraryFile(
      { folderId: folder.id, sourcePath: writeSource('方案.txt', '原文件正文：方案关键参数') },
      rootDir
    )
    await processLibraryParseQueue()
    const deleted = deleteLibraryFile(original.file.id)
    expect(deleted.deletedAt).not.toBeNull()

    // 同目录出现同名有效文件：恢复被拒绝，不覆盖
    const conflict = await importLibraryFile(
      { folderId: folder.id, sourcePath: writeSource('方案.txt', '后导入的同名文件正文') },
      rootDir
    )
    await expect(Promise.resolve().then(() => restoreLibraryFile(original.file.id))).rejects.toThrow(/同名文件/)
    // 删除冲突文件后可正常恢复
    deleteLibraryFile(conflict.file.id)
    const restored = await restoreLibraryFileService(original.file.id, rootDir)
    expect(restored.deletedAt).toBeNull()
    expect(searchLibrary({ scope: 'all', keyword: '方案关键参数' }).total).toBe(1)

    // 原文件夹被软删除后，文件无法恢复
    const folder2 = createFolder({ name: '临时目录' })
    const second = await importLibraryFile(
      { folderId: folder2.id, sourcePath: writeSource('临时.txt', '临时正文内容') },
      rootDir
    )
    deleteLibraryFile(second.file.id)
    deleteFolderService(folder2.id, { confirmNonEmpty: false })
    await expect(restoreLibraryFileService(second.file.id, rootDir)).rejects.toThrow(/原文件夹已不存在/)
  })

  it('refreshLibrarySearchNames 修正遗漏的路径与版本变化，清理失效索引', async () => {
    configureParser()
    const folder = createFolder({ name: '旧名' })
    const file = await importLibraryFile(
      { folderId: folder.id, sourcePath: writeSource('文档.txt', '测试刷新索引正文') },
      rootDir
    )
    await processLibraryParseQueue()
    // 直接改库模拟历史遗留：文件夹改名但未同步索引
    holder.db.prepare("UPDATE library_folders SET name = '手动改名' WHERE id = ?").run(folder.id)
    const staleIndex = holder.db.prepare('SELECT folder_names FROM library_search_fts WHERE file_id = ?').get(file.file.id) as
      | { folder_names: string }
      | undefined
    expect(staleIndex?.folder_names).toBe('旧名')
    refreshLibrarySearchNames()
    const refreshed = holder.db.prepare('SELECT folder_names FROM library_search_fts WHERE file_id = ?').get(file.file.id) as
      | { folder_names: string }
      | undefined
    expect(refreshed?.folder_names).toBe('手动改名')
    expect(searchLibrary({ scope: 'all', keyword: '手动改名' }).total).toBe(1)
    expect(searchLibrary({ scope: 'all', keyword: '测试刷新索引正文' }).items[0]?.file.id).toBe(file.file.id)
  })
})

describe('第 11 阶段：全文索引映射表 library_search_ids', () => {
  it('映射表与 FTS 行一一对应：重复同步只更新同一行，重建/清理后保持同步，正文检索正常', async () => {
    configureParser()
    const folder = createFolder({ name: '映射测试' })
    const file = await importLibraryFile(
      { folderId: folder.id, sourcePath: writeSource('索引测试.txt', '映射表正文：冷却塔填料测试内容') },
      rootDir
    )
    await processLibraryParseQueue()
    const countFts = (): number =>
      Number((holder.db.prepare('SELECT COUNT(*) AS n FROM library_search_fts').get() as { n: number }).n)
    const countMap = (): number =>
      Number((holder.db.prepare('SELECT COUNT(*) AS n FROM library_search_ids').get() as { n: number }).n)
    const mapRowid = (): number =>
      Number(
        (holder.db.prepare('SELECT fts_rowid FROM library_search_ids WHERE file_id = ?').get(file.file.id) as {
          fts_rowid: number
        }).fts_rowid
      )
    expect(countFts()).toBe(1)
    expect(countMap()).toBe(1)

    // 重复同步（改名/移动/解析写正文）不会产生重复索引行，映射 rowid 保持不变
    const rowidBefore = mapRowid()
    syncLibrarySearchFile(file.file.id)
    syncLibrarySearchFile(file.file.id, { body: '映射表正文：冷却塔填料测试内容' })
    expect(countFts()).toBe(1)
    expect(countMap()).toBe(1)
    expect(mapRowid()).toBe(rowidBefore)

    expect(searchLibrary({ scope: 'all', keyword: '冷却塔填料' }).total).toBe(1)
    renameLibraryFileService(file.file.id, '索引测试-改名.txt')
    expect(searchLibrary({ scope: 'all', keyword: '索引测试-改名' }).total).toBe(1)

    // 重建索引后映射与 FTS 数量一致且可检索
    const rebuilt = await rebuildLibrarySearchIndex(rootDir)
    expect(rebuilt.indexed).toBe(1)
    expect(countFts()).toBe(1)
    expect(countMap()).toBe(1)
    expect(searchLibrary({ scope: 'all', keyword: '冷却塔填料' }).total).toBe(1)

    // 软删除清理索引行与映射
    deleteLibraryFileService(file.file.id)
    expect(countFts()).toBe(0)
    expect(countMap()).toBe(0)
  })
})