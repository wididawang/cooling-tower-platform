import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import type { LibraryImportJob, LibraryImportJobStatus } from '../types'

/**
 * 批量导入任务仓库（第 11 阶段）：
 * - library_import_jobs：任务台账（状态、总数、成功/失败/跳过/内容重复计数）；
 * - library_import_items：逐文件条目，断点续跑与失败重试都基于条目状态；
 * - library_import_folders：相对路径 → 资料库文件夹 ID。
 * 所有计数更新都在事务里与条目状态同步执行，完成/暂停时再按条目重算一次防止漂移。
 */

type Db = ReturnType<typeof getDb>

function nowIso(): string {
  return new Date().toISOString()
}

interface JobRow {
  id: string
  source_root: string
  root_name: string
  target_parent_id: string | null
  root_folder_id: string | null
  status: LibraryImportJobStatus
  total_files: number
  total_folders: number
  imported_count: number
  skipped_count: number
  duplicate_count: number
  failed_count: number
  last_error: string | null
  created_at: string
  updated_at: string
  started_at: string | null
  finished_at: string | null
}

export interface ImportJobItemRow {
  jobId: string
  seq: number
  relativePath: string
  parentRelativePath: string
  name: string
  sizeBytes: number
  status: 'pending' | 'done' | 'failed'
  fileId: string | null
  checksum: string | null
  duplicateOf: string | null
  errorMessage: string | null
  attempts: number
}

export interface NewImportJobFolder {
  relativePath: string
  folderId: string
}

export interface NewImportJobItem {
  seq: number
  relativePath: string
  parentRelativePath: string
  name: string
  sizeBytes: number
}

function mapJob(db: Db, row: JobRow): LibraryImportJob {
  const pending = db
    .prepare("SELECT COUNT(*) AS n FROM library_import_items WHERE job_id = ? AND status = 'pending'")
    .get(row.id) as { n: number }
  return {
    id: row.id,
    sourceRoot: row.source_root,
    rootName: row.root_name,
    targetParentId: row.target_parent_id,
    rootFolderId: row.root_folder_id,
    status: row.status,
    totalFiles: Number(row.total_files),
    totalFolders: Number(row.total_folders),
    importedCount: Number(row.imported_count),
    skippedCount: Number(row.skipped_count),
    duplicateCount: Number(row.duplicate_count),
    failedCount: Number(row.failed_count),
    pendingCount: Number(pending.n),
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at
  }
}

function readJobRow(db: Db, jobId: string): JobRow | undefined {
  return db.prepare('SELECT * FROM library_import_jobs WHERE id = ?').get(jobId) as JobRow | undefined
}

export function getImportJob(jobId: string): LibraryImportJob {
  const db = getDb()
  const row = readJobRow(db, jobId)
  if (!row) throw new AppError('导入任务不存在')
  return mapJob(db, row)
}

export function listImportJobs(limit = 10): LibraryImportJob[] {
  const db = getDb()
  const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 50)
  const rows = db
    .prepare('SELECT * FROM library_import_jobs ORDER BY created_at DESC, rowid DESC LIMIT ?')
    .all(safeLimit) as JobRow[]
  return rows.map((row) => mapJob(db, row))
}

/** 同一个来源目录已存在未取消且未完成的任务（pending/running/paused）时返回它，避免重复建任务 */
export function findReusableImportJob(sourceRoot: string, targetParentId: string | null): LibraryImportJob | null {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT * FROM library_import_jobs
       WHERE lower(source_root) = lower(?) AND COALESCE(target_parent_id, '') = COALESCE(?, '')
         AND status IN ('pending', 'running', 'paused')
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(sourceRoot, targetParentId) as JobRow | undefined
  return row ? mapJob(db, row) : null
}

export function insertImportJob(input: {
  id: string
  sourceRoot: string
  rootName: string
  targetParentId: string | null
  rootFolderId: string
  totalFiles: number
  totalFolders: number
  skippedCount: number
  folders: NewImportJobFolder[]
  items: NewImportJobItem[]
}): void {
  const db = getDb()
  const now = nowIso()
  const insertItem = db.prepare(
    `INSERT INTO library_import_items (job_id, seq, relative_path, parent_relative_path, name, size_bytes, status, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`
  )
  const insertFolder = db.prepare('INSERT INTO library_import_folders (job_id, relative_path, folder_id) VALUES (?, ?, ?)')
  db.prepare(
    `INSERT INTO library_import_jobs (
       id, source_root, root_name, target_parent_id, root_folder_id, status,
       total_files, total_folders, imported_count, skipped_count, duplicate_count, failed_count,
       last_error, created_at, updated_at, started_at, finished_at
     ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, 0, ?, 0, 0, NULL, ?, ?, NULL, NULL)`
  ).run(
    input.id,
    input.sourceRoot,
    input.rootName,
    input.targetParentId,
    input.rootFolderId,
    input.totalFiles,
    input.totalFolders,
    input.skippedCount,
    now,
    now
  )
  for (const folder of input.folders) insertFolder.run(input.id, folder.relativePath, folder.folderId)
  for (const item of input.items) {
    insertItem.run(input.id, item.seq, item.relativePath, item.parentRelativePath, item.name, item.sizeBytes, now)
  }
}

