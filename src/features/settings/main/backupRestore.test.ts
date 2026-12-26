import { createHash } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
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
  settings: { rootDir: '', cadLibraryDir: '', backupKeep: 5 }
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
vi.mock('@features/settings/main/settingsService', () => ({
  getSettings: () => state.settings,
  getLegacyPathSettings: () => ({ libraryRoot: '', cadLibraryDir: state.settings.cadLibraryDir })
}))

import {
  backupFilesDir,
  backupNow,
  isSafeManifestRelativePath,
  listBackups,
  readBackupManifest,
  sha256File
} from '@features/settings/main/backupService'
import {
  applyPendingRestore,
  copyBackupFilesToNewDir,
  inspectBackup,
  scheduleRestore
} from '@features/settings/main/restoreService'

let dir: string

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-backup-test-'))
  state.backupDir = path.join(dir, 'backups')
  state.dbPath = path.join(dir, 'database', 'app.db')
  state.userData = path.join(dir, 'userData')
  mkdirSync(path.dirname(state.dbPath), { recursive: true })
  state.db = new ShimDb(state.dbPath)
  state.db.pragma('foreign_keys = ON')
  applyMigrations(state.db)
  // 第 10 阶段：备份只覆盖平台受管资料，不再备份外部项目目录；这里保留外部目录作为诱饵
  const projectDir = path.join(dir, 'project-data')
  mkdirSync(path.join(projectDir, 'sub'), { recursive: true })
  writeFileSync(path.join(projectDir, 'sub', 'plan.txt'), 'external-project-not-backed-up', 'utf8')
  const seedLibFile = path.join(state.userData, 'library', 'files', 'file-seed', 'v1.txt')
  mkdirSync(path.dirname(seedLibFile), { recursive: true })
  writeFileSync(seedLibFile, 'project-plan-content', 'utf8')
  state.settings = { rootDir: projectDir, cadLibraryDir: '', backupKeep: 5 }
})

afterEach(() => {
  try {
    state.db.close()
  } catch {
    /* 恢复测试中可能已提前关闭连接 */
  }
  rmSync(dir, { recursive: true, force: true })
})

describe('TASK-09 备份 manifest v2 与哈希', () => {
  it('备份生成 manifest v2：数据库/资料文件都有 SHA-256，列表可读且 inspect 校验通过', async () => {
    const info = await backupNow()
    expect(existsSync(info.file)).toBe(true)
    const dbBuffer = readFileSync(info.file)
    expect(dbBuffer.length).toBeGreaterThanOrEqual(4096)
    const actualDbHash = sha256(dbBuffer)
    expect(info.manifestVersion).toBe(2)
    expect(info.databaseSha256).toBe(actualDbHash)
    expect(info.includesFiles).toBe(true)
    expect(info.fileCount).toBe(1)
    expect(info.fileBytes).toBe('project-plan-content'.length)

    const fileDir = backupFilesDir(info.file)!
    const manifest = await readBackupManifest(fileDir)
    expect(manifest?.version).toBe(2)
    expect(manifest?.complete).toBe(true)
    if (manifest?.version === 2) {
      const database = manifest.database as {
        file: string
        sha256: string
        schemaVersion: number
        sizeBytes: number
      }
      expect(database.file).toBe(path.basename(info.file))
      expect(database.sha256).toBe(actualDbHash)
      expect(database.schemaVersion).toBe(48)
      expect(database.sizeBytes).toBe(dbBuffer.length)
    }
    expect(manifest?.files).toHaveLength(1)
    expect(manifest?.files[0]).toMatchObject({ root: 'library-storage', path: 'files/file-seed/v1.txt' })
    expect(manifest?.files[0]?.sha256).toBe(sha256(Buffer.from('project-plan-content')))
    expect(manifest?.files.some((entry) => entry.root === 'project-data')).toBe(false)

    const listed = await listBackups()
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({ manifestVersion: 2, databaseSha256: actualDbHash, includesFiles: true })

    const inspected = await inspectBackup(info.file)
    expect(inspected).toMatchObject({ hashVerified: true, manifestVersion: 2 })
    expect(inspected.summary.files).toBe(1)
  })

  it('备份包含受管资料库存储目录，并可按清单恢复到新目录', async () => {
    const libFile = path.join(state.userData, 'library', 'files', 'file-test', 'v1.txt')
    mkdirSync(path.dirname(libFile), { recursive: true })
    writeFileSync(libFile, 'library-managed-content', 'utf8')

    const info = await backupNow()
    expect(info.fileCount).toBe(2)
    const manifest = await readBackupManifest(backupFilesDir(info.file)!)
    expect(manifest?.files.some((entry) => entry.root === 'library-storage' && entry.path === 'files/file-test/v1.txt')).toBe(
      true
    )
    const targetParent = path.join(dir, 'restore-library-out')
    mkdirSync(targetParent, { recursive: true })
    const restored = await copyBackupFilesToNewDir(info.file, targetParent)
    const restoredFile = path.join(restored.dir, 'library-storage', 'files', 'file-test', 'v1.txt')
    expect(readFileSync(restoredFile, 'utf8')).toBe('library-managed-content')
    expect(existsSync(path.join(restored.dir, 'project-data'))).toBe(false)
  })

  it('备份数据库被篡改后哈希不一致，inspect 与恢复都被拒绝', async () => {
    const info = await backupNow()
    const buffer = readFileSync(info.file)
    buffer[Math.min(5000, buffer.length - 1)] ^= 0xff
    writeFileSync(info.file, buffer)

    await expect(inspectBackup(info.file)).rejects.toThrow(/哈希不一致/)
    await expect(scheduleRestore(info.file)).rejects.toThrow(/哈希不一致/)
    expect(existsSync(path.join(state.userData, 'pending-restore.json'))).toBe(false)
  })

  it('manifest 路径安全规则：拒绝绝对路径、盘符、.. 穿越和反斜杠', () => {
    expect(isSafeManifestRelativePath('sub/plan.txt')).toBe(true)
    for (const bad of ['', '../x.txt', 'a/../../b.txt', '/abs.txt', 'C:/x.txt', 'c:\\x.txt', 'a\\b.txt', 'a//b.txt', './a.txt']) {
      expect(isSafeManifestRelativePath(bad), bad).toBe(false)
    }
  })
})

