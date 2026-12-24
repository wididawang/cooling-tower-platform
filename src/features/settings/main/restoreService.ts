import { randomUUID } from 'crypto'
import { appendFile, copyFile, lstat, mkdir, readFile, rename, rm, writeFile } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { app } from 'electron'
import Database from 'better-sqlite3'
import type { BackupFilesRestoreResult, BackupInspect, BackupSummary, RestoreStatus } from '@shared/types'
import { closeDb } from '@main/db'
import { maxMigrationVersion } from '@main/db/migrate'
import {
  backupFilesDir,
  createPreRestoreBackup,
  emptyBackupSummary,
  isSafeManifestRelativePath,
  readBackupManifest,
  readBackupSummary,
  sha256File
} from '@features/settings/main/backupService'
import type { BackupManifestCompat } from '@features/settings/main/backupService'
import { isInside } from '@main/utils/dir'
import { logger } from '@main/utils/logger'
import { writeFileAtomic } from '@main/utils/atomicWrite'
import { getBackupDir, getDbPath, getLibraryStorageDir } from '@main/utils/paths'
import { AppError } from '@main/utils/result'
import { withAuditAsync } from '@main/utils/auditLog'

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

export type RestoreStepStatus = 'pending' | 'old-moved' | 'done'

export interface RestoreCommitStep {
  db: RestoreStepStatus
  inbox?: RestoreStepStatus
  library?: RestoreStepStatus
}

export interface RestoreCommitHooks {
  onStep?: (step: RestoreCommitStep) => Promise<void>
  onAllCommitted?: () => Promise<void>
}

export interface RestoreCommitInput {
  dbPath: string
  retiredDbPath: string
  stagingDbPath: string
  markerPath: string
  inbox?: RestoreInboxCommitPlan
  /** 受管资料库存储目录（dataDir/library）与数据库、附件一起原子切换 */
  library?: RestoreInboxCommitPlan
  onWarn?: (message: string, error?: unknown) => void
  /** 第 9 阶段：每一步切换后持久化事务状态（崩溃恢复用）；失败则触发正常回滚 */
  hooks?: RestoreCommitHooks
}

export interface RestoreCommitOutcome {
  attachmentKeptDir?: string
}

/**
 * 纯提交编排器（不依赖 Electron，文件系统操作全部注入）：
 * 提交数据库 → 提交附件/受管资料库目录 → 全成功后清理；任一步失败按相反顺序恢复目录与数据库。
 */
