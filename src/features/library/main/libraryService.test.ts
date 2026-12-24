import { createHash } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

function escapePdfText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

function buildSimplePdf(text: string): Buffer {
  const content = `BT /F1 18 Tf 72 720 Td (${escapePdfText(text)}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  let out = '%PDF-1.4\n'
  const offsets: number[] = [0]
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(out, 'latin1'))
    out += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`
  }
  const xrefPosition = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let index = 1; index <= objects.length; index += 1) {
    out += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPosition}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

const holder = vi.hoisted(() => ({ db: null as unknown as ShimDb }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import {
  addLibraryFileVersionFromSource,
  copyLibraryFile,
  deleteLibraryFileService,
  downloadLibraryFileTo,
  getLibraryFilePreview,
  importLibraryFile,
  importLibraryFiles,
  moveLibraryFileService,
  renameLibraryFileService,
  resolveLibraryFileForSystemOpen
} from '@features/library/main/libraryService'
import {
  configureLibraryParser,
  enqueueLibraryParse,
  processLibraryParseQueue,
  resetLibraryParserStateForTest,
  startLibraryParser
} from '@features/library/main/libraryParser'
import {
  createFolder,
  getLibraryFile,
  getLibraryFileContentState,
  getLibraryFileVersions,
  listAllLibraryFiles,
  listFolderSummaries,
  listLibraryFiles,
  resetLibraryFileContentForParse,
  searchLibraryFiles
} from '@features/library/main/libraryRepo'
import { normalizeStorageKey, resolveStoragePath } from '@features/library/main/libraryPaths'
import { setAuditDirOverrideForTest } from '@main/utils/auditLog'
import type { LibraryParseEvent } from '@features/library/types'

let dir: string
let rootDir: string
let sourceDir: string
let dbPath: string
let eventLog: LibraryParseEvent[]

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

function openDb(): ShimDb {
  const db = new ShimDb(dbPath)
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
  return db
}

function writeSource(relativeName: string, content: string | Buffer): string {
  const target = path.join(sourceDir, relativeName)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, content)
  return target
}

function listFilesRecursively(target: string): string[] {
  if (!existsSync(target)) return []
  const result: string[] = []
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    const full = path.join(target, entry.name)
    if (entry.isDirectory()) result.push(...listFilesRecursively(full))
    else result.push(full)
  }
  return result
}

function configureParser(): void {
  configureLibraryParser({
    getRootDir: () => rootDir,
    onUpdate: (event) => eventLog.push(event),
    onLog: () => undefined
  })
}

