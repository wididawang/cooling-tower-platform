import { createHash } from 'crypto'
import { createReadStream } from 'fs'
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'fs/promises'
import path from 'path'
import { app } from 'electron'
import Database from 'better-sqlite3'
import type { BackupInfo, BackupMirrorInfo, BackupSummary, BackupVerifyResult } from '@shared/types'
import { getDb } from '@main/db'
import { getBackupDir, getLibraryStorageDir } from '@main/utils/paths'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'
import { stampOf } from '@main/utils/time'
import { getSettings } from '@features/settings/main/settingsService'
import { withAuditAsync } from '@main/utils/auditLog'

/** 日常备份 app-YYYYMMDD-HHMMSS.db；从备份恢复前自动留的安全网是 app-...-pre-restore.db */
const BACKUP_PATTERN = /^app-\d{8}-\d{6}(-pre-restore)?\.db$/
const FILE_BACKUP_PATTERN = /^files-\d{8}-\d{6}$/
const STALE_BACKUP_AGE_MS = 24 * 60 * 60 * 1000
const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

type BackupRootLabel = 'project-data' | 'cad-library' | 'inbox-files' | 'library-storage'

interface BackupRootInfo {
  label: BackupRootLabel
  source: string
  target: string
  fileCount: number
  bytes: number
}

export interface BackupFileEntry {
  root: BackupRootLabel
  /** 相对 root 的路径，统一用正斜杠 */
  path: string
  sizeBytes: number
  mtimeMs: number
  /** manifest v2：文件内容 SHA-256，恢复时逐个校验 */
  sha256?: string
}

export interface BackupDatabaseInfo {
  file: string
  sizeBytes: number
  sha256: string
  schemaVersion: number
}

export interface BackupManifestV2 {
  version: 2
  createdAt: string
  database: BackupDatabaseInfo
  /** true = 所有资料都复制成功；false = 有路径没读到/复制失败，界面要提示 */
  complete: boolean
  roots: BackupRootInfo[]
  files: BackupFileEntry[]
}

/** 兼容读取旧版 v1 manifest（没有 hash，只能按完整性与路径规则校验） */
export interface BackupManifestCompat {
  version: 1 | 2
  createdAt: string
  database: string | BackupDatabaseInfo
  complete: boolean
  roots: BackupRootInfo[]
  files: BackupFileEntry[]
}

export async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