export async function commitRestoreTransaction(
  input: RestoreCommitInput,
  fsOps: RestoreCommitFs
): Promise<RestoreCommitOutcome> {
  const { dbPath, retiredDbPath, stagingDbPath, markerPath, inbox, library, onWarn, hooks } = input
  const walPath = `${dbPath}-wal`
  const shmPath = `${dbPath}-shm`
  const rollbackTemp = `${dbPath}.rollback-new`
  let movedOld = false
  let dbCommitted = false
  const dirPlans: Array<{ key: 'inbox' | 'library'; plan: RestoreInboxCommitPlan }> = []
  if (inbox) dirPlans.push({ key: 'inbox', plan: inbox })
  if (library) dirPlans.push({ key: 'library', plan: library })
  const dirStates = dirPlans.map(({ key, plan }) => ({ key, plan, movedOld: false, committed: false }))
  const stepState: RestoreCommitStep = { db: 'pending' }
  if (inbox) stepState.inbox = 'pending'
  if (library) stepState.library = 'pending'
  const notifyStep = async (): Promise<void> => {
    if (hooks?.onStep) await hooks.onStep({ ...stepState })
  }

  try {
    await fsOps.rm(retiredDbPath, { force: true })
    await fsOps.rm(`${retiredDbPath}-wal`, { force: true })
    await fsOps.rm(`${retiredDbPath}-shm`, { force: true })
    await fsOps.rm(rollbackTemp, { force: true })
    if (await fsOps.exists(dbPath)) {
      await fsOps.rename(dbPath, retiredDbPath)
      movedOld = true
      stepState.db = 'old-moved'
      await notifyStep()
    }
    await fsOps.rm(walPath, { force: true })
    await fsOps.rm(shmPath, { force: true })
    await fsOps.rename(stagingDbPath, dbPath)
    dbCommitted = true
    stepState.db = 'done'
    await notifyStep()

    for (const state of dirStates) {
      const plan = state.plan
      if (await fsOps.exists(plan.currentDir)) {
        await fsOps.rename(plan.currentDir, plan.keptDir)
        state.movedOld = true
        stepState[state.key] = 'old-moved'
        await notifyStep()
      }
      await fsOps.rename(plan.stagingDir, plan.currentDir)
      state.committed = true
      stepState[state.key] = 'done'
      await notifyStep()
    }

    // 所有目录 + 数据库都已切换，但还没清理旧目录/标记：先把 finalizing 状态落盘
    await hooks?.onAllCommitted?.()

    // 只有数据库与全部文件目录都提交成功后才清理；清理失败只记 warning，不把成功报成失败
    if (movedOld) {
      try {
        await fsOps.rm(retiredDbPath, { force: true })
      } catch (error) {
        onWarn?.('清理恢复前的旧数据库失败，可稍后手动删除', error)
      }
    }
    for (const state of dirStates) {
      if (!state.movedOld) continue
      try {
        await fsOps.rm(state.plan.keptDir, { recursive: true, force: true })
      } catch (error) {
        onWarn?.(`清理恢复前的旧目录失败：${state.plan.keptDir}，可稍后手动删除`, error)
      }
    }
    try {
      await fsOps.rm(markerPath, { force: true })
    } catch (error) {
      onWarn?.('删除恢复标记失败，下次启动前请检查恢复标记', error)
    }
    const inboxState = dirStates.find((state) => state.key === 'inbox')
    return { attachmentKeptDir: inbox && inboxState?.movedOld ? inbox.keptDir : undefined }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    let dirsRolledBack = true
    let rollbackHint = ''
    for (let index = dirStates.length - 1; index >= 0; index -= 1) {
      const state = dirStates[index]!
      const { plan } = state
      try {
        if (state.committed) {
          if (await fsOps.exists(plan.currentDir)) {
            await fsOps.rm(plan.currentDir, { recursive: true, force: true })
          }
          state.committed = false
        }
        if (state.movedOld) {
          if (await fsOps.exists(plan.currentDir)) {
            await fsOps.rm(plan.currentDir, { recursive: true, force: true })
          }
          if (await fsOps.exists(plan.keptDir)) {
            await fsOps.rename(plan.keptDir, plan.currentDir)
          }
          state.movedOld = false
        }
      } catch (rollbackError) {
        dirsRolledBack = false
        rollbackHint = `原目录保留在：${plan.keptDir}；关闭程序后请把它改回 ${plan.currentDir}`
        onWarn?.(`恢复旧目录失败：${plan.keptDir}`, rollbackError)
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

    if (!dbRolledBack) {
      throw new RestoreApplyError(
        `恢复失败，新数据库已启用，自动回滚没有完成：${reason}。旧数据库暂存路径：${retiredDbPath}；请不要继续写入或录入数据，关闭程序后把该文件改回 ${dbPath}（并删除同名 -wal/-shm 文件），按此路径人工恢复。`,
        { rolledBack: false, retiredDbPath, cause: error }
      )
    }
    if (!dirsRolledBack) {
      throw new RestoreApplyError(
        `恢复失败，数据库已回滚到原库，但原文件目录未能自动还原：${reason}。${rollbackHint}；请不要继续写入，关闭程序后手动恢复目录后重试。`,
        { rolledBack: false, cause: error }
      )
    }
    throw new RestoreApplyError(`恢复失败，已回滚，原数据未变：${reason}`, { rolledBack: true, cause: error })
  }
}

export interface RestoreComponentJournal extends RestoreInboxCommitPlan {
  oldExisted: boolean
  status: RestoreStepStatus
}

export interface RestoreTransactionJournal {
  version: 1
  transactionId: string
  backupFile: string
  markerPath: string
  phase: 'staging' | 'committing' | 'finalizing'
  dbPath: string
  stagingDbPath: string
  retiredDbPath: string
  db: { oldExisted: boolean; status: RestoreStepStatus }
  inbox: RestoreComponentJournal | null
  library: RestoreComponentJournal | null
  safetyBackupPath: string | null
  startedAt: string
  updatedAt: string
}

type RestoreRecoveryResult =
  | { kind: 'finalized'; restoredFile: string }
  | { kind: 'rolled-back'; reason: string }
  | { kind: 'staging-cleaned' }
  | { kind: 'ambiguous'; reason: string }

function restoreJournalPath(): string {
  return path.join(app.getPath('userData'), 'restore-transaction.json')
}

/** 上一版事务状态：主文件损坏或替换中断时回退用 */
function restoreJournalPrevPath(): string {
  return `${restoreJournalPath()}.prev`
}

/** 新状态先写到这里并 fsync，确认落盘后再替换正式状态文件 */
function restoreJournalNextPath(): string {
  return `${restoreJournalPath()}.next`
}

function restoreTransactionLogPath(): string {
  return path.join(app.getPath('userData'), 'restore-transactions.log')
}

async function appendRestoreLog(message: string): Promise<void> {
  try {
    await mkdir(app.getPath('userData'), { recursive: true })
    await appendFile(restoreTransactionLogPath(), `[${new Date().toISOString()}] ${message}\n`, 'utf8')
  } catch {
    /* 恢复日志写失败不影响事务状态文件；主日志仍会记录 */
  }
}

/** 仅冒烟构建支持指定崩溃点强制终止进程，用于真实进程终止与重启测试；正式构建编译期消除 */
function smokeCrashAt(point: string): void {
  if (typeof __KELDE_SMOKE__ !== 'undefined' && __KELDE_SMOKE__ && process.env.KELDE_SMOKE_RESTORE_CRASH_AT === point) {
    process.kill(process.pid, 'SIGKILL')
  }
}

/**
 * 事务状态写入（第 9.1 阶段加固）：
 * 1) 新内容先写到独立 .next 文件：临时文件 fsync 后原子改名（writeFileAtomic）；
 * 2) 现有主文件存在时，把它原样复制成 .prev（复制出的临时文件 fsync 后原子改名）；
 * 3) 最后把已落盘的 .next 原子改名成正式状态文件。
 * 任一步中断，正式状态文件要么仍是上一版完整内容（.prev 可回退），要么是已 fsync 的新完整内容，不会出现半截 JSON。
 * 说明：Node 在 Windows 上无法对目录句柄 fsync，rename 的目录项持久化属于 NTFS 层的理论保证，
 * 未做真实断电验证；已验证的是真实进程强杀后重启能读到完整状态。
 */
export async function writeRestoreJournal(journal: RestoreTransactionJournal): Promise<void> {
  const file = restoreJournalPath()
  const next = restoreJournalNextPath()
  const prev = restoreJournalPrevPath()
  journal.updatedAt = new Date().toISOString()
  const payload = JSON.stringify(journal, null, 2)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFileAtomic(next, async (tempPath) => {
    await writeFile(tempPath, payload, 'utf8')
  })
  if (existsSync(file)) {
    await writeFileAtomic(prev, async (tempPath) => {
      await copyFile(file, tempPath)
    })
  }
  try {
    await rename(next, file)
  } catch (error) {
    await rm(next, { force: true }).catch(() => undefined)
    throw error
  }
}

function parseRestoreJournalText(text: string): RestoreTransactionJournal | null {
  try {
    const parsed = JSON.parse(text) as Partial<RestoreTransactionJournal>
    if (
      parsed.version !== 1 ||
      typeof parsed.transactionId !== 'string' ||
      typeof parsed.backupFile !== 'string' ||
      typeof parsed.dbPath !== 'string' ||
      typeof parsed.stagingDbPath !== 'string' ||
      typeof parsed.retiredDbPath !== 'string' ||
      typeof parsed.phase !== 'string' ||
      !parsed.db
    ) {
      return null
    }
    return parsed as RestoreTransactionJournal
  } catch {
    return null
  }
}

/**
 * 读取事务状态（第 9.1 阶段加固）：
 * - 主状态文件完整 → 使用主文件；
 * - 主文件缺失或因写入中断损坏 → 尝试 .prev 上一版，成功后记日志；
 * - 主文件和 .prev 都不可用 → 抛错停止自动恢复，绝不凭猜测覆盖现有数据。
 */
async function readRestoreJournal(): Promise<RestoreTransactionJournal | null> {
  const file = restoreJournalPath()
  const prev = restoreJournalPrevPath()
  const mainExists = existsSync(file)
  const prevExists = existsSync(prev)
  if (!mainExists && !prevExists) return null
  if (mainExists) {
    let mainText: string | null = null
    try {
      mainText = await readFile(file, 'utf8')
    } catch {
      mainText = null
    }
    const main = mainText === null ? null : parseRestoreJournalText(mainText)
    if (main) return main
  }
  if (prevExists) {
    let prevText: string | null = null
    try {
      prevText = await readFile(prev, 'utf8')
    } catch {
      prevText = null
    }
    const backup = prevText === null ? null : parseRestoreJournalText(prevText)
    if (backup) {
      logger.warn('恢复事务主状态文件缺失或损坏，已回退到上一版（.prev）状态文件继续判断')
      return backup
    }
  }
  throw new AppError('检测到损坏的恢复事务状态文件，已停止自动恢复；请保留该文件并联系维护人员处理')
}

/** 清理事务状态文件（正式 + 上一版 + 待替换文件）；只在事务已收尾或归档时调用 */
async function removeRestoreJournalFiles(): Promise<void> {
  await rm(restoreJournalPath(), { force: true }).catch(() => undefined)
  await rm(restoreJournalPrevPath(), { force: true }).catch(() => undefined)
  await rm(restoreJournalNextPath(), { force: true }).catch(() => undefined)
}

async function archiveRestoreJournal(journal: RestoreTransactionJournal, suffix: string): Promise<void> {
  const file = restoreJournalPath()
  if (existsSync(file)) {
    const target = path.join(app.getPath('userData'), `restore-transaction.${suffix}-${journal.transactionId}.json`)
    try {
      await rm(target, { force: true })
      await rename(file, target)
    } catch (error) {
      logger.warn('归档恢复事务状态文件失败', error)
    }
  }
  await rm(restoreJournalPrevPath(), { force: true }).catch(() => undefined)
  await rm(restoreJournalNextPath(), { force: true }).catch(() => undefined)
}

function planLooksCommitted(plan: RestoreComponentJournal, phase: RestoreTransactionJournal['phase']): boolean {
  if (!existsSync(plan.currentDir) || existsSync(plan.stagingDir)) return false
  if (phase === 'finalizing') return true
  return plan.oldExisted ? existsSync(plan.keptDir) : true
}

function dbLooksCommitted(journal: RestoreTransactionJournal): boolean {
  if (!existsSync(journal.dbPath) || existsSync(journal.stagingDbPath)) return false
  if (journal.phase === 'finalizing') return true
  return journal.db.oldExisted ? existsSync(journal.retiredDbPath) : true
}

/** 所有目录已切换完成：清理旧副本、恢复标记和事务状态，保留新恢复的数据 */
async function finalizeRestoreJournal(journal: RestoreTransactionJournal): Promise<void> {
  await rm(journal.retiredDbPath, { force: true }).catch((error) => logger.warn('清理恢复前旧数据库失败', error))
  await rm(`${journal.retiredDbPath}-wal`, { force: true }).catch(() => undefined)
  await rm(`${journal.retiredDbPath}-shm`, { force: true }).catch(() => undefined)
  for (const plan of [journal.inbox, journal.library].filter((item): item is RestoreComponentJournal => Boolean(item))) {
    if (existsSync(plan.keptDir)) {
      await rm(plan.keptDir, { recursive: true, force: true }).catch((error) =>
        logger.warn(`清理恢复前旧目录失败：${plan.keptDir}`, error)
      )
    }
    await rm(plan.stagingDir, { recursive: true, force: true }).catch(() => undefined)
  }
  await rm(journal.stagingDbPath, { force: true }).catch(() => undefined)
  await rm(journal.markerPath, { force: true }).catch(() => undefined)
  await removeRestoreJournalFiles()
  await appendRestoreLog(`transaction ${journal.transactionId} finalized; restored ${journal.backupFile}`)
}

/** 回滚未完成的提交：优先保证恢复前的旧数据库/旧目录原样可用；任何状态不明确时不动数据，交由人工处理 */
async function rollbackRestoreJournal(
  journal: RestoreTransactionJournal
): Promise<{ ok: true; reason: string } | { ok: false; reason: string }> {
  // 先只读检查能否确定回滚，全部可确定后才真正改动磁盘
  if (!journal.db.oldExisted && !existsSync(journal.dbPath) && existsSync(journal.stagingDbPath)) {
    // 原本没有数据库：新库还在暂存区，无需回滚数据库
  } else if (journal.db.oldExisted) {
    if (!existsSync(journal.retiredDbPath) && !existsSync(journal.dbPath)) {
      return { ok: false, reason: '原数据库既不在正式路径也不在旧库暂存路径，状态不明确' }
    }
  }
  for (const plan of [journal.inbox, journal.library].filter((item): item is RestoreComponentJournal => Boolean(item))) {
    const current = existsSync(plan.currentDir)
    const kept = existsSync(plan.keptDir)
    const staging = existsSync(plan.stagingDir)
    if (plan.oldExisted) {
      if (kept) continue
      if (current && staging) continue
      return {
        ok: false,
        reason: `目录 ${plan.currentDir} 的旧副本状态不明确（current=${current}, kept=${kept}, staging=${staging}）`
      }
    }
  }

  try {
    // 数据库回滚（若旧库已移动到 retired，则用旧库换回正式路径）
    if (existsSync(journal.retiredDbPath)) {
      await rm(`${journal.dbPath}-wal`, { force: true })
      await rm(`${journal.dbPath}-shm`, { force: true })
      if (existsSync(journal.dbPath)) await rm(journal.dbPath, { force: true })
      await rename(journal.retiredDbPath, journal.dbPath)
    } else if (!journal.db.oldExisted && existsSync(journal.dbPath)) {
      await rm(`${journal.dbPath}-wal`, { force: true })
      await rm(`${journal.dbPath}-shm`, { force: true })
      await rm(journal.dbPath, { force: true })
    }
    // 目录回滚
    for (const plan of [journal.inbox, journal.library].filter((item): item is RestoreComponentJournal => Boolean(item))) {
      if (existsSync(plan.keptDir)) {
        if (existsSync(plan.currentDir)) await rm(plan.currentDir, { recursive: true, force: true })
        await rename(plan.keptDir, plan.currentDir)
      } else if (!plan.oldExisted && existsSync(plan.currentDir)) {
        await rm(plan.currentDir, { recursive: true, force: true })
      }
      await rm(plan.stagingDir, { recursive: true, force: true }).catch(() => undefined)
    }
    await rm(journal.stagingDbPath, { force: true }).catch(() => undefined)
    await rm(`${journal.stagingDbPath}-wal`, { force: true }).catch(() => undefined)
    await rm(`${journal.stagingDbPath}-shm`, { force: true }).catch(() => undefined)

    // 已回滚成功：把待恢复标记移到中断失败文件，避免重启后反复自动重试
    if (existsSync(journal.markerPath)) {
      const failedMarker = path.join(
        app.getPath('userData'),
        `pending-restore.interrupted-${journal.transactionId}.json`
      )
      try {
        await rm(failedMarker, { force: true })
        await rename(journal.markerPath, failedMarker)
      } catch {
        await rm(journal.markerPath, { force: true }).catch(() => undefined)
      }
    }
    await archiveRestoreJournal(journal, 'rolledback')
    await appendRestoreLog(`transaction ${journal.transactionId} rolled back; original data preserved`)
    return { ok: true, reason: '上次恢复提交中断，已回滚到恢复前的数据' }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    await appendRestoreLog(`transaction ${journal.transactionId} rollback failed: ${reason}`)
    return { ok: false, reason }
  }
}

/** 启动时检查未完成的恢复事务：全部目录已切换则完成收尾，部分切换则回滚旧数据，状态不明则停止自动恢复 */
export async function recoverRestoreTransaction(): Promise<RestoreRecoveryResult | null> {
  const journal = await readRestoreJournal()
  if (!journal) return null
  await appendRestoreLog(`detected unfinished transaction ${journal.transactionId} phase=${journal.phase}`)
  if (journal.phase === 'staging') {
    if (existsSync(journal.retiredDbPath)) {
      return { kind: 'ambiguous', reason: '暂存阶段事务状态与磁盘文件不一致（已存在旧库暂存文件）' }
    }
    await rm(journal.stagingDbPath, { force: true }).catch(() => undefined)
    await rm(`${journal.stagingDbPath}-wal`, { force: true }).catch(() => undefined)
    await rm(`${journal.stagingDbPath}-shm`, { force: true }).catch(() => undefined)
    for (const plan of [journal.inbox, journal.library].filter((item): item is RestoreComponentJournal => Boolean(item))) {
      await rm(plan.stagingDir, { recursive: true, force: true }).catch(() => undefined)
    }
    await removeRestoreJournalFiles()
    await appendRestoreLog(`transaction ${journal.transactionId} staging cleaned, will retry restore from marker`)
    return { kind: 'staging-cleaned' }
  }
  const plans = [journal.inbox, journal.library].filter((item): item is RestoreComponentJournal => Boolean(item))
  const allCommitted = dbLooksCommitted(journal) && plans.every((plan) => planLooksCommitted(plan, journal.phase))
  if (allCommitted) {
    await finalizeRestoreJournal(journal)
    return { kind: 'finalized', restoredFile: path.basename(journal.backupFile) }
  }
  if (journal.phase === 'finalizing') {
    await appendRestoreLog(`transaction ${journal.transactionId} finalizing state is not fully committed; refusing auto overwrite`)
    return { kind: 'ambiguous', reason: '事务处于完成收尾阶段但磁盘状态不一致，已停止自动覆盖，请人工检查旧目录与恢复日志' }
  }
  const rolled = await rollbackRestoreJournal(journal)
  if (rolled.ok) return { kind: 'rolled-back', reason: rolled.reason }
  await appendRestoreLog(`transaction ${journal.transactionId} ambiguous: ${rolled.reason}`)
  return { kind: 'ambiguous', reason: rolled.reason }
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
    // 第 11 阶段：不完整备份（资料复制有失败项）可能缺少受管资料文件，恢复会把资料库换成缺文件版本，直接拒绝
    if (manifest.complete !== true) {
      throw new AppError('这份备份不完整（有资料文件没有复制成功），不能用于恢复；请选择一份完整备份')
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
      if (
        !entry ||
        (entry.root !== 'project-data' &&
          entry.root !== 'cad-library' &&
          entry.root !== 'inbox-files' &&
          entry.root !== 'library-storage')
      ) {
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
  return withAuditAsync(
    { operation: 'restore.schedule', objectType: 'backup', objectId: path.basename(file), detail: { createdAt } },
    () => scheduleRestoreCore(file, createdAt),
    (status) => ({ objectId: path.basename(status.file), detail: { sizeBytes: status.sizeBytes, files: status.summary?.files ?? 0 } })
  )
}

async function scheduleRestoreCore(file: string, createdAt: string): Promise<RestoreStatus> {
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
  return withAuditAsync(
    { operation: 'restore.cancel', objectType: 'backup' },
    () => cancelRestoreCore()
  )
}

async function cancelRestoreCore(): Promise<void> {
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

function buildInboxRestorePlan(
  manifest: BackupManifestCompat | null,
  sourceDir: string | null,
  transactionId: string
): RestoreInboxCommitPlan | null {
  const inboxEntries = (manifest?.files ?? []).filter((entry) => entry.root === 'inbox-files')
  const hasInboxRoot = Boolean(manifest?.roots?.some((root) => root.label === 'inbox-files'))
  if (!manifest || !sourceDir || (!hasInboxRoot && inboxEntries.length === 0)) {
    logger.info('该备份不含收件箱附件，保留当前 inbox-files 不动')
    return null
  }
  const userData = app.getPath('userData')
  const currentDir = path.join(userData, 'inbox-files')
  return {
    stagingDir: path.join(userData, `.inbox-restore-${transactionId}`),
    currentDir,
    keptDir: `${currentDir}.pre-restore-${transactionId}`
  }
}

/**
 * 恢复收件箱附件：准备阶段只写事务专属的隐藏暂存目录并逐文件校验哈希，
 * 不触碰当前 inbox-files；真正交换机箱目录由 commitRestoreTransaction 执行。
 */
async function prepareInboxRestore(
  manifest: BackupManifestCompat | null,
  sourceDir: string | null,
  plan: RestoreInboxCommitPlan
): Promise<number> {
  const inboxEntries = (manifest?.files ?? []).filter((entry) => entry.root === 'inbox-files')
  const { stagingDir } = plan
  await rm(stagingDir, { recursive: true, force: true })
  await mkdir(stagingDir, { recursive: true })
  try {
    for (const entry of inboxEntries) {
      if (!isSafeManifestRelativePath(entry.path)) throw new AppError(`备份附件清单路径不安全：${String(entry.path)}`)
      const src = path.join(sourceDir ?? '', 'inbox-files', ...entry.path.split('/'))
      const dest = path.join(stagingDir, ...entry.path.split('/'))
      if (!isInside(sourceDir ?? '', src) || !isInside(stagingDir, dest)) throw new AppError('备份附件路径越界，已拒绝恢复')
      await mkdir(path.dirname(dest), { recursive: true })
      await copyFile(src, dest)
      if (manifest?.version === 2 && entry.sha256) {
        const actual = await sha256File(dest)
        if (actual !== entry.sha256) throw new AppError(`备份附件校验失败（哈希不一致）：${entry.path}`)
      }
    }
    return inboxEntries.length
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
    if (error instanceof AppError) throw error
    throw new AppError(`收件箱附件恢复失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

function buildLibraryRestorePlan(
  manifest: BackupManifestCompat | null,
  sourceDir: string | null,
  transactionId: string
): RestoreInboxCommitPlan | null {
  const libraryEntries = (manifest?.files ?? []).filter((entry) => entry.root === 'library-storage')
  const hasLibraryRoot = Boolean(manifest?.roots?.some((root) => root.label === 'library-storage'))
  if (!manifest || !sourceDir || (!hasLibraryRoot && libraryEntries.length === 0)) {
    logger.info('该备份不含受管资料库存储，保留当前受管资料库文件不动')
    return null
  }
  const currentDir = getLibraryStorageDir()
  const parentDir = path.dirname(currentDir)
  const baseName = path.basename(currentDir)
  return {
    stagingDir: path.join(parentDir, `.${baseName}-restore-${transactionId}`),
    currentDir,
    keptDir: path.join(parentDir, `${baseName}.pre-restore-${transactionId}`)
  }
}

/**
 * 准备受管资料库存储（dataDir/library）恢复：只写同级事务专属隐藏暂存目录，逐文件校验路径安全、大小与 SHA-256，
 * 不触碰当前 library 目录；真正切换由 commitRestoreTransaction 与数据库一起完成。
 */
async function prepareManagedLibraryRestore(
  manifest: BackupManifestCompat | null,
  sourceDir: string | null,
  plan: RestoreInboxCommitPlan
): Promise<number> {
  const libraryEntries = (manifest?.files ?? []).filter((entry) => entry.root === 'library-storage')
  const { stagingDir } = plan
  await rm(stagingDir, { recursive: true, force: true })
  await mkdir(stagingDir, { recursive: true })
  try {
    for (const entry of libraryEntries) {
      if (!isSafeManifestRelativePath(entry.path)) {
        throw new AppError(`受管资料库清单路径不安全：${String(entry.path)}`)
      }
      const src = path.join(sourceDir ?? '', 'library-storage', ...entry.path.split('/'))
      const dest = path.join(stagingDir, ...entry.path.split('/'))
      if (!isInside(sourceDir ?? '', src) || !isInside(stagingDir, dest)) {
        throw new AppError(`受管资料库路径越界，已拒绝恢复：${entry.path}`)
      }
      let sourceStat
      try {
        sourceStat = await lstat(src)
      } catch {
        throw new AppError(`备份受管资料缺失或已损坏：${entry.path}`)
      }
      if (sourceStat.isSymbolicLink() || !sourceStat.isFile()) {
        throw new AppError(`备份受管资料不是普通文件或为符号链接（${entry.path}），已拒绝恢复`)
      }
      await mkdir(path.dirname(dest), { recursive: true })
      await copyFile(src, dest)
      if (manifest?.version === 2) {
        const destStat = await lstat(dest)
        if (typeof entry.sizeBytes === 'number' && destStat.size !== entry.sizeBytes) {
          throw new AppError(`受管资料库恢复校验失败（大小不一致）：${entry.path}`)
        }
        if (entry.sha256) {
          const actual = await sha256File(dest)
          if (actual !== entry.sha256) {
            throw new AppError(`受管资料库恢复校验失败（哈希不一致）：${entry.path}`)
          }
        }
      }
    }
    return libraryEntries.length
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
    if (error instanceof AppError) throw error
    throw new AppError(`受管资料库恢复失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * 启动前执行：在 initDb() 之前调用。
 * 先检查上次未完成的恢复事务（restore-transaction.json）：全部切换完成则收尾，部分切换则回滚旧数据，
 * 状态不明确时停止自动覆盖并保留现场。没有未完成任务且没有待恢复标记时返回 null。
 */
export async function applyPendingRestore(): Promise<string | null> {
  return withAuditAsync(
    { operation: 'restore.apply', objectType: 'restore_transaction' },
    () => applyPendingRestoreCore(),
    (restoredFile) => ({ objectId: restoredFile, detail: { restored: restoredFile !== null } })
  )
}

async function applyPendingRestoreCore(): Promise<string | null> {
  let recovery: RestoreRecoveryResult | null = null
  try {
    recovery = await recoverRestoreTransaction()
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    logger.error('检查未完成恢复事务失败', error)
    throw new RestoreApplyError(`检测到未完成的恢复事务，但无法安全自动处理：${reason}。请保留现有数据文件和恢复日志，联系维护人员处理。`, {
      rolledBack: false,
      cause: error
    })
  }
  if (recovery) {
    if (recovery.kind === 'finalized') {
      logger.info(`检测到恢复事务已完成全部目录切换，已收尾并保留恢复后的数据：${recovery.restoredFile}`)
      return recovery.restoredFile
    }
    if (recovery.kind === 'rolled-back') {
      logger.warn(recovery.reason)
      throw new RestoreApplyError(`${recovery.reason}。恢复前的数据保持可用；本次待恢复任务已中止，请关闭程序后重新发起恢复。`, {
        rolledBack: true
      })
    }
    if (recovery.kind === 'ambiguous') {
      logger.error(`恢复事务状态不明确：${recovery.reason}`)
      throw new RestoreApplyError(
        `检测到未完成的恢复事务，但磁盘状态不明确，已停止自动覆盖任何数据库或文件目录：${recovery.reason}。请保留现有数据目录和恢复日志，联系维护人员处理。`,
        { rolledBack: false }
      )
    }
    logger.info('上次恢复在提交前中断，已清理暂存文件，继续执行待恢复任务')
  }

  const marker = await readMarker()
  if (!marker) return null

  const dbPath = getDbPath()
  const dbDir = path.dirname(dbPath)
  const staging = `${dbPath}.restoring`
  let preparedInboxCount: number | null = null
  let preparedLibraryCount: number | null = null
  let inboxPlan: RestoreInboxCommitPlan | null = null
  let libraryPlan: RestoreInboxCommitPlan | null = null
  let journal: RestoreTransactionJournal | null = null
  let safetyBackupPath: string | null = null

  try {
    const verified = await verifyBackupDetailed(marker.file)
    const target = verified.file
    const sourceDir = backupFilesDir(verified.file)
    await mkdir(dbDir, { recursive: true })
    await mkdir(getBackupDir(), { recursive: true })
    // 上次中断可能留下半成品，先清掉
    await rm(staging, { force: true })

    // 1) 恢复前必须先生成一份完整安全备份（数据库 + inbox-files + 受管资料库 + manifest v2）。
    //    它是可再次被恢复的 -pre-restore 备份；创建或校验任何一步失败都中止恢复，原数据不动。
    if (existsSync(dbPath)) {
      const current = new Database(dbPath)
      try {
        const safety = await createPreRestoreBackup(current)
        if (safety.includesFiles !== true || safety.manifestVersion !== 2) {
          throw new Error('恢复前安全备份不完整')
        }
        safetyBackupPath = safety.file
        await appendRestoreLog(
          `transaction pre-restore safety backup created: ${path.basename(safety.file)} files=${safety.fileCount ?? 0} bytes=${safety.fileBytes ?? 0}`
        )
        logger.info(
          `恢复前已生成完整安全备份：${safety.file}（资料 ${safety.fileCount ?? 0} 个 / ${safety.fileBytes ?? 0} 字节）`
        )
      } catch (error) {
        logger.error('恢复前生成完整安全备份失败，已取消恢复', error)
        throw new AppError('恢复前自动生成完整安全备份失败，已取消恢复，原数据未动')
      } finally {
        try {
          current.close()
        } catch {
          /* ignore */
        }
      }
    }

    const transactionId = randomUUID()
    inboxPlan = buildInboxRestorePlan(verified.manifest, sourceDir, transactionId)
    libraryPlan = buildLibraryRestorePlan(verified.manifest, sourceDir, transactionId)
    journal = {
      version: 1,
      transactionId,
      backupFile: target,
      markerPath: markerPath(),
      phase: 'staging',
      dbPath,
      stagingDbPath: staging,
      retiredDbPath: `${dbPath}.old`,
      db: { oldExisted: existsSync(dbPath), status: 'pending' },
      inbox: inboxPlan ? { ...inboxPlan, oldExisted: existsSync(inboxPlan.currentDir), status: 'pending' } : null,
      library: libraryPlan ? { ...libraryPlan, oldExisted: existsSync(libraryPlan.currentDir), status: 'pending' } : null,
      safetyBackupPath,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
    await writeRestoreJournal(journal)
    await appendRestoreLog(`transaction ${transactionId} started; backup=${target}; oldDb=${journal.db.oldExisted}`)

    // 2) 先完整复制到临时文件并复核哈希；v2 再校验一次，避免“复制一半”把库搞坏
    await copyFile(target, staging)
    if (verified.manifest?.version === 2 && verified.databaseSha256) {
      const stagedHash = await sha256File(staging)
      if (stagedHash !== verified.databaseSha256) {
        throw new AppError('恢复暂存文件校验失败，已取消恢复，原数据库未动')
      }
    }

    // 3) 附件与受管资料库也只做暂存与哈希校验；所有准备完成前不 closeDb、不改任何正式路径
    if (inboxPlan) preparedInboxCount = await prepareInboxRestore(verified.manifest, sourceDir, inboxPlan)
    if (libraryPlan) preparedLibraryCount = await prepareManagedLibraryRestore(verified.manifest, sourceDir, libraryPlan)
    await appendRestoreLog(
      `transaction ${transactionId} staged: db hash verified; inbox=${preparedInboxCount ?? 0}; library=${preparedLibraryCount ?? 0}`
    )
    smokeCrashAt('staging')

    closeDb()
    journal.phase = 'committing'
    await writeRestoreJournal(journal)
    await appendRestoreLog(`transaction ${transactionId} committing`)

    await commitRestoreTransaction(
      {
        dbPath,
        retiredDbPath: journal.retiredDbPath,
        stagingDbPath: staging,
        markerPath: markerPath(),
        inbox: inboxPlan ?? undefined,
        library: libraryPlan ?? undefined,
        onWarn: (message, error) => logger.warn(message, error),
        hooks: {
          onStep: async (step) => {
            if (!journal) return
            journal.db.status = step.db
            if (journal.inbox && step.inbox) journal.inbox.status = step.inbox
            if (journal.library && step.library) journal.library.status = step.library
            await writeRestoreJournal(journal)
            await appendRestoreLog(
              `transaction ${journal.transactionId} step db=${journal.db.status} inbox=${journal.inbox?.status ?? '-'} library=${journal.library?.status ?? '-'}`
            )
            if (step.db === 'done') smokeCrashAt('after-db')
            if (step.inbox === 'done') smokeCrashAt('after-inbox')
            if (step.library === 'done') smokeCrashAt('after-library')
          },
          onAllCommitted: async () => {
            if (!journal) return
            journal.phase = 'finalizing'
            await writeRestoreJournal(journal)
            await appendRestoreLog(`transaction ${journal.transactionId} all components committed, finalizing`)
            smokeCrashAt('before-finalize')
          }
        }
      },
      {
        exists: pathExists,
        rename: (from, to) => rename(from, to),
        rm: (target, options) => rm(target, options)
      }
    )
    await removeRestoreJournalFiles()
    await appendRestoreLog(`transaction ${journal.transactionId} completed`)
    const attachmentNote = inboxPlan && preparedInboxCount !== null ? `附件恢复 ${preparedInboxCount} 个` : ''
    const libraryNote = libraryPlan && preparedLibraryCount !== null ? `受管资料库恢复 ${preparedLibraryCount} 个文件` : ''
    logger.info(
      `已从备份恢复数据库：${target}${attachmentNote ? `；${attachmentNote}` : ''}${libraryNote ? `；${libraryNote}` : ''}`
    )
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
      if (inboxPlan) await rm(inboxPlan.stagingDir, { recursive: true, force: true }).catch(() => undefined)
      if (libraryPlan) await rm(libraryPlan.stagingDir, { recursive: true, force: true }).catch(() => undefined)
      if (journal) {
        await archiveRestoreJournal(journal, 'failed')
        await appendRestoreLog(`transaction ${journal.transactionId} failed and rolled back: ${failure.message}`)
      }
    } else if (journal) {
      await writeRestoreJournal(journal).catch(() => undefined)
      await appendRestoreLog(`transaction ${journal.transactionId} failed without confirmed rollback: ${failure.message}`)
    }
    // 回滚未完成时保留恢复标记、retired 旧库与暂存内容，等待人工按错误里的路径处理
    logger.error('从备份恢复数据库失败', failure)
    throw failure
  }
}
