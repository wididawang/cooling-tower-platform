import { createHash } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  assertStoredFileValid,
  cleanupStaleLibraryStaging,
  copyStoredFileToNew,
  exportStoredFileToPath,
  getStoredFilePath,
  readDerivedText,
  readStoredFileBuffer,
  removeStoredFileQuietly,
  sha256File,
  storeImportedFile,
  writeDerivedText
} from '@features/library/main/libraryStorage'
import {
  buildDerivedKey,
  buildFileStorageKey,
  extensionFromFileName,
  normalizeStorageKey,
  resolveStoragePath
} from '@features/library/main/libraryPaths'

let dir: string
let rootDir: string
let sourceDir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-library-storage-'))
  rootDir = path.join(dir, 'data', 'library')
  sourceDir = path.join(dir, 'sources')
  mkdirSync(sourceDir, { recursive: true })
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('资料库受管文件存储', () => {
  it('导入文件只复制到受管目录，校验大小与 SHA-256，原文件保持原样', async () => {
    const source = path.join(sourceDir, '技术方案（最终版）.PDF')
    const content = Buffer.from('冷却塔技术方案正文 %PDF-test-content', 'utf8')
    writeFileSync(source, content)
    const sourceHash = createHash('sha256').update(content).digest('hex')

    const stored = await storeImportedFile(source, { rootDir })

    expect(stored.fileName).toBe('技术方案（最终版）.PDF')
    expect(stored.extension).toBe('pdf')
    expect(stored.mimeType).toBe('application/pdf')
    expect(stored.fileSize).toBe(content.length)
    expect(stored.checksum).toBe(sourceHash)
    expect(stored.storageKey).toMatch(/^files\/[A-Za-z0-9-]+\/v1\.pdf$/)
    expect(stored.storagePath.startsWith(path.resolve(rootDir))).toBe(true)
    expect(existsSync(stored.storagePath)).toBe(true)
    expect(readFileSync(stored.storagePath)).toEqual(content)
    // 用户源文件原封不动
    expect(readFileSync(source)).toEqual(content)
    expect(existsSync(source)).toBe(true)
    // staging 不残留
    const stagingDir = path.join(rootDir, '.staging')
    expect(existsSync(stagingDir) ? readdirSync(stagingDir) : []).toEqual([])
    expect(await sha256File(stored.storagePath)).toBe(sourceHash)

    await expect(assertStoredFileValid(stored.storageKey, { fileSize: stored.fileSize, checksum: stored.checksum }, rootDir)).resolves.toBeUndefined()
    await expect(
      assertStoredFileValid(stored.storageKey, { fileSize: stored.fileSize, checksum: 'f'.repeat(64) }, rootDir)
    ).rejects.toThrow(/checksum/)
    expect((await readStoredFileBuffer(stored.storageKey, rootDir)).toString('utf8')).toBe(content.toString('utf8'))
  })

  it('同一 fileId 的新版本存到不同存储路径，不覆盖旧版本', async () => {
    const first = path.join(sourceDir, 'v1.txt')
    const second = path.join(sourceDir, 'v2.txt')
    writeFileSync(first, '第一版内容', 'utf8')
    writeFileSync(second, '第二版内容-加长一些', 'utf8')

    const v1 = await storeImportedFile(first, { rootDir })
    const v2 = await storeImportedFile(second, { rootDir, fileId: v1.fileId, versionNumber: 2, fileName: v1.fileName })

    expect(v2.fileId).toBe(v1.fileId)
    expect(v2.storageKey).not.toBe(v1.storageKey)
    expect(v2.storageKey).toMatch(/\/v2\.txt$/)
    expect(readFileSync(v1.storagePath, 'utf8')).toBe('第一版内容')
    expect(readFileSync(v2.storagePath, 'utf8')).toBe('第二版内容-加长一些')
    expect(v2.checksum).not.toBe(v1.checksum)

    // 已存在版本拒绝覆盖
    await expect(
      storeImportedFile(first, { rootDir, fileId: v1.fileId, versionNumber: 2, fileName: v1.fileName })
    ).rejects.toThrow(/拒绝覆盖/)
  })

  it('拒绝导入文件夹、不存在的源文件；文件夹/大小校验失败报明确错误', async () => {
    await expect(storeImportedFile(sourceDir, { rootDir })).rejects.toThrow(/只能导入文件/)
    await expect(storeImportedFile(path.join(sourceDir, '不存在.pdf'), { rootDir })).rejects.toThrow(/不存在或无法访问/)
  })

  it('存储路径禁止越界：..、绝对路径、盘符都被拒绝；合法键能解析到根目录内', () => {
    for (const bad of ['../escape.txt', 'files/../../escape.txt', '/etc/passwd', 'C:/Windows/x', 'C:\\x', '']) {
      expect(() => normalizeStorageKey(bad), bad).toThrow()
    }
    expect(normalizeStorageKey('files\\abc\\v1.pdf')).toBe('files/abc/v1.pdf')
    const target = resolveStoragePath('files/foo/v1.txt', rootDir)
    expect(target.startsWith(path.resolve(rootDir))).toBe(true)
    expect(() => resolveStoragePath('../outside.txt', rootDir)).toThrow()
    expect(() => resolveStoragePath('files/a/v1.txt', 'relative-root')).toThrow(/绝对路径/)
  })

  it('文件 ID、扩展名与派生键规则安全', () => {
    expect(extensionFromFileName('报告.PDF')).toBe('pdf')
    expect(extensionFromFileName('无扩展名')).toBe('bin')
    expect(extensionFromFileName('危险.扩展名!')).toBe('bin')
    expect(() => buildFileStorageKey('../evil', 1, 'pdf')).toThrow(/ID 不合法/)
    expect(() => buildFileStorageKey('12345678-abcd-1234-abcd-1234567890ab', 0, 'pdf')).toThrow(/版本号/)
    expect(buildDerivedKey('12345678-abcd-1234-abcd-1234567890ab', 'a'.repeat(64))).toBe(
      `derived/12345678-abcd-1234-abcd-1234567890ab.${'a'.repeat(16)}.txt`
    )
    expect(() => buildDerivedKey('12345678-abcd-1234-abcd-1234567890ab', 'bad')).toThrow(/校验值/)
  })

  it('清理受管文件只删存储副本，不影响用户原文件', async () => {
    const source = path.join(sourceDir, 'keep-me.txt')
    writeFileSync(source, 'original', 'utf8')
    const stored = await storeImportedFile(source, { rootDir })
    await removeStoredFileQuietly(stored.storageKey, rootDir)
    expect(existsSync(getStoredFilePath(stored.storageKey, rootDir))).toBe(false)
    expect(readFileSync(source, 'utf8')).toBe('original')
  })

  it('复制受管文件生成独立副本并校验 SHA-256；错误校验值/越界键被拒绝', async () => {
    const source = path.join(sourceDir, '源文件.txt')
    writeFileSync(source, '复制内容', 'utf8')
    const stored = await storeImportedFile(source, { rootDir })
    const newFileId = '12345678-abcd-1234-abcd-1234567890ab'
    const copied = await copyStoredFileToNew(stored.storageKey, {
      rootDir,
      fileId: newFileId,
      versionNumber: 1,
      fileName: '源文件 - 副本.txt',
      expectedChecksum: stored.checksum,
      expectedSize: stored.fileSize
    })
    expect(copied.storageKey).toBe(`files/${newFileId}/v1.txt`)
    expect(copied.storageKey).not.toBe(stored.storageKey)
    expect(copied.checksum).toBe(stored.checksum)
    expect(readFileSync(copied.storagePath, 'utf8')).toBe('复制内容')
    expect(readFileSync(stored.storagePath, 'utf8')).toBe('复制内容')

    await expect(
      copyStoredFileToNew(stored.storageKey, {
        rootDir,
        fileId: newFileId,
        versionNumber: 1,
        fileName: '再次复制.txt',
        expectedChecksum: stored.checksum
      })
    ).rejects.toThrow(/拒绝覆盖/)
    await expect(
      copyStoredFileToNew(stored.storageKey, {
        rootDir,
        fileId: '12345678-abcd-1234-abcd-1234567890ac',
        versionNumber: 1,
        fileName: '校验失败.txt',
        expectedChecksum: 'f'.repeat(64)
      })
    ).rejects.toThrow(/SHA-256|校验/)
    await expect(
      copyStoredFileToNew('../escape.txt', {
        rootDir,
        fileId: newFileId,
        versionNumber: 2,
        fileName: '越界.txt'
      })
    ).rejects.toThrow()
  })

  it('导出受管文件校验完整性且禁止覆盖受管目录内位置；派生文本原子读写', async () => {
    const source = path.join(sourceDir, '导出.txt')
    writeFileSync(source, '导出内容', 'utf8')
    const stored = await storeImportedFile(source, { rootDir })
    const target = path.join(dir, 'export', '导出.txt')
    await exportStoredFileToPath(stored.storageKey, target, { fileSize: stored.fileSize, checksum: stored.checksum }, rootDir)
    expect(readFileSync(target, 'utf8')).toBe('导出内容')
    expect(existsSync(stored.storagePath)).toBe(true)
    await expect(
      exportStoredFileToPath(
        stored.storageKey,
        path.join(rootDir, 'files', 'bad-target.txt'),
        { fileSize: stored.fileSize, checksum: stored.checksum },
        rootDir
      )
    ).rejects.toThrow(/受管存储目录内/)
    await expect(
      exportStoredFileToPath(stored.storageKey, target, { fileSize: stored.fileSize, checksum: 'f'.repeat(64) }, rootDir)
    ).rejects.toThrow(/checksum/)

    const derivedKey = buildDerivedKey('12345678-abcd-1234-abcd-1234567890ab', 'a'.repeat(64))
    await writeDerivedText(derivedKey, '解析文本', rootDir)
    expect(await readDerivedText(derivedKey, rootDir)).toBe('解析文本')
    expect(await readDerivedText('derived/missing.txt', rootDir)).toBeNull()
  })

  it('第 9.1 阶段：只清理能确认归属且所属进程已退出的 .staging 暂存文件；无法确认归属的一律保留并给出原因', async () => {
    const source = path.join(sourceDir, '已导入.txt')
    writeFileSync(source, '已落位内容', 'utf8')
    const stored = await storeImportedFile(source, { rootDir })
    const stagingDir = path.join(rootDir, '.staging')
    const pendingDir = path.join(rootDir, '.pending')
    mkdirSync(stagingDir, { recursive: true })
    mkdirSync(pendingDir, { recursive: true })

    const deadFileId = '11111111-1111-4111-8111-111111111111'
    const aliveFileId = '22222222-2222-4222-8222-222222222222'
    const deadStaging = `${deadFileId}-v1-aaaaaaaa.part`
    const aliveStaging = `${aliveFileId}-v1-bbbbbbbb.part`
    writeFileSync(path.join(stagingDir, deadStaging), 'half-written')
    writeFileSync(path.join(stagingDir, aliveStaging), 'still-maybe-used')
    writeFileSync(path.join(stagingDir, 'crashed-v1.part'), 'legacy-unknown')

    const task = (taskId: string, fileId: string, pid: number): Record<string, unknown> => ({
      version: 1,
      taskId,
      operation: 'import',
      fileId,
      versionNumber: 1,
      storageKey: `files/${fileId}/v1.txt`,
      folderId: 'folder-1',
      state: 'writing',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      pid
    })
    // 999999 不是本机存在的进程，模拟上次异常退出遗留的任务登记
    writeFileSync(path.join(pendingDir, 'task-dead.json'), JSON.stringify(task('task-dead', deadFileId, 999999)), 'utf8')
    // 父进程 PID 仍存活，模拟“可能仍在使用 / PID 被复用，无法确认”
    writeFileSync(path.join(pendingDir, 'task-alive.json'), JSON.stringify(task('task-alive', aliveFileId, process.ppid)), 'utf8')

    const result = await cleanupStaleLibraryStaging(rootDir)
    expect(result.removed).toBe(1)
    expect(readdirSync(stagingDir).sort()).toEqual(['crashed-v1.part', aliveStaging].sort())
    expect(existsSync(path.join(stagingDir, deadStaging))).toBe(false)
    expect(result.kept.find((item) => item.name === aliveStaging)?.reason).toContain('无法确认')
    expect(result.kept.find((item) => item.name === 'crashed-v1.part')?.reason).toContain('没有对应的有效任务登记')
    // 不删除已落位受管文件
    expect(existsSync(stored.storagePath)).toBe(true)
    expect(readFileSync(stored.storagePath, 'utf8')).toBe('已落位内容')
  })
})