import { randomUUID } from 'crypto'
import path from 'path'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { withAuditAsync } from '@main/utils/auditLog'
import { createFolder, getFolder, listFolders } from './libraryRepo'
import { importLibraryFile } from './libraryService'
import { scanLibraryImportFolder } from './libraryFolderImport'
import {
  findReusableImportJob,
  getImportFolderMap,
  getImportJob,
  getImportJobItemsSummary,
  insertImportJob,
  listImportJobFailedItems,
  listUnfinishedImportJobs,
  markImportItemDone,
  markImportItemFailed,
  nextPendingImportItem,
  resetFailedImportItems,
  resetRunningImportJobsToPaused,
  setImportJobStatus,
  syncImportJobCounts
} from './libraryImportRepo'
import type { NewImportJobFolder, NewImportJobItem } from './libraryImportRepo'
import type {
  LibraryImportJob,
  LibraryImportJobCreateResult,
  LibraryImportJobDetail,
  LibraryImportResult
} from '../types'

/**
 * 批量导入任务服务（第 11 阶段）：
 * - 一次整夹导入 = 一个持久化任务（主进程后台串行处理），界面只负责展示进度和暂停/继续/重试；
 * - 只扫描用户明确指定的来源目录（沿用 scanLibraryImportFolder：不跟随符号链接/联接点、只读）；
 * - 每个文件复用现有 importLibraryFile（Pending 登记 / .staging 暂存 / 大小+SHA-256 校验 / 原子落位 / 审计 / 解析）；
 * - 条目状态持久化在 library_import_items：已完成的不再重复导入（断点续跑），失败自动重试 2 次并记录原因；
 * - 进程退出时处于 running 的任务启动后改为 paused，由用户点「继续」接着跑；
 * - 内容重复（SHA-256 与已有有效文件相同）只记录 duplicate_of 标记，不跳过、不覆盖、不删除。

任务并发：主进程同一时刻只跑一个导入任务，避免同时大批量写盘。
 */

export const IMPORT_JOB_MAX_ATTEMPTS = 3
const IMPORT_JOB_RETRY_DELAY_MS = 250
const IMPORT_JOB_NOTIFY_INTERVAL_MS = 350

interface ImportJobRuntimeOptions {
  onUpdate?: (job: LibraryImportJob) => void
}

let configured: ImportJobRuntimeOptions | null = null
let currentJobId: string | null = null
let workerPromise: Promise<void> | null = null
let pauseRequested = false
let lastNotifyAt = 0

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export function configureLibraryImportJobs(options: ImportJobRuntimeOptions): void {
  configured = options
}

/** 测试辅助：清空运行态（不删数据库任务） */
export function resetLibraryImportJobStateForTest(): void {
  configured = null
  currentJobId = null
  workerPromise = null
  pauseRequested = false
  lastNotifyAt = 0
}

export function isImportJobWorkerRunning(): boolean {
  return workerPromise !== null
}

function notifyJob(jobId: string, force = false): void {
  const now = Date.now()
  if (!force && now - lastNotifyAt < IMPORT_JOB_NOTIFY_INTERVAL_MS) return
  lastNotifyAt = now
  try {
    configured?.onUpdate?.(getImportJob(jobId))
  } catch {
    /* 进度通知失败不影响导入任务本身 */
  }
}

/** 与界面「确保同名文件夹」一致：已存在同名同级文件夹就复用，不覆盖不重命名 */
function ensureFolderChild(parentId: string | null, name: string): string {
  try {
    return createFolder({ name, parentId }).id
  } catch (error) {
    if (error instanceof AppError && /同名文件夹/.test(error.message)) {
      const existing = listFolders().find((folder) => (folder.parentId ?? null) === parentId && folder.name === name)
      if (existing) return existing.id
    }
    throw error
  }
}

/**
 * 创建整夹导入任务并立即建好目标文件夹树（事务内），返回任务台账；
 * 同一来源目录（同目标上级）已有未完成/已暂停任务时直接复用，不重复建任务。
 */
export async function createImportJob(
  input: { sourceRoot: string; targetParentId: string | null },
  rootDir: string
): Promise<LibraryImportJobCreateResult> {
  return withAuditAsync(
    { operation: 'library.import-job.create', objectType: 'library_import_job', detail: { sourceRoot: input.sourceRoot } },
    () => createImportJobCore(input, rootDir),
    (result) => ({
      objectId: result.job.id,
      detail: {
        reused: result.reused,
        totalFiles: result.job.totalFiles,
        totalFolders: result.job.totalFolders,
        skipped: result.job.skippedCount
      }
    })
  )
}

