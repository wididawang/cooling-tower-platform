import { randomUUID } from 'crypto'
import { existsSync } from 'fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'fs/promises'
import path from 'path'
import { writeFileAtomic } from '@main/utils/atomicWrite'
import { resolveLibraryStorageRoot, resolveStoragePath } from './libraryPaths'

/**
 * 资料库导入 / 版本升级 / 复制的 Pending 登记（第 9.1 阶段）：
 * - 文件开始复制前先落一份登记（.pending/<taskId>.json），写明 fileId、目标 storageKey、
 *   目标文件夹、操作类型、创建时间、PID、任务状态；
 * - 文件落位后把状态改为 placed；数据库提交成功后删除登记；
 * - 进程在任意环节退出时，下次启动由 reconcileLibraryPendingTasks 按磁盘和数据库的实际状态判断：
 *   数据库已有记录 → 清理登记；数据库没有但文件已落位 → 标记为待认领（只报告，不自动入库、不自动删除）；
 *   文件不存在 → 清理无效登记；登记本身损坏/无法判断 → 保留现场并记为异常。
 * - 恢复逻辑幂等，可重复执行。
 */

export type LibraryPendingOperation = 'import' | 'version-upgrade' | 'copy'

export type LibraryPendingState = 'writing' | 'placed' | 'unclaimed'

export interface LibraryPendingTask {
  version: 1
  taskId: string
  operation: LibraryPendingOperation
  fileId: string
  versionNumber: number
  storageKey: string
  folderId: string | null
  state: LibraryPendingState
  createdAt: string
  updatedAt: string
  pid: number
}

export interface LibraryPendingEntry {
  file: string
  task: LibraryPendingTask | null
  error?: string
}

export interface LibraryPendingReconcileResult {
  cleaned: number
  unclaimed: LibraryPendingTask[]
  anomalies: Array<{ file: string; reason: string }>
}

export function libraryPendingDir(rootDir: string): string {
  return path.join(resolveLibraryStorageRoot(rootDir), '.pending')
}

function taskFilePath(rootDir: string, taskId: string): string {
  return path.join(libraryPendingDir(rootDir), `${taskId}.json`)
}

async function writePendingTask(rootDir: string, task: LibraryPendingTask): Promise<void> {
  const target = taskFilePath(rootDir, task.taskId)
  await mkdir(path.dirname(target), { recursive: true })
  task.updatedAt = new Date().toISOString()
  await writeFileAtomic(target, async (tempPath) => {
    await writeFile(tempPath, JSON.stringify(task, null, 2), 'utf8')
  })
}

function isValidTask(value: unknown): value is LibraryPendingTask {
  if (!value || typeof value !== 'object') return false
  const task = value as Partial<LibraryPendingTask>
  return (
    task.version === 1 &&
    typeof task.taskId === 'string' &&
    task.taskId.length > 0 &&
    typeof task.fileId === 'string' &&
    task.fileId.length > 0 &&
    typeof task.versionNumber === 'number' &&
    typeof task.storageKey === 'string' &&
    task.storageKey.length > 0 &&
    typeof task.pid === 'number' &&
    typeof task.createdAt === 'string' &&
    (task.state === 'writing' || task.state === 'placed' || task.state === 'unclaimed')
  )
}

/** 文件开始复制前建立 Pending 登记；写登记失败直接抛错，不允许在无登记的情况下落位文件 */
export async function beginLibraryPendingTask(input: {
  rootDir: string
  operation: LibraryPendingOperation
  fileId: string
  versionNumber: number
  storageKey: string
  folderId: string | null
}): Promise<LibraryPendingTask> {
  const now = new Date().toISOString()
  const task: LibraryPendingTask = {
    version: 1,
    taskId: randomUUID(),
    operation: input.operation,
    fileId: input.fileId,
    versionNumber: input.versionNumber,
    storageKey: input.storageKey,
    folderId: input.folderId,
    state: 'writing',
    createdAt: now,
    updatedAt: now,
    pid: process.pid
  }
  await writePendingTask(input.rootDir, task)
  return task
}

