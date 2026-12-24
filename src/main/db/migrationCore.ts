import { mkdir, readdir, rename, rm, stat } from 'fs/promises'
import path from 'path'
import { stampOf } from '@main/utils/time'
import { AppError } from '@main/utils/result'

/**
 * 迁移核心逻辑（不依赖 electron，便于在纯 Node 测试里验证）。
 * 生产入口 migrate.ts 负责读取迁移目录、调用 better-sqlite3 的在线备份接口并做完整性校验。
 */

export interface MigrationDb {
  exec(sql: string): unknown
  prepare(sql: string): {
    all(...params: unknown[]): unknown[]
    get(...params: unknown[]): unknown
    run(...params: unknown[]): unknown
  }
  transaction<T>(fn: () => T): () => T
  pragma?(text: string, options?: { simple?: boolean }): unknown
}

export interface MigrationFile {
  version: number
  name: string
  sql: string
}

export interface RunMigrationsOptions {
  db: MigrationDb
  files: MigrationFile[]
  /** 有旧库升级时必填：备份目录（来自 getBackupDir，不再用 db 同级的 backups） */
  backupDir?: string
  /** 在线备份到指定临时文件；失败必须抛错 */
  backup?: (targetTmp: string) => Promise<void>
  /** 备份校验：integrity_check + 版本/大小校验；失败必须抛错 */
  validateBackup?: (targetTmp: string, expectedVersion: number) => Promise<void>
  onLog?: (message: string) => void
  keep?: number
  now?: () => Date
}

