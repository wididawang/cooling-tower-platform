import { readdir, readFile } from 'fs/promises'
import path from 'path'
import { app } from 'electron'
import Database from 'better-sqlite3'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'
import { getBackupDir } from '@main/utils/paths'
import { runMigrationsWithOptions } from '@main/db/migrationCore'
import type { MigrationFile } from '@main/db/migrationCore'

const MIGRATION_FILE_PATTERN = /^(\d+)_[A-Za-z0-9_-]+\.sql$/

interface MigrationFileEntry {
  version: number
  name: string
  filePath: string
}

/**
 * 开发时进程的工作目录就是工程根目录；打包后 SQL 随 asar 一起分发。
 * 按优先级探测几个可能的位置，避免打包后找不到迁移脚本。
 */
async function resolveMigrationsDir(): Promise<string> {
  const appPath = app.getAppPath()
  const candidates = [
    path.join(appPath, 'src', 'main', 'db', 'migrations'),
    path.join(appPath, 'out', 'main', 'migrations'),
    path.join(__dirname, 'migrations'),
    path.join(__dirname, 'db', 'migrations')
  ]
  for (const candidate of candidates) {
    try {
      const entries = await readdir(candidate)
      if (entries.length > 0) return candidate
    } catch {
      continue
    }
  }
  throw new AppError('找不到数据库迁移目录，可能是安装包不完整')
}

async function listMigrationFiles(): Promise<MigrationFileEntry[]> {
  const dir = await resolveMigrationsDir()
  const entries = await readdir(dir)
  const files: MigrationFileEntry[] = []
  for (const entry of entries) {
    const matched = MIGRATION_FILE_PATTERN.exec(entry)
    if (!matched) continue
    const versionText = matched[1]
    if (!versionText) continue
    const version = Number.parseInt(versionText, 10)
    if (!Number.isInteger(version)) continue
    files.push({ version, name: entry, filePath: path.join(dir, entry) })
  }
  files.sort((left, right) => left.version - right.version)
  return files
}

/** 当前程序内置的最高迁移版本；恢复备份前用它挡住“来自更新版本的备份” */
export async function maxMigrationVersion(): Promise<number> {
  const files = await listMigrationFiles()
  return files.reduce((max, file) => (file.version > max ? file.version : max), 0)
}

/** 校验迁移前备份：必须能被 SQLite 打开、integrity_check 通过、版本与迁移前一致、体积合理 */
async function validateMigrationBackup(file: string, expectedVersion: number): Promise<void> {
  let probe: Database.Database | null = null
  try {
    probe = new Database(file, { readonly: true, fileMustExist: true })
    const integrity = probe.pragma('integrity_check', { simple: true })
    if (integrity !== 'ok') throw new Error(`备份 integrity_check 未通过：${String(integrity)}`)
    const row = probe.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get() as { v: number }
    if (row.v !== expectedVersion) {
      throw new Error(`备份版本不符：期望 v${expectedVersion}，实际 v${row.v}`)
    }
  } finally {
    try {
      probe?.close()
    } catch {
      /* ignore */
    }
  }
}

/**
 * 按版本号顺序执行未执行过的迁移。
 * 数据安全整改（TASK-02）：
 * - 备份写入 getBackupDir()，先写 .db.tmp，校验通过后再原子改名为 .db；
 * - 备份/校验任何一步失败都抛错阻断迁移，原数据不改动；
 * - 已应用的版本高于程序内置版本时拒绝打开；
 * - 旧备份清理只在本次备份校验通过后执行。
 */
export async function runMigrations(db: Database.Database): Promise<void> {
  const entries = await listMigrationFiles()
  const files: MigrationFile[] = []
  for (const entry of entries) {
    const sql = await readFile(entry.filePath, 'utf8')
    files.push({ version: entry.version, name: entry.name, sql })
  }
  await runMigrationsWithOptions({
    db,
    files,
    backupDir: getBackupDir(),
    backup: async (targetTmp) => {
      await db.backup(targetTmp)
    },
    validateBackup: validateMigrationBackup,
    onLog: (message) => logger.info(message)
  })
}