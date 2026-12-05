import { readdir, readFile } from 'fs/promises'
import path from 'path'
import { app } from 'electron'
import type Database from 'better-sqlite3'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'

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
  for (const file of files) {
    if (applied.has(file.version)) continue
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
