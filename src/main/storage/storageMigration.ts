import { cp, mkdir, readdir, rename, rm, stat } from 'fs/promises'
import { createReadStream, existsSync, readFileSync } from 'fs'
import { createHash } from 'crypto'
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
import { withAuditAsync } from '@main/utils/auditLog'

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

interface FileDigestEntry {
  relativePath: string
  sizeBytes: number
  sha256: string
}

interface DirectoryDigest {
  files: FileDigestEntry[]
  bytes: number
}

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

/** 为迁移源目录建立文件清单（相对路径 + 大小 + SHA-256），用于复制后逐文件校验，不只比文件数量 */
async function collectDirectoryDigest(dir: string): Promise<DirectoryDigest> {
  if (!existsSync(dir)) return { files: [], bytes: 0 }
  const files: FileDigestEntry[] = []
  let bytes = 0
  const stack: Array<{ abs: string; rel: string }> = [{ abs: dir, rel: '' }]
  while (stack.length > 0) {
    const current = stack.pop() as { abs: string; rel: string }
    const entries = await readdir(current.abs, { withFileTypes: true })
    for (const entry of entries) {
      const abs = path.join(current.abs, entry.name)
      const rel = current.rel ? path.join(current.rel, entry.name) : entry.name
      if (entry.isDirectory()) {
        stack.push({ abs, rel })
      } else if (entry.isFile()) {
        const info = await stat(abs)
        files.push({
          relativePath: rel.split(path.sep).join('/'),
          sizeBytes: info.size,
          sha256: await sha256File(abs)
        })
        bytes += info.size
      }
    }
  }
  files.sort((left, right) => left.relativePath.localeCompare(right.relativePath))
  return { files, bytes }
}

function assertDirectoryDigestMatches(
  source: DirectoryDigest,
  target: DirectoryDigest,
  label: string
): void {
  if (source.files.length !== target.files.length || source.bytes !== target.bytes) {
    throw new Error(
      `${label}复制校验失败：源目录 ${source.files.length} 个文件 / ${source.bytes} 字节，目标 ${target.files.length} 个文件 / ${target.bytes} 字节`
    )
  }
  for (let index = 0; index < source.files.length; index += 1) {
    const left = source.files[index]!
    const right = target.files[index]!
    if (
      left.relativePath !== right.relativePath ||
      left.sizeBytes !== right.sizeBytes ||
      left.sha256 !== right.sha256
    ) {
      throw new Error(
        `${label}复制校验失败：文件 ${left.relativePath} 的大小或 SHA-256 不一致（可能复制不完整或内容被改动）`
      )
    }
  }
}

async function verifyDirectoryCopy(
  source: DirectoryDigest,
  targetDir: string,
  label: string
): Promise<DirectoryDigest> {
  const target = await collectDirectoryDigest(targetDir)
  assertDirectoryDigestMatches(source, target, label)
  return target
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
      libraryFiles: count('library_files') + count('legacy_library_files'),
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
export async function migrateDataLocation(targetBaseDir: string, bootstrapDirOverride?: string): Promise<StorageMigrationResult> {
  return withAuditAsync(
    { operation: 'storage.migrate', objectType: 'storage_profile', detail: { target: targetBaseDir } },
    () => migrateDataLocationCore(targetBaseDir, bootstrapDirOverride),
    (result) => ({
      objectId: result.newProfile.dbPath,
      detail: {
        schemaVersion: result.schemaVersion,
        copiedProjects: result.copiedProjects,
        copiedCadFiles: result.copiedCadFiles,
        rowCounts: result.rowCounts
      }
    })
  )
}

async function migrateDataLocationCore(targetBaseDir: string, bootstrapDirOverride?: string): Promise<StorageMigrationResult> {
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

  const stamp = stampOf(new Date())
  const stagingRoot = path.join(newProfile.dataDir, `.migrate-staging-${stamp}`)
  const stagingDb = `${newProfile.dbPath}.staging`
  const stagingAttachments = path.join(stagingRoot, 'attachments')
  const finalAttachments = path.join(newProfile.dataDir, 'attachments')
  const oldLibraryDir = path.join(oldProfile.dataDir, 'library')
  const stagingLibraryDir = path.join(stagingRoot, 'library')
  const finalLibraryDir = path.join(newProfile.dataDir, 'library')
  if (existsSync(finalLibraryDir)) {
    throw new AppError('目标位置已存在资料库目录，为防覆盖已拒绝迁移，请换一个文件夹')
  }
  const oldInboxDir = path.join(oldProfile.dataDir, 'inbox-files')
  const stagingInboxDir = path.join(stagingRoot, 'inbox-files')
  const finalInboxDir = path.join(newProfile.dataDir, 'inbox-files')
  if (existsSync(finalInboxDir)) throw new AppError('目标位置已存在收件箱附件目录，为防覆盖已拒绝迁移，请换一个文件夹')
  const bootstrapPath = getBootstrapConfigPath(bootstrapDirOverride)
  const oldBootstrap = existsSync(bootstrapPath) ? readFileSync(bootstrapPath, 'utf8') : null
  const createdDbDir = !existsSync(path.dirname(newProfile.dbPath))
  let switched = false
  let placedLibrary = false
  let placedInbox = false
  let copiedLibraryFiles = 0
  let copiedInboxFiles = 0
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

    // 第 10 阶段：只迁移平台受管的资料库与附件目录；不再读取 settings.rootDir / cadLibraryDir 等外部目录
    const copiedProjects = 0
    const copiedCadFiles = 0

    // 3.5) 受管资料库存储（旧 dataDir/library）一起复制到新数据目录下的 library，逐文件校验数量、字节数与 SHA-256
    let libraryDigest: DirectoryDigest | null = null
    if (existsSync(oldLibraryDir)) {
      libraryDigest = await collectDirectoryDigest(oldLibraryDir)
      await cp(oldLibraryDir, stagingLibraryDir, { recursive: true, preserveTimestamps: true, dereference: false })
      await verifyDirectoryCopy(libraryDigest, stagingLibraryDir, '受管资料库')
      copiedLibraryFiles = libraryDigest.files.length
    }
    let inboxDigest: DirectoryDigest | null = null
    if (existsSync(oldInboxDir)) {
      inboxDigest = await collectDirectoryDigest(oldInboxDir)
      await cp(oldInboxDir, stagingInboxDir, { recursive: true, preserveTimestamps: true, dereference: false })
      await verifyDirectoryCopy(inboxDigest, stagingInboxDir, '收件箱附件')
      copiedInboxFiles = inboxDigest.files.length
    }

    // 4) 移入正式位置并在切换 bootstrap 前复核最终目录内容
    await mkdir(newProfile.dataDir, { recursive: true })
    await rename(stagingAttachments, finalAttachments)
    placedAttachments = true
    if (existsSync(stagingLibraryDir)) {
      await rename(stagingLibraryDir, finalLibraryDir)
      placedLibrary = true
    }
    if (existsSync(stagingInboxDir)) {
      await rename(stagingInboxDir, finalInboxDir)
      placedInbox = true
    }
    if (libraryDigest) await verifyDirectoryCopy(libraryDigest, finalLibraryDir, '受管资料库')
    if (inboxDigest) await verifyDirectoryCopy(inboxDigest, finalInboxDir, '收件箱附件')
    await rename(stagingDb, newProfile.dbPath)
    verifyDb(newProfile.dbPath, oldSchema, oldCounts)

    // 5) 原子切换 bootstrap 配置（唯一数据位置）
    const nextProfile: StorageProfile = { ...newProfile, createdAt: new Date().toISOString() }
    saveStoredProfile(nextProfile, bootstrapDirOverride)
    switched = true

    await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined)
    logger.info(`数据位置迁移完成：${oldProfile.dbPath} → ${newProfile.dbPath}（重启后生效）；资料库文件 ${copiedLibraryFiles} 个，收件箱附件 ${copiedInboxFiles} 个`)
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
          writeFileSync(bootstrapPath, oldBootstrap, 'utf8')
        }
      } catch {
        /* ignore */
      }
      await rm(newProfile.dbPath, { force: true }).catch(() => undefined)
      await rm(stagingDb, { force: true }).catch(() => undefined)
      await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined)
      if (placedAttachments) await rm(finalAttachments, { recursive: true, force: true }).catch(() => undefined)
      if (placedLibrary) await rm(finalLibraryDir, { recursive: true, force: true }).catch(() => undefined)
      if (placedInbox) await rm(finalInboxDir, { recursive: true, force: true }).catch(() => undefined)
      if (preservedAttachments) {
        try {
          if (!existsSync(finalAttachments)) await rename(preservedAttachments, finalAttachments)
        } catch {
          /* 保留目录仍在原处，日志给出位置 */
          logger.error(`迁移失败后未能还原目标目录原有 attachments，保留在：${preservedAttachments}`)
        }
      }
      if (createdDbDir && !existsSync(finalAttachments) && !existsSync(finalInboxDir) && !(preservedAttachments && existsSync(preservedAttachments))) await rm(path.dirname(newProfile.dbPath), { recursive: true, force: true }).catch(() => undefined)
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