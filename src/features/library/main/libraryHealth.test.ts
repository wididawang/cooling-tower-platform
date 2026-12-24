import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown as ShimDb }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import { scanLibraryStorageHealth } from './libraryHealth'

let dir: string
let rootDir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-library-health-'))
  rootDir = path.join(dir, 'library')
  mkdirSync(path.join(rootDir, 'files', 'f-1'), { recursive: true })
  mkdirSync(path.join(rootDir, 'derived'), { recursive: true })
  db = new ShimDb(path.join(dir, 'test.db'))
  applyMigrations(db)
  holder.db = db
  db.prepare(
    `INSERT INTO library_folders (id, parent_id, name, created_at, updated_at, deleted_at) VALUES ('folder-1', NULL, '资料', 't', 't', NULL)`
  ).run()
  db.prepare(
    `INSERT INTO library_files (id, folder_id, name, extension, mime_type, file_size, checksum, storage_key, created_at, updated_at, deleted_at)
     VALUES ('file-1', 'folder-1', 'a.txt', 'txt', 'text/plain', 1, 'abc', 'files/f-1/v1.txt', 't', 't', NULL)`
  ).run()
  writeFileSync(path.join(rootDir, 'files', 'f-1', 'v1.txt'), 'known')
})

afterEach(() => {
  holder.db = null as unknown as ShimDb
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('第 9 阶段任务 E：资料库磁盘与数据库一致性只读检查', () => {
  it('识别未登记受管文件、数据库引用缺失文件和未登记解析文本，不修改或删除任何文件', async () => {
    mkdirSync(path.join(rootDir, 'files', 'orphan-id'), { recursive: true })
    writeFileSync(path.join(rootDir, 'files', 'orphan-id', 'v1.txt'), 'orphan-content')
    writeFileSync(path.join(rootDir, 'derived', 'orphan.txt'), 'orphan-derived')
    const report = await scanLibraryStorageHealth(rootDir)
    expect(report.orphanFiles).toEqual(['files/orphan-id/v1.txt'])
    expect(report.orphanDerived).toEqual(['derived/orphan.txt'])
    expect(report.missingFiles).toEqual([])
    expect(report.knownFiles).toBe(1)
    expect(report.onDiskFiles).toBe(2)
    // 只读检查，不做删除
    expect((await scanLibraryStorageHealth(rootDir)).orphanFiles).toEqual(['files/orphan-id/v1.txt'])
  })
})