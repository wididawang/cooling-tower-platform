import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const hooks = vi.hoisted(() => ({
  failWrite: null as null | ((target: string) => boolean),
  failRename: null as null | ((from: string, to: string) => boolean)
}))

const state = vi.hoisted(() => ({
  db: null as unknown as ShimDb,
  backupDir: '',
  dbPath: '',
  userData: '',
  settings: { rootDir: '', cadLibraryDir: '', backupKeep: 5 }
}))

vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>()
  return {
    ...actual,
    writeFile: async (...args: Parameters<typeof actual.writeFile>) => {
      if (hooks.failWrite?.(String(args[0]))) throw new Error('ENOSPC: injected manifest write failure')
      return actual.writeFile(...args)
    },
    rename: async (...args: Parameters<typeof actual.rename>) => {
      if (hooks.failRename?.(String(args[0]), String(args[1]))) throw new Error('EIO: injected rename failure')
      return actual.rename(...args)
    }
  }
})
vi.mock('better-sqlite3', async () => ({
  default: (await import('../../../test/fakeBetterSqlite3')).FakeDatabase
}))
vi.mock('electron', () => ({ app: { getPath: () => state.userData } }))
vi.mock('@main/utils/logger', () => ({ logger: { info: () => {}, warn: () => {}, error: () => {} } }))
vi.mock('@main/db', () => ({ getDb: () => state.db, closeDb: () => undefined }))
vi.mock('@main/db/migrate', () => ({ maxMigrationVersion: async () => 48 }))
vi.mock('@main/utils/paths', () => ({
  getBackupDir: () => state.backupDir,
  getDbPath: () => state.dbPath,
  getLibraryStorageDir: () => path.join(state.userData, 'library')
}))
vi.mock('@features/settings/main/settingsService', () => ({
  getSettings: () => state.settings,
  getLegacyPathSettings: () => ({ libraryRoot: '', cadLibraryDir: state.settings.cadLibraryDir })
}))

import { backupNow, listBackups } from '@features/settings/main/backupService'
import { copyBackupFilesToNewDir, inspectBackup, scheduleRestore } from '@features/settings/main/restoreService'

let dir: string
const originalBackup = (ShimDb.prototype as unknown as { backup?: unknown }).backup

beforeEach(() => {
  hooks.failWrite = null
  hooks.failRename = null
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-recovery-fault-'))
  state.backupDir = path.join(dir, 'backups')
  state.dbPath = path.join(dir, 'database', 'app.db')
  state.userData = path.join(dir, 'userData')
  mkdirSync(path.dirname(state.dbPath), { recursive: true })
  state.db = new ShimDb(state.dbPath)
  state.db.pragma('foreign_keys = ON')
  applyMigrations(state.db)
  const projectDir = path.join(dir, 'project-data')
  mkdirSync(path.join(projectDir, 'sub'), { recursive: true })
  writeFileSync(path.join(projectDir, 'sub', 'plan.txt'), 'fault-injection-attachment', 'utf8')
  const seedLibFile = path.join(state.userData, 'library', 'files', 'f-seed', 'v1.txt')
  mkdirSync(path.dirname(seedLibFile), { recursive: true })
  writeFileSync(seedLibFile, 'fault-injection-attachment', 'utf8')
  state.settings = { rootDir: projectDir, cadLibraryDir: '', backupKeep: 5 }
})

afterEach(() => {
  hooks.failWrite = null
  hooks.failRename = null
  ;(ShimDb.prototype as unknown as { backup?: unknown }).backup = originalBackup
  try {
    state.db.close()
  } catch {
    /* ignore */
  }
  rmSync(dir, { recursive: true, force: true })
  expect(dir.includes('kelde-recovery-fault-')).toBe(true)
})

describe('V1.17 备份/恢复故障注入', () => {
  it('manifest 写入失败：拒绝本次备份、清理暂存且不产生可见备份', async () => {
    hooks.failWrite = (target) => target.endsWith('manifest.json.tmp')
    await expect(backupNow()).rejects.toThrow(/备份清单写入失败/)
    const entries = existsSync(state.backupDir) ? readdirSync(state.backupDir) : []
    expect(entries.filter((name) => /^app-.*\.db$/.test(name))).toHaveLength(0)
    expect(entries.filter((name) => name.startsWith('.staging-'))).toHaveLength(0)
    expect(await listBackups()).toHaveLength(0)
  })

  it('数据库快照失败：明确报数据库备份失败，原库仍可读且无残留', async () => {
    ;(state.db as unknown as { backup: () => Promise<void> }).backup = async () => {
      throw new Error('ENOSPC injected snapshot failure')
    }
    await expect(backupNow()).rejects.toThrow(/数据库备份失败/)
    const entries = existsSync(state.backupDir) ? readdirSync(state.backupDir) : []
    expect(entries).toHaveLength(0)
    const row = state.db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }
    expect(Number(row.n)).toBeGreaterThan(0)
  })

  it('发布阶段改名失败：回滚已发布资料目录并清理暂存，旧备份不受影响', async () => {
    const first = await backupNow()
    expect(existsSync(first.file)).toBe(true)
    hooks.failRename = (from, to) => from.includes(path.join('.staging-')) && to.endsWith('.db') && /app-\d{8}-\d{6}\.db$/.test(path.basename(to))
    await expect(backupNow()).rejects.toThrow(/备份保存失败/)
    hooks.failRename = null
    const entries = readdirSync(state.backupDir)
    expect(entries.filter((name) => /^files-\d{8}-\d{6}$/.test(name))).toHaveLength(1)
    expect(entries.filter((name) => name.startsWith('.staging-'))).toHaveLength(0)
    expect(existsSync(first.file)).toBe(true)
  })

  it('备份后附件缺失：资料恢复拒绝并清理目标目录；数据库备份校验仍独立给出结论', async () => {
    const backup = await backupNow()
    const filesDir = path.join(state.backupDir, `files-${path.basename(backup.file).replace(/^app-|\.db$/g, '')}`)
    const dataFile = path.join(filesDir, 'library-storage', 'files', 'f-seed', 'v1.txt')
    expect(existsSync(dataFile)).toBe(true)
    rmSync(dataFile)
    expect((await inspectBackup(backup.file)).hashVerified).toBe(true)
    const parent = path.join(dir, 'restore-target')
    mkdirSync(parent, { recursive: true })
    await expect(copyBackupFilesToNewDir(backup.file, parent)).rejects.toThrow(/备份资料缺失|损坏/)
    expect(readdirSync(parent)).toHaveLength(0)
  })

  it('恢复目标已有同名“资料恢复-时间”文件夹：改用新目录，不覆盖已有文件', async () => {
    const backup = await backupNow()
    const parent = path.join(dir, 'restore-target')
    mkdirSync(parent, { recursive: true })
    const first = await copyBackupFilesToNewDir(backup.file, parent)
    writeFileSync(path.join(first.dir, 'keep.txt'), 'user-existing', 'utf8')
    const second = await copyBackupFilesToNewDir(backup.file, parent)
    expect(second.dir).not.toBe(first.dir)
    expect(readFileSync(path.join(first.dir, 'keep.txt'), 'utf8')).toBe('user-existing')
    // scheduleRestore 写入待恢复标记前会再次校验数据库备份
    const status = await scheduleRestore(backup.file)
    expect(status.file).toBe(backup.file)
  })
})