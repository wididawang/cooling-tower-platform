import { readdir } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { getDb } from '@main/db'
import { listLibraryPendingTasks } from './libraryPending'

export interface LibraryStorageHealthReport {
  knownFiles: number
  knownDerived: number
  onDiskFiles: number
  onDiskDerived: number
  orphanFiles: string[]
  missingFiles: string[]
  orphanDerived: string[]
  missingDerived: string[]
  /** .pending 下尚未完成的登记数量（不当作普通资料库文件） */
  pendingTasks: number
  /** 数据库无记录但文件已落位、等待人工确认的受管文件（只报告，不自动处理） */
  unclaimedFiles: string[]
}

export interface LibraryHealthProgress {
  stage: 'files' | 'derived' | 'pending'
  scanned: number
}

export interface LibraryHealthScanOptions {
  onProgress?: (progress: LibraryHealthProgress) => void
  /** 每处理多少个目录项让出一次事件循环，避免大资料库扫描阻塞界面 */
  yieldEvery?: number
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

async function listFilesRecursive(
  root: string,
  stage: 'files' | 'derived',
  options: LibraryHealthScanOptions
): Promise<string[]> {
  if (!existsSync(root)) return []
  const result: string[] = []
  const stack = [root]
  const batch = Math.max(20, options.yieldEvery ?? 200)
  let seen = 0
  while (stack.length > 0) {
    const dir = stack.pop()!
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile()) result.push(path.relative(root, full).replaceAll('\\', '/'))
      seen += 1
      if (seen % batch === 0) {
        options.onProgress?.({ stage, scanned: seen })
        await yieldToEventLoop()
      }
    }
  }
  options.onProgress?.({ stage, scanned: seen })
  return result
}

/**
 * 启动时只读检查受管资料库磁盘文件与数据库记录的一致性（第 9 阶段任务 E，第 9.1 阶段加固）：
 * - 只报告未登记的受管文件（例如进程在落盘后、入库前被终止）与数据库记录指向的缺失文件；
 * - 不自动删除任何文件，避免把用户数据静默删掉；由日志明确提示，供人工或后续清理决策；
 * - 只扫描 files/ 与 derived/，.staging 与 .pending 属于内部目录，不作为普通资料库文件处理；
 * - 分批让出事件循环并上报进度，由调用方放到窗口创建之后后台执行。
 */
export async function scanLibraryStorageHealth(
  rootDir: string,
  options: LibraryHealthScanOptions = {}
): Promise<LibraryStorageHealthReport> {
  const filesRoot = path.join(rootDir, 'files')
  const derivedRoot = path.join(rootDir, 'derived')
  const onDiskFiles = await listFilesRecursive(filesRoot, 'files', options)
  const onDiskDerived = await listFilesRecursive(derivedRoot, 'derived', options)
  const db = getDb()
  const knownKeys = new Set<string>()
  for (const table of ['library_files', 'library_file_versions']) {
    try {
      const rows = db.prepare(`SELECT storage_key FROM ${table}`).all() as Array<{ storage_key: string }>
      for (const row of rows) knownKeys.add(row.storage_key.replaceAll('\\', '/'))
    } catch {
      /* 表不存在时视为空（测试/旧库由迁移保证，生产库必有） */
    }
  }
  const knownDerived = new Set<string>()
  try {
    const rows = db.prepare('SELECT derived_key FROM library_file_contents WHERE derived_key IS NOT NULL').all() as Array<{
      derived_key: string
    }>
    for (const row of rows) knownDerived.add(row.derived_key.replaceAll('\\', '/'))
  } catch {
    /* ignore */
  }
  const pendingEntries = await listLibraryPendingTasks(rootDir)
  options.onProgress?.({ stage: 'pending', scanned: pendingEntries.length })
  const onDiskFileSet = new Set(onDiskFiles.map((rel) => `files/${rel}`))
  const onDiskDerivedSet = new Set(onDiskDerived.map((rel) => `derived/${rel}`))
  return {
    knownFiles: knownKeys.size,
    knownDerived: knownDerived.size,
    onDiskFiles: onDiskFiles.length,
    onDiskDerived: onDiskDerived.length,
    orphanFiles: onDiskFiles.filter((rel) => !knownKeys.has(`files/${rel}`)).map((rel) => `files/${rel}`),
    missingFiles: [...knownKeys].filter((key) => !onDiskFileSet.has(key)),
    orphanDerived: onDiskDerived.filter((rel) => !knownDerived.has(`derived/${rel}`)).map((rel) => `derived/${rel}`),
    missingDerived: [...knownDerived].filter((key) => !onDiskDerivedSet.has(key)),
    pendingTasks: pendingEntries.length,
    unclaimedFiles: pendingEntries
      .map((entry) => entry.task)
      .filter((task): task is NonNullable<typeof task> => task !== null && task.state === 'unclaimed')
      .map((task) => task.storageKey)
  }
}