import { mkdir, readdir, readFile, unlink } from 'fs/promises'
import path from 'path'
import { app } from 'electron'
import type Database from 'better-sqlite3'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'
import { stampOf } from '@main/utils/time'

interface MigrationFile {
  version: number
  name: string
  filePath: string
}

const MIGRATION_FILE_PATTERN = /^(\d+)_[A-Za-z0-9_-]+\.sql$/

const SCHEMA_MIGRATIONS_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
`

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

async function listMigrationFiles(): Promise<MigrationFile[]> {
  const dir = await resolveMigrationsDir()
  const entries = await readdir(dir)
  const files: MigrationFile[] = []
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

function readAppliedVersions(db: Database.Database): Set<number> {
  const rows = db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]
  return new Set(rows.map((row) => row.version))
}

/** 当前程序内置的最高迁移版本；恢复备份前用它挡住“来自更新版本的备份” */
export async function maxMigrationVersion(): Promise<number> {
  const files = await listMigrationFiles()
  return files.reduce((max, file) => (file.version > max ? file.version : max), 0)
}

/** 迁移前备份只留最近 5 份，免得每升级一次就多占几十 MB */
const PRE_MIGRATE_KEEP = 5

/**
 * 老库要升级前先整库备份一份。迁移写坏了还能把 backups\pre-migrate-*.db 拷回去。
 * 首次建库（还没执行过任何迁移）不备份，没有东西可丢。
 */
async function backupBeforeMigrate(db: Database.Database, appliedMax: number): Promise<void> {
  try {
    const dir = path.join(path.dirname(db.name), 'backups')
    await mkdir(dir, { recursive: true })
    const target = path.join(dir, `pre-migrate-v${appliedMax}-${stampOf(new Date())}.db`)
    await db.backup(target)
    logger.info(`迁移前已备份数据库：${target}`)
    const olds = (await readdir(dir))
      .filter((name) => name.startsWith('pre-migrate-') && name.endsWith('.db'))
      .sort()
    for (const name of olds.slice(0, Math.max(0, olds.length - PRE_MIGRATE_KEEP))) {
      await unlink(path.join(dir, name)).catch(() => undefined)
    }
  } catch (error) {
    // 备份失败不拦迁移，但要在日志里留痕
    logger.warn('迁移前备份失败（继续迁移）', error)
  }
}

/**
 * 按版本号顺序执行未执行过的迁移。
 * 每个迁移的“执行 SQL + 写 schema_migrations”放在同一个事务里，失败整体回滚，
 * 避免留下半套结构又没记录版本。
 */
export async function runMigrations(db: Database.Database): Promise<void> {
  db.exec(SCHEMA_MIGRATIONS_SQL)
  const applied = readAppliedVersions(db)
  const files = await listMigrationFiles()
  if (files.length === 0) {
    logger.warn('迁移目录里没有任何 .sql 文件')
    return
  }
  const pending = files.filter((file) => !applied.has(file.version))
  if (pending.length === 0) return
  if (applied.size > 0) {
    await backupBeforeMigrate(db, Math.max(...applied))
  }
  for (const file of pending) {
    const sql = await readFile(file.filePath, 'utf8')
    const apply = db.transaction(() => {
      db.exec(sql)
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        file.version,
        file.name,
        new Date().toISOString()
      )
    })
    apply()
    logger.info(`数据库迁移已执行：${file.name}`)
  }
}