function isSubPath(parent: string, child: string): boolean {
  const rel = path.relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function stampFromBackup(file: string): string | null {
  const match = path.basename(file).match(/^app-(\d{8}-\d{6})(?:-pre-restore)?\.db$/)
  return match?.[1] ?? null
}

function fileDirForStamp(stamp: string): string {
  return path.join(getBackupDir(), `files-${stamp}`)
}

/** 给恢复页/资料恢复用：从 app-xxx.db 推出同时间戳的资料目录 */
export function backupFilesDir(file: string): string | null {
  const stamp = stampFromBackup(file)
  return stamp ? fileDirForStamp(stamp) : null
}

/** 校验 manifest 里的相对路径：禁止绝对路径、盘符、.. 穿越、NUL 和反斜杠 */
export function isSafeManifestRelativePath(relative: string): boolean {
  if (!relative || relative.includes('\0') || relative.includes('\\')) return false
  if (relative.startsWith('/') || /^[a-zA-Z]:/.test(relative)) return false
  const segments = relative.split('/')
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
}

/** 把一个目录复制到备份包；单个文件失败不中断整次备份，只记 warning */
async function copyRoot(
  sourceDir: string,
  targetDir: string,
  label: BackupRootLabel,
  files: BackupFileEntry[],
  warnings: string[],
  backupRoot: string,
  optional = false
): Promise<BackupRootInfo> {
  const source = path.resolve(sourceDir)
  const target = path.resolve(targetDir)
  const rootInfo: BackupRootInfo = { label, source, target, fileCount: 0, bytes: 0 }
  let sourceStat
  try {
    sourceStat = await stat(source)
  } catch {
    if (!optional) warnings.push(`${label}：源目录不存在或读不到，已跳过（${source}）`)
    return rootInfo
  }
  if (!sourceStat.isDirectory()) {
    warnings.push(`${label}：源路径不是目录，已跳过（${source}）`)
    return rootInfo
  }
  await mkdir(target, { recursive: true })

  const walk = async (relative: string): Promise<void> => {
    const absDir = relative ? path.join(source, relative) : source
    // 备份目录如果正好在资料目录里面，跳过它，避免把备份再备份一遍
    if (isSubPath(backupRoot, absDir)) return
    let entries
    try {
      entries = await readdir(absDir, { withFileTypes: true })
    } catch (error) {
      warnings.push(`${label}/${relative || '.'}：目录读不到，已跳过（${String(error)}）`)
      return
    }
    for (const entry of entries) {
      // 第 11 阶段：受管资料库的内部临时目录（.pending 登记、.staging 未完成暂存）不进入备份，
      // 避免把半截文件/进行中的任务登记卷进 manifest；正式落位文件都在 files/ 与 derived/ 下。
      if (label === 'library-storage' && entry.isDirectory() && (entry.name === '.pending' || entry.name === '.staging')) {
        continue
      }
      const childRel = relative ? path.join(relative, entry.name) : entry.name
      const childAbs = path.join(source, childRel)
      if (entry.isSymbolicLink()) {
        warnings.push(`${label}/${childRel.replaceAll(path.sep, '/')}：符号链接已跳过`)
        continue
      }
      if (entry.isDirectory()) {
        try {
          await mkdir(path.join(target, childRel), { recursive: true })
          await walk(childRel)
        } catch (error) {
          warnings.push(`${label}/${childRel.replaceAll(path.sep, '/')}：目录创建失败，已跳过（${String(error)}）`)
        }
        continue
      }
      if (!entry.isFile()) continue
      try {
        const destination = path.join(target, childRel)
        await mkdir(path.dirname(destination), { recursive: true })
        await copyFile(childAbs, destination)
        const copied = await stat(destination)
        await utimes(destination, copied.atime, copied.mtime).catch(() => undefined)
        const digest = await sha256File(destination)
        rootInfo.fileCount += 1
        rootInfo.bytes += copied.size
        files.push({
          root: label,
          path: childRel.split(path.sep).join('/'),
          sizeBytes: copied.size,
          mtimeMs: copied.mtimeMs,
          sha256: digest
        })
      } catch (error) {
        warnings.push(`${label}/${childRel.replaceAll(path.sep, '/')}：复制失败，已跳过（${String(error)}）`)
      }
    }
  }

  await walk('')
  return rootInfo
}

async function prepareBackupFiles(
  stamp: string,
  stagingRoot: string,
  database: BackupDatabaseInfo
): Promise<{
  stagingDir: string
  finalDir: string
  fileCount: number
  fileBytes: number
  complete: boolean
  warnings: string[]
}> {
  const backupRoot = path.resolve(getBackupDir())
  const stagingDir = path.join(stagingRoot, `files-${stamp}`)
  const finalDir = fileDirForStamp(stamp)
  const files: BackupFileEntry[] = []
  const warnings: string[] = []
  const roots: BackupRootInfo[] = []
  try {
    await mkdir(stagingDir, { recursive: true })
    // 第 10 阶段：只备份平台自己管理的数据目录（受管资料库、收件箱附件），
    // 不再读取 settings.rootDir / cadLibraryDir / libraryRoot 等外部目录。
    const rootsToCopy: { label: BackupRootLabel; dir: string }[] = []
    // 收件箱附件实际存在 userData/inbox-files，数据库只记相对路径；必须一起备份，否则恢复后附件全丢
    const inboxDir = path.resolve(app.getPath('userData'), 'inbox-files')
    rootsToCopy.push({ label: 'inbox-files', dir: inboxDir })
    // 受管资料库存储（getDataDir()/library）：实际文件独立存放在永久数据目录，备份必须包含它
    const libraryStorageDir = path.resolve(getLibraryStorageDir())
    if (!rootsToCopy.some((item) => isSubPath(item.dir, libraryStorageDir))) {
      rootsToCopy.push({ label: 'library-storage', dir: libraryStorageDir })
    }
    // 如果两个目录互相包含，只复制范围更大的那个，避免同一批文件复制两遍
    const deduped = rootsToCopy.filter(
      (item, index) =>
        !rootsToCopy.some((other, otherIndex) => otherIndex !== index && isSubPath(other.dir, item.dir) && other.dir !== item.dir)
    )
    for (const root of deduped) {
      const target = path.join(stagingDir, root.label)
      const optional = root.label === 'inbox-files' || root.label === 'library-storage'
      roots.push(await copyRoot(root.dir, target, root.label, files, warnings, backupRoot, optional))
    }
  } catch (error) {
    warnings.push(`受管资料目录备份失败：${String(error)}`)
    logger.warn(`受管资料目录备份失败：${String(error)}`)
  }
  const manifest: BackupManifestV2 = {
    version: 2,
    createdAt: new Date().toISOString(),
    database,
    complete: warnings.length === 0,
    roots,
    files
  }
  const manifestPath = path.join(stagingDir, 'manifest.json')
  const manifestTmp = `${manifestPath}.tmp`
  await writeFile(manifestTmp, JSON.stringify(manifest, null, 2), 'utf8')
  await rename(manifestTmp, manifestPath)
  return {
    stagingDir,
    finalDir,
    fileCount: files.length,
    fileBytes: roots.reduce((sum, root) => sum + root.bytes, 0),
    complete: manifest.complete,
    warnings
  }
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  try {
    await rename(from, to)
  } catch {
    // Windows 杀毒/索引可能短暂占用刚写完的文件，重试一次；仍失败则把错误交给上层
    await delay(120)
    await rename(from, to)
  }
}

async function pickBackupTime(suffix = ''): Promise<{ now: Date; stamp: string }> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const now = new Date()
    const stamp = stampOf(now)
    const file = path.join(getBackupDir(), `app-${stamp}${suffix}.db`)
    const otherFile = path.join(getBackupDir(), `app-${stamp}.db`)
    const filesDir = fileDirForStamp(stamp)
    if (!(await pathExists(file)) && !(await pathExists(otherFile)) && !(await pathExists(filesDir))) return { now, stamp }
    await delay(1050)
  }
  throw new AppError('备份文件名冲突，请稍后重试')
}

