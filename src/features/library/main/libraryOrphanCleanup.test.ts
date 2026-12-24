import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown as ShimDb }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import { cleanupOrphanLibraryFiles } from './libraryOrphanCleanup'
import { scanLibraryStorageHealth } from './libraryHealth'

const KNOWN_FILE_ID = '11111111-1111-4111-8111-111111111111'
const VERSION_FILE_ID = '22222222-2222-4222-8222-222222222222'
const ORPHAN_FILE_ID = '33333333-3333-4333-8333-333333333333'
const PENDING_FILE_ID = '44444444-4444-4444-8444-444444444444'

let dir: string
let rootDir: string
let db: ShimDb

function touch(file: string, content = 'x'): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, content, 'utf8')
}

function pendingTask(taskId: string, fileId: string): void {
  touch(
    path.join(rootDir, '.pending', `${taskId}.json`),
    JSON.stringify({
      version: 1,
      taskId,
      operation: 'import',
      fileId,
      versionNumber: 1,
      storageKey: `files/${fileId}/v1.ipt`,
      folderId: 'folder-1',
      state: 'unclaimed',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      pid: 12345
    })
  )
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-library-orphan-'))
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
  db.prepare(
    `INSERT INTO library_files (id, folder_id, name, extension, mime_type, file_size, checksum, storage_key, created_at, updated_at, deleted_at)
     VALUES (?, 'folder-1', 'b.txt', 'txt', 'text/plain', 1, 'def', ?, 't', 't', NULL)`
  ).run(VERSION_FILE_ID, `files/${VERSION_FILE_ID}/v1.old`)
  db.prepare(
    `INSERT INTO library_file_versions (id, file_id, version_number, checksum, storage_key, file_size, created_at)
     VALUES ('ver-2', ?, 2, 'def', ?, 1, 't')`
  ).run(VERSION_FILE_ID, `files/${VERSION_FILE_ID}/v2.txt`)
  touch(path.join(rootDir, 'files', KNOWN_FILE_ID, 'v1.txt'), 'known')
  touch(path.join(rootDir, 'files', VERSION_FILE_ID, 'v2.txt'), 'version')
  touch(path.join(rootDir, 'files', ORPHAN_FILE_ID, 'v1.ipt'), 'orphan')
  touch(path.join(rootDir, 'files', PENDING_FILE_ID, 'v1.ipt'), 'pending-placed')
  pendingTask('task-unclaimed', PENDING_FILE_ID)
})

afterEach(() => {
  holder.db = null as unknown as ShimDb
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('第 11B 前置修复：安全孤儿文件清理（只处理明确候选，逐项复核）', () => {
  const keys = [
    `files/${ORPHAN_FILE_ID}/v1.ipt`,
    `files/${KNOWN_FILE_ID}/v1.txt`,
    `files/${VERSION_FILE_ID}/v2.txt`,
    `files/${PENDING_FILE_ID}/v1.ipt`,
    'derived/some-file.txt',
    'files/55555555-5555-4555-8555-555555555555/v1.ipt',
    'files/../outside.txt'
  ]

  it('dryRun 只返回通过复核的候选，不删除任何文件', async () => {
    const report = await cleanupOrphanLibraryFiles({ rootDir, keys, confirm: false })
    expect(report.dryRun).toBe(true)
    expect(report.candidates).toEqual([`files/${ORPHAN_FILE_ID}/v1.ipt`])
    expect(report.removed).toEqual([])
    expect(existsSync(path.join(rootDir, 'files', ORPHAN_FILE_ID, 'v1.ipt'))).toBe(true)
    const reasons = Object.fromEntries(report.kept.map((item) => [item.key, item.reason]))
    expect(reasons[`files/${KNOWN_FILE_ID}/v1.txt`]).toContain('数据库仍有记录引用')
    expect(reasons[`files/${VERSION_FILE_ID}/v2.txt`]).toContain('数据库仍有记录引用')
    expect(reasons[`files/${PENDING_FILE_ID}/v1.ipt`]).toContain('Pending 登记')
    expect(reasons['derived/some-file.txt']).toContain('不是受管资料文件')
    expect(reasons['files/55555555-5555-4555-8555-555555555555/v1.ipt']).toContain('文件不存在')
    expect(reasons['files/../outside.txt']).toContain('不是受管资料文件')
  })

  it('confirm=true 只删除数据库未引用且无 Pending 登记的孤儿副本，保留有引用/待认领文件', async () => {
    const report = await cleanupOrphanLibraryFiles({ rootDir, keys, confirm: true })
    expect(report.dryRun).toBe(false)
    expect(report.removed).toEqual([`files/${ORPHAN_FILE_ID}/v1.ipt`])
    expect(existsSync(path.join(rootDir, 'files', ORPHAN_FILE_ID, 'v1.ipt'))).toBe(false)
    // 空出的 files/<fileId> 目录一并移除
    expect(existsSync(path.join(rootDir, 'files', ORPHAN_FILE_ID))).toBe(false)
    // 有引用与待认领的受管文件保持不动
    expect(existsSync(path.join(rootDir, 'files', KNOWN_FILE_ID, 'v1.txt'))).toBe(true)
    expect(existsSync(path.join(rootDir, 'files', VERSION_FILE_ID, 'v2.txt'))).toBe(true)
    expect(existsSync(path.join(rootDir, 'files', PENDING_FILE_ID, 'v1.ipt'))).toBe(true)
    expect(existsSync(path.join(rootDir, '.pending', 'task-unclaimed.json'))).toBe(true)
    // 清理后健康扫描不再报告已删除的孤儿文件；仍在待认领登记中的文件继续只报告保留
    const health = await scanLibraryStorageHealth(rootDir)
    expect(health.orphanFiles).toEqual([`files/${PENDING_FILE_ID}/v1.ipt`])
    expect(health.unclaimedFiles).toEqual([`files/${PENDING_FILE_ID}/v1.ipt`])
  })

  it('数据库无法查询时直接报错中止，不删除任何文件', async () => {
    holder.db = null as unknown as ShimDb
    await expect(cleanupOrphanLibraryFiles({ rootDir, keys, confirm: true })).rejects.toThrow(/中止清理/)
    expect(existsSync(path.join(rootDir, 'files', ORPHAN_FILE_ID, 'v1.ipt'))).toBe(true)
  })
})