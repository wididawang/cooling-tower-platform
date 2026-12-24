import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  db: null as unknown as Database.Database,
  backupDir: '',
  dbPath: '',
  dataDir: '',
  userData: '',
  settings: { rootDir: '', cadLibraryDir: '', backupKeep: 5 }
}))

vi.mock('electron', () => ({ app: { getPath: () => state.userData } }))
vi.mock('@main/utils/logger', () => ({ logger: { info: () => {}, warn: () => {}, error: () => {} } }))
vi.mock('@main/db', () => ({
  getDb: () => state.db,
  closeDb: () => {
    try {
      state.db.close()
    } catch {
      /* 恢复时连接可能已关闭 */
    }
  }
}))
vi.mock('@main/db/migrate', () => ({ maxMigrationVersion: async () => 44 }))
vi.mock('@main/utils/paths', () => ({
  getBackupDir: () => state.backupDir,
  getDbPath: () => state.dbPath,
  getLibraryStorageDir: () => path.join(state.dataDir, 'library')
}))
vi.mock('@features/settings/main/settingsService', () => ({
  getSettings: () => state.settings,
  getLegacyPathSettings: () => ({ libraryRoot: '', cadLibraryDir: '' })
}))

import { backupNow, readBackupManifest, backupFilesDir } from '@features/settings/main/backupService'
import { applyPendingRestore, scheduleRestore } from '@features/settings/main/restoreService'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-backup-consistency-'))
  state.backupDir = path.join(dir, 'backups')
  state.dbPath = path.join(dir, 'database', 'app.db')
  state.dataDir = path.join(dir, 'data')
  state.userData = state.dataDir
  mkdirSync(path.dirname(state.dbPath), { recursive: true })
  mkdirSync(state.dataDir, { recursive: true })
  mkdirSync(path.join(state.dataDir, 'library', 'files', 'f-1'), { recursive: true })
  writeFileSync(path.join(state.dataDir, 'library', 'files', 'f-1', 'v1.txt'), 'managed-library-content', 'utf8')
  const projectDir = path.join(dir, 'project-data')
  mkdirSync(projectDir, { recursive: true })
  writeFileSync(path.join(projectDir, 'plan.txt'), 'project-content', 'utf8')
  state.settings = { rootDir: projectDir, cadLibraryDir: '', backupKeep: 5 }

  const db = new Database(state.dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('wal_autocheckpoint = 0')
  db.exec(`
    CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
    INSERT INTO schema_migrations VALUES (44, '0044_library_usage_snapshots.sql', '2026-12-23T00:00:00.000Z');
    CREATE TABLE concurrency_test (id INTEGER PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE library_refs (id TEXT PRIMARY KEY, file_name TEXT NOT NULL);
    INSERT INTO library_refs VALUES ('ref-1', 'v1.txt');
  `)
  const seed = db.transaction(() => {
    const stmt = db.prepare('INSERT INTO concurrency_test (payload) VALUES (?)')
    for (let i = 1; i <= 800; i += 1) stmt.run(`wal-row-${i}-${'x'.repeat(64)}`)
  })
  seed()
  state.db = db
})

afterEach(() => {
  try {
    state.db.close()
  } catch {
    /* ignore */
  }
  rmSync(dir, { recursive: true, force: true })
})

describe('第 9 阶段任务 A：SQLite 在线备份在 WAL 未 checkpoint 且持续写入时的一致性', () => {
  it('WAL 未 checkpoint 时在线备份包含已提交数据；持续写入期间快照一致；独立恢复后行数/引用/文件完整', async () => {
    const walPath = `${state.dbPath}-wal`
    expect(existsSync(walPath)).toBe(true)
    expect(statSync(walPath).size).toBeGreaterThan(0)

    const backupPromise = backupNow()
    // 备份执行期间持续写入（并发连接），验证快照是一个一致的可恢复状态
    const writer = new Database(state.dbPath)
    writer.pragma('busy_timeout = 5000')
    const insert = writer.prepare('INSERT INTO concurrency_test (payload) VALUES (?)')
    for (let i = 801; i <= 1100; i += 1) {
      insert.run(`concurrent-row-${i}-${'y'.repeat(64)}`)
      if (i % 25 === 0) await new Promise((resolve) => setImmediate(resolve))
    }
    writer.close()
    const info = await backupPromise

    expect(existsSync(info.file)).toBe(true)
    const manifest = await readBackupManifest(backupFilesDir(info.file)!)
    expect(manifest?.version).toBe(2)
    expect(manifest?.complete).toBe(true)
    expect(manifest?.files.some((entry) => entry.root === 'library-storage' && entry.path === 'files/f-1/v1.txt')).toBe(true)

    const backupDb = new Database(info.file, { readonly: true })
    const backupCount = (backupDb.prepare('SELECT COUNT(*) AS n FROM concurrency_test').get() as { n: number }).n
    expect(backupDb.pragma('integrity_check', { simple: true })).toBe('ok')
    // 备份开始前 800 行都在 WAL 中；备份必须完整包含它们，且不能超过最终总行数
    expect(backupCount).toBeGreaterThanOrEqual(800)
    expect(backupCount).toBeLessThanOrEqual(1100)
    // 并发写入下快照必须是连续的前缀，不能出现中间缺行或重复行
    const ids = backupDb.prepare('SELECT id FROM concurrency_test ORDER BY id').all() as Array<{ id: number }>
    expect(ids.length).toBe(backupCount)
    expect(ids[0]?.id).toBe(1)
    expect(ids[ids.length - 1]?.id).toBe(backupCount)
    expect(ids.every((row, index) => row.id === index + 1)).toBe(true)
    expect((backupDb.prepare('SELECT COUNT(*) AS n FROM library_refs').get() as { n: number }).n).toBe(1)
    backupDb.close()

    // 关闭当前连接后，在独立位置按平台恢复流程应用备份
    state.db.close()
    await scheduleRestore(info.file)
    const restored = await applyPendingRestore()
    expect(restored).toBe(path.basename(info.file))

    const restoredDb = new Database(state.dbPath, { readonly: true })
    expect(restoredDb.pragma('integrity_check', { simple: true })).toBe('ok')
    expect((restoredDb.prepare('SELECT COUNT(*) AS n FROM concurrency_test').get() as { n: number }).n).toBe(backupCount)
    expect(restoredDb.prepare('SELECT file_name FROM library_refs WHERE id = ?').get('ref-1')).toEqual({ file_name: 'v1.txt' })
    restoredDb.close()
    // 恢复后的受管资料库文件真实存在且内容与备份一致
    const restoredLibraryFile = path.join(state.dataDir, 'library', 'files', 'f-1', 'v1.txt')
    expect(readFileSync(restoredLibraryFile, 'utf8')).toBe('managed-library-content')
    // 第 10 阶段：备份只包含平台受管数据，不再读取/包含外部项目目录
    expect(existsSync(path.join(backupFilesDir(info.file)!, 'project-data'))).toBe(false)
    expect(existsSync(path.join(backupFilesDir(info.file)!, 'library-storage', 'files', 'f-1', 'v1.txt'))).toBe(true)
  })
})