/** 清理超过 24 小时的崩溃遗留：.staging-*、app-*.tmp、没有对应数据库的 files-* 目录；不动正式备份与 -pre-restore */
export async function cleanupStaleBackupArtifacts(nowMs = Date.now()): Promise<void> {
  const dir = getBackupDir()
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return
  }
  for (const entry of entries) {
    const full = path.join(dir, entry)
    try {
      const info = await stat(full)
      if (nowMs - info.mtimeMs <= STALE_BACKUP_AGE_MS) continue
      if (entry.startsWith('.staging-')) {
        await rm(full, { recursive: true, force: true })
        logger.warn(`清理遗留备份暂存目录：${entry}`)
      } else if (/^app-.*\.tmp$/.test(entry) && info.isFile()) {
        await rm(full, { force: true })
        logger.warn(`清理遗留备份临时文件：${entry}`)
      } else if (FILE_BACKUP_PATTERN.test(entry) && info.isDirectory()) {
        const stamp = entry.slice('files-'.length)
        const hasBackup = (await pathExists(path.join(dir, `app-${stamp}.db`))) ||
          (await pathExists(path.join(dir, `app-${stamp}-pre-restore.db`)))
        if (!hasBackup) {
          await rm(full, { recursive: true, force: true })
          logger.warn(`清理无对应数据库的遗留资料备份目录：${entry}`)
        }
      }
    } catch (error) {
      logger.warn(`清理遗留备份内容失败：${entry}`, error)
    }
  }
}

/**
 * 异步数据库快照 + 完整性/版本/SHA-256 校验，数据库与资料先留在隐藏暂存目录，
 * 全部就绪后先发布 files-<stamp>，最后把数据库改名为正式 app-<stamp>.db 作为可见提交标记。
 */
export async function backupNow(): Promise<BackupInfo> {
  return withAuditAsync(
    { operation: 'backup.create', objectType: 'backup' },
    () => backupNowCore(),
    (info) => ({
      objectId: path.basename(info.file),
      detail: {
        sizeBytes: info.sizeBytes,
        fileCount: info.fileCount,
        fileBytes: info.fileBytes,
        includesFiles: info.includesFiles,
        manifestVersion: info.manifestVersion
      }
    })
  )
}

interface BackupSourceDb {
  backup?: (target: string) => Promise<unknown> | unknown
  exec(sql: string): unknown
}