async function createImportJobCore(
  input: { sourceRoot: string; targetParentId: string | null },
  rootDir: string
): Promise<LibraryImportJobCreateResult> {
  const rawRoot = (input.sourceRoot ?? '').trim()
  if (!rawRoot) throw new AppError('导入来源文件夹不能为空')
  if (rawRoot.includes('\0')) throw new AppError('导入来源文件夹路径不合法')
  const sourceRoot = path.resolve(rawRoot)
  const targetParentId = input.targetParentId ? String(input.targetParentId).trim() : null
  if (targetParentId) getFolder(targetParentId)

  const reusable = findReusableImportJob(sourceRoot, targetParentId)
  if (reusable) return { job: reusable, reused: true }

  const plan = await scanLibraryImportFolder(sourceRoot, rootDir)
  if (plan.files.length === 0 && plan.folders.length === 0) {
    throw new AppError('所选文件夹里没有可导入的文件')
  }

  const jobId = randomUUID()
  const db = getDb()
  const folders: NewImportJobFolder[] = []
  const items: NewImportJobItem[] = plan.files.map((file, index) => ({
    seq: index,
    relativePath: file.relativePath,
    parentRelativePath: file.parentRelativePath,
    name: file.name,
    sizeBytes: file.size
  }))

  const build = db.transaction(() => {
    const folderIdByRelative = new Map<string, string>()
    const rootFolderId = ensureFolderChild(targetParentId, plan.rootName)
    folderIdByRelative.set('', rootFolderId)
    folders.push({ relativePath: '', folderId: rootFolderId })
    for (const relativePath of plan.folders) {
      const slash = relativePath.lastIndexOf('/')
      const parentRelative = slash >= 0 ? relativePath.slice(0, slash) : ''
      const name = slash >= 0 ? relativePath.slice(slash + 1) : relativePath
      const parentId = folderIdByRelative.get(parentRelative)
      if (!parentId) throw new AppError(`无法确定文件夹「${relativePath}」的上级目录`)
      const folderId = ensureFolderChild(parentId, name)
      folderIdByRelative.set(relativePath, folderId)
      folders.push({ relativePath, folderId })
    }
    for (const file of plan.files) {
      if (!folderIdByRelative.has(file.parentRelativePath)) {
        throw new AppError(`无法确定文件「${file.relativePath}」的目标文件夹`)
      }
    }
    insertImportJob({
      id: jobId,
      sourceRoot: plan.rootPath,
      rootName: plan.rootName,
      targetParentId,
      rootFolderId,
      totalFiles: plan.files.length,
      totalFolders: plan.folders.length,
      skippedCount: plan.skipped.length,
      folders,
      items
    })
  })
  build()

  return { job: getImportJob(jobId), reused: false }
}

/** 开始或继续一个导入任务（后台执行，立即返回 running 状态；进度通过 onImportJobUpdated 与 listImportJobs 获取） */
export async function startImportJob(jobId: string, rootDir: string): Promise<LibraryImportJob> {
  const job = getImportJob(jobId)
  if (job.status === 'completed' && job.pendingCount === 0) return job
  if (job.status === 'cancelled') throw new AppError('导入任务已取消，不能继续')
  if (currentJobId !== null && currentJobId !== jobId && workerPromise) {
    throw new AppError('已有另一个导入任务正在运行，请先暂停它再开始此任务')
  }
  if (workerPromise && currentJobId === jobId) return getImportJob(jobId)
  pauseRequested = false
  currentJobId = jobId
  setImportJobStatus(jobId, 'running', { clearLastError: true, stampStart: true, clearFinish: true })
  const running = getImportJob(jobId)
  workerPromise = runImportJobLoop(jobId, rootDir).finally(() => {
    workerPromise = null
    currentJobId = null
  })
  return running
}

/** 暂停运行中的任务：等当前文件处理完并落库后返回 paused 状态 */
export async function pauseImportJob(jobId: string): Promise<LibraryImportJob> {
  const job = getImportJob(jobId)
  if (job.status !== 'running') return job
  pauseRequested = true
  if (workerPromise && currentJobId === jobId) {
    await workerPromise
  } else {
    setImportJobStatus(jobId, 'paused', { lastError: '已暂停，可点击「继续」接着导入' })
    syncImportJobCounts(jobId)
  }
  return getImportJob(jobId)
}

