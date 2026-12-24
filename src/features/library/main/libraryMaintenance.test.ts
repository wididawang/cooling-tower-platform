import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown as ShimDb }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import { runLibraryMaintenance, scheduleLibraryMaintenance } from './libraryMaintenance'
import { scanLibraryStorageHealth } from './libraryHealth'

let dir: string
let rootDir: string
let db: ShimDb

const KNOWN_FILE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ORPHAN_FILE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const DEAD_FILE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const MISSING_FILE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

function touch(file: string, content = 'x'): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, content, 'utf8')
}

function pendingTask(taskId: string, fileId: string, state: string, pid: number): void {
  touch(
    path.join(rootDir, '.pending', `${taskId}.json`),
    JSON.stringify({
      version: 1,
      taskId,
      operation: 'import',
      fileId,
      versionNumber: 1,
      storageKey: `files/${fileId}/v1.txt`,
      folderId: 'folder-1',
      state,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      pid
    })
  )
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-library-maintenance-'))
  rootDir = path.join(dir, 'library')
  mkdirSync(rootDir, { recursive: true })
  db = new ShimDb(path.join(dir, 'test.db'))
  applyMigrations(db)
  holder.db = db
  db.prepare(
    `INSERT INTO library_folders (id, parent_id, name, created_at, updated_at, deleted_at) VALUES ('folder-1', NULL, '资料', 't', 't', NULL)`
  ).run()
  db.prepare(
    `INSERT INTO library_files (id, folder_id, name, extension, mime_type, file_size, checksum, storage_key, created_at, updated_at, deleted_at)
     VALUES (?, 'folder-1', 'a.txt', 'txt', 'text/plain', 1, 'abc', ?, 't', 't', NULL)`
  ).run(KNOWN_FILE_ID, `files/${KNOWN_FILE_ID}/v1.txt`)
  touch(path.join(rootDir, 'files', KNOWN_FILE_ID, 'v1.txt'), 'known')
})