export interface CreateFullBackupOptions {
  /** '-pre-restore' = 恢复前安全备份（文件名 app-<stamp>-pre-restore.db） */
  suffix?: '-pre-restore'
  /** true 时资料文件有任何一项复制失败就放弃本次备份并抛错 */
  requireComplete?: boolean
  /** 备份成功后按设置镜像到异盘 */
  mirror?: boolean
  /** 恢复前阶段数据库连接尚未初始化，读取设置会失败，跳过按保留份数清理 */
  skipPrune?: boolean
}

/**
 * 生成一份完整备份（数据库在线快照 + inbox-files + 受管资料库 + manifest v2），
 * 供日常备份（backupNow）和恢复前安全备份（createPreRestoreBackup）复用。
 */
export async function createFullBackup(db: BackupSourceDb, options: CreateFullBackupOptions = {}): Promise<BackupInfo> {
  const suffix = options.suffix ?? ''
  const dir = getBackupDir()
  await mkdir(dir, { recursive: true })
  await cleanupStaleBackupArtifacts()
  const { now, stamp } = await pickBackupTime(suffix)
  const file = path.join(dir, `app-${stamp}${suffix}.db`)
  const stagingRoot = path.join(dir, `.staging-${stamp}${suffix}`)
  const stagingDb = path.join(stagingRoot, `app-${stamp}${suffix}.db`)
  await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined)
  await mkdir(stagingRoot, { recursive: true })
  try {
    if (typeof db.backup === 'function') {
      await db.backup(stagingDb)
    } else {
      db.exec(`VACUUM INTO '${stagingDb.replace(/'/g, "''")}'`)
    }
  } catch (error) {
    await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined)
    logger.error('数据库备份失败', error)
    throw new AppError('数据库备份失败，请检查磁盘空间后重试')
  }
  let sizeBytes = 0
  let schemaVersion = 0
  let digest = ''
  let probe: Database.Database | null = null
  try {
    const info = await stat(stagingDb)
    sizeBytes = info.size
    if (!info.isFile() || sizeBytes < 4096) throw new Error('备份快照体积异常')
    probe = new Database(stagingDb, { readonly: true, fileMustExist: true })
    const integrity = probe.pragma('integrity_check', { simple: true })
    if (integrity !== 'ok') throw new Error(`integrity_check = ${String(integrity)}`)
    const row = probe.prepare('SELECT coalesce(max(version), 0) AS v FROM schema_migrations').get() as
      | { v: number }
      | undefined
    schemaVersion = Number(row?.v ?? 0)
    probe.close()
    probe = null
    digest = await sha256File(stagingDb)
  } catch (error) {
    try {
      probe?.close()
    } catch {
      /* ignore */
    }
    await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined)
    logger.error('数据库备份校验失败', error)
    throw new AppError('数据库备份校验未通过，已放弃本次备份，原数据未动')
  }

  const database: BackupDatabaseInfo = {
    file: path.basename(file),
    sizeBytes,
    sha256: digest,
    schemaVersion
  }
  let files: Awaited<ReturnType<typeof prepareBackupFiles>>
  try {
    files = await prepareBackupFiles(stamp, stagingRoot, database)
  } catch (error) {
    await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined)
    logger.error('备份清单写入失败', error)
    throw new AppError('备份清单写入失败，已放弃本次备份，原数据未动')
  }
  if (options.requireComplete && !files.complete) {
    const detail = files.warnings.slice(0, 3).join('；')
    await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined)
    logger.error(`完整备份未通过，已放弃本次备份：${detail}`)
    throw new AppError(`完整备份未通过：资料文件没有全部复制成功${detail ? `（${detail}）` : ''}`)
  }

  let filesDirPublished = false
  try {
    await renameWithRetry(files.stagingDir, files.finalDir)
    filesDirPublished = true
    await renameWithRetry(stagingDb, file)
  } catch (error) {
    if (filesDirPublished) await rm(files.finalDir, { recursive: true, force: true }).catch(() => undefined)
    await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined)
    logger.error('备份发布失败', error)
    throw new AppError('备份保存失败，已有备份未受影响；请检查磁盘空间或关闭占用程序后重试')
  }
  await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined)

  const warning = files.complete
    ? undefined
    : files.warnings.slice(0, 3).join('；') + (files.warnings.length > 3 ? `；等 ${files.warnings.length} 项` : '')
  if (!options.skipPrune) await pruneBackups(getSettings().backupKeep)
  let mirror: BackupMirrorInfo | null = null
  if (options.mirror && files.complete) {
    mirror = await syncBackupToOffsite(file)
  }
  logger.info(
    `备份完成：${file}（DB ${sizeBytes} 字节，sha256 ${digest.slice(0, 12)}…，schema ${schemaVersion}）；资料 ${files.fileCount} 个 / ${files.fileBytes} 字节${files.complete ? '' : '（有失败项）'}${
      mirror ? (mirror.ok ? `；已同步异盘：${mirror.dir}` : `；异盘同步失败：${mirror.error ?? '未知原因'}`) : ''
    }`
  )
  return {
    file,
    sizeBytes,
    createdAt: now.toISOString(),
    includesFiles: files.complete,
    fileCount: files.fileCount,
    fileBytes: files.fileBytes,
    fileWarning: warning,
    fileDir: files.complete ? files.finalDir : undefined,
    manifestVersion: 2,
    databaseSha256: digest,
    mirror
  }
}

