import { cp, mkdir, readdir, rename, rm, stat } from 'fs/promises'
import { existsSync, readFileSync } from 'fs'
import path from 'path'
import Database from 'better-sqlite3'
import { AppError } from '@main/utils/result'
import {
  customProfile,
  getActiveStorageProfile,
  getBootstrapConfigPath,
  profileBlockReason,
  saveStoredProfile
} from '@main/storage/storageProfile'
import type { StorageProfile } from '@main/storage/storageProfile'
import { inspectDbFile } from '@main/storage/storageInspect'
import { logger } from '@main/utils/logger'
import { stampOf } from '@main/utils/time'

export interface StorageMigrationResult {
  newProfile: StorageProfile
  copiedProjects: number
  copiedCadFiles: number
  schemaVersion: number
  rowCounts: NonNullable<ReturnType<typeof inspectDbFile>>['counts']
}

function samePath(left: string, right: string): boolean {
  const a = path.resolve(left)
  const b = path.resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

async function countFiles(dir: string): Promise<number> {
  if (!existsSync(dir)) return 0
  let total = 0
  const stack = [dir]
  while (stack.length > 0) {
    const current = stack.pop() as string
    let entries: import('fs').Dirent[]
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile()) total += 1
    }
  }
  return total
}

function readSettingsPaths(dbFile: string): { rootDir: string | null; cadLibraryDir: string | null } {
  let db: Database.Database | null = null
  try {
    db = new Database(dbFile, { readonly: true, fileMustExist: true })
    const get = (key: string): string | null => {
      try {
        const row = db?.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
        return row?.value?.trim() || null
      } catch {
        return null
      }
    }
    return { rootDir: get('rootDir'), cadLibraryDir: get('cadLibraryDir') }
  } finally {
    try {
      db?.close()
    } catch {
      /* ignore */
    }
  }
}

function verifyDb(file: string, expectedSchema: number, expectedCounts: StorageMigrationResult['rowCounts']): void {
  let db: Database.Database | null = null
  try {
    db = new Database(file, { readonly: true, fileMustExist: true })
    const integrity = db.pragma('integrity_check', { simple: true })
    if (integrity !== 'ok') throw new Error(`integrity_check 未通过：${String(integrity)}`)
    const row = db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get() as { v: number }
    if (Number(row.v) !== expectedSchema) throw new Error(`schema 版本不一致：期望 ${expectedSchema}，实际 ${row.v}`)
    const count = (table: string): number => {
      const item = db?.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number } | undefined
      return Number(item?.n ?? 0)
    }
    const actual = {
      projects: count('projects'),
      purchaseOrders: count('purchase_orders'),
      libraryFiles: count('library_files'),
      coolingProducts: count('cooling_products')
    }
    if (JSON.stringify(actual) !== JSON.stringify(expectedCounts)) {
      throw new Error(`关键表行数不一致：期望 ${JSON.stringify(expectedCounts)}，实际 ${JSON.stringify(actual)}`)
    }
  } finally {
    try {
      db?.close()
    } catch {
      /* ignore */
    }
  }
}

/**
 * 显式迁移数据位置（TASK-01）：
 * 准备 staging（DB 在线备份 + 附件复制）→ 完整性/行数校验 → 移动为正式文件 → 原子写入 bootstrap 配置。
 * 失败时清理本次新建的目标文件，旧数据位置与 bootstrap 配置保持不变；成功后需重启程序生效。
 */