describe('TASK-09 恢复路径穿越/哈希/链接校验', () => {
  async function writeFixture(
    stamp: string,
    files: { root: string; path: string; sha256?: string }[],
    options?: { dbBuffer?: Buffer }
  ): Promise<{ file: string; sourceDir: string; dbHash: string }> {
    const dbBuffer = options?.dbBuffer ?? readFileSync(backupFileFromSource())
    const file = path.join(state.backupDir, `app-${stamp}.db`)
    mkdirSync(state.backupDir, { recursive: true })
    writeFileSync(file, dbBuffer)
    const sourceDir = path.join(state.backupDir, `files-${stamp}`)
    mkdirSync(sourceDir, { recursive: true })
    const manifest = {
      version: 2,
      createdAt: new Date().toISOString(),
      database: {
        file: path.basename(file),
        sizeBytes: dbBuffer.length,
        sha256: sha256(dbBuffer),
        schemaVersion: 48
      },
      complete: true,
      roots: [],
      files: files.map((entry) => ({ ...entry, sizeBytes: 1, mtimeMs: 0 }))
    }
    writeFileSync(path.join(sourceDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
    return { file, sourceDir, dbHash: sha256(dbBuffer) }
  }

  let validDbBuffer: Buffer
  function backupFileFromSource(): string {
    const file = path.join(state.backupDir, 'valid-source.db')
    if (!existsSync(file)) writeFileSync(file, validDbBuffer)
    return file
  }

  beforeEach(async () => {
    // 生成一份真实有效备份数据库内容（不创建 files 目录内容，避免干扰 fixture）
    state.settings = { rootDir: '', cadLibraryDir: '', backupKeep: 5 }
    const info = await backupNow()
    validDbBuffer = readFileSync(info.file)
    rmSync(state.backupDir, { recursive: true, force: true })
    mkdirSync(state.backupDir, { recursive: true })
    writeFileSync(path.join(state.backupDir, 'valid-source.db'), validDbBuffer)
  })

  it('manifest 路径穿越 ../ 时拒绝恢复且不写出目标目录外文件', async () => {
    const { file, sourceDir } = await writeFixture('20261218-111111', [
      { root: 'project-data', path: '../escape.txt', sha256: sha256(Buffer.from('x')) }
    ])
    writeFileSync(path.join(sourceDir, 'escape.txt'), 'x', 'utf8')
    const targetParent = path.join(dir, 'restore-target')
    await expect(copyBackupFilesToNewDir(file, targetParent)).rejects.toThrow(/不安全路径/)
    expect(existsSync(path.join(targetParent, 'escape.txt'))).toBe(false)
    expect(existsSync(path.join(state.backupDir, 'escape.txt'))).toBe(false)
  })

  it('manifest 哈希不符时拒绝恢复并清理目标目录', async () => {
    const { file, sourceDir } = await writeFixture('20261218-111112', [
      { root: 'project-data', path: 'plan.txt', sha256: sha256(Buffer.from('expected')) }
    ])
    mkdirSync(path.join(sourceDir, 'project-data'), { recursive: true })
    writeFileSync(path.join(sourceDir, 'project-data', 'plan.txt'), 'tampered', 'utf8')
    const targetParent = path.join(dir, 'restore-target')
    await expect(copyBackupFilesToNewDir(file, targetParent)).rejects.toThrow(/哈希不一致|校验失败/)
    const restoredDirs = existsSync(targetParent) ? readdirSafe(targetParent) : []
    expect(restoredDirs).toEqual([])
  })

  it('正常 manifest 恢复：逐项复制并通过哈希校验', async () => {
    const content = 'restored-plan'
    const { file, sourceDir } = await writeFixture('20261218-111113', [
      { root: 'project-data', path: 'docs/plan.txt', sha256: sha256(Buffer.from(content)) }
    ])
    mkdirSync(path.join(sourceDir, 'project-data', 'docs'), { recursive: true })
    writeFileSync(path.join(sourceDir, 'project-data', 'docs', 'plan.txt'), content, 'utf8')
    const result = await copyBackupFilesToNewDir(file, path.join(dir, 'restore-target'))
    expect(result.copied).toBe(1)
    expect(result.skipped).toBe(0)
    expect(readFileSync(path.join(result.dir, 'project-data', 'docs', 'plan.txt'), 'utf8')).toBe(content)
  })

  it('备份资料是符号链接（或非普通文件）时拒绝恢复', async () => {
    const outside = path.join(dir, 'outside.txt')
    writeFileSync(outside, 'outside', 'utf8')
    const { file, sourceDir } = await writeFixture('20261218-111114', [
      { root: 'project-data', path: 'link.txt', sha256: sha256(Buffer.from('outside')) }
    ])
    mkdirSync(path.join(sourceDir, 'project-data'), { recursive: true })
    let created = false
    try {
      symlinkSync(outside, path.join(sourceDir, 'project-data', 'link.txt'), 'file')
      created = true
    } catch {
      // Windows 未开启符号链接权限时退回用目录充当非普通文件，同样应被拒绝
      mkdirSync(path.join(sourceDir, 'project-data', 'link.txt'), { recursive: true })
    }
    const pending = copyBackupFilesToNewDir(file, path.join(dir, 'restore-target'))
    await expect(pending).rejects.toThrow(created ? /符号链接|普通文件/ : /普通文件|符号链接/)
  })

  it('备份文件本身是符号链接时 inspect 拒绝', async () => {
    const target = path.join(state.backupDir, 'real.db')
    writeFileSync(target, validDbBuffer)
    const link = path.join(state.backupDir, 'app-20261218-222222.db')
    try {
      symlinkSync(target, link, 'file')
    } catch {
      return
    }
    await expect(inspectBackup(link)).rejects.toThrow(/符号链接|普通文件/)
  })

  it('sha256File 与直接哈希一致', async () => {
    const file = path.join(dir, 'hash.txt')
    writeFileSync(file, 'hash-me', 'utf8')
    expect(await sha256File(file)).toBe(sha256(Buffer.from('hash-me')))
  })
})

describe('V1.16 O2 备份集成套发布与完整备份保留', () => {
  it('降级备份不挤掉完整备份，暂存目录不可见且不残留', async () => {
    const first = await backupNow()
    expect(first.includesFiles).toBe(true)
    const firstFilesDir = backupFilesDir(first.file)!
    expect(existsSync(firstFilesDir)).toBe(true)

    // 把受管资料库目录换成普通文件，下一次资料复制必然失败（外部项目目录已不参与备份）
    const libraryDir = path.join(state.userData, 'library')
    rmSync(libraryDir, { recursive: true, force: true })
    writeFileSync(libraryDir, 'not-a-directory', 'utf8')
    state.settings.backupKeep = 1
    const degraded = await backupNow()
    expect(degraded.includesFiles).toBe(false)
    expect(degraded.fileWarning).toBeTruthy()

    expect(existsSync(first.file)).toBe(true)
    expect(existsSync(firstFilesDir)).toBe(true)
    const listed = await listBackups()
    expect(listed.find((item) => item.file === first.file)?.includesFiles).toBe(true)
    expect(listed.find((item) => item.file === degraded.file)?.includesFiles).toBe(false)
    expect(listed.filter((item) => item.includesFiles)).toHaveLength(1)
    expect(listed.some((item) => path.basename(item.file).startsWith('.staging-'))).toBe(false)

    const entries = readdirSync(state.backupDir)
    expect(entries.filter((name) => name.startsWith('.staging-'))).toEqual([])
    expect(entries.filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('受管资料库随数据库一起恢复：备份后改动会被还原，恢复后文件内容与备份一致', async () => {
    const libFile = path.join(state.userData, 'library', 'files', 'file-restore', 'v1.txt')
    mkdirSync(path.dirname(libFile), { recursive: true })
    writeFileSync(libFile, 'library-backup-content', 'utf8')
    const backup = await backupNow()
    expect(backup.includesFiles).toBe(true)

    writeFileSync(libFile, 'library-live-changed', 'utf8')
    writeFileSync(path.join(state.userData, 'library', 'extra-live.txt'), 'extra-live', 'utf8')
    await scheduleRestore(backup.file)

    state.db.close()
    const restored = await applyPendingRestore()
    expect(restored).toBe(path.basename(backup.file))
    expect(readFileSync(libFile, 'utf8')).toBe('library-backup-content')
    expect(existsSync(path.join(state.userData, 'library', 'extra-live.txt'))).toBe(false)
    expect(readdirSync(state.userData).filter((name) => name.startsWith('library.pre-restore-'))).toEqual([])
    state.db = new ShimDb(state.dbPath)
    const row = state.db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }
    expect(Number(row.n)).toBeGreaterThan(0)
  })

  it('备份中的受管资料被篡改时恢复失败，原数据库与原受管文件保持不变', async () => {
    const libFile = path.join(state.userData, 'library', 'files', 'file-restore', 'v1.txt')
    mkdirSync(path.dirname(libFile), { recursive: true })
    writeFileSync(libFile, 'library-backup-content', 'utf8')
    const backup = await backupNow()
    const backupLibFile = path.join(backupFilesDir(backup.file)!, 'library-storage', 'files', 'file-restore', 'v1.txt')
    writeFileSync(backupLibFile, 'tampered-backup-file', 'utf8')
    writeFileSync(libFile, 'library-live-content', 'utf8')
    await scheduleRestore(backup.file)

    state.db.close()
    const dbBefore = readFileSync(state.dbPath)
    await expect(applyPendingRestore()).rejects.toThrow(/受管资料库恢复校验失败|哈希不一致/)
    expect(readFileSync(libFile, 'utf8')).toBe('library-live-content')
    expect(readFileSync(state.dbPath)).toEqual(dbBefore)
    expect(existsSync(path.join(state.userData, 'pending-restore.json'))).toBe(false)
    state.db = new ShimDb(state.dbPath)
  })

  it('正常恢复：数据库与附件哈希校验通过，删除标记并保留可再次恢复的 pre-restore 安全网', async () => {
    const inboxDir = path.join(state.userData, 'inbox-files')
    mkdirSync(inboxDir, { recursive: true })
    writeFileSync(path.join(inboxDir, 'keep.txt'), 'backup-attachment', 'utf8')
    state.db.exec("CREATE TABLE o3_probe (value TEXT); INSERT INTO o3_probe (value) VALUES ('from-backup');")
    const backup = await backupNow()
    expect(backup.includesFiles).toBe(true)

    // 备份之后改动当前库与附件，恢复后应回到备份内容
    state.db.exec("UPDATE o3_probe SET value = 'live-after-backup';")
    writeFileSync(path.join(inboxDir, 'keep.txt'), 'current-attachment', 'utf8')
    await scheduleRestore(backup.file)

    state.db.close()
    const restored = await applyPendingRestore()
    expect(restored).toBe(path.basename(backup.file))
    expect(existsSync(path.join(state.userData, 'pending-restore.json'))).toBe(false)
    expect(readFileSync(path.join(inboxDir, 'keep.txt'), 'utf8')).toBe('backup-attachment')

    state.db = new ShimDb(state.dbPath)
    expect(state.db.prepare('SELECT value FROM o3_probe').get()).toMatchObject({ value: 'from-backup' })

    const safetyFiles = readdirSync(state.backupDir).filter((name) => name.includes('-pre-restore.db'))
    expect(safetyFiles).toHaveLength(1)
    const safety = new ShimDb(path.join(state.backupDir, safetyFiles[0]!))
    try {
      expect(safety.prepare('SELECT value FROM o3_probe').get()).toMatchObject({ value: 'live-after-backup' })
    } finally {
      safety.close()
    }
  })
})

function readdirSafe(dirPath: string): string[] {
  try {
    return readdirSync(dirPath)
  } catch {
    return []
  }
}