async function backupNowCore(): Promise<BackupInfo> {
  return createFullBackup(getDb(), { mirror: true })
}

/**
 * 恢复前安全网：把当前数据库 + inbox-files + 受管资料库完整备份成一份可恢复的 -pre-restore 备份
 * （与普通备份同格式、同 manifest v2、可再次被恢复）；资料未全部复制成功直接抛错。
 */
export async function createPreRestoreBackup(db: BackupSourceDb): Promise<BackupInfo> {
  return createFullBackup(db, { suffix: '-pre-restore', requireComplete: true, mirror: false, skipPrune: true })
}

const OFFSITE_KEEP = 2

/** 只读校验一份备份对应的数据库与资料文件（用于界面“校验”按钮、异盘副本核对） */
export async function verifyBackupFull(
  file: string,
  options: { backupRootDir?: string } = {}
): Promise<BackupVerifyResult> {
  const root = path.resolve(options.backupRootDir ?? getBackupDir())
  const resolved = path.resolve(file)
  const resolvedDir = path.dirname(resolved)
  const sameDir = process.platform === 'win32' ? resolvedDir.toLowerCase() === root.toLowerCase() : resolvedDir === root
  if (!isSubPath(root, resolved) || !sameDir || !BACKUP_PATTERN.test(path.basename(resolved))) {
    throw new AppError('只能校验平台自己生成的备份文件')
  }
  let info
  try {
    info = await lstat(resolved)
  } catch {
    throw new AppError('备份文件不存在，可能已经被清理了')
  }
  if (info.isSymbolicLink() || !info.isFile() || info.size < 4096) {
    throw new AppError('备份文件不完整或不是普通文件（可能是符号链接/体积过小）')
  }
  const stamp = stampFromBackup(resolved)
  const manifest = stamp ? await readBackupManifest(path.join(root, `files-${stamp}`)) : null
  const result: BackupVerifyResult = {
    file: resolved,
    ok: false,
    manifestVersion: manifest?.version,
    databaseVerified: false,
    checkedFiles: 0,
    checkedBytes: 0,
    failureCount: 0,
    failures: []
  }
  let totalFailures = 0
  const fail = (message: string): void => {
    totalFailures += 1
    if (result.failures.length < 20) result.failures.push(message)
  }
  if (!manifest || manifest.version !== 2) {
    fail('缺少 v2 资料清单（manifest.json），无法逐文件校验')
    result.failureCount = totalFailures
    return result
  }
  if (manifest.complete !== true) fail('备份清单标记为不完整（有资料文件未复制成功）')
  const dbMeta = manifest.database
  if (!dbMeta || typeof dbMeta !== 'object' || typeof dbMeta.sha256 !== 'string') {
    fail('备份清单缺少数据库哈希')
  } else {
    if (dbMeta.file !== path.basename(resolved)) fail('备份清单记录的数据库文件名不一致')
    if (Number(dbMeta.sizeBytes) !== info.size) fail('数据库文件大小与清单不一致')
    const actual = await sha256File(resolved)
    if (actual !== dbMeta.sha256) fail('数据库 SHA-256 与清单不一致')
    if (
      dbMeta.file === path.basename(resolved) &&
      Number(dbMeta.sizeBytes) === info.size &&
      actual === dbMeta.sha256
    ) {
      let probe: Database.Database | null = null
      try {
        probe = new Database(resolved, { readonly: true, fileMustExist: true })
        const integrity = probe.pragma('integrity_check', { simple: true })
        if (integrity !== 'ok') fail(`数据库 integrity_check 未通过：${String(integrity)}`)
        else {
          const row = probe.prepare('SELECT coalesce(max(version), 0) AS v FROM schema_migrations').get() as
            | { v: number }
            | undefined
          if (Number(row?.v ?? 0) !== Number(dbMeta.schemaVersion)) fail('数据库结构版本与清单不一致')
          else result.databaseVerified = true
        }
      } catch (error) {
        fail(`数据库无法打开：${error instanceof Error ? error.message : String(error)}`)
      } finally {
        try {
          probe?.close()
        } catch {
          /* ignore */
        }
      }
    }
  }
  const filesDir = path.join(root, `files-${stamp}`)
  for (const entry of manifest.files) {
    if (
      !entry ||
      (entry.root !== 'project-data' &&
        entry.root !== 'cad-library' &&
        entry.root !== 'inbox-files' &&
        entry.root !== 'library-storage')
    ) {
      fail('资料清单含未知来源目录')
      continue
    }
    if (!isSafeManifestRelativePath(entry.path)) {
      fail(`资料清单含不安全路径：${String(entry.path)}`)
      continue
    }
    const source = path.join(filesDir, entry.root, ...entry.path.split('/'))
    if (!isSubPath(filesDir, source)) {
      fail(`资料路径越出备份目录：${entry.path}`)
      continue
    }
    let st
    try {
      st = await lstat(source)
    } catch {
      fail(`资料文件缺失：${entry.root}/${entry.path}`)
      continue
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      fail(`资料不是普通文件：${entry.root}/${entry.path}`)
      continue
    }
    if (typeof entry.sizeBytes === 'number' && st.size !== entry.sizeBytes) {
      fail(`资料大小不一致：${entry.root}/${entry.path}`)
      continue
    }
    if (entry.sha256) {
      const digest = await sha256File(source)
      if (digest !== entry.sha256) {
        fail(`资料 SHA-256 不一致：${entry.root}/${entry.path}`)
        continue
      }
    }
    result.checkedFiles += 1
    result.checkedBytes += st.size
  }
  result.failureCount = totalFailures
  result.ok = totalFailures === 0
  return result
}

