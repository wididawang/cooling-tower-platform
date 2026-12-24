import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown as ShimDb }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import {
  createImportJob,
  pauseImportJob,
  recoverInterruptedImportJobs,
  resetLibraryImportJobStateForTest,
  retryFailedImportItems,
  startImportJob
} from './libraryImportJob'
import { getImportJob, listImportJobFailedItems, listImportJobs, setImportJobStatus } from './libraryImportRepo'
import { listAllLibraryFiles, listFolders, MAX_LIBRARY_FOLDER_DEPTH } from './libraryRepo'
import { configureLibraryParser, processLibraryParseQueue, resetLibraryParserStateForTest } from './libraryParser'
import { setAuditDirOverrideForTest } from '@main/utils/auditLog'
import type { LibraryImportJob } from '../types'

let dir: string
let rootDir: string
let sourceDir: string

function writeFile(base: string, relativePath: string, content: string | Buffer): string {
  const target = path.join(base, ...relativePath.split('/'))
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, content)
  return target
}

async function waitForJob(jobId: string): Promise<LibraryImportJob> {
  for (let index = 0; index < 600; index += 1) {
    const job = getImportJob(jobId)
    if (job.status !== 'running') return job
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('等待导入任务结束超时')
}

beforeEach(() => {
  resetLibraryParserStateForTest()
  resetLibraryImportJobStateForTest()
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-library-import-job-'))
  rootDir = path.join(dir, 'library-storage')
  sourceDir = path.join(dir, '外部资料', '冷却塔')
  mkdirSync(rootDir, { recursive: true })
  mkdirSync(sourceDir, { recursive: true })
  const db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
  setAuditDirOverrideForTest(path.join(dir, 'audit-records'))
  configureLibraryParser({ getRootDir: () => rootDir, onUpdate: () => undefined, onLog: () => undefined })
})

afterEach(async () => {
  try {
    await processLibraryParseQueue().catch(() => undefined)
  } catch {
    /* ignore */
  }
  resetLibraryParserStateForTest()
  resetLibraryImportJobStateForTest()
  setAuditDirOverrideForTest(null)
  try {
    holder.db?.close()
  } catch {
    /* ignore */
  }
  rmSync(dir, { recursive: true, force: true })
})

describe('第 11 阶段：批量导入任务（整夹导入任务化）', () => {
  it('深层目录（导入根+10 层=11 级）可建树并导入，文件进入受管资料库', async () => {
    expect(MAX_LIBRARY_FOLDER_DEPTH).toBe(12)
    const deepDir = Array.from({ length: 10 }, (_, index) => `L${index + 1}`).join('/')
    writeFile(sourceDir, `${deepDir}/deep.txt`, '深层文件内容：填料厚度 300mm')
    writeFile(sourceDir, '根说明.txt', 'root-note')

    const { job, reused } = await createImportJob({ sourceRoot: sourceDir, targetParentId: null }, rootDir)
    expect(reused).toBe(false)
    expect(job.status).toBe('pending')
    expect(job.totalFolders).toBe(10)
    expect(job.totalFiles).toBe(2)
    expect(job.skippedCount).toBe(0)

    const started = await startImportJob(job.id, rootDir)
    expect(started.status).toBe('running')
    const done = await waitForJob(job.id)
    expect(done.status).toBe('completed')
    expect(done.importedCount).toBe(2)
    expect(done.failedCount).toBe(0)
    expect(done.pendingCount).toBe(0)
    expect(done.duplicateCount).toBe(0)

    expect(listAllLibraryFiles().map((file) => file.name).sort()).toEqual(['deep.txt', '根说明.txt'])
    const folders = listFolders()
    const deepest = folders.find((folder) => folder.name === 'L10')
    expect(deepest).toBeTruthy()
    let depth = 1
    let cursor = deepest!
    while (cursor.parentId) {
      cursor = folders.find((folder) => folder.id === cursor.parentId)!
      depth += 1
    }
    // 导入根文件夹 1 级 + 原目录 10 级 = 11 级
    expect(depth).toBe(11)
    const deepFile = listAllLibraryFiles().find((file) => file.name === 'deep.txt')!
    const owner = folders.find((folder) => folder.id === deepFile.folderId)!
    expect(owner.name).toBe('L10')
  })

  it('内容重复只标记不跳过：同内容两个文件都导入，duplicateCount=1', async () => {
    writeFile(sourceDir, 'a.txt', 'same-content')
    writeFile(sourceDir, 'b.txt', 'same-content')
    const { job } = await createImportJob({ sourceRoot: sourceDir, targetParentId: null }, rootDir)
    await startImportJob(job.id, rootDir)
    const done = await waitForJob(job.id)
    expect(done.status).toBe('completed')
    expect(done.importedCount).toBe(2)
    expect(done.duplicateCount).toBe(1)
    expect(done.failedCount).toBe(0)
    expect(listAllLibraryFiles()).toHaveLength(2)
    const names = listAllLibraryFiles().map((file) => file.name)
    expect(names).toContain('a.txt')
    expect(names).toContain('b.txt')
  })

  it('暂停后继续断点续跑：已导入的不重复导入，全部完成且同源任务复用', async () => {
    for (let index = 1; index <= 4; index += 1) writeFile(sourceDir, `file-${index}.txt`, `content-${index}`)
    const { job } = await createImportJob({ sourceRoot: sourceDir, targetParentId: null }, rootDir)
    await startImportJob(job.id, rootDir)
    const paused = await pauseImportJob(job.id)
    expect(paused.status).toBe('paused')
    expect(paused.importedCount + paused.failedCount + paused.pendingCount).toBe(4)
    expect(paused.importedCount).toBeLessThan(4)

    // 暂停状态下对同一来源目录再次建任务 → 复用原任务，不新建
    const again = await createImportJob({ sourceRoot: sourceDir, targetParentId: null }, rootDir)
    expect(again.reused).toBe(true)
    expect(again.job.id).toBe(job.id)
    expect(listImportJobs()).toHaveLength(1)

    await startImportJob(job.id, rootDir)
    const done = await waitForJob(job.id)
    expect(done.status).toBe('completed')
    expect(done.importedCount).toBe(4)
    expect(done.failedCount).toBe(0)
    expect(done.pendingCount).toBe(0)
    const files = listAllLibraryFiles()
    expect(files).toHaveLength(4)
    // 续跑不会把已导入的文件再次导入成重名副本
    expect(files.some((file) => /\(\d+\)/.test(file.name))).toBe(false)

    // 已完成任务再次 start 不重复处理
    const reopened = await startImportJob(job.id, rootDir)
    expect(reopened.status).toBe('completed')
    expect(listAllLibraryFiles()).toHaveLength(4)
  })

  it('模拟进程中断：running 任务启动后改为 paused，可继续跑完剩余条目', async () => {
    writeFile(sourceDir, 'one.txt', 'one')
    writeFile(sourceDir, 'two.txt', 'two')
    const { job } = await createImportJob({ sourceRoot: sourceDir, targetParentId: null }, rootDir)
    // 模拟上次进程退出时数据库里仍是 running
    setImportJobStatus(job.id, 'running', { stampStart: true })
    const interrupted = recoverInterruptedImportJobs()
    expect(interrupted).toHaveLength(1)
    expect(interrupted[0]!.status).toBe('paused')
    expect(interrupted[0]!.lastError).toContain('中断')
    expect(interrupted[0]!.pendingCount).toBe(2)

    await startImportJob(job.id, rootDir)
    const done = await waitForJob(job.id)
    expect(done.status).toBe('completed')
    expect(done.importedCount).toBe(2)
    expect(done.failedCount).toBe(0)
    expect(done.pendingCount).toBe(0)
  })

  it('失败自动重试并记录原因，失败不计成功；恢复源文件后可重试失败项补齐', async () => {
    const missing = writeFile(sourceDir, 'a.txt', 'will-be-removed')
    writeFile(sourceDir, 'b.txt', 'b-content')
    const { job } = await createImportJob({ sourceRoot: sourceDir, targetParentId: null }, rootDir)
    unlinkSync(missing)

    await startImportJob(job.id, rootDir)
    const done = await waitForJob(job.id)
    expect(done.status).toBe('completed')
    expect(done.importedCount).toBe(1)
    expect(done.failedCount).toBe(1)
    expect(done.pendingCount).toBe(0)
    expect(done.totalFiles).toBe(2)
    expect(done.lastError).toContain('重试失败项')

    const failed = listImportJobFailedItems(job.id)
    expect(failed).toHaveLength(1)
    expect(failed[0]!.relativePath).toBe('a.txt')
    expect(failed[0]!.errorMessage).toMatch(/不存在或无法访问/)
    const row = holder.db.prepare(
      "SELECT attempts FROM library_import_items WHERE job_id = ? AND relative_path = 'a.txt'"
    ).get(job.id) as { attempts: number }
    expect(Number(row.attempts)).toBe(3)

    // 源文件恢复后点「重试失败项」：只处理失败条目，已成功的 b.txt 不重复导入
    writeFile(sourceDir, 'a.txt', 'a-recovered')
    const retried = await retryFailedImportItems(job.id, rootDir)
    expect(retried.status).toBe('running')
    const after = await waitForJob(job.id)
    expect(after.status).toBe('completed')
    expect(after.importedCount).toBe(2)
    expect(after.failedCount).toBe(0)
    expect(after.pendingCount).toBe(0)
    expect(after.lastError).toBeNull()
    const names = listAllLibraryFiles().map((file) => file.name).sort()
    expect(names).toEqual(['a.txt', 'b.txt'])
  })

  it('扫描不跟随目录联接点/符号链接：链接内容不进入任务也不进入资料库', async () => {
    const outside = path.join(dir, '外部秘密目录')
    mkdirSync(outside, { recursive: true })
    writeFile(outside, 'secret.txt', 'should-not-be-imported')
    writeFile(sourceDir, '正常文件.txt', 'normal-content')
    let linkCreated = false
    try {
      symlinkSync(outside, path.join(sourceDir, '链接目录'), 'junction')
      linkCreated = true
    } catch {
      linkCreated = false
    }

    const { job } = await createImportJob({ sourceRoot: sourceDir, targetParentId: null }, rootDir)
    expect(job.totalFiles).toBe(1)
    if (linkCreated) expect(job.skippedCount).toBe(1)
    await startImportJob(job.id, rootDir)
    const done = await waitForJob(job.id)
    expect(done.status).toBe('completed')
    expect(done.importedCount).toBe(1)
    const names = listAllLibraryFiles().map((file) => file.name)
    expect(names).toEqual(['正常文件.txt'])
    expect(names).not.toContain('secret.txt')
  })

  it('非法来源目录被拒绝（不存在、受管存储目录本身、空路径）', async () => {
    await expect(createImportJob({ sourceRoot: path.join(dir, '不存在目录'), targetParentId: null }, rootDir)).rejects.toThrow(
      /不存在或无法访问/
    )
    await expect(createImportJob({ sourceRoot: rootDir, targetParentId: null }, rootDir)).rejects.toThrow(/受管存储目录/)
    await expect(createImportJob({ sourceRoot: '   ', targetParentId: null }, rootDir)).rejects.toThrow(/不能为空/)
  })
})