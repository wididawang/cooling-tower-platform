import { createHash, randomUUID } from 'crypto'
import { createReadStream, createWriteStream, existsSync } from 'fs'
import { copyFile, mkdir, readFile, readdir, rename, rm, rmdir, stat, writeFile } from 'fs/promises'
import path from 'path'
import { pipeline } from 'stream/promises'
import { writeFileAtomic } from '@main/utils/atomicWrite'
import { AppError } from '@main/utils/result'
import {
  buildFileStorageKey,
  extensionFromFileName,
  mimeTypeForExtension,
  normalizeStorageKey,
  resolveLibraryStorageRoot,
  resolveStoragePath
} from './libraryPaths'
import { listLibraryPendingTasks, probeProcessAlive } from './libraryPending'
import type { LibraryPendingTask } from './libraryPending'
import type { StoredLibraryFile } from '../types'

/**
 * 资料库受管文件存储：
 * - 导入时只读源文件 -> 复制到受管根目录的 .staging 临时文件 -> 校验大小 + SHA-256 -> 原子改名为最终文件；
 * - 用户原始文件绝不移动、改名、删除；
 * - 不覆盖已有存储位置；失败自动清理临时文件。
 */

export interface StoreFileOptions {
  /** 资料库受管存储根目录（生产传 getLibraryStorageDir()，测试传临时目录） */
  rootDir: string
  /** 复用已有 fileId 存新版本时传入；不传则生成新 UUID */
  fileId?: string
  versionNumber?: number
  /** 原始文件名（决定扩展名与返回的默认文件名）；不传取源路径 basename */
  fileName?: string
}

/** 本进程正在写入的暂存文件绝对路径：清理遗留暂存文件时跳过，避免误删正在复制的文件 */
const activeStagingPaths = new Set<string>()

export async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

export function getStoredFilePath(storageKey: string, rootDir: string): string {
  return resolveStoragePath(storageKey, rootDir)
}

export async function storeImportedFile(sourcePath: string, options: StoreFileOptions): Promise<StoredLibraryFile> {
  const root = resolveLibraryStorageRoot(options.rootDir)
  const source = path.resolve(sourcePath)
  let sourceInfo
  try {
    sourceInfo = await stat(source)
  } catch {
    throw new AppError(`导入的源文件不存在或无法访问：${source}`)
  }
  if (!sourceInfo.isFile()) throw new AppError('只能导入文件，不能直接导入文件夹')

  const fileName = (options.fileName?.trim() || path.basename(source)).trim()
  if (!fileName) throw new AppError('文件名称不能为空')
  const fileId = options.fileId ?? randomUUID()
  const versionNumber = options.versionNumber ?? 1
  const extension = extensionFromFileName(fileName)
  const storageKey = buildFileStorageKey(fileId, versionNumber, extension)
  const target = resolveStoragePath(storageKey, root)

  if (existsSync(target)) {
    throw new AppError('资料库存储位置已存在同名文件，拒绝覆盖；请生成新的文件版本或更换文件 ID')
  }

  await mkdir(path.dirname(target), { recursive: true })
  const stagingDir = path.join(root, '.staging')
  await mkdir(stagingDir, { recursive: true })
  const stagingPath = path.join(stagingDir, `${fileId}-v${versionNumber}-${randomUUID().slice(0, 8)}.part`)
  activeStagingPaths.add(stagingPath)

  try {
    await pipeline(createReadStream(source), createWriteStream(stagingPath))
    const stagedInfo = await stat(stagingPath)
    if (stagedInfo.size !== sourceInfo.size) {
      throw new AppError('导入校验失败：复制后的文件大小与原文件不一致，原文件可能正在被修改，请重试')
    }
    const checksum = await sha256File(stagingPath)
    // 再次确认目标未被并发占用，再原子落位
    if (existsSync(target)) throw new AppError('资料库存储位置已存在同名文件，拒绝覆盖')
    await rename(stagingPath, target)
    return {
      fileId,
      versionNumber,
      fileName,
      extension,
      mimeType: mimeTypeForExtension(extension),
      fileSize: stagedInfo.size,
      checksum,
      storageKey,
      storagePath: target
    }
  } catch (error) {
    await rm(stagingPath, { force: true }).catch(() => undefined)
    await rmdir(path.dirname(target)).catch(() => undefined)
    if (error instanceof AppError) throw error
    const message = error instanceof Error ? error.message : String(error)
    throw new AppError(`导入文件失败：${message}`)
  } finally {
    await rm(stagingPath, { force: true }).catch(() => undefined)
    activeStagingPaths.delete(stagingPath)
  }
}