/**
 * 把一份完整备份镜像到异盘目录（设置 offsiteBackupDir 非空时生效）：
 * 先复制到异盘隐藏暂存目录 → 用 verifyBackupFull 逐文件校验副本 → 原子改名为正式结构（与备份目录同布局）
 * → 异盘只保留最近 OFFSITE_KEEP 份。任何失败只返回 { ok:false }，不影响本地备份。
 */
export async function syncBackupToOffsite(backupFile: string): Promise<BackupMirrorInfo | null> {
  const settings = getSettings() as { offsiteBackupDir?: string }
  const raw = (settings.offsiteBackupDir ?? '').trim()
  if (!raw) return null
  const dir = path.resolve(raw)
  const result: BackupMirrorInfo = { dir, ok: false }
  try {
    const stamp = stampFromBackup(backupFile)
    if (!stamp) throw new Error('备份文件名不合法')
    const sourceFiles = fileDirForStamp(stamp)
    const manifest = await readBackupManifest(sourceFiles)
    if (!manifest || manifest.version !== 2 || manifest.complete !== true) {
      throw new Error('只有完整备份才同步到异盘')
    }
    await mkdir(dir, { recursive: true })
    const base = path.basename(backupFile)
    const finalDb = path.join(dir, base)
    const finalFiles = path.join(dir, `files-${stamp}`)
    const staging = path.join(dir, `.staging-mirror-${stamp}`)
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    await mkdir(path.join(staging, `files-${stamp}`), { recursive: true })
    try {
      await copyFile(path.join(sourceFiles, 'manifest.json'), path.join(staging, `files-${stamp}`, 'manifest.json'))
      let copiedFiles = 0
      let copiedBytes = 0
      for (const entry of manifest.files) {
        if (!isSafeManifestRelativePath(entry.path)) throw new Error(`清单路径不安全：${String(entry.path)}`)
        const from = path.join(sourceFiles, entry.root, ...entry.path.split('/'))
        const to = path.join(staging, `files-${stamp}`, entry.root, ...entry.path.split('/'))
        if (!isSubPath(sourceFiles, from) || !isSubPath(staging, to)) throw new Error(`资料路径越界：${entry.path}`)
        await mkdir(path.dirname(to), { recursive: true })
        await copyFile(from, to)
        copiedFiles += 1
        copiedBytes += entry.sizeBytes
      }
      await copyFile(backupFile, path.join(staging, base))
      const verified = await verifyBackupFull(path.join(staging, base), { backupRootDir: staging })
      if (!verified.ok) {
        throw new Error(`异盘副本校验失败：${verified.failures[0] ?? `共 ${verified.failureCount} 项问题`}`)
      }
      await rm(finalFiles, { recursive: true, force: true }).catch(() => undefined)
      await renameWithRetry(path.join(staging, `files-${stamp}`), finalFiles)
      await renameWithRetry(path.join(staging, base), finalDb)
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
      result.ok = true
      result.copiedFiles = copiedFiles
      result.copiedBytes = copiedBytes
      result.file = finalDb
      await pruneOffsiteBackups(dir, OFFSITE_KEEP)
      logger.info(`异盘备份完成：${finalDb}（${copiedFiles} 个资料文件 / ${copiedBytes} 字节）`)
    } catch (error) {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error)
    logger.warn(`异盘备份失败：${result.error}`)
  }
  return result
}