export async function migrateDataLocation(targetBaseDir: string): Promise<StorageMigrationResult> {
  const oldProfile = getActiveStorageProfile()
  if (!oldProfile) throw new AppError('当前数据位置尚未初始化，无法迁移')
  if (!path.isAbsolute(targetBaseDir)) throw new AppError('目标目录必须是绝对路径')
  const newProfile = customProfile(targetBaseDir)
  if (samePath(newProfile.dbPath, oldProfile.dbPath)) throw new AppError('目标位置与当前数据位置相同，无需迁移')
  if (existsSync(newProfile.dbPath)) throw new AppError('目标位置已存在数据库文件，为防覆盖已拒绝迁移，请换一个文件夹')
  const reason = profileBlockReason(newProfile)
  if (reason) throw new AppError(reason)

  const oldCounts = inspectDbFile(oldProfile.dbPath)?.counts
  const oldSchema = inspectDbFile(oldProfile.dbPath)?.schemaVersion
  if (!oldCounts || oldSchema === undefined) throw new AppError('当前数据库无法读取，已取消迁移')
  const settingPaths = readSettingsPaths(oldProfile.dbPath)

  const stamp = stampOf(new Date())
  const stagingRoot = path.join(newProfile.dataDir, `.migrate-staging-${stamp}`)
  const stagingDb = `${newProfile.dbPath}.staging`
  const stagingAttachments = path.join(stagingRoot, 'attachments')
  const finalAttachments = path.join(newProfile.dataDir, 'attachments')
  const oldBootstrap = existsSync(getBootstrapConfigPath()) ? readFileSync(getBootstrapConfigPath(), 'utf8') : null
  const createdDbDir = !existsSync(path.dirname(newProfile.dbPath))
  let switched = false
  // 目标目录里已有的 attachments 绝不删除：先改名保留，迁移失败再改回原名
  let preservedAttachments: string | null = null
  let placedAttachments = false
  if (existsSync(finalAttachments)) {
    preservedAttachments = `${finalAttachments}.pre-migration-${stamp}`
    await rename(finalAttachments, preservedAttachments)
  }

  try {
    await mkdir(path.dirname(newProfile.dbPath), { recursive: true })
    await rm(stagingDb, { force: true })
    await mkdir(stagingAttachments, { recursive: true })

    // 1) 在线备份旧库到 staging
    const source = new Database(oldProfile.dbPath)
    try {
      source.pragma('wal_checkpoint(TRUNCATE)')
      await source.backup(stagingDb)
    } finally {
      source.close()
    }
    verifyDb(stagingDb, oldSchema, oldCounts)

    // 2) 复制项目附件与 CAD 图纸库到 staging
    const attachmentPlan: { key: 'rootDir' | 'cadLibraryDir'; src: string | null; dirName: string }[] = [
      { key: 'rootDir', src: settingPaths.rootDir, dirName: 'project-data' },
      { key: 'cadLibraryDir', src: settingPaths.cadLibraryDir, dirName: 'cad-library' }
    ]
    let copiedProjects = 0
    let copiedCadFiles = 0
    const pathUpdates: { key: string; value: string }[] = []
    for (const item of attachmentPlan) {
      if (!item.src || !existsSync(item.src)) continue
      const targetStaging = path.join(stagingAttachments, item.dirName)
      await cp(item.src, targetStaging, { recursive: true, preserveTimestamps: true, dereference: false })
      const expected = await countFiles(item.src)
      const actual = await countFiles(targetStaging)
      if (expected !== actual) throw new Error(`附件复制数量不一致：${item.dirName} 期望 ${expected}，实际 ${actual}`)
      if (item.key === 'rootDir') copiedProjects = actual
      else copiedCadFiles = actual
      pathUpdates.push({ key: item.key, value: path.join(finalAttachments, item.dirName) })
    }

    // 3) 在 staging 库里把附件路径改到新位置（业务表数据不动）
    if (pathUpdates.length > 0) {
      const db = new Database(stagingDb)
      try {
        const update = db.transaction(() => {
          for (const item of pathUpdates) {
            db.prepare(
              'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
            ).run(item.key, item.value)
          }
        })
        update()
      } finally {
        db.close()
      }
    }
    verifyDb(stagingDb, oldSchema, oldCounts)

    // 4) 移入正式位置
    await mkdir(newProfile.dataDir, { recursive: true })
    await rename(stagingAttachments, finalAttachments)
    placedAttachments = true
    await rename(stagingDb, newProfile.dbPath)
    verifyDb(newProfile.dbPath, oldSchema, oldCounts)

    // 5) 原子切换 bootstrap 配置（唯一数据位置）
    const nextProfile: StorageProfile = { ...newProfile, createdAt: new Date().toISOString() }
    saveStoredProfile(nextProfile)
    switched = true

    await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined)
    logger.info(`数据位置迁移完成：${oldProfile.dbPath} → ${newProfile.dbPath}（重启后生效）`)
    return {
      newProfile: nextProfile,
      copiedProjects,
      copiedCadFiles,
      schemaVersion: oldSchema,
      rowCounts: oldCounts
    }
  } catch (error) {
    logger.error(`数据位置迁移失败：${error instanceof Error ? error.message : String(error)}`)
    if (!switched) {
      // 恢复旧 bootstrap，清掉本次目标位置产物；旧库保持原样
      try {
        if (oldBootstrap !== null) {
          const { writeFileSync } = await import('fs')
          writeFileSync(getBootstrapConfigPath(), oldBootstrap, 'utf8')
        }
      } catch {
        /* ignore */
      }
      await rm(newProfile.dbPath, { force: true }).catch(() => undefined)
      await rm(stagingDb, { force: true }).catch(() => undefined)
      await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined)
      if (placedAttachments) await rm(finalAttachments, { recursive: true, force: true }).catch(() => undefined)
      if (preservedAttachments) {
        try {
          if (!existsSync(finalAttachments)) await rename(preservedAttachments, finalAttachments)
        } catch {
          /* 保留目录仍在原处，日志给出位置 */
          logger.error(`迁移失败后未能还原目标目录原有 attachments，保留在：${preservedAttachments}`)
        }
      }
      if (createdDbDir && !existsSync(finalAttachments) && !(preservedAttachments && existsSync(preservedAttachments))) await rm(path.dirname(newProfile.dbPath), { recursive: true, force: true }).catch(() => undefined)
    }
    if (error instanceof AppError) throw error
    throw new AppError(`迁移数据位置失败，原数据位置保持不变：${error instanceof Error ? error.message : String(error)}`)
  }
}

/** 供主进程展示目标位置说明 */
export function previewCustomProfile(baseDir: string): StorageProfile {
  return customProfile(baseDir)
}

export async function directoryFileCount(dir: string): Promise<number> {
  try {
    if (!(await stat(dir)).isDirectory()) return 0
    return await countFiles(dir)
  } catch {
    return 0
  }
}