export function getImportFolderMap(jobId: string): Map<string, string> {
  const rows = getDb()
    .prepare('SELECT relative_path, folder_id FROM library_import_folders WHERE job_id = ?')
    .all(jobId) as Array<{ relative_path: string; folder_id: string }>
  return new Map(rows.map((row) => [row.relative_path, row.folder_id]))
}

export function nextPendingImportItem(jobId: string): ImportJobItemRow | null {
  const row = getDb()
    .prepare("SELECT * FROM library_import_items WHERE job_id = ? AND status = 'pending' ORDER BY seq LIMIT 1")
    .get(jobId) as Record<string, unknown> | undefined
  if (!row) return null
  return {
    jobId: String(row.job_id),
    seq: Number(row.seq),
    relativePath: String(row.relative_path),
    parentRelativePath: String(row.parent_relative_path),
    name: String(row.name),
    sizeBytes: Number(row.size_bytes),
    status: row.status as ImportJobItemRow['status'],
    fileId: (row.file_id as string | null) ?? null,
    checksum: (row.checksum as string | null) ?? null,
    duplicateOf: (row.duplicate_of as string | null) ?? null,
    errorMessage: (row.error_message as string | null) ?? null,
    attempts: Number(row.attempts ?? 0)
  }
}

/** 条目成功：写入 file_id/checksum/重复标记，并在同一事务累计任务计数 */
export function markImportItemDone(
  jobId: string,
  relativePath: string,
  input: { fileId: string; checksum: string; duplicateOf: string | null; attempts: number }
): void {
  const db = getDb()
  const now = nowIso()
  const run = db.transaction(() => {
    const changed = db
      .prepare(
        `UPDATE library_import_items
         SET status = 'done', file_id = ?, checksum = ?, duplicate_of = ?, error_message = NULL, attempts = ?, updated_at = ?
         WHERE job_id = ? AND relative_path = ? AND status = 'pending'`
      )
      .run(input.fileId, input.checksum, input.duplicateOf, input.attempts, now, jobId, relativePath)
    if (Number(changed.changes) !== 1) throw new Error('导入条目状态已变化，无法标记完成')
    db.prepare(
      `UPDATE library_import_jobs
       SET imported_count = imported_count + 1,
           duplicate_count = duplicate_count + ?,
           updated_at = ?
       WHERE id = ?`
    ).run(input.duplicateOf ? 1 : 0, now, jobId)
  })
  run()
}

export function markImportItemFailed(jobId: string, relativePath: string, errorMessage: string, attempts: number): void {
  const db = getDb()
  const now = nowIso()
  const run = db.transaction(() => {
    const changed = db
      .prepare(
        `UPDATE library_import_items
         SET status = 'failed', error_message = ?, attempts = ?, updated_at = ?
         WHERE job_id = ? AND relative_path = ? AND status = 'pending'`
      )
      .run(errorMessage, attempts, now, jobId, relativePath)
    if (Number(changed.changes) !== 1) throw new Error('导入条目状态已变化，无法标记失败')
    db.prepare(
      'UPDATE library_import_jobs SET failed_count = failed_count + 1, updated_at = ? WHERE id = ?'
    ).run(now, jobId)
  })
  run()
}

export function setImportJobStatus(
  jobId: string,
  status: LibraryImportJobStatus,
  options: {
    lastError?: string | null
    stampStart?: boolean
    stampFinish?: boolean
    clearLastError?: boolean
    clearFinish?: boolean
  } = {}
): void {
  const db = getDb()
  const now = nowIso()
  const row = readJobRow(db, jobId)
  if (!row) throw new AppError('导入任务不存在')
  const lastError = options.clearLastError ? null : options.lastError !== undefined ? options.lastError : row.last_error
  db.prepare(
    `UPDATE library_import_jobs
     SET status = ?, last_error = ?, updated_at = ?,
         started_at = CASE WHEN ? = 1 AND started_at IS NULL THEN ? ELSE started_at END,
         finished_at = CASE WHEN ? = 1 THEN ? WHEN ? = 1 THEN NULL ELSE finished_at END
     WHERE id = ?`
  ).run(
    status,
    lastError,
    now,
    options.stampStart ? 1 : 0,
    now,
    options.stampFinish ? 1 : 0,
    now,
    options.clearFinish ? 1 : 0,
    jobId
  )
}