/** 清理异盘旧备份：只保留最近 keep 份完整备份（含对应 files-* 目录），不碰其他文件 */
async function pruneOffsiteBackups(dir: string, keep: number): Promise<void> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return
  }
  const dbs = names
    .filter((name) => BACKUP_PATTERN.test(name) && !name.includes('-pre-restore'))
    .sort()
    .reverse()
  const retainedStamps = new Set(
    dbs.slice(0, Math.max(1, keep)).map((name) => stampFromBackup(name)).filter((s): s is string => Boolean(s))
  )
  for (const name of dbs.slice(Math.max(1, keep))) {
    const stamp = stampFromBackup(name)
    try {
      await rm(path.join(dir, name), { force: true })
      if (stamp && !retainedStamps.has(stamp)) {
        await rm(path.join(dir, `files-${stamp}`), { recursive: true, force: true })
      }
    } catch (error) {
      logger.warn(`清理异盘旧备份失败：${name}`, error)
    }
  }
}

export async function readBackupManifest(fileDir: string): Promise<BackupManifestCompat | null> {
  try {
    const parsed = JSON.parse(await readFile(path.join(fileDir, 'manifest.json'), 'utf8')) as Partial<BackupManifestCompat>
    if (!Array.isArray(parsed.files)) return null
    const version = parsed.version === 2 ? 2 : 1
    let database: string | BackupDatabaseInfo = ''
    if (version === 2 && parsed.database && typeof parsed.database === 'object') {
      database = parsed.database as BackupDatabaseInfo
    } else if (typeof parsed.database === 'string') {
      database = parsed.database
    }
    return {
      version,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : '',
      database,
      complete: parsed.complete !== false,
      roots: Array.isArray(parsed.roots) ? (parsed.roots as BackupRootInfo[]) : [],
      files: parsed.files as BackupFileEntry[]
    }
  } catch {
    return null
  }
}

async function readManifest(fileDir: string): Promise<BackupManifestCompat | null> {
  return readBackupManifest(fileDir)
}

export async function listBackups(): Promise<BackupInfo[]> {
  const dir = getBackupDir()
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return []
  }
  const result: BackupInfo[] = []
  for (const entry of entries) {
    if (!BACKUP_PATTERN.test(entry)) continue
    const fullPath = path.join(dir, entry)
    try {
      const info = await stat(fullPath)
      const stamp = stampFromBackup(entry)
      let fileCount: number | undefined
      let fileBytes: number | undefined
      let includesFiles = false
      let manifestVersion: number | undefined
      let databaseSha256: string | undefined
      if (stamp) {
        const manifest = await readManifest(fileDirForStamp(stamp))
        if (manifest) {
          includesFiles = manifest.complete
          fileCount = manifest.files.length
          fileBytes = manifest.roots.reduce((sum, root) => sum + root.bytes, 0)
          manifestVersion = manifest.version
          if (manifest.version === 2 && typeof manifest.database === 'object') {
            databaseSha256 = manifest.database.sha256
          }
        }
      }
      result.push({
        file: fullPath,
        sizeBytes: info.size,
        createdAt: info.mtime.toISOString(),
        includesFiles,
        fileCount,
        fileBytes,
        manifestVersion,
        databaseSha256
      })
    } catch {
      continue
    }
  }
  result.sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  return result
}

