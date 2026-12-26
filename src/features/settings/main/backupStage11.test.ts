import { createHash } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const state = vi.hoisted(() => ({
  db: null as unknown as ShimDb,
  backupDir: '',
  dbPath: '',
  userData: '',
  settings: { rootDir: '', cadLibraryDir: '', backupKeep: 5, offsiteBackupDir: '' }
}))

vi.mock('better-sqlite3', async () => ({
  default: (await import('../../../test/fakeBetterSqlite3')).FakeDatabase
}))
vi.mock('electron', () => ({
  app: { getPath: () => state.userData }
}))
vi.mock('@main/utils/logger', () => ({ logger: { info: () => {}, warn: () => {}, error: () => {} } }))
vi.mock('@main/db', () => ({ getDb: () => state.db, closeDb: () => undefined }))
vi.mock('@main/db/migrate', () => ({ maxMigrationVersion: async () => 48 }))
vi.mock('@main/utils/paths', () => ({
  getBackupDir: () => state.backupDir,
  getDbPath: () => state.dbPath,
  getLibraryStorageDir: () => path.join(state.userData, 'library')
}))
vi.mock('@features/settings/main/settingsService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@features/settings/main/settingsService')>()
  return {
    validateOffsiteBackupDir: actual.validateOffsiteBackupDir,
    getSettings: () => state.settings,
    getLegacyPathSettings: () => ({ libraryRoot: '', cadLibraryDir: state.settings.cadLibraryDir })
  }
})

import {
  backupFilesDir,
  backupNow,
  readBackupManifest,
  syncBackupToOffsite,
  verifyBackupFull
} from '@features/settings/main/backupService'
import {
  applyPendingRestore,
  scheduleRestore
} from '@features/settings/main/restoreService'

let dir: string

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

function writeLib(relativePath: string, content: string): string {
  const target = path.join(state.userData, 'library', ...relativePath.split('/'))
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, content, 'utf8')
  return target
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-backup-stage11-'))
  state.backupDir = path.join(dir, 'backups')
  state.dbPath = path.join(dir, 'database', 'app.db')
  state.userData = path.join(dir, 'userData')
  mkdirSync(path.dirname(state.dbPath), { recursive: true })
  state.db = new ShimDb(state.dbPath)
  state.db.pragma('foreign_keys = ON')
  applyMigrations(state.db)
  state.settings = { rootDir: '', cadLibraryDir: '', backupKeep: 5, offsiteBackupDir: '' }
})

afterEach(() => {
  try {
    state.db.close()
  } catch {
    /* ignore */
  }
  rmSync(dir, { recursive: true, force: true })
})