async function readPendingTask(rootDir: string, taskId: string): Promise<LibraryPendingTask | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(taskFilePath(rootDir, taskId), 'utf8'))
    return isValidTask(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** 文件已 rename 到正式受管位置，但数据库事务可能还没提交：状态改为 placed */
export async function markLibraryPendingPlaced(rootDir: string, taskId: string): Promise<void> {
  const task = await readPendingTask(rootDir, taskId)
  if (!task) return
  task.state = 'placed'
  await writePendingTask(rootDir, task)
}

/** 数据库已提交（或本次操作失败已清理文件）后删除登记 */
export async function completeLibraryPendingTask(rootDir: string, taskId: string): Promise<void> {
  await rm(taskFilePath(rootDir, taskId), { force: true }).catch(() => undefined)
}

/** 列出全部 Pending 登记；解析失败的也返回（task 为 null），供调用方保留现场并记录异常 */
export async function listLibraryPendingTasks(rootDir: string): Promise<LibraryPendingEntry[]> {
  const dir = libraryPendingDir(rootDir)
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const entries: LibraryPendingEntry[] = []
  for (const name of names.sort()) {
    const file = path.join(dir, name)
    if (!name.endsWith('.json')) {
      entries.push({ file, task: null, error: '不是 Pending 登记文件' })
      continue
    }
    try {
      const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
      if (!isValidTask(parsed)) entries.push({ file, task: null, error: 'Pending 登记内容不完整' })
      else entries.push({ file, task: parsed })
    } catch {
      entries.push({ file, task: null, error: 'Pending 登记文件无法解析' })
    }
  }
  return entries
}

/**
 * 启动时按“数据库是否有记录 + 目标文件是否在磁盘上”恢复 Pending 登记（只读判断，幂等）：
 * - 不动任何受管文件；待认领文件只报告；
 * - 数据库查询失败时不清理、不标记，保留现场并按异常记录。
 */
export async function reconcileLibraryPendingTasks(
  rootDir: string,
  hasStorageKey: (storageKey: string) => boolean
): Promise<LibraryPendingReconcileResult> {
  const root = resolveLibraryStorageRoot(rootDir)
  const result: LibraryPendingReconcileResult = { cleaned: 0, unclaimed: [], anomalies: [] }
  const entries = await listLibraryPendingTasks(root)
  for (const entry of entries) {
    if (!entry.task) {
      // 第 11 阶段：writeFileAtomic 在写入中途被强杀会留下隐藏临时文件（.xxx.<pid>.<ts>.<rand>.tmp），
      // 它不是登记本身（对应登记要么未写成、要么旧版本仍在），清理掉避免每次启动都当异常报告
      if (/^\..+\.\d+\.\d+\.[0-9a-f]{8}\.tmp$/.test(path.basename(entry.file))) {
        await rm(entry.file, { force: true }).catch(() => undefined)
        result.cleaned += 1
        continue
      }
      result.anomalies.push({ file: entry.file, reason: entry.error ?? 'Pending 登记无法识别' })
      continue
    }
    const task = entry.task
    let committed: boolean
    try {
      committed = hasStorageKey(task.storageKey)
    } catch (error) {
      result.anomalies.push({
        file: entry.file,
        reason: `无法查询数据库确认归属，已保留现场：${error instanceof Error ? error.message : String(error)}`
      })
      continue
    }
    if (committed) {
      await rm(entry.file, { force: true }).catch(() => undefined)
      result.cleaned += 1
      continue
    }
    let fileExists: boolean
    try {
      fileExists = existsSync(resolveStoragePath(task.storageKey, root))
    } catch (error) {
      result.anomalies.push({
        file: entry.file,
        reason: `目标存储路径不可判断，已保留现场：${error instanceof Error ? error.message : String(error)}`
      })
      continue
    }
    if (!fileExists) {
      await rm(entry.file, { force: true }).catch(() => undefined)
      result.cleaned += 1
      continue
    }
    // 数据库没有记录但文件已落位：标记为待认领，只报告，不自动入库、不自动删除
    if (task.state !== 'unclaimed') {
      task.state = 'unclaimed'
      try {
        await writePendingTask(root, task)
      } catch (error) {
        result.anomalies.push({
          file: entry.file,
          reason: `标记待认领失败，已保留现场：${error instanceof Error ? error.message : String(error)}`
        })
        continue
      }
    }
    result.unclaimed.push(task)
  }
  return result
}

/**
 * 判断 PID 对应的进程是否仍存活：只能作为辅助条件（PID 可能被复用），
 * 返回 'alive' | 'dead' | 'unknown'；权限不足等情况一律视为 unknown，由调用方保留现场。
 */
export function probeProcessAlive(pid: number): 'alive' | 'dead' | 'unknown' {
  if (!Number.isInteger(pid) || pid <= 0) return 'unknown'
  if (pid === process.pid) return 'alive'
  try {
    process.kill(pid, 0)
    return 'alive'
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code
    if (code === 'ESRCH') return 'dead'
    if (code === 'EPERM') return 'alive'
    return 'unknown'
  }
}