/** 恢复前展示备份里到底有多少数据（含项目资料文件数）；旧备份没有 manifest 就按 0 处理 */
export async function readBackupSummary(file: string): Promise<{ files: number; fileBytes: number; complete: boolean }> {
  const stamp = stampFromBackup(file)
  if (!stamp) return { files: 0, fileBytes: 0, complete: false }
  const manifest = await readManifest(fileDirForStamp(stamp))
  if (!manifest) return { files: 0, fileBytes: 0, complete: false }
  return {
    files: manifest.files.length,
    fileBytes: manifest.roots.reduce((sum, root) => sum + root.bytes, 0),
    complete: manifest.complete
  }
}

/** 恢复前自动留的安全网：它不是“今天的备份”，清老备份时也不能连着它一起清 */
function isRestoreSafety(file: string): boolean {
  return path.basename(file).includes('-pre-restore')
}

/** 安全网单独留最近 3 份：恢复错了还能往回倒两次 */
const KEEP_RESTORE_SAFETY = 3

/** 完整备份唯一定义：数据库存在、manifest v2 可读且 complete=true、数据库文件名匹配 */
async function isCompleteBackup(file: string): Promise<boolean> {
  const stamp = stampFromBackup(file)
  if (!stamp) return false
  try {
    const info = await stat(file)
    if (!info.isFile()) return false
  } catch {
    return false
  }
  const manifest = await readManifest(fileDirForStamp(stamp))
  if (!manifest || manifest.version !== 2 || manifest.complete !== true) return false
  const database = manifest.database
  return typeof database === 'object' && database !== null && database.file === path.basename(file)
}

/**
 * 清理旧备份：完整备份按 Math.max(1, keep) 保留，降级备份最多只留最新 1 份且不占完整备份名额，
 * -pre-restore 安全网单独保留最近 3 份。删除数据库时只清理同 stamp 且未被任何保留项引用的 files-*。
 */
async function pruneBackups(keep: number): Promise<void> {
  const backups = await listBackups()
  const safety = backups.filter((item) => isRestoreSafety(item.file))
  const daily = backups.filter((item) => !isRestoreSafety(item.file))
  const complete: BackupInfo[] = []
  const degraded: BackupInfo[] = []
  for (const item of daily) {
    if (await isCompleteBackup(item.file)) complete.push(item)
    else degraded.push(item)
  }
  const keepLimit = Math.max(1, Number.isFinite(keep) ? Math.floor(keep) : 1)
  const retained = [...complete.slice(0, keepLimit), ...degraded.slice(0, 1), ...safety.slice(0, KEEP_RESTORE_SAFETY)]
  const retainedStamps = new Set(
    retained.map((item) => stampFromBackup(item.file)).filter((stamp): stamp is string => Boolean(stamp))
  )
  const overflow = [
    ...complete.slice(keepLimit),
    ...degraded.slice(1),
    ...safety.slice(KEEP_RESTORE_SAFETY)
  ]
  for (const item of overflow) {
    try {
      await rm(item.file, { force: true })
      const stamp = stampFromBackup(item.file)
      if (stamp && !retainedStamps.has(stamp)) {
        await rm(fileDirForStamp(stamp), { recursive: true, force: true })
      }
      logger.info(`清理过期备份：${item.file}`)
    } catch (error) {
      logger.warn(`清理过期备份失败：${item.file}`, error)
    }
  }
}

/** 每天首次启动备一次；当天已有完整备份就跳过，只有降级备份时下次检查仍重做 */
export async function ensureDailyBackup(): Promise<BackupInfo | null> {
  const prefix = `app-${stampOf(new Date()).slice(0, 8)}-`
  const backups = await listBackups()
  for (const item of backups) {
    if (!path.basename(item.file).startsWith(prefix) || isRestoreSafety(item.file)) continue
    if (await isCompleteBackup(item.file)) {
      logger.info('今日已有完整备份，跳过自动备份')
      return null
    }
  }
  return backupNow()
}

/** 给恢复页用：把 JSON 里没有的文件也补齐成 0，避免界面拿到 undefined */
export function emptyBackupSummary(): BackupSummary {
  return { cards: 0, materials: 0, orders: 0, files: 0, fileBytes: 0 }
}