/** 按条目真实状态重算任务计数，防止增量计数漂移 */
export function syncImportJobCounts(jobId: string): void {
  const db = getDb()
  const now = nowIso()
  const run = db.transaction(() => {
    const counts = db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
           SUM(CASE WHEN status = 'done' AND duplicate_of IS NOT NULL THEN 1 ELSE 0 END) AS dup
         FROM library_import_items WHERE job_id = ?`
      )
      .get(jobId) as { done: number | null; failed: number | null; dup: number | null }
    db.prepare(
      `UPDATE library_import_jobs
       SET imported_count = ?, failed_count = ?, duplicate_count = ?, updated_at = ?
       WHERE id = ?`
    ).run(Number(counts.done ?? 0), Number(counts.failed ?? 0), Number(counts.dup ?? 0), now, jobId)
  })
  run()
}

/** 把失败条目重置为待处理（重试前调用），并重算计数 */
export function resetFailedImportItems(jobId: string): number {
  const db = getDb()
  const now = nowIso()
  let reset = 0
  const run = db.transaction(() => {
    const changed = db
      .prepare(
        `UPDATE library_import_items
         SET status = 'pending', error_message = NULL, duplicate_of = NULL, updated_at = ?
         WHERE job_id = ? AND status = 'failed'`
      )
      .run(now, jobId)
    reset = Number(changed.changes)
    if (reset > 0) db.prepare('UPDATE library_import_jobs SET failed_count = 0, updated_at = ? WHERE id = ?').run(now, jobId)
  })
  run()
  return reset
}

/** 启动时把上次进程退出时仍为 running 的任务改为 paused，等待用户继续（断点续跑） */
export function resetRunningImportJobsToPaused(): LibraryImportJob[] {
  const db = getDb()
  const rows = db.prepare("SELECT id FROM library_import_jobs WHERE status = 'running'").all() as Array<{ id: string }>
  if (rows.length === 0) return []
  const now = nowIso()
  for (const row of rows) {
    db.prepare(
      "UPDATE library_import_jobs SET status = 'paused', last_error = ?, updated_at = ? WHERE id = ?"
    ).run('上次运行被中断，点击「继续」可接着导入（已完成的文件不会重复导入）', now, row.id)
    syncImportJobCounts(row.id)
  }
  return rows.map((row) => getImportJob(row.id))
}

/** 最近一次未完成任务（用于启动后界面提示继续） */
export function listUnfinishedImportJobs(): LibraryImportJob[] {
  const db = getDb()
  const rows = db
    .prepare("SELECT * FROM library_import_jobs WHERE status IN ('pending', 'paused', 'running') ORDER BY created_at DESC LIMIT 5")
    .all() as JobRow[]
  return rows.map((row) => mapJob(db, row))
}

export function getImportJobItemsSummary(jobId: string): {
  total: number
  done: number
  failed: number
  pending: number
  duplicate: number
} {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
              SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
              SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
              SUM(CASE WHEN status = 'done' AND duplicate_of IS NOT NULL THEN 1 ELSE 0 END) AS dup
       FROM library_import_items WHERE job_id = ?`
    )
    .get(jobId) as { total: number; done: number | null; failed: number | null; pending: number | null; dup: number | null }
  return {
    total: Number(row.total),
    done: Number(row.done ?? 0),
    failed: Number(row.failed ?? 0),
    pending: Number(row.pending ?? 0),
    duplicate: Number(row.dup ?? 0)
  }
}

export function listImportJobFailedItems(jobId: string, limit = 20): Array<{ relativePath: string; errorMessage: string | null }> {
  const rows = getDb()
    .prepare(
      "SELECT relative_path, error_message FROM library_import_items WHERE job_id = ? AND status = 'failed' ORDER BY seq LIMIT ?"
    )
    .all(jobId, limit) as Array<{ relative_path: string; error_message: string | null }>
  return rows.map((row) => ({ relativePath: row.relative_path, errorMessage: row.error_message }))
}