/** 校验受管存储里的文件与元数据（大小 + SHA-256）一致；不一致直接抛错 */
export async function assertStoredFileValid(
  storageKey: string,
  expected: { fileSize: number; checksum: string },
  rootDir: string
): Promise<void> {
  const filePath = resolveStoragePath(normalizeStorageKey(storageKey), rootDir)
  let info
  try {
    info = await stat(filePath)
  } catch {
    throw new AppError('资料库文件不存在或无法访问')
  }
  if (!info.isFile()) throw new AppError('资料库存储位置不是普通文件')
  if (info.size !== expected.fileSize) {
    throw new AppError('资料库文件校验失败：文件大小与记录不一致')
  }
  const actual = await sha256File(filePath)
  if (actual !== expected.checksum) {
    throw new AppError('资料库文件校验失败：checksum 与记录不一致')
  }
}

/** 读取受管存储中的文件内容（供后续预览/解析/项目读取服务使用） */
export async function readStoredFileBuffer(storageKey: string, rootDir: string): Promise<Buffer> {
  const filePath = resolveStoragePath(normalizeStorageKey(storageKey), rootDir)
  try {
    return await readFile(filePath)
  } catch {
    throw new AppError('资料库文件不存在或无法读取')
  }
}

export interface StagingCleanupResult {
  removed: number
  kept: Array<{ name: string; reason: string }>
}

const STAGING_NAME_PATTERN = /^([A-Za-z0-9_-]{8,80})-v(\d+)-[0-9a-f]{8}\.part$/

/**
 * 启动时清理上次进程异常退出遗留的导入/复制/版本暂存文件（library/.staging/*.part）。
 * 第 9.1 阶段加固：只清理能确认是已结束进程遗留的暂存文件，绝不触碰已落位受管文件：
 * - 本进程正在写入的暂存文件跳过；
 * - 必须能匹配到一条 state=writing 的 Pending 登记才算“可确认归属”；
 * - 登记归属进程已确认退出（ESRCH）才删除；
 * - 归属当前进程、PID 仍存活（可能被复用）或无法判断的文件一律保留并记录日志；
 * - 没有登记的老遗留文件同样保留，不擅自删除。
 */
export async function cleanupStaleLibraryStaging(rootDir: string): Promise<StagingCleanupResult> {
  const root = resolveLibraryStorageRoot(rootDir)
  const stagingDir = path.join(root, '.staging')
  let entries
  try {
    entries = await readdir(stagingDir, { withFileTypes: true })
  } catch {
    return { removed: 0, kept: [] }
  }
  const pending = await listLibraryPendingTasks(root)
  const writingTasks = pending
    .map((entry) => entry.task)
    .filter((task): task is LibraryPendingTask => task !== null && task.state === 'writing')
  const result: StagingCleanupResult = { removed: 0, kept: [] }
  for (const entry of entries) {
    const full = path.join(stagingDir, entry.name)
    if (activeStagingPaths.has(full)) {
      result.kept.push({ name: entry.name, reason: '本进程正在写入' })
      continue
    }
    const match = STAGING_NAME_PATTERN.exec(entry.name)
    const owners = match
      ? writingTasks.filter((task) => task.fileId === match[1] && task.versionNumber === Number(match[2]))
      : []
    if (!match || owners.length === 0) {
      result.kept.push({ name: entry.name, reason: '没有对应的有效任务登记，无法判断归属' })
      continue
    }
    const states = owners.map((task) => (task.pid === process.pid ? 'same' : probeProcessAlive(task.pid)))
    if (states.every((state) => state === 'dead')) {
      try {
        await rm(full, { recursive: true, force: true })
        result.removed += 1
      } catch {
        result.kept.push({ name: entry.name, reason: '清理失败' })
      }
      continue
    }
    const reason = states.includes('same')
      ? '登记归属当前进程但不在活跃任务中，无法确认是否仍在使用'
      : states.includes('alive')
        ? '登记任务所属进程可能仍存活（PID 可能被复用），无法确认'
        : '无法判断登记任务是否仍存活'
    result.kept.push({ name: entry.name, reason })
  }
  return result
}

/** 删除受管存储中的单个文件（仅用于导入/新版本失败清理等内部场景，不用于用户删除，用户删除走软删除） */
export async function removeStoredFileQuietly(storageKey: string, rootDir: string): Promise<void> {
  try {
    const filePath = resolveStoragePath(normalizeStorageKey(storageKey), rootDir)
    await rm(filePath, { force: true })
  } catch {
    /* 清理失败不抛错，留给日志或后续巡检 */
  }
}

/**
 * 复制受管存储中的现有版本到新的 fileId（文件复制/副本）：
 * - 新记录拥有独立存储对象，不与源文件共享 storage_key；
 * - 新文件从 V1 开始，只复制当前版本内容；
 * - 复制后重新计算 SHA-256，必须与源 checksum 一致才原子落位。
 */
