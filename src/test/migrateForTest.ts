/**
 * 测试专用的迁移执行器。
 *
 * 复用 migrationCore 的前置校验、版本查询与整批事务执行逻辑，避免测试与生产入口出现两套提交行为。
 * 目录 = 工程根/src/main/db/migrations，文件按版本号排序，所有待执行迁移同事务提交。
 */
import { readdirSync, readFileSync } from 'fs'
import path from 'path'
import {
  applyMigrationBatch,
  ensureSchemaMigrationsTable,
  readAppliedVersions,
  validateMigrationFiles
} from '@main/db/migrationCore'
import type { MigrationFile } from '@main/db/migrationCore'
import type { ShimDb } from './sqliteShim'

export const MIGRATIONS_DIR = path.join(process.cwd(), 'src/main/db/migrations')

const MIGRATION_FILE_PATTERN = /^(\d+)_[A-Za-z0-9_-]+\.sql$/

function listMigrationFiles(): MigrationFile[] {
  const files: MigrationFile[] = []
  for (const entry of readdirSync(MIGRATIONS_DIR)) {
    const matched = MIGRATION_FILE_PATTERN.exec(entry)
    if (!matched) continue
    const version = Number.parseInt(matched[1] ?? '', 10)
    if (!Number.isInteger(version)) continue
    files.push({ version, name: entry, sql: readFileSync(path.join(MIGRATIONS_DIR, entry), 'utf8') })
  }
  return validateMigrationFiles(files)
}

/** 执行所有未执行的迁移，返回本次真正执行的文件名 */
export function applyMigrations(db: ShimDb): string[] {
  const sorted = listMigrationFiles()
  ensureSchemaMigrationsTable(db)
  const applied = readAppliedVersions(db)
  const pending = sorted.filter((file) => !applied.has(file.version))
  return applyMigrationBatch(db, pending)
}