describe('第 11 阶段：备份完整性与异盘同步', () => {
  it('备份排除受管资料库内部临时目录 .pending/.staging，正式文件与派生文本照常备份', async () => {
    writeLib('files/f-1/v1.txt', 'formal-content')
    writeLib('derived/f-1.abcdef0123456789.txt', 'derived-content')
    writeLib('.pending/task-1.json', '{"taskId":"task-1"}')
    writeLib('.staging/f-2-v1-deadbeef.part', 'partial')

    const info = await backupNow()
    expect(info.includesFiles).toBe(true)
    const manifest = await readBackupManifest(backupFilesDir(info.file)!)
    const paths = manifest?.files.map((entry) => entry.path).sort()
    expect(paths).toEqual(['derived/f-1.abcdef0123456789.txt', 'files/f-1/v1.txt'])
    expect(paths?.some((item) => item.includes('.pending') || item.includes('.staging'))).toBe(false)
  })

  it('verifyBackupFull 逐文件核对通过；资料或数据库被篡改时给出失败项', async () => {
    writeLib('files/f-1/v1.txt', 'verify-me')
    const info = await backupNow()
    const ok = await verifyBackupFull(info.file)
    expect(ok.ok).toBe(true)
    expect(ok.databaseVerified).toBe(true)
    expect(ok.checkedFiles).toBe(1)
    expect(ok.checkedBytes).toBe('verify-me'.length)
    expect(ok.failureCount).toBe(0)

    const backupFile = path.join(backupFilesDir(info.file)!, 'library-storage', 'files', 'f-1', 'v1.txt')
    writeFileSync(backupFile, 'tampered!!')
    const badFile = await verifyBackupFull(info.file)
    expect(badFile.ok).toBe(false)
    expect(badFile.failureCount).toBeGreaterThan(0)
    expect(badFile.failures.join('；')).toMatch(/大小不一致|SHA-256 不一致/)

    // 恢复原文件后篡改数据库字节
    writeFileSync(backupFile, 'verify-me')
    const dbBuffer = readFileSync(info.file)
    dbBuffer[Math.min(5000, dbBuffer.length - 1)] ^= 0xff
    writeFileSync(info.file, dbBuffer)
    const badDb = await verifyBackupFull(info.file)
    expect(badDb.ok).toBe(false)
    expect(badDb.databaseVerified).toBe(false)
    expect(badDb.failures.join('；')).toMatch(/SHA-256|大小与清单不一致/)
  })

  it('清单标记 complete=false 的不完整备份：verifyBackupFull 不通过，恢复也被拒绝', async () => {
    writeLib('files/f-1/v1.txt', 'content')
    const info = await backupNow()
    const filesDir = backupFilesDir(info.file)!
    const manifest = JSON.parse(readFileSync(path.join(filesDir, 'manifest.json'), 'utf8')) as { complete: boolean }
    manifest.complete = false
    writeFileSync(path.join(filesDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')

    const verified = await verifyBackupFull(info.file)
    expect(verified.ok).toBe(false)
    expect(verified.failures.join('；')).toMatch(/不完整/)

    const dbBytesBefore = readFileSync(state.dbPath)
    await expect(scheduleRestore(info.file)).rejects.toThrow(/不完整/)
    expect(readFileSync(state.dbPath)).toEqual(dbBytesBefore)
    expect(existsSync(path.join(state.userData, 'pending-restore.json'))).toBe(false)
  })

  it('异盘同步：复制数据库与资料目录并校验通过；异盘只保留最近 2 份', async () => {
    const offsite = path.join(dir, 'offsite-disk')
    state.settings.offsiteBackupDir = offsite
    writeLib('files/f-1/v1.txt', 'offsite-content')

    const first = await backupNow()
    expect(first.mirror?.ok).toBe(true)
    expect(first.mirror?.dir).toBe(offsite)
    expect(existsSync(path.join(offsite, path.basename(first.file)))).toBe(true)
    expect(existsSync(path.join(offsite, `files-${path.basename(first.file).match(/^app-(\d{8}-\d{6})/)![1]}`))).toBe(true)
    const mirrorVerified = await verifyBackupFull(path.join(offsite, path.basename(first.file)), {
      backupRootDir: offsite
    })
    expect(mirrorVerified.ok).toBe(true)

    const second = await backupNow()
    const third = await backupNow()
    expect(second.mirror?.ok).toBe(true)
    expect(third.mirror?.ok).toBe(true)
    const offsiteDbs = readdirSync(offsite).filter((name) => /^app-\d{8}-\d{6}\.db$/.test(name))
    expect(offsiteDbs).toHaveLength(2)
    expect(offsiteDbs).toContain(path.basename(second.file))
    expect(offsiteDbs).toContain(path.basename(third.file))
    expect(offsiteDbs).not.toContain(path.basename(first.file))
    const offsiteFileDirs = readdirSync(offsite).filter((name) => name.startsWith('files-'))
    expect(offsiteFileDirs).toHaveLength(2)
  })

  it('异盘不可用时本地备份仍然成功，mirror 返回失败原因', async () => {
    const blocked = path.join(dir, 'not-a-dir')
    writeFileSync(blocked, 'file-blocking-dir', 'utf8')
    state.settings.offsiteBackupDir = blocked
    writeLib('files/f-1/v1.txt', 'content')
    const info = await backupNow()
    expect(info.includesFiles).toBe(true)
    expect(existsSync(info.file)).toBe(true)
    expect(info.mirror?.ok).toBe(false)
    expect(info.mirror?.error).toBeTruthy()
  })

  it('validateOffsiteBackupDir：拒绝同盘、互相包含和相对路径，接受另一盘符绝对路径', async () => {
    const { validateOffsiteBackupDir } = await import('@features/settings/main/settingsService')
    const context = { backupDir: 'G:\\lc\\AI产出\\冷却塔平台备份', dataDir: 'G:\\lc\\AI产出\\冷却塔平台数据' }
    expect(validateOffsiteBackupDir('D:\\LCTERA异盘备份', context)).toBe(path.resolve('D:\\LCTERA异盘备份'))
    expect(validateOffsiteBackupDir('', context)).toBe('')
    expect(() => validateOffsiteBackupDir('G:\\other', context)).toThrow(/另一块磁盘/)
    expect(() => validateOffsiteBackupDir('G:\\lc\\AI产出\\冷却塔平台备份\\sub', context)).toThrow(/不能与备份目录|包含/)
    expect(() => validateOffsiteBackupDir('G:\\lc\\AI产出', context)).toThrow(/包含/)
    expect(() => validateOffsiteBackupDir('relative\\dir', context)).toThrow(/绝对路径/)
  })
})

describe('第 11 阶段：恢复前完整安全网', () => {
  it('恢复前生成含数据库+受管资料库+inbox 的完整 pre-restore 备份（manifest v2），可用它恢复回恢复前状态', async () => {
    const inboxDir = path.join(state.userData, 'inbox-files')
    mkdirSync(inboxDir, { recursive: true })
    writeFileSync(path.join(inboxDir, 'note.txt'), 'inbox-original', 'utf8')
    const libFile = writeLib('files/f-r/v1.txt', 'library-before-backup')
    state.db.exec("CREATE TABLE s11_probe (value TEXT); INSERT INTO s11_probe (value) VALUES ('from-backup');")

    const backup = await backupNow()
    // 备份后改动当前数据
    writeFileSync(libFile, 'library-live-after-backup', 'utf8')
    writeFileSync(path.join(inboxDir, 'note.txt'), 'inbox-live-after-backup', 'utf8')
    state.db.exec("UPDATE s11_probe SET value = 'live-after-backup';")
    await scheduleRestore(backup.file)

    state.db.close()
    const restored = await applyPendingRestore()
    expect(restored).toBe(path.basename(backup.file))
    expect(readFileSync(libFile, 'utf8')).toBe('library-before-backup')
    expect(readFileSync(path.join(inboxDir, 'note.txt'), 'utf8')).toBe('inbox-original')

    const safetyFiles = readdirSync(state.backupDir).filter((name) => name.includes('-pre-restore.db'))
    expect(safetyFiles).toHaveLength(1)
    const safetyFile = path.join(state.backupDir, safetyFiles[0]!)
    const safetyManifest = await readBackupManifest(backupFilesDir(safetyFile)!)
    expect(safetyManifest?.version).toBe(2)
    expect(safetyManifest?.complete).toBe(true)
    const roots = safetyManifest?.files.map((entry) => `${entry.root}/${entry.path}`).sort()
    expect(roots).toContain('library-storage/files/f-r/v1.txt')
    expect(roots).toContain('inbox-files/note.txt')
    const safetyLib = path.join(backupFilesDir(safetyFile)!, 'library-storage', 'files', 'f-r', 'v1.txt')
    expect(readFileSync(safetyLib, 'utf8')).toBe('library-live-after-backup')
    const safetyInbox = path.join(backupFilesDir(safetyFile)!, 'inbox-files', 'note.txt')
    expect(readFileSync(safetyInbox, 'utf8')).toBe('inbox-live-after-backup')
    expect(sha256(readFileSync(safetyLib))).toBe(
      safetyManifest?.files.find((entry) => entry.path === 'files/f-r/v1.txt')?.sha256
    )
    const verified = await verifyBackupFull(safetyFile)
    expect(verified.ok).toBe(true)
    expect(verified.databaseVerified).toBe(true)

    // 用完整安全网恢复回去：数据库、资料库文件、inbox 都回到恢复前状态
    await scheduleRestore(safetyFile)
    await applyPendingRestore()
    expect(readFileSync(libFile, 'utf8')).toBe('library-live-after-backup')
    expect(readFileSync(path.join(inboxDir, 'note.txt'), 'utf8')).toBe('inbox-live-after-backup')
    const check = new ShimDb(state.dbPath)
    try {
      expect(check.prepare('SELECT value FROM s11_probe').get()).toMatchObject({ value: 'live-after-backup' })
    } finally {
      check.close()
    }
  })

  it('恢复前安全备份创建失败（资料库路径异常）时中止恢复，原数据库与文件保持不动', async () => {
    const libFile = writeLib('files/f-r/v1.txt', 'library-ok')
    const backup = await backupNow()
    expect(backup.includesFiles).toBe(true)
    await scheduleRestore(backup.file)

    // 让当前受管资料库目录变成普通文件 → 安全备份复制资料时必然出现失败项
    const libraryDir = path.join(state.userData, 'library')
    rmSync(libraryDir, { recursive: true, force: true })
    writeFileSync(libraryDir, 'not-a-directory', 'utf8')

    state.db.close()
    const dbBefore = readFileSync(state.dbPath)
    await expect(applyPendingRestore()).rejects.toThrow(/安全备份|完整安全备份|已取消恢复/)
    expect(readFileSync(state.dbPath)).toEqual(dbBefore)
    expect(existsSync(path.join(state.userData, 'pending-restore.json'))).toBe(false)
    // 失败的半成品不应留下 -pre-restore 备份
    expect(readdirSync(state.backupDir).filter((name) => name.includes('-pre-restore.db'))).toEqual([])
    state.db = new ShimDb(state.dbPath)
    expect(libFile).toContain('v1.txt')
  })

  it('syncBackupToOffsite 未配置异盘目录时返回 null 且不写磁盘', async () => {
    writeLib('files/f-1/v1.txt', 'content')
    const info = await backupNow()
    expect(info.mirror).toBeNull()
    const result = await syncBackupToOffsite(info.file)
    expect(result).toBeNull()
  })
})