/** 重试失败条目：重置为待处理并继续跑（已完成的条目不会重复导入） */
export async function retryFailedImportItems(jobId: string, rootDir: string): Promise<LibraryImportJob> {
  const job = getImportJob(jobId)
  if (job.status === 'running') throw new AppError('导入任务正在运行，请先暂停再重试失败项')
  const reset = resetFailedImportItems(jobId)
  syncImportJobCounts(jobId)
  if (reset === 0) return getImportJob(jobId)
  // 任务可能已是 completed 状态：先把状态拉回 paused 再按正常流程续跑
  setImportJobStatus(jobId, 'paused', { clearLastError: true })
  return startImportJob(jobId, rootDir)
}

export function getImportJobDetail(jobId: string): LibraryImportJobDetail {
  return { job: getImportJob(jobId), failedItems: listImportJobFailedItems(jobId) }
}

/** 启动时调用：上次进程退出时仍在 running 的任务改为 paused，等待用户点「继续」（断点续跑） */
export function recoverInterruptedImportJobs(): LibraryImportJob[] {
  return resetRunningImportJobsToPaused()
}

export function listResumableImportJobs(): LibraryImportJob[] {
  return listUnfinishedImportJobs()
}

export function importJobSummaryForLog(jobId: string): string {
  const summary = getImportJobItemsSummary(jobId)
  return `total=${summary.total} done=${summary.done} failed=${summary.failed} pending=${summary.pending} duplicate=${summary.duplicate}`
}

async function runImportJobLoop(jobId: string, rootDir: string): Promise<void> {
  try {
    const job = getImportJob(jobId)
    const folderMap = getImportFolderMap(jobId)
    while (true) {
      if (pauseRequested) break
      const item = nextPendingImportItem(jobId)
      if (!item) break
      const folderId = folderMap.get(item.parentRelativePath)
      if (!folderId) {
        markImportItemFailed(jobId, item.relativePath, '任务缺少目标文件夹映射，无法导入', 0)
        notifyJob(jobId)
        continue
      }
      const sourcePath = path.join(job.sourceRoot, ...item.relativePath.split('/'))
      let imported: LibraryImportResult | null = null
      let lastError = ''
      let attempts = 0
      for (let attempt = 1; attempt <= IMPORT_JOB_MAX_ATTEMPTS; attempt += 1) {
        attempts = attempt
        try {
          imported = await importLibraryFile({ folderId, sourcePath }, rootDir)
          break
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error)
          if (attempt < IMPORT_JOB_MAX_ATTEMPTS) await delay(IMPORT_JOB_RETRY_DELAY_MS * attempt)
        }
      }
      if (imported) {
        const duplicateOf =
          imported.duplicateOf.length > 0
            ? `${imported.duplicateOf[0]!.name}${imported.duplicateOf.length > 1 ? ` 等 ${imported.duplicateOf.length} 个` : ''}`
            : null
        markImportItemDone(jobId, item.relativePath, {
          fileId: imported.file.id,
          checksum: imported.file.checksum,
          duplicateOf,
          attempts
        })
      } else {
        markImportItemFailed(jobId, item.relativePath, lastError || '导入失败', attempts)
      }
      notifyJob(jobId)
    }
    if (pauseRequested) {
      syncImportJobCounts(jobId)
      setImportJobStatus(jobId, 'paused', { lastError: '已暂停，可点击「继续」接着导入' })
      notifyJob(jobId, true)
      return
    }
    syncImportJobCounts(jobId)
    const final = getImportJob(jobId)
    setImportJobStatus(jobId, 'completed', {
      lastError: final.failedCount > 0 ? `有 ${final.failedCount} 个文件导入失败，可点击「重试失败项」` : null,
      stampFinish: true,
      clearLastError: final.failedCount === 0
    })
    notifyJob(jobId, true)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    try {
      syncImportJobCounts(jobId)
      setImportJobStatus(jobId, 'paused', { lastError: `导入任务异常中断：${message}` })
    } catch {
      /* 状态写不进去时保持数据库原状，下次启动会由 recoverInterruptedImportJobs 处理 */
    }
    notifyJob(jobId, true)
  }
}