afterEach(() => {
  holder.db = null as unknown as ShimDb
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('第 9.1 阶段：资料库启动后台维护', () => {
  it('调度立即返回，扫描在窗口创建之后的后台执行，不阻塞调用方', async () => {
    const logs: string[] = []
    let done = false
    const started = Date.now()
    scheduleLibraryMaintenance({
      rootDir,
      isDbReady: () => true,
      hasStorageKey: () => false,
      log: {
        info: (message) => {
          logs.push(message)
          if (message.includes('一致性检查')) done = true
        },
        warn: (message) => logs.push(message)
      },
      schedule: (task) => {
        setTimeout(task, 0)
      }
    })
    // 调度调用本身只排任务，不同步扫描
    expect(Date.now() - started).toBeLessThan(50)
    expect(done).toBe(false)

    const deadline = Date.now() + 5000
    while (!done && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(done).toBe(true)
    expect(logs.some((line) => line.includes('健康扫描进度'))).toBe(true)
  })

  it('按 暂存清理 → Pending 恢复 → 只读健康扫描 顺序执行：清理死进程暂存、识别待认领、报告孤立文件', async () => {
    // 死进程遗留的暂存文件（有对应的 writing 登记，pid 不存在）
    const stagingDir = path.join(rootDir, '.staging')
    touch(path.join(stagingDir, `${DEAD_FILE_ID}-v1-aaaaaaaa.part`), 'half')
    pendingTask('task-dead', DEAD_FILE_ID, 'writing', 999999)
    // 数据库无记录但文件已落位 → 待认领
    touch(path.join(rootDir, 'files', ORPHAN_FILE_ID, 'v1.txt'), 'placed-not-committed')
    pendingTask('task-unclaimed', ORPHAN_FILE_ID, 'placed', 999998)
    // 文件不存在 → 清理无效登记
    pendingTask('task-missing', MISSING_FILE_ID, 'writing', 999997)

    const logs: string[] = []
    const report = await runLibraryMaintenance({
      rootDir,
      isDbReady: () => true,
      hasStorageKey: (key) => key === `files/${KNOWN_FILE_ID}/v1.txt`,
      log: { info: (message) => logs.push(message), warn: (message) => logs.push(message) }
    })

    expect(report.staging.removed).toBe(1)
    expect(report.pending.cleaned).toBe(2)
    expect(report.pending.unclaimed.map((task) => task.storageKey)).toEqual([`files/${ORPHAN_FILE_ID}/v1.txt`])
    expect(report.pending.anomalies).toEqual([])
    // 待认领文件保留在磁盘上，Pending 登记保留并标记 unclaimed；被清理的登记已移除
    expect(readdirSync(path.join(rootDir, '.pending')).sort()).toEqual(['task-unclaimed.json'])
    expect(readdirSync(path.join(rootDir, 'files', ORPHAN_FILE_ID))).toEqual(['v1.txt'])
    expect(readdirSync(stagingDir)).toEqual([])

    expect(report.health).not.toBeNull()
    expect(report.health!.orphanFiles).toEqual([`files/${ORPHAN_FILE_ID}/v1.txt`])
    expect(report.health!.missingFiles).toEqual([])
    expect(report.health!.unclaimedFiles).toEqual([`files/${ORPHAN_FILE_ID}/v1.txt`])
    expect(report.health!.pendingTasks).toBe(1)
    expect(report.progress.some((item) => item.stage === 'files')).toBe(true)
    expect(report.progress.some((item) => item.stage === 'pending')).toBe(true)
    expect(logs.some((line) => line.includes('待认领'))).toBe(true)
    expect(logs.some((line) => line.includes('暂存文件'))).toBe(true)
  })

  it('数据库未就绪时跳过 Pending 恢复与健康检查，但暂存清理仍执行且不动 Pending 登记', async () => {
    touch(path.join(rootDir, '.staging', `${DEAD_FILE_ID}-v1-bbbbbbbb.part`), 'half')
    pendingTask('task-dead', DEAD_FILE_ID, 'writing', 999999)
    const logs: string[] = []
    const report = await runLibraryMaintenance({
      rootDir,
      isDbReady: () => false,
      hasStorageKey: () => false,
      log: { info: (message) => logs.push(message), warn: (message) => logs.push(message) }
    })
    expect(report.staging.removed).toBe(1)
    expect(report.pending).toEqual({ cleaned: 0, unclaimed: [], anomalies: [] })
    expect(report.health).toBeNull()
    expect(readdirSync(path.join(rootDir, '.pending'))).toEqual(['task-dead.json'])
    expect(logs.some((line) => line.includes('数据库未就绪'))).toBe(true)
  })

  it('Pending 恢复出错不影响正常业务启动：记录异常并继续完成健康扫描', async () => {
    touch(path.join(rootDir, 'files', ORPHAN_FILE_ID, 'v1.txt'), 'placed-not-committed')
    pendingTask('task-unclaimed', ORPHAN_FILE_ID, 'placed', 999998)
    const logs: string[] = []
    const report = await runLibraryMaintenance({
      rootDir,
      isDbReady: () => true,
      hasStorageKey: () => {
        throw new Error('database is locked')
      },
      log: { info: (message) => logs.push(message), warn: (message) => logs.push(message) }
    })
    expect(report.pending.anomalies).toHaveLength(1)
    expect(report.pending.unclaimed).toEqual([])
    expect(readdirSync(path.join(rootDir, '.pending'))).toEqual(['task-unclaimed.json'])
    expect(report.health).not.toBeNull()
    expect(report.health!.orphanFiles).toEqual([`files/${ORPHAN_FILE_ID}/v1.txt`])
    expect(logs.some((line) => line.includes('异常'))).toBe(true)
  })
})

describe('第 9.1 阶段：健康扫描分批与内部目录隔离', () => {
  it('分批扫描会多次上报进度并让出事件循环；.staging/.pending 不当作普通资料库文件', async () => {
    for (let index = 0; index < 30; index += 1) {
      touch(path.join(rootDir, 'files', KNOWN_FILE_ID, `extra-${index}.txt`), 'x')
    }
    touch(path.join(rootDir, '.staging', 'ignored.part'), 'x')
    touch(path.join(rootDir, '.pending', 'ignored.json'), '{}')
    touch(path.join(rootDir, 'derived', 'orphan-derived.txt'), 'x')
    const progress: Array<{ stage: string; scanned: number }> = []
    const report = await scanLibraryStorageHealth(rootDir, {
      yieldEvery: 10,
      onProgress: (item) => progress.push(item)
    })
    expect(progress.filter((item) => item.stage === 'files').length).toBeGreaterThan(1)
    expect(progress.some((item) => item.stage === 'derived')).toBe(true)
    expect(progress.some((item) => item.stage === 'pending')).toBe(true)
    // 只有 files/ 与 derived/ 被扫描，内部目录不算孤立文件
    expect(report.orphanFiles.every((key) => key.startsWith('files/'))).toBe(true)
    expect(report.orphanFiles.some((key) => key.includes('.staging') || key.includes('.pending'))).toBe(false)
    expect(report.orphanDerived).toEqual(['derived/orphan-derived.txt'])
    expect(report.pendingTasks).toBe(1)
  })
})