async function waitFor(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('等待条件超时')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

beforeEach(() => {
  resetLibraryParserStateForTest()
  eventLog = []
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-library-service-'))
  dbPath = path.join(dir, 'test.db')
  rootDir = path.join(dir, 'library-storage')
  sourceDir = path.join(dir, 'external-source')
  mkdirSync(rootDir, { recursive: true })
  mkdirSync(sourceDir, { recursive: true })
  openDb()
})

afterEach(async () => {
  try {
    await processLibraryParseQueue().catch(() => undefined)
  } catch {
    /* ignore */
  }
  resetLibraryParserStateForTest()
  try {
    holder.db?.close()
  } catch {
    /* ignore */
  }
  rmSync(dir, { recursive: true, force: true })
})

describe('导入与受管存储', () => {
  it('单文件导入：复制到受管存储、SHA-256 与大小一致、原文件不动，解析后预览可读', async () => {
    const folder = createFolder({ name: '项目资料' })
    const content = Buffer.from('冷却塔选型说明 2026\n第二行', 'utf8')
    const source = writeSource('方案.txt', content)
    const result = await importLibraryFile({ folderId: folder.id, sourcePath: source }, rootDir)
    expect(result.fileName).toBe('方案.txt')
    expect(result.finalName).toBe('方案.txt')
    expect(result.renamed).toBe(false)
    expect(result.duplicateOf).toEqual([])
    expect(result.file.parseStatus).toBe('pending')
    expect(result.file.parseError).toBeNull()
    expect(result.file.checksum).toBe(sha256(content))
    expect(result.file.fileSize).toBe(content.length)

    // 原始文件只读：内容与存在性不变
    expect(existsSync(source)).toBe(true)
    expect(readFileSync(source)).toEqual(content)
    // 受管副本存在且内容相同
    const storedPath = resolveStoragePath(result.file.storageKey, rootDir)
    expect(readFileSync(storedPath)).toEqual(content)
    expect(result.file.storageKey).toBe(`files/${result.file.id}/v1.txt`)
    expect(result.file.storageKey).not.toContain(sourceDir)

    configureParser()
    await processLibraryParseQueue()
    const parsed = getLibraryFile(result.file.id)
    expect(parsed.parseStatus).toBe('completed')
    expect(parsed.parseError).toBeNull()
    const state = getLibraryFileContentState(result.file.id)
    expect(state).toMatchObject({
      status: 'completed',
      checksum: result.file.checksum,
      parser: 'text:utf-8',
      attemptCount: 1,
      charCount: content.toString('utf8').length
    })
    expect(state.derivedKey).toMatch(/^derived\//)
    const preview = await getLibraryFilePreview(result.file.id, rootDir)
    expect(preview.previewType).toBe('text')
    expect(preview.content).toBe(content.toString('utf8'))
    expect(eventLog.map((event) => event.status)).toEqual(['processing', 'completed'])
  })

  it('同名不同内容自动改名不覆盖；相同内容按 SHA-256 提示重复但不删除已有文件', async () => {
    const folder = createFolder({ name: '资料' })
    const firstSource = writeSource('a/报告.txt', '内容 A')
    const secondSource = writeSource('b/报告.txt', '内容 B')
    const duplicateContentSource = writeSource('c/另一份.txt', '内容 A')

    const first = await importLibraryFile({ folderId: folder.id, sourcePath: firstSource }, rootDir)
    const second = await importLibraryFile({ folderId: folder.id, sourcePath: secondSource }, rootDir)
    expect(second.renamed).toBe(true)
    expect(second.finalName).toBe('报告 (1).txt')
    expect(second.duplicateOf).toEqual([])

    const third = await importLibraryFile({ folderId: folder.id, sourcePath: duplicateContentSource }, rootDir)
    expect(third.renamed).toBe(false)
    expect(third.finalName).toBe('另一份.txt')
    expect(third.duplicateOf.map((item) => item.fileId)).toEqual([first.file.id])
    expect(third.duplicateOf[0]?.name).toBe('报告.txt')

    const files = listLibraryFiles(folder.id)
    expect(files).toHaveLength(3)
    expect(readFileSync(resolveStoragePath(first.file.storageKey, rootDir), 'utf8')).toBe('内容 A')
    expect(readFileSync(resolveStoragePath(second.file.storageKey, rootDir), 'utf8')).toBe('内容 B')
    expect(first.file.storageKey).not.toBe(second.file.storageKey)
    expect(first.file.id).not.toBe(second.file.id)
  })

  it('批量导入逐个报告结果：失败文件不影响其他文件；空文件可导入并解析为空内容', async () => {
    const folder = createFolder({ name: '批量' })
    const okSource = writeSource('ok.txt', '批量成功')
    const missing = path.join(sourceDir, 'not-exists.txt')
    const results = await importLibraryFiles(folder.id, [missing, okSource], rootDir)
    expect(results).toHaveLength(2)
    expect(results[0]).toMatchObject({ ok: false })
    expect(!results[0]?.ok && results[0]?.error).toContain('不存在或无法访问')
    expect(results[1]).toMatchObject({ ok: true })

    const emptySource = writeSource('empty.txt', Buffer.alloc(0))
    const emptyResult = await importLibraryFile({ folderId: folder.id, sourcePath: emptySource }, rootDir)
    expect(emptyResult.file.fileSize).toBe(0)
    expect(emptyResult.file.parseStatus).toBe('pending')

    configureParser()
    await processLibraryParseQueue()
    expect(getLibraryFile(emptyResult.file.id).parseStatus).toBe('completed')
    expect(getLibraryFileContentState(emptyResult.file.id).charCount).toBe(0)
    const emptyPreview = await getLibraryFilePreview(emptyResult.file.id, rootDir)
    expect(emptyPreview.previewType).toBe('text')
    expect(emptyPreview.content).toBe('')
    expect(emptyPreview.message).toBe('文件内容为空')
    expect(listLibraryFiles(folder.id)).toHaveLength(2)
  })

  it('数据库级搜索：文件名、文件类型、当前文件夹范围与全部资料范围，结果带 folderId 且排除软删除', async () => {
    const folderA = createFolder({ name: '报价' })
    const folderB = createFolder({ name: '技术' })
    const quote = await importLibraryFile(
      { folderId: folderA.id, sourcePath: writeSource('报价单.xlsx', 'fake-xlsx') },
      rootDir
    )
    const drawing = await importLibraryFile(
      { folderId: folderB.id, sourcePath: writeSource('图纸.dwg', 'fake-cad') },
      rootDir
    )
    const noExt = await importLibraryFile(
      { folderId: folderB.id, sourcePath: writeSource('说明文档', '无扩展名内容') },
      rootDir
    )

    const allByName = searchLibraryFiles({ folderId: null, keyword: '报价', extension: 'all' })
    expect(allByName.map((item) => item.id)).toEqual([quote.file.id])
    expect(allByName[0]?.folderId).toBe(folderA.id)

    const folderBName = searchLibraryFiles({ folderId: folderB.id, keyword: '图纸', extension: 'all' })
    expect(folderBName.map((item) => item.id)).toEqual([drawing.file.id])

    const folderAName = searchLibraryFiles({ folderId: folderA.id, keyword: '图纸', extension: 'all' })
    expect(folderAName).toEqual([])

    const onlyDwg = searchLibraryFiles({ folderId: null, keyword: '', extension: 'dwg' })
    expect(onlyDwg.map((item) => item.id)).toEqual([drawing.file.id])

    const onlyBin = searchLibraryFiles({ folderId: null, keyword: '', extension: 'bin' })
    expect(onlyBin.map((item) => item.id)).toEqual([noExt.file.id])

    const folderBAll = searchLibraryFiles({ folderId: folderB.id, keyword: '', extension: 'all' })
    expect(folderBAll.map((item) => item.id).sort()).toEqual([drawing.file.id, noExt.file.id].sort())

    deleteLibraryFileService(quote.file.id)
    expect(searchLibraryFiles({ folderId: null, keyword: '报价', extension: 'all' })).toEqual([])
    expect(searchLibraryFiles({ folderId: null, keyword: '%', extension: 'all' })).toEqual([])
  })

  it('数据库写入失败时清理未提交的受管副本：不覆盖原文件、不留半成品或 staging 文件', async () => {
    const folder = createFolder({ name: '回滚' })
    const source = writeSource('失败回滚.txt', '回滚内容')
    holder.db.exec(
      "CREATE TRIGGER fail_library_file_insert BEFORE INSERT ON library_files BEGIN SELECT RAISE(ABORT, 'simulated db failure'); END"
    )
    await expect(importLibraryFile({ folderId: folder.id, sourcePath: source }, rootDir)).rejects.toThrow(
      /simulated db failure/
    )
    holder.db.exec('DROP TRIGGER fail_library_file_insert')
    expect(listFilesRecursively(path.join(rootDir, 'files'))).toEqual([])
    expect(listFilesRecursively(path.join(rootDir, '.staging'))).toEqual([])
    expect(existsSync(source)).toBe(true)
    expect(readFileSync(source, 'utf8')).toBe('回滚内容')
    expect(listLibraryFiles(folder.id)).toHaveLength(0)

    // 解除故障后可正常导入
    const ok = await importLibraryFile({ folderId: folder.id, sourcePath: source }, rootDir)
    expect(ok.file.name).toBe('失败回滚.txt')
  })
})

describe('文件管理：重命名、移动、复制、新版本、下载、软删除', () => {
  it('完整生命周期：重命名/移动/复制独立存储/新版本重解析/下载/软删除保留磁盘文件', async () => {
    const folderA = createFolder({ name: '原目录' })
    const folderB = createFolder({ name: '目标目录' })
    const v1Source = writeSource('v1/方案.txt', '第一版内容 A')
    const imported = await importLibraryFile({ folderId: folderA.id, sourcePath: v1Source }, rootDir)
    const fileId = imported.file.id
    configureParser()
    await processLibraryParseQueue()
    expect(getLibraryFile(fileId).parseStatus).toBe('completed')

    // 重命名：只改显示名，storage_key 与磁盘文件不变
    const originalKey = imported.file.storageKey
    const renamed = renameLibraryFileService(fileId, '新方案.txt')
    expect(renamed.name).toBe('新方案.txt')
    expect(renamed.storageKey).toBe(originalKey)
    expect(renamed.checksum).toBe(imported.file.checksum)
    expect(readFileSync(resolveStoragePath(originalKey, rootDir), 'utf8')).toBe('第一版内容 A')
    expect(renamed.extension).toBe('txt')

    // 移动：只改 folder_id，不移动物理文件
    const moved = moveLibraryFileService(fileId, folderB.id)
    expect(moved.folderId).toBe(folderB.id)
    expect(moved.storageKey).toBe(originalKey)
    expect(listLibraryFiles(folderA.id)).toHaveLength(0)
    expect(listLibraryFiles(folderB.id).map((item) => item.id)).toEqual([fileId])
    expect(readFileSync(resolveStoragePath(originalKey, rootDir), 'utf8')).toBe('第一版内容 A')

    // 复制：新 fileId + 独立存储副本 V1，不共享 storage_key，不复制旧版本历史
    const copy1 = await copyLibraryFile({ fileId, folderId: folderA.id }, rootDir)
    expect(copy1.id).not.toBe(fileId)
    expect(copy1.name).toBe('新方案 - 副本.txt')
    expect(copy1.storageKey).not.toBe(originalKey)
    expect(copy1.storageKey).toBe(`files/${copy1.id}/v1.txt`)
    expect(copy1.checksum).toBe(moved.checksum)
    expect(copy1.folderId).toBe(folderA.id)
    expect(getLibraryFileVersions(copy1.id).map((v) => v.versionNumber)).toEqual([1])
    expect(getLibraryFileVersions(fileId).map((v) => v.versionNumber)).toEqual([1])
    expect(readFileSync(resolveStoragePath(copy1.storageKey, rootDir), 'utf8')).toBe('第一版内容 A')
    expect(existsSync(resolveStoragePath(originalKey, rootDir))).toBe(true)
    await processLibraryParseQueue()
    const copyPreview = await getLibraryFilePreview(copy1.id, rootDir)
    expect(copyPreview.previewType).toBe('text')
    expect(copyPreview.content).toBe('第一版内容 A')

    // 同目录再次复制：自动避免名称冲突，且各自独立存储
    const copy2 = await copyLibraryFile({ fileId, folderId: folderA.id }, rootDir)
    expect(copy2.name).not.toBe(copy1.name)
    expect(copy2.name).toBe('新方案 - 副本 (1).txt')
    expect(copy2.storageKey).not.toBe(copy1.storageKey)
    expect(copy2.storageKey).not.toBe(originalKey)
    await processLibraryParseQueue()

    // 新版本：版本号连续、旧版本磁盘文件保留、当前版本校验值更新、解析状态重置并重新解析
    const v2Source = writeSource('v2/新版本.txt', '第二版内容 B')
    const updated = await addLibraryFileVersionFromSource(fileId, v2Source, rootDir)
    expect(updated.storageKey).not.toBe(originalKey)
    expect(updated.storageKey).toBe(`files/${fileId}/v2.txt`)
    expect(updated.fileSize).toBe(Buffer.byteLength('第二版内容 B'))
    expect(updated.parseStatus).toBe('pending')
    const versions = getLibraryFileVersions(fileId)
    expect(versions.map((v) => v.versionNumber)).toEqual([2, 1])
    expect(versions[1]?.storageKey).toBe(originalKey)
    expect(readFileSync(resolveStoragePath(originalKey, rootDir), 'utf8')).toBe('第一版内容 A')
    expect(readFileSync(resolveStoragePath(updated.storageKey, rootDir), 'utf8')).toBe('第二版内容 B')
    expect(getLibraryFileContentState(fileId)).toMatchObject({
      status: 'pending',
      versionNumber: 2,
      checksum: updated.checksum,
      parser: null,
      derivedKey: null
    })
    const pendingPreview = await getLibraryFilePreview(fileId, rootDir)
    expect(pendingPreview.previewType).toBe('pending')

    await processLibraryParseQueue()
    expect(getLibraryFile(fileId).parseStatus).toBe('completed')
    const v2Preview = await getLibraryFilePreview(fileId, rootDir)
    expect(v2Preview.previewType).toBe('text')
    expect(v2Preview.content).toBe('第二版内容 B')

    // 新版本类型必须一致，错误类型在写盘前被拒绝
    const wrongType = writeSource('v3/伪造.pdf', 'not pdf')
    await expect(addLibraryFileVersionFromSource(fileId, wrongType, rootDir)).rejects.toThrow(/类型必须与原文件一致/)
    expect(getLibraryFileVersions(fileId).map((v) => v.versionNumber)).toEqual([2, 1])
    expect(listFilesRecursively(path.join(rootDir, 'files', fileId))).toHaveLength(2)

    // 下载：从受管存储导出到用户指定位置，受管文件不变；禁止保存到受管目录内
    const downloadTarget = path.join(dir, 'downloads', '导出的方案.txt')
    await downloadLibraryFileTo(fileId, downloadTarget, rootDir)
    expect(readFileSync(downloadTarget, 'utf8')).toBe('第二版内容 B')
    expect(readFileSync(resolveStoragePath(updated.storageKey, rootDir), 'utf8')).toBe('第二版内容 B')
    await expect(
      downloadLibraryFileTo(fileId, path.join(rootDir, 'files', 'exported.txt'), rootDir)
    ).rejects.toThrow(/不能选在资料库受管存储目录内/)
    await expect(downloadLibraryFileTo(copy1.id, path.join(rootDir, 'evil.txt'), rootDir)).rejects.toThrow(
      /受管存储目录内/
    )

    // 系统打开路径解析只接受 fileId
    const openPath = await resolveLibraryFileForSystemOpen(fileId, rootDir)
    expect(openPath).toBe(resolveStoragePath(updated.storageKey, rootDir))

    // 软删除：记录删除、列表不可见、版本/预览/下载入口失效，但磁盘文件和历史版本仍在
    const deleted = deleteLibraryFileService(fileId)
    expect(deleted.deletedAt).not.toBeNull()
    expect(() => getLibraryFile(fileId)).toThrow(/不存在或已删除/)
    expect(() => getLibraryFileVersions(fileId)).toThrow(/不存在或已删除/)
    expect(listLibraryFiles(folderB.id)).toHaveLength(0)
    expect(listAllLibraryFiles().map((item) => item.id)).not.toContain(fileId)
    expect(existsSync(resolveStoragePath(originalKey, rootDir))).toBe(true)
    expect(existsSync(resolveStoragePath(updated.storageKey, rootDir))).toBe(true)
    expect(readFileSync(resolveStoragePath(originalKey, rootDir), 'utf8')).toBe('第一版内容 A')
    expect(readFileSync(resolveStoragePath(updated.storageKey, rootDir), 'utf8')).toBe('第二版内容 B')
    const versionCount = holder.db
      .prepare('SELECT COUNT(*) AS n FROM library_file_versions WHERE file_id = ?')
      .get(fileId) as { n: number }
    expect(Number(versionCount.n)).toBe(2)
    await expect(getLibraryFilePreview(fileId, rootDir)).rejects.toThrow(/不存在或已删除/)
    await expect(downloadLibraryFileTo(fileId, path.join(dir, 'x.txt'), rootDir)).rejects.toThrow(/不存在或已删除/)
    await expect(resolveLibraryFileForSystemOpen(fileId, rootDir)).rejects.toThrow(/不存在或已删除/)
    // 副本不受影响
    expect(getLibraryFile(copy1.id).name).toBe('新方案 - 副本.txt')
    expect(getLibraryFile(copy2.id).name).toBe('新方案 - 副本 (1).txt')
  })

  it('新版本落库失败只清理未引用版本文件：历史版本与当前文件保持可用', async () => {
    const folder = createFolder({ name: '版本回滚' })
    const v1Source = writeSource('v1.txt', 'v1')
    const imported = await importLibraryFile({ folderId: folder.id, sourcePath: v1Source }, rootDir)
    const v1Key = imported.file.storageKey
    holder.db.exec(
      "CREATE TRIGGER fail_version_insert BEFORE INSERT ON library_file_versions BEGIN SELECT RAISE(ABORT, 'version insert failed'); END"
    )
    const v2Source = writeSource('v2.txt', 'v2 content')
    await expect(addLibraryFileVersionFromSource(imported.file.id, v2Source, rootDir)).rejects.toThrow(
      /version insert failed/
    )
    holder.db.exec('DROP TRIGGER fail_version_insert')
    expect(getLibraryFileVersions(imported.file.id).map((v) => v.versionNumber)).toEqual([1])
    expect(getLibraryFile(imported.file.id).storageKey).toBe(v1Key)
    expect(readFileSync(resolveStoragePath(v1Key, rootDir), 'utf8')).toBe('v1')
    expect(listFilesRecursively(path.join(rootDir, 'files', imported.file.id))).toHaveLength(1)
  })
})

describe('预览与异步解析', () => {
  it('图片预览来自受管副本；PDF/DOCX/XLSX 解析后预览文本；空文件与损坏文件不丢原文件', async () => {
    const folder = createFolder({ name: '预览' })
    configureParser()

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lQnPAAAAAElFTkSuQmCC',
      'base64'
    )
    const png = await importLibraryFile({ folderId: folder.id, sourcePath: writeSource('图片.png', pngBytes) }, rootDir)
    const imagePreview = await getLibraryFilePreview(png.file.id, rootDir)
    expect(imagePreview.previewType).toBe('image')
    expect(imagePreview.dataUrl).toMatch(/^data:image\/png;base64,/)

    const pdf = await importLibraryFile(
      { folderId: folder.id, sourcePath: writeSource('说明.pdf', buildSimplePdf('LCTERA PREVIEW PDF')) },
      rootDir
    )
    await processLibraryParseQueue()
    const pdfPreview = await getLibraryFilePreview(pdf.file.id, rootDir)
    expect(pdfPreview.previewType).toBe('text')
    expect(pdfPreview.content).toContain('LCTERA PREVIEW PDF')

    // DOCX 最小文档
    const JSZip = (await import('jszip')).default
    const docxZip = new JSZip()
    docxZip.file(
      'word/document.xml',
      '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Word 预览文本</w:t></w:r></w:p></w:body></w:document>'
    )
    const docxSource = writeSource('文档.docx', await docxZip.generateAsync({ type: 'nodebuffer' }))
    const docx = await importLibraryFile({ folderId: folder.id, sourcePath: docxSource }, rootDir)
    await processLibraryParseQueue()
    const docxPreview = await getLibraryFilePreview(docx.file.id, rootDir)
    expect(docxPreview.previewType).toBe('text')
    expect(docxPreview.content).toContain('Word 预览文本')

    // XLSX 通过 exceljs 生成
    const ExcelJS = (await import('exceljs')).default
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('采购清单')
    sheet.addRow(['名称', '数量'])
    sheet.addRow(['填料', 12])
    const xlsxSource = writeSource('清单.xlsx', Buffer.from((await workbook.xlsx.writeBuffer()) as ArrayBuffer))
    const xlsx = await importLibraryFile({ folderId: folder.id, sourcePath: xlsxSource }, rootDir)
    await processLibraryParseQueue()
    const xlsxPreview = await getLibraryFilePreview(xlsx.file.id, rootDir)
    expect(xlsxPreview.previewType).toBe('text')
    expect(xlsxPreview.content).toContain('工作表：采购清单')
    expect(xlsxPreview.content).toContain('填料\t12')

    // 损坏 DOCX：解析失败，但文件仍在受管存储中，可重新解析，不会丢文件
    const badSource = writeSource('损坏.docx', 'not a valid docx')
    const bad = await importLibraryFile({ folderId: folder.id, sourcePath: badSource }, rootDir)
    await processLibraryParseQueue()
    const badFile = getLibraryFile(bad.file.id)
    expect(badFile.parseStatus).toBe('failed')
    expect(badFile.parseError).toBeTruthy()
    const badPreview = await getLibraryFilePreview(bad.file.id, rootDir)
    expect(badPreview.previewType).toBe('failed')
    expect(badPreview.message).toContain('损坏')
    expect(existsSync(resolveStoragePath(badFile.storageKey, rootDir))).toBe(true)
    expect(readFileSync(resolveStoragePath(badFile.storageKey, rootDir), 'utf8')).toBe('not a valid docx')

    resetLibraryFileContentForParse(bad.file.id)
    expect(getLibraryFile(bad.file.id).parseStatus).toBe('pending')
    await processLibraryParseQueue()
    expect(getLibraryFile(bad.file.id).parseStatus).toBe('failed')
    expect(existsSync(resolveStoragePath(badFile.storageKey, rootDir))).toBe(true)
  })

  it('旧版 Office / CAD / 未知格式：解析状态 unsupported，预览给出明确提示，文件可下载可系统打开', async () => {
    const folder = createFolder({ name: '不支持预览' })
    configureParser()
    const docSource = writeSource('旧版说明.doc', 'legacy doc binary')
    const imported = await importLibraryFile({ folderId: folder.id, sourcePath: docSource }, rootDir)
    await processLibraryParseQueue()
    const file = getLibraryFile(imported.file.id)
    expect(file.parseStatus).toBe('unsupported')
    expect(file.parseError).toContain('旧版 Office')
    const preview = await getLibraryFilePreview(file.id, rootDir)
    expect(preview.previewType).toBe('unsupported')
    expect(preview.message).toContain('旧版 Office')
    expect(existsSync(resolveStoragePath(file.storageKey, rootDir))).toBe(true)
    const exported = path.join(dir, 'exports', '旧版说明.doc')
    await downloadLibraryFileTo(file.id, exported, rootDir)
    expect(readFileSync(exported, 'utf8')).toBe('legacy doc binary')
    expect(await resolveLibraryFileForSystemOpen(file.id, rootDir)).toBe(resolveStoragePath(file.storageKey, rootDir))

    const cad = await importLibraryFile({ folderId: folder.id, sourcePath: writeSource('图纸.dwg', 'cad') }, rootDir)
    await processLibraryParseQueue()
    expect(getLibraryFile(cad.file.id).parseStatus).toBe('unsupported')
    const cadPreview = await getLibraryFilePreview(cad.file.id, rootDir)
    expect(cadPreview.previewType).toBe('unsupported')
    expect(cadPreview.message).toContain('CAD')

    const unknown = await importLibraryFile({ folderId: folder.id, sourcePath: writeSource('数据.xyz', 'x') }, rootDir)
    await processLibraryParseQueue()
    const unknownPreview = await getLibraryFilePreview(unknown.file.id, rootDir)
    expect(unknownPreview.previewType).toBe('unsupported')
    expect(unknownPreview.message).toContain('暂不支持')
  })

  it('解析队列：并发触发不重复领取，同一版本只解析一次；重启后中断任务自动恢复', async () => {
    const folder = createFolder({ name: '队列' })
    const source = writeSource('队列文本.txt', '队列恢复内容')
    // 先不配置解析服务，导入保持 pending
    const imported = await importLibraryFile({ folderId: folder.id, sourcePath: source }, rootDir)
    expect(getLibraryFileContentState(imported.file.id).status).toBe('pending')

    configureParser()
    const p1 = processLibraryParseQueue()
    const p2 = processLibraryParseQueue()
    expect(p1).toBe(p2)
    await Promise.all([p1, p2])
    expect(getLibraryFileContentState(imported.file.id)).toMatchObject({
      status: 'completed',
      attemptCount: 1
    })
    expect(eventLog.filter((event) => event.status === 'processing')).toHaveLength(1)
    expect(eventLog.filter((event) => event.status === 'completed')).toHaveLength(1)

    // 已完成后重复 enqueue 不会再次领取任务
    enqueueLibraryParse(imported.file.id)
    await processLibraryParseQueue()
    expect(getLibraryFileContentState(imported.file.id).attemptCount).toBe(1)

    // 模拟应用关闭时任务停在 processing：重启恢复为 pending 并自动继续解析
    const secondSource = writeSource('中断恢复.txt', '中断后恢复内容')
    const second = await importLibraryFile({ folderId: folder.id, sourcePath: secondSource }, rootDir)
    // 注意：configured 期间 enqueue 已调度，等当前队列清空后再手动改成 processing
    await processLibraryParseQueue()
    expect(getLibraryFile(second.file.id).parseStatus).toBe('completed')
    const now = new Date().toISOString()
    holder.db
      .prepare("UPDATE library_file_contents SET status = 'processing', started_at = ?, completed_at = NULL WHERE file_id = ?")
      .run(now, second.file.id)
    resetLibraryFileContentForParse(second.file.id, { force: true })
    expect(getLibraryFileContentState(second.file.id).status).toBe('pending')
    // 再次手动设置为 processing，然后交给 startLibraryParser 恢复
    holder.db
      .prepare("UPDATE library_file_contents SET status = 'processing', started_at = ? WHERE file_id = ?")
      .run(now, second.file.id)
    eventLog = []
    startLibraryParser()
    await waitFor(() => getLibraryFile(second.file.id).parseStatus === 'completed')
    const recoveredState = getLibraryFileContentState(second.file.id)
    expect(recoveredState.status).toBe('completed')
    expect(recoveredState.checksum).toBe(second.file.checksum)
    const recoveredPreview = await getLibraryFilePreview(second.file.id, rootDir)
    expect(recoveredPreview.content).toBe('中断后恢复内容')
  })
})

describe('安全校验', () => {
  it('拒绝受管目录内源文件、非法路径、无效 ID 与路径穿越', async () => {
    const folder = createFolder({ name: '安全' })
    const insideRoot = path.join(rootDir, 'files', 'managed.txt')
    mkdirSync(path.dirname(insideRoot), { recursive: true })
    writeFileSync(insideRoot, 'managed')
    await expect(importLibraryFile({ folderId: folder.id, sourcePath: insideRoot }, rootDir)).rejects.toThrow(
      /受管存储目录导入/
    )
    await expect(
      importLibraryFile({ folderId: folder.id, sourcePath: 'bad\0path.txt' }, rootDir)
    ).rejects.toThrow(/不合法/)
    await expect(
      importLibraryFile({ folderId: 'not-a-folder', sourcePath: writeSource('ok.txt', 'ok') }, rootDir)
    ).rejects.toThrow(/不存在或已删除/)

    expect(() => normalizeStorageKey('../evil.txt')).toThrow(/非法片段/)
    expect(() => normalizeStorageKey('/etc/passwd')).toThrow(/相对路径/)
    expect(() => normalizeStorageKey('C:\\evil.txt')).toThrow(/相对路径/)
    expect(() => normalizeStorageKey('files//v1.txt')).toThrow(/非法片段/)
    expect(() => resolveStoragePath('files/x/../../evil', rootDir)).toThrow()
    expect(() => resolveStoragePath('files/x/v1.txt', 'relative/root')).toThrow(/绝对路径/)

    expect(() => getLibraryFile('../../etc/passwd')).toThrow(/不存在或已删除|不合法/)
    await expect(getLibraryFilePreview('not-existing-file-id', rootDir)).rejects.toThrow(/不存在或已删除|不合法/)
    await expect(resolveLibraryFileForSystemOpen('forged-file-id', rootDir)).rejects.toThrow(/不存在或已删除|不合法/)
    await expect(copyLibraryFile({ fileId: 'not-existing-file-id', folderId: folder.id }, rootDir)).rejects.toThrow()
    await expect(
      copyLibraryFile({ fileId: 'not-existing-file-id', folderId: '../folder' }, rootDir)
    ).rejects.toThrow()
    expect(listFolderSummaries().find((item) => item.id === folder.id)).toMatchObject({ directFileCount: 0 })
  })
})

describe('第 9 阶段：关键文件操作审计记录', () => {
  it('导入、重命名、移动、软删除成功与导入失败均产生审计记录，且不记录文件正文', async () => {
    const auditDir = path.join(dir, 'audit-records')
    setAuditDirOverrideForTest(auditDir)
    try {
      const folder = createFolder({ name: '审计目录' })
      const source = writeSource('secret-plan.txt', 'TOP-SECRET-FILE-CONTENT')
      const imported = await importLibraryFile({ folderId: folder.id, sourcePath: source }, rootDir)
      renameLibraryFileService(imported.file.id, '改名后.txt')
      moveLibraryFileService(imported.file.id, folder.id)
      deleteLibraryFileService(imported.file.id)
      await expect(
        importLibraryFile({ folderId: folder.id, sourcePath: path.join(dir, 'missing-file.txt') }, rootDir)
      ).rejects.toThrow(/不存在|无法访问/)

      const files = readdirSync(auditDir).filter((name) => name.endsWith('.jsonl'))
      expect(files.length).toBeGreaterThan(0)
      const raw = readFileSync(path.join(auditDir, files[0]!), 'utf8')
      const records = raw.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
      const ops = records.map((item) => item.operation)
      expect(ops).toEqual(
        expect.arrayContaining([
          'library.file.import',
          'library.file.rename',
          'library.file.move',
          'library.file.soft-delete'
        ])
      )
      const importSuccess = records.find((item) => item.operation === 'library.file.import' && item.result === 'success')
      expect(importSuccess).toMatchObject({ objectId: imported.file.id, businessId: folder.id })
      const importFailure = records.find((item) => item.operation === 'library.file.import' && item.result === 'failure')
      expect(importFailure?.error).toEqual(expect.stringMatching(/不存在|无法访问/))
      expect(raw).not.toContain('TOP-SECRET-FILE-CONTENT')
    } finally {
      setAuditDirOverrideForTest(null)
    }
  })
})