const SCHEMA_MIGRATIONS_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
`

const PRE_MIGRATE_KEEP = 5
const PRE_MIGRATE_PATTERN = /^pre-migrate-v\d+-[\dT-]+(?:-\d+)?\.db$/

export function readAppliedVersions(db: MigrationDb): Set<number> {
  const rows = db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]
  return new Set(rows.map((row) => Number(row.version)))
}

async function uniqueTarget(base: string): Promise<string> {
  let target = base
  for (let index = 2; index < 1000; index += 1) {
    try {
      await stat(target)
      target = base.replace(/\.db$/, `-${index}.db`)
    } catch {
      return target
    }
  }
  throw new AppError('备份文件名冲突过多，请清理备份目录后重试')
}

async function pruneOldBackups(dir: string, keep: number, onLog?: (message: string) => void): Promise<void> {
  try {
    const names = (await readdir(dir)).filter((name) => PRE_MIGRATE_PATTERN.test(name)).sort()
    const overflow = names.slice(0, Math.max(0, names.length - keep))
    for (const name of overflow) {
      await rm(path.join(dir, name), { force: true }).catch(() => undefined)
      onLog?.(`清理过期迁移前备份：${name}`)
    }
  } catch {
    /* 清理失败不影响迁移成功 */
  }
}

async function backupBeforeMigrate(
  appliedMax: number,
  backupDir: string,
  backup: (targetTmp: string) => Promise<void>,
  validateBackup: ((targetTmp: string, expectedVersion: number) => Promise<void>) | undefined,
  options: RunMigrationsOptions
): Promise<string> {
  const dir = path.resolve(backupDir)
  const stamp = stampOf((options.now ?? (() => new Date()))())
  const tmp = path.join(dir, `pre-migrate-v${appliedMax}-${stamp}.db.tmp`)
  let finalFile = ''
  try {
    await mkdir(dir, { recursive: true })
    await rm(tmp, { force: true })
    await backup(tmp)
    const info = await stat(tmp)
    if (!info.isFile() || info.size <= 0) throw new Error('备份文件为空或不存在')
    if (validateBackup) await validateBackup(tmp, appliedMax)
    finalFile = await uniqueTarget(path.join(dir, `pre-migrate-v${appliedMax}-${stamp}.db`))
    await rename(tmp, finalFile)
    options.onLog?.(`迁移前已备份数据库并校验通过：${finalFile}`)
    await pruneOldBackups(dir, options.keep ?? PRE_MIGRATE_KEEP, options.onLog)
    return finalFile
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined)
    options.onLog?.(
      `迁移前备份失败，已阻断数据库升级：${error instanceof Error ? error.message : String(error)}`
    )
    if (error instanceof AppError) throw error
    throw new AppError('数据库升级前自动备份失败，已中止升级，原数据没有改动；请检查备份目录权限和磁盘空间后重试')
  }
}

/** 纯前置校验：版本号必须为正整数、不重复，且覆盖 1..maxSupported 连续版本。返回按版本排序的副本。 */
export function validateMigrationFiles(files: MigrationFile[]): MigrationFile[] {
  const sorted = [...files].sort((left, right) => left.version - right.version)
  const seen = new Map<number, string>()
  for (const file of sorted) {
    if (!Number.isInteger(file.version) || file.version <= 0) {
      throw new AppError(`迁移文件版本号不合法（必须是大于 0 的整数）：${file.name}（v${file.version}）`)
    }
    const existing = seen.get(file.version)
    if (existing) {
      throw new AppError(`迁移文件版本重复：v${file.version}（${existing}、${file.name}）`)
    }
    seen.set(file.version, file.name)
  }
  if (sorted.length === 0) return sorted
  const maxSupported = sorted[sorted.length - 1]!.version
  const missing: number[] = []
  for (let version = 1; version <= maxSupported; version += 1) {
    if (!seen.has(version)) missing.push(version)
  }
  if (missing.length > 0) {
    const detail = missing.map((version) => `v${version}`).join('、')
    throw new AppError(`迁移文件版本不连续，缺少 ${detail}（当前最高版本 v${maxSupported}）`)
  }
  return sorted
}

export function ensureSchemaMigrationsTable(db: MigrationDb): void {
  db.exec(SCHEMA_MIGRATIONS_SQL)
}

function isIntegrityOk(result: unknown): boolean {
  if (Array.isArray(result)) {
    if (result.length !== 1) return false
    const first = result[0] as Record<string, unknown> | undefined
    return first !== undefined && Object.values(first)[0] === 'ok'
  }
  return result === 'ok'
}

/**
 * 在单个事务里执行整批待执行迁移；任一 SQL、版本记录写入或提交前完整性检查失败则整批回滚。
 * 成功返回已提交的文件名；成功日志由调用方在事务提交后再写。
 */
export function applyMigrationBatch(db: MigrationDb, files: MigrationFile[]): string[] {
  if (files.length === 0) return []
  const apply = db.transaction(() => {
    const executed: string[] = []
    for (const file of files) {
      try {
        db.exec(file.sql)
        db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          file.version,
          file.name,
          new Date().toISOString()
        )
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new AppError(`迁移文件 ${file.name} 执行失败，整批迁移已回滚：${reason}`)
      }
      executed.push(file.name)
    }
    try {
      if (typeof db.pragma === 'function') {
        const integrity = db.pragma('integrity_check')
        if (!isIntegrityOk(integrity)) {
          throw new Error(`integrity_check 返回异常：${String(integrity)}`)
        }
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new AppError(`迁移后完整性检查未通过，整批迁移已回滚：${reason}`)
    }
    return executed
  })
  return apply()
}

/**
 * 按版本执行迁移；整批待执行迁移的 SQL 与 schema_migrations 写入放在同一个事务里。
 * 规则：
 * - 运行前先做纯前置校验：拒绝版本号非法、重复版本、1..maxSupported 缺号；
 * - 已应用的版本高于程序内置最高版本：拒绝启动，防止降级破坏表结构；
 * - 已有数据且存在待执行迁移：必须先完成备份 + 校验，任何失败都阻断迁移；
 * - 只有备份校验通过并完成改名后，才按保留策略清理旧备份；
 * - 任一迁移失败整批回滚，已执行列表为空，成功日志只在事务提交后记录。
 */
export async function runMigrationsWithOptions(options: RunMigrationsOptions): Promise<string[]> {
  const { db } = options
  const sorted = validateMigrationFiles(options.files)
  ensureSchemaMigrationsTable(db)
  const applied = readAppliedVersions(db)
  const maxApplied = applied.size > 0 ? Math.max(...applied) : 0
  const maxSupported = sorted.reduce((max, file) => (file.version > max ? file.version : max), 0)
  if (maxApplied > maxSupported) {
    throw new AppError(
      `数据库数据版本（v${maxApplied}）高于当前程序支持的版本（v${maxSupported}），已阻止启动以免损坏数据；请使用更新版本的程序打开`
    )
  }
  if (sorted.length === 0) {
    options.onLog?.('迁移目录里没有任何 .sql 文件')
    return []
  }
  const pending = sorted.filter((file) => !applied.has(file.version))
  if (pending.length === 0) return []

  if (applied.size > 0) {
    if (!options.backupDir) throw new AppError('缺少迁移前备份目录配置，已中止数据库升级')
    if (!options.backup) throw new AppError('数据库在线备份接口不可用，已中止数据库升级')
    await backupBeforeMigrate(maxApplied, options.backupDir, options.backup, options.validateBackup, options)
  }

  const ran = applyMigrationBatch(db, pending)
  for (const name of ran) options.onLog?.(`数据库迁移已执行：${name}`)
  return ran
}