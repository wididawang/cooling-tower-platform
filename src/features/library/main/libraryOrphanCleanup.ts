import { lstat, rm, rmdir } from 'fs/promises'
import path from 'path'
import { getDb } from '@main/db'
import { resolveLibraryStorageRoot, resolveStoragePath } from './libraryPaths'
import { listLibraryPendingTasks } from './libraryPending'

/**
 * 受管资料库孤儿文件清理（第 11B 前置修复）：
 * - 只处理调用方明确列出（来自只读健康检查 orphanFiles）的受管副本，绝不做全盘批量删除；
 * - 删除前逐项重新确认：数据库 library_files / library_file_versions 无引用、.pending 无登记、
 *   路径必须是 files/<fileId>/vN.<ext> 且位于受管 files/ 目录内的普通文件（拒绝符号链接/目录/越界路径）；
 * - confirm=false 时只返回可清理候选，不动磁盘；数据库查询失败直接抛错，整个操作中止；
 * - 只删除该文件本身，并顺带移除空出的 files/<fileId> 目录，不碰 derived 与其他文件。
 */

export interface LibraryOrphanCleanupInput {
  rootDir: string
  keys: string[]
  confirm: boolean
}

export interface LibraryOrphanCleanupKept {
  key: string
  reason: string
}

export interface LibraryOrphanCleanupResult {
  dryRun: boolean
  /** 通过全部安全检查、可按确认删除的候选（未确认前不删除） */
  candidates: string[]
  removed: string[]
  kept: LibraryOrphanCleanupKept[]
}

const FILE_STORAGE_KEY = /^files\/[A-Za-z0-9_-]{8,80}\/v\d+\.[a-z0-9]{1,16}$/

export async function cleanupOrphanLibraryFiles(input: LibraryOrphanCleanupInput): Promise<LibraryOrphanCleanupResult> {
  const root = resolveLibraryStorageRoot(input.rootDir)
  const db = getDb()
  const filesRoot = path.join(root, 'files')
  const keys = [...new Set((input.keys ?? []).map((key) => key.trim()).filter((key) => key.length > 0))]
  const pendingEntries = await listLibraryPendingTasks(root)
  const pendingKeys = new Set(
    pendingEntries.map((entry) => entry.task?.storageKey).filter((key): key is string => typeof key === 'string')
  )
  const result: LibraryOrphanCleanupResult = { dryRun: !input.confirm, candidates: [], removed: [], kept: [] }

  for (const key of keys) {
    if (!FILE_STORAGE_KEY.test(key)) {
      result.kept.push({ key, reason: '不是受管资料文件的存储路径' })
      continue
    }
    if (pendingKeys.has(key)) {
      result.kept.push({ key, reason: '存在 Pending 登记（待认领或正在写入），不清理' })
      continue
    }
    let referenced = false
    try {
      const inFiles = db.prepare('SELECT 1 AS hit FROM library_files WHERE storage_key = ? LIMIT 1').get(key)
      const inVersions = db
        .prepare('SELECT 1 AS hit FROM library_file_versions WHERE storage_key = ? LIMIT 1')
        .get(key)
      referenced = Boolean(inFiles || inVersions)
    } catch (error) {
      throw new Error(`无法查询数据库确认文件归属，已中止清理：${error instanceof Error ? error.message : String(error)}`)
    }
    if (referenced) {
      result.kept.push({ key, reason: '数据库仍有记录引用' })
      continue
    }
    let full: string
    try {
      full = resolveStoragePath(key, root)
    } catch {
      result.kept.push({ key, reason: '存储路径不合法' })
      continue
    }
    const relToFiles = path.relative(filesRoot, full)
    if (!relToFiles || relToFiles.startsWith('..') || path.isAbsolute(relToFiles)) {
      result.kept.push({ key, reason: '路径越出受管 files 目录' })
      continue
    }
    let info
    try {
      info = await lstat(full)
    } catch {
      result.kept.push({ key, reason: '文件不存在' })
      continue
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      result.kept.push({ key, reason: '不是普通文件（可能是符号链接或目录），不清理' })
      continue
    }
    result.candidates.push(key)
    if (!input.confirm) continue
    await rm(full)
    result.removed.push(key)
    try {
      await rmdir(path.dirname(full))
    } catch {
      /* 目录非空或不存在都无妨，只清理空出的父目录 */
    }
  }
  return result
}