export async function copyStoredFileToNew(
  sourceStorageKey: string,
  options: {
    rootDir: string
    fileId: string
    versionNumber?: number
    fileName: string
    expectedChecksum?: string
    expectedSize?: number
  }
): Promise<StoredLibraryFile> {
  const root = resolveLibraryStorageRoot(options.rootDir)
  const sourcePath = resolveStoragePath(normalizeStorageKey(sourceStorageKey), root)
  let sourceInfo
  try {
    sourceInfo = await stat(sourcePath)
  } catch {
    throw new AppError('资料库源文件不存在或无法访问，无法复制')
  }
  if (!sourceInfo.isFile()) throw new AppError('资料库源存储位置不是普通文件')
  if (options.expectedSize !== undefined && sourceInfo.size !== options.expectedSize) {
    throw new AppError('资料库源文件大小与记录不一致，无法复制')
  }

  const fileName = options.fileName.trim()
  if (!fileName) throw new AppError('文件名称不能为空')
  const versionNumber = options.versionNumber ?? 1
  const extension = extensionFromFileName(fileName)
  const storageKey = buildFileStorageKey(options.fileId, versionNumber, extension)
  const target = resolveStoragePath(storageKey, root)
  if (existsSync(target)) throw new AppError('资料库存储位置已存在同名文件，拒绝覆盖')

  await mkdir(path.dirname(target), { recursive: true })
  const stagingDir = path.join(root, '.staging')
  await mkdir(stagingDir, { recursive: true })
  const stagingPath = path.join(stagingDir, `${options.fileId}-v${versionNumber}-${randomUUID().slice(0, 8)}.part`)
  activeStagingPaths.add(stagingPath)
  try {
    await pipeline(createReadStream(sourcePath), createWriteStream(stagingPath))
    const stagedInfo = await stat(stagingPath)
    if (stagedInfo.size !== sourceInfo.size) throw new AppError('复制校验失败：副本大小与源文件不一致')
    const checksum = await sha256File(stagingPath)
    if (options.expectedChecksum && checksum !== options.expectedChecksum) {
      throw new AppError('复制校验失败：副本 SHA-256 与源文件记录不一致')
    }
    if (existsSync(target)) throw new AppError('资料库存储位置已存在同名文件，拒绝覆盖')
    await rename(stagingPath, target)
    return {
      fileId: options.fileId,
      versionNumber,
      fileName,
      extension,
      mimeType: mimeTypeForExtension(extension),
      fileSize: stagedInfo.size,
      checksum,
      storageKey,
      storagePath: target
    }
  } catch (error) {
    await rm(stagingPath, { force: true }).catch(() => undefined)
    await rmdir(path.dirname(target)).catch(() => undefined)
    if (error instanceof AppError) throw error
    throw new AppError(`复制受管文件失败：${error instanceof Error ? error.message : String(error)}`)
  } finally {
    await rm(stagingPath, { force: true }).catch(() => undefined)
    activeStagingPaths.delete(stagingPath)
  }
}

/** 下载/导出受管文件到用户指定位置：先校验受管文件大小与 SHA-256，再复制，绝不改动受管文件 */
export async function exportStoredFileToPath(
  sourceStorageKey: string,
  targetPath: string,
  expected: { fileSize: number; checksum: string },
  rootDir: string
): Promise<void> {
  const root = resolveLibraryStorageRoot(rootDir)
  const sourcePath = resolveStoragePath(normalizeStorageKey(sourceStorageKey), root)
  const target = path.resolve(targetPath)
  if (!target) throw new AppError('下载保存路径不能为空')
  const rel = path.relative(root, target)
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    throw new AppError('下载保存位置不能选在资料库受管存储目录内')
  }
  await assertStoredFileValid(sourceStorageKey, expected, root)
  await mkdir(path.dirname(target), { recursive: true })
  await copyFile(sourcePath, target)
}

/** 原子写入派生解析文本文件（只存文本索引，不覆盖原始受管文件） */
export async function writeDerivedText(derivedKey: string, text: string, rootDir: string): Promise<void> {
  const target = resolveStoragePath(normalizeStorageKey(derivedKey), rootDir)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFileAtomic(target, async (tempPath) => {
    await writeFile(tempPath, text, 'utf8')
  })
}

/** 读取派生解析文本；文件不存在返回 null（不抛错，由调用层给出失败提示） */
export async function readDerivedText(derivedKey: string, rootDir: string): Promise<string | null> {
  try {
    const target = resolveStoragePath(normalizeStorageKey(derivedKey), rootDir)
    return await readFile(target, 'utf8')
  } catch {
    return null
  }
}