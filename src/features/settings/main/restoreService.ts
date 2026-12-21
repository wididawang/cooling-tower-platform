import { copyFile, lstat, mkdir, readFile, rename, rm, writeFile } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { app } from 'electron'
import Database from 'better-sqlite3'
import type { BackupFilesRestoreResult, BackupInspect, BackupSummary, RestoreStatus } from '@shared/types'
import { closeDb } from '@main/db'
import { maxMigrationVersion } from '@main/db/migrate'
import {
  backupFilesDir,
  emptyBackupSummary,
  isSafeManifestRelativePath,
  readBackupManifest,
  readBackupSummary,
  sha256File
} from '@features/settings/main/backupService'
import type { BackupManifestCompat } from '@features/settings/main/backupService'
import { isInside } from '@main/utils/dir'
import { logger } from '@main/utils/logger'
import { getBackupDir, getDbPath } from '@main/utils/paths'
import { AppError } from '@main/utils/result'
import { stampOf } from '@main/utils/time'

/**
 * 从备份恢复数据。
 *
 * 设计取舍：绝不在运行中替换数据库文件——正在使用的连接、prepared statement 缓存、
 * WAL 文件都会让“热替换”变成随时可能丢数据的操作。所以这里走两步：
 * 1. 界面点「恢复」只校验备份文件（完整性、版本、manifest v2 哈希）、写 pending-restore.json 标记；
 * 2. 下次启动、`initDb()` 之前，在主进程还没打开任何连接时做文件级替换。
 * 替换前一定先把当前库 VACUUM INTO 成 `app-<时间>-pre-restore.db`，恢复错了还能再恢复回来。
 */

const BACKUP_FILE_PATTERN = /^app-\d{8}-\d{6}(-pre-restore)?\.db$/

/** 恢复失败的真实状态：rolledBack=true 表示数据库与附件都已回到恢复前；false 表示需要人工恢复 */
export class RestoreApplyError extends Error {
  readonly rolledBack: boolean
  readonly retiredDbPath?: string
  readonly originalError?: unknown

  constructor(message: string, options: { rolledBack: boolean; retiredDbPath?: string; cause?: unknown }) {
    super(message)
    this.name = 'RestoreApplyError'
    this.rolledBack = options.rolledBack
    this.retiredDbPath = options.retiredDbPath
    this.originalError = options.cause
  }
}

export interface RestoreCommitFs {
  exists(target: string): Promise<boolean>
  rename(from: string, to: string): Promise<void>
  rm(target: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>
}

export interface RestoreInboxCommitPlan {
  stagingDir: string
  currentDir: string
  keptDir: string
}

export interface RestoreCommitInput {
  dbPath: string
  retiredDbPath: string
  stagingDbPath: string
  markerPath: string
  inbox?: RestoreInboxCommitPlan
  onWarn?: (message: string, error?: unknown) => void
}

export interface RestoreCommitOutcome {
  attachmentKeptDir?: string
}

/**
 * 纯提交编排器（不依赖 Electron，文件系统操作全部注入）：
 * 提交数据库 → 提交附件 → 全成功后清理；任一步失败按相反顺序恢复附件与数据库。
 */
export async function commitRestoreTransaction(
  input: RestoreCommitInput,
  fsOps: RestoreCommitFs
): Promise<RestoreCommitOutcome> {
  const { dbPath, retiredDbPath, stagingDbPath, markerPath, inbox, onWarn } = input
  const walPath = `${dbPath}-wal`
  const shmPath = `${dbPath}-shm`
  const rollbackTemp = `${dbPath}.rollback-new`
  let movedOld = false
  let dbCommitted = false
  let inboxMovedOld = false
  let inboxCommitted = false
  let keptOldDir = ''

  try {
    await fsOps.rm(retiredDbPath, { force: true })
    await fsOps.rm(`${retiredDbPath}-wal`, { force: true })
    await fsOps.rm(`${retiredDbPath}-shm`, { force: true })
    await fsOps.rm(rollbackTemp, { force: true })
    if (await fsOps.exists(dbPath)) {
      await fsOps.rename(dbPath, retiredDbPath)
      movedOld = true
    }
    await fsOps.rm(walPath, { force: true })
    await fsOps.rm(shmPath, { force: true })
    await fsOps.rename(stagingDbPath, dbPath)
    dbCommitted = true

    if (inbox) {
      if (await fsOps.exists(inbox.currentDir)) {
        await fsOps.rename(inbox.currentDir, inbox.keptDir)
        inboxMovedOld = true
        keptOldDir = inbox.keptDir
      }
      await fsOps.rename(inbox.stagingDir, inbox.currentDir)
      inboxCommitted = true
    }

    // 只有数据库与附件都提交成功后才清理；清理失败只记 warning，不把成功报成失败
    if (movedOld) {
      try {
        await fsOps.rm(retiredDbPath, { force: true })
      } catch (error) {
        onWarn?.('清理恢复前的旧数据库失败，可稍后手动删除', error)
      }
    }
    if (keptOldDir) {
      try {
        await fsOps.rm(keptOldDir, { recursive: true, force: true })
      } catch (error) {
        onWarn?.('清理恢复前的旧附件目录失败，可稍后手动删除', error)
      }
    }
    try {
      await fsOps.rm(markerPath, { force: true })
    } catch (error) {
      onWarn?.('删除恢复标记失败，下次启动前请检查恢复标记', error)
    }
    return { attachmentKeptDir: keptOldDir || undefined }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    let attachmentRolledBack = true
    if (inbox && inboxMovedOld && !inboxCommitted) {
      try {
        if (await fsOps.exists(inbox.keptDir)) {
          if (await fsOps.exists(inbox.currentDir)) {
            await fsOps.rm(inbox.currentDir, { recursive: true, force: true })
          }
          await fsOps.rename(inbox.keptDir, inbox.currentDir)
          inboxMovedOld = false
        }
      } catch (rollbackError) {
        attachmentRolledBack = false
        onWarn?.(`恢复旧附件目录失败：${inbox.keptDir}`, rollbackError)
      }
    }

    let dbRolledBack = true
    if (dbCommitted || movedOld) {
      let newMovedAside = false
      try {
        if (dbCommitted) {
          // 回滚前必须一起清掉新库的 -wal/-shm，避免残留 WAL 污染回滚后的旧库
          await fsOps.rm(walPath, { force: true })
          await fsOps.rm(shmPath, { force: true })
          if (await fsOps.exists(dbPath)) {
            await fsOps.rename(dbPath, rollbackTemp)
            newMovedAside = true
          }
        }
        if (movedOld) {
          if (await fsOps.exists(dbPath)) throw new Error(`正式数据库路径仍被占用：${dbPath}`)
          await fsOps.rename(retiredDbPath, dbPath)
          movedOld = false
        }
        if (newMovedAside) {
          try {
            await fsOps.rm(rollbackTemp, { force: true })
          } catch (cleanupError) {
            onWarn?.('清理回滚临时数据库失败，可稍后手动删除', cleanupError)
          }
        }
      } catch (rollbackError) {
        dbRolledBack = false
        onWarn?.('回滚数据库失败', rollbackError)
        if (newMovedAside) {
          try {
            if (!(await fsOps.exists(dbPath)) && (await fsOps.exists(rollbackTemp))) {
              await fsOps.rename(rollbackTemp, dbPath)
            }
          } catch (restoreNewError) {
            onWarn?.('恢复刚就位的新数据库失败', restoreNewError)
          }
        }
      }
    }

    const rolledBack = dbRolledBack && attachmentRolledBack
    if (!rolledBack && !dbRolledBack) {
      throw new RestoreApplyError(
        `恢复失败，新数据库已启用，自动回滚没有完成：${reason}。旧数据库暂存路径：${retiredDbPath}；请不要继续写入或录入数据，关闭程序后把该文件改回 ${dbPath}（并删除同名 -wal/-shm 文件），按此路径人工恢复。`,
        { rolledBack: false, retiredDbPath, cause: error }
      )
    }
    if (!rolledBack && dbRolledBack) {
      throw new RestoreApplyError(
        `恢复失败，数据库已回滚到原库，但原附件目录未能自动还原：${reason}。原附件保留在：${inbox?.keptDir ?? ''}；请不要继续写入，关闭程序后把该目录改回 ${inbox?.currentDir ?? 'inbox-files'} 后重试。`,
        { rolledBack: false, cause: error }
      )
    }
    throw new RestoreApplyError(`恢复失败，已回滚，原数据未变：${reason}`, { rolledBack: true, cause: error })
  }
}

function markerPath(): string {
  return path.join(app.getPath('userData'), 'pending-restore.json')
}

async function readMarker(): Promise<RestoreStatus | null> {
  try {
    const raw = await readFile(markerPath(), 'utf8')
    const parsed = JSON.parse(raw) as Partial<RestoreStatus>
    if (!parsed.file || typeof parsed.file !== 'string') return null
    return {
      file: parsed.file,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : '',
      requestedAt: typeof parsed.requestedAt === 'string' ? parsed.requestedAt : ''
    }
  } catch {
    return null
  }
}

interface VerifiedBackup {
  file: string
  sizeBytes: number
  summary: BackupSummary
  manifest: BackupManifestCompat | null
  hashVerified: boolean
  databaseSha256?: string
}

/**
 * 校验：只认备份目录里、平台自己命名的、非符号链接、能被 SQLite 打开且带迁移表的文件；
 * manifest v2 存在时强制校验数据库 SHA-256 与大小，哈希不一致直接拒绝。
 */
async function verifyBackupDetailed(file: string): Promise<VerifiedBackup> {
  const resolved = path.resolve(file)
  const backupRoot = path.resolve(getBackupDir())
  if (!isInside(backupRoot, resolved) || !BACKUP_FILE_PATTERN.test(path.basename(resolved))) {
    throw new AppError('只能恢复平台自己生成的备份文件')
  }
  let info
  try {
    info = await lstat(resolved)
  } catch {
    throw new AppError('备份文件不存在，可能已经被清理了')
  }
  if (info.isSymbolicLink() || !info.isFile() || info.size < 4096) {
    throw new AppError('备份文件不完整或不是普通文件（可能是符号链接/体积过小），换一个再试')
  }

  const stamp = path.basename(resolved).match(/^app-(\d{8}-\d{6})(?:-pre-restore)?\.db$/)?.[1]
  const manifest = stamp ? await readBackupManifest(path.join(backupRoot, `files-${stamp}`)) : null
  let databaseSha256: string | undefined
  let hashVerified = false
  if (manifest && manifest.version === 2) {
    const dbMeta = manifest.database
    if (!dbMeta || typeof dbMeta !== 'object' || typeof dbMeta.sha256 !== 'string') {
      throw new AppError('备份清单 v2 缺少数据库哈希，无法校验，已拒绝恢复')
    }
    if (dbMeta.file !== path.basename(resolved)) {
      throw new AppError('备份清单记录的数据库文件名不一致，已拒绝恢复')
    }
    if (Number(dbMeta.sizeBytes) !== info.size) {
      throw new AppError('备份数据库大小与清单记录不一致，文件可能已损坏，已拒绝恢复')
    }
    const actual = await sha256File(resolved)
    if (actual !== dbMeta.sha256) {
      logger.warn(`备份数据库哈希不一致：${resolved}（期望 ${dbMeta.sha256}，实际 ${actual}）`)
      throw new AppError('备份校验失败：数据库哈希不一致，文件可能已损坏或被改动')
    }
    databaseSha256 = actual
    hashVerified = true
  }

  let probe: Database.Database | null = null
  let summary: BackupSummary = emptyBackupSummary()
  try {
    probe = new Database(resolved, { readonly: true, fileMustExist: true })
    const integrity = probe.pragma('integrity_check', { simple: true })
    if (integrity !== 'ok') throw new Error(`integrity_check = ${String(integrity)}`)
    const row = probe.prepare('SELECT coalesce(max(version), 0) AS v FROM schema_migrations').get() as {
      v: number
    }
    // 备份比当前程序还新，说明是降级恢复：表结构可能多出当前代码不认识的列，宁可拒绝
    const codeVersion = await maxMigrationVersion()
    if (row.v > codeVersion) {
      logger.warn(`备份数据版本 v${row.v} 高于当前程序 v${codeVersion}：${resolved}`)
      throw new AppError(`这个备份来自更新版本的平台（数据版本 v${row.v}），当前程序只到 v${codeVersion}，请先升级程序再恢复`)
    }
    if (manifest && manifest.version === 2 && manifest.database && typeof manifest.database === 'object') {
      if (Number(manifest.database.schemaVersion) !== Number(row.v)) {
        throw new AppError('备份数据库结构版本与清单记录不一致，已拒绝恢复')
      }
    }
    const fileSummary = await readBackupSummary(resolved)
    summary = {
      cards: countRows(probe, 'SELECT count(*) AS n FROM material_cards WHERE deleted_at IS NULL'),
      materials: countRows(probe, 'SELECT count(*) AS n FROM materials'),
      orders: countRows(probe, 'SELECT count(*) AS n FROM purchase_orders'),
      files: fileSummary.files,
      fileBytes: fileSummary.fileBytes
    }
  } catch (error) {
    if (error instanceof AppError) throw error
    logger.warn(`备份文件校验未通过：${resolved}`, error)
    throw new AppError('这个备份文件打不开，或者不是本平台的数据，换一个再试')
  } finally {
    try {
      probe?.close()
    } catch {
      /* 关不掉不影响判断 */
    }
  }
  return {
    file: resolved,
    sizeBytes: info.size,
    summary,
    manifest,
    hashVerified,
    databaseSha256
  }
}

async function verifyBackupFile(file: string): Promise<BackupInspect> {
  const verified = await verifyBackupDetailed(file)
  return {
    file: verified.file,
    sizeBytes: verified.sizeBytes,
    summary: verified.summary,
    hashVerified: verified.hashVerified,
    manifestVersion: verified.manifest?.version
  }
}

/** 老版本备份可能没有某张表，查不到就算 0，不要因此拒绝整份备份 */
function countRows(db: Database.Database, sql: string): number {
  try {
    const row = db.prepare(sql).get() as { n: number } | undefined
    return row?.n ?? 0
  } catch {
    return 0
  }
}

/** 只做检查、不写标记：界面点「恢复」后先把“会回到什么状态”摆给用户看 */
export async function inspectBackup(file: string): Promise<BackupInspect> {
  return verifyBackupFile(file)
}

/**
 * 把备份包里的资料复制到用户新选的目录。
 * 目标始终是一个新文件夹（资料恢复-时间戳），不覆盖用户现有的项目目录。
 * 只按 manifest 列出的相对路径逐项复制：拒绝路径穿越/绝对路径/符号链接；manifest v2 逐个文件校验 SHA-256。
 */
export async function copyBackupFilesToNewDir(file: string, targetParent: string): Promise<BackupFilesRestoreResult> {
  const verified = await verifyBackupDetailed(file)
  const sourceDir = backupFilesDir(verified.file)
  if (!sourceDir || !existsSync(sourceDir)) throw new AppError('这份备份里没有项目资料目录（可能是旧版备份）')
  const manifest = verified.manifest
  if (!manifest) throw new AppError('这份备份缺少资料清单（manifest.json），无法安全恢复资料')
  const parent = path.resolve(targetParent)
  const stamp = path.basename(sourceDir).replace(/^files-/, '')
  let targetRoot = path.join(parent, `资料恢复-${stamp}`)
  let index = 2
  while (existsSync(targetRoot)) {
    targetRoot = path.join(parent, `资料恢复-${stamp}(${index})`)
    index += 1
    if (index > 999) throw new AppError('目标目录里同名资料恢复文件夹太多，请先整理一下')
  }
  if (isInside(sourceDir, targetRoot)) throw new AppError('恢复目录不能选在备份目录内部，请换一个位置')
  await mkdir(parent, { recursive: true })
  await mkdir(targetRoot, { recursive: true })
  let copied = 0
  let skipped = 0
  const warnings: string[] = []
  try {
    for (const entry of manifest.files) {
      if (!entry || (entry.root !== 'project-data' && entry.root !== 'cad-library' && entry.root !== 'inbox-files')) {
        throw new AppError('资料清单中存在未知的来源目录，已拒绝恢复')
      }
      if (!isSafeManifestRelativePath(entry.path)) {
        throw new AppError(`资料清单中存在不安全路径（${String(entry.path)}），已拒绝恢复`)
      }
      const source = path.join(sourceDir, entry.root, ...entry.path.split('/'))
      const destination = path.join(targetRoot, entry.root, ...entry.path.split('/'))
      if (!isInside(sourceDir, source) || !isInside(targetRoot, destination)) {
        throw new AppError(`资料路径越出备份目录（${entry.path}），已拒绝恢复`)
      }
      let st
      try {
        st = await lstat(source)
      } catch {
        if (manifest.version === 2) throw new AppError(`备份资料缺失或已损坏：${entry.path}`)
        skipped += 1
        warnings.push(`旧备份缺少文件，已跳过：${entry.path}`)
        continue
      }
      if (st.isSymbolicLink() || !st.isFile()) {
        if (manifest.version === 2) {
          throw new AppError(`备份资料不是普通文件或为符号链接（${entry.path}），已拒绝恢复`)
        }
        skipped += 1
        warnings.push(`符号链接或非普通文件已跳过：${entry.path}`)
        continue
      }
      await mkdir(path.dirname(destination), { recursive: true })
      await copyFile(source, destination)
      if (manifest.version === 2 && entry.sha256) {
        const actual = await sha256File(destination)
        if (actual !== entry.sha256) {
          throw new AppError(`备份资料校验失败（哈希不一致）：${entry.path}`)
        }
      }
      copied += 1
    }
  } catch (error) {
    await rm(targetRoot, { recursive: true, force: true }).catch(() => undefined)
    if (error instanceof AppError) throw error
    logger.error(`复制备份资料失败：${sourceDir} -> ${targetRoot}`, error)
    throw new AppError('资料复制失败，目标目录可能没有写入权限或磁盘空间不足')
  }
  logger.info(`备份资料已复制到：${targetRoot}（${copied} 个文件，跳过 ${skipped} 个）`)
  return { dir: targetRoot, copied, skipped, warnings }
}

/** 界面确认「恢复」：校验一遍再写标记，真正的替换在下次启动前 */
export async function scheduleRestore(file: string, createdAt = ''): Promise<RestoreStatus> {
  const verified = await verifyBackupFile(file)
  const resolved = verified.file
  const existing = await readMarker()
  if (existing && path.resolve(existing.file) !== resolved) {
    logger.info(`覆盖之前的待恢复标记：${existing.file} → ${resolved}`)
  }
  const status: RestoreStatus = {
    file: resolved,
    sizeBytes: verified.sizeBytes,
    summary: verified.summary,
    createdAt,
    requestedAt: new Date().toISOString()
  }
  await mkdir(path.dirname(markerPath()), { recursive: true })
  await writeFile(markerPath(), JSON.stringify(status, null, 2), 'utf8')
  logger.info(`已安排下次启动时恢复：${resolved}`)
  return status
}

export async function getRestoreStatus(): Promise<RestoreStatus | null> {
  const marker = await readMarker()
  if (!marker) return null
  // 标记里的文件已经没了（比如被清理），顺手把标记也清掉，别让用户对着一个假提示
  if (!existsSync(marker.file)) {
    await rm(markerPath(), { force: true })
    return null
  }
  return marker
}

export async function cancelRestore(): Promise<void> {
  await rm(markerPath(), { force: true })
  logger.info('已取消待执行的数据库恢复')
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await lstat(target)
    return true
  } catch {
    return false
  }
}

interface PreparedInboxRestore extends RestoreInboxCommitPlan {
  entriesCount: number
}

/**
 * 恢复收件箱附件：准备阶段只写 .inbox-restore-* 暂存目录并逐文件校验哈希，
 * 不改当前 inbox-files；真正交换机箱目录由 commitRestoreTransaction 执行。
 */
async function prepareInboxRestore(
  manifest: BackupManifestCompat | null,
  sourceDir: string | null
): Promise<PreparedInboxRestore | null> {
  const inboxEntries = (manifest?.files ?? []).filter((entry) => entry.root === 'inbox-files')
  const hasInboxRoot = Boolean(manifest?.roots?.some((root) => root.label === 'inbox-files'))
  if (!manifest || !sourceDir || (!hasInboxRoot && inboxEntries.length === 0)) {
    logger.info('该备份不含收件箱附件，保留当前 inbox-files 不动')
    return null
  }
  const userData = app.getPath('userData')
  const currentDir = path.join(userData, 'inbox-files')
  let stagingDir = path.join(userData, `.inbox-restore-${Date.now()}`)
  let suffix = 2
  while (existsSync(stagingDir)) {
    stagingDir = path.join(userData, `.inbox-restore-${Date.now()}-${suffix}`)
    suffix += 1
  }
  let keptDir = `${currentDir}.pre-restore-${stampOf(new Date())}`
  let keptIndex = 2
  while (existsSync(keptDir)) {
    keptDir = `${currentDir}.pre-restore-${stampOf(new Date())}-${keptIndex}`
    keptIndex += 1
  }
  await rm(stagingDir, { recursive: true, force: true })
  await mkdir(stagingDir, { recursive: true })
  try {
    for (const entry of inboxEntries) {
      if (!isSafeManifestRelativePath(entry.path)) throw new AppError(`备份附件清单路径不安全：${String(entry.path)}`)
      const src = path.join(sourceDir, 'inbox-files', ...entry.path.split('/'))
      const dest = path.join(stagingDir, ...entry.path.split('/'))
      if (!isInside(sourceDir, src) || !isInside(stagingDir, dest)) throw new AppError('备份附件路径越界，已拒绝恢复')
      await mkdir(path.dirname(dest), { recursive: true })
      await copyFile(src, dest)
      if (manifest.version === 2 && entry.sha256) {
        const actual = await sha256File(dest)
        if (actual !== entry.sha256) throw new AppError(`备份附件校验失败（哈希不一致）：${entry.path}`)
      }
    }
    return { stagingDir, currentDir, keptDir, entriesCount: inboxEntries.length }
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
    if (error instanceof AppError) throw error
    throw new AppError(`收件箱附件恢复失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * 启动前执行：在 initDb() 之前调用。
 * 返回实际恢复的备份文件名；没有待恢复任务时返回 null。
 * 所有准备（安全网、数据库暂存哈希、附件暂存哈希）完成后才关闭数据库并提交；
 * 提交失败会按真实结果抛出 RestoreApplyError，供启动提示区分“已回滚”和“需人工恢复”。
 */
export async function applyPendingRestore(): Promise<string | null> {
  const marker = await readMarker()
  if (!marker) return null

  const dbPath = getDbPath()
  const dbDir = path.dirname(dbPath)
  const staging = `${dbPath}.restoring`
  let preparedInbox: PreparedInboxRestore | null = null

  try {
    const verified = await verifyBackupDetailed(marker.file)
    const target = verified.file
    const sourceDir = backupFilesDir(verified.file)
    await mkdir(dbDir, { recursive: true })
    await mkdir(getBackupDir(), { recursive: true })
    // 上次中断可能留下半成品，先清掉
    await rm(staging, { force: true })

    // 1) 当前库先留一份安全网。当前库打不开就直接中止，绝不盲目覆盖。
    if (existsSync(dbPath)) {
      const safeFile = path.join(getBackupDir(), `app-${stampOf(new Date())}-pre-restore.db`)
      await rm(safeFile, { force: true })
      const current = new Database(dbPath)
      try {
        current.exec(`VACUUM INTO '${safeFile.replace(/'/g, "''")}'`)
      } catch (error) {
        logger.error('恢复前备份当前数据库失败，已取消恢复', error)
        throw new AppError('当前数据库无法读取，已取消恢复以免丢数据')
      } finally {
        try {
          current.close()
        } catch {
          /* ignore */
        }
      }
      logger.info(`恢复前已备份当前数据库：${safeFile}`)
    }

    // 2) 先完整复制到临时文件并复核哈希；v2 再校验一次，避免“复制一半”把库搞坏
    await copyFile(target, staging)
    if (verified.manifest?.version === 2 && verified.databaseSha256) {
      const stagedHash = await sha256File(staging)
      if (stagedHash !== verified.databaseSha256) {
        throw new AppError('恢复暂存文件校验失败，已取消恢复，原数据库未动')
      }
    }

    // 3) 附件也只做暂存与哈希校验；所有准备完成前不 closeDb、不改任何正式路径
    preparedInbox = await prepareInboxRestore(verified.manifest, sourceDir)

    closeDb()
    await commitRestoreTransaction(
      {
        dbPath,
        retiredDbPath: `${dbPath}.old`,
        stagingDbPath: staging,
        markerPath: markerPath(),
        inbox: preparedInbox ?? undefined,
        onWarn: (message, error) => logger.warn(message, error)
      },
      {
        exists: pathExists,
        rename: (from, to) => rename(from, to),
        rm: (target, options) => rm(target, options)
      }
    )
    const attachmentNote = preparedInbox ? `附件恢复 ${preparedInbox.entriesCount} 个` : ''
    logger.info(`已从备份恢复数据库：${target}${attachmentNote ? `；${attachmentNote}` : ''}`)
    return path.basename(target)
  } catch (error) {
    const failure =
      error instanceof RestoreApplyError
        ? error
        : error instanceof AppError
          ? new RestoreApplyError(`${error.message}（已回滚，原数据未变）`, { rolledBack: true, cause: error })
          : new RestoreApplyError(
              `恢复失败，已回滚，原数据未变：${error instanceof Error ? error.message : String(error)}`,
              { rolledBack: true, cause: error }
            )
    if (failure.rolledBack) {
      // 回滚成功才把坏标记挪走，避免每次启动都卡在同一个备份上反复失败
      try {
        await rename(markerPath(), path.join(app.getPath('userData'), `pending-restore.failed-${Date.now()}.json`))
      } catch {
        /* ignore */
      }
      try {
        await rm(staging, { force: true })
      } catch {
        /* ignore */
      }
      if (preparedInbox) await rm(preparedInbox.stagingDir, { recursive: true, force: true }).catch(() => undefined)
    }
    // 回滚未完成时保留恢复标记、retired 旧库与暂存内容，等待人工按错误里的路径处理
    logger.error('从备份恢复数据库失败', failure)
    throw failure
  }
}
