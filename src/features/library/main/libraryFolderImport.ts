import { lstat, readdir } from 'fs/promises'
import path from 'path'
import { isInside } from '@main/utils/dir'
import { AppError } from '@main/utils/result'
import { resolveLibraryStorageRoot } from './libraryPaths'
import type { LibraryFolderImportFile, LibraryFolderImportPlan, LibraryFolderImportSkipped } from '../types'

/**
 * 整夹导入扫描（第 9.2 阶段，仅主进程执行）：
 * - 只扫描用户选中的文件夹，读取目录结构和文件列表，不建立 KELDE 文件夹、不复制文件；
 * - 跳过硬链接/符号链接/联接点，防止链接逃逸到导入根目录之外；
 * - 跳过资料库受管存储目录内部的内容，避免把受管文件再次导入自己；
 * - 限制最大目录深度、文件数与文件夹数，超过上限的条目跳过并记入 skipped，不让递归失控；
 * - 目录层级与文件名原样保留（相对路径统一用正斜杠），交给界面逐项调用现有受管导入流程
 *   （Pending 登记 / staging / SHA-256 / 原子提交全部沿用现有机制）。
 */

export interface LibraryFolderScanOptions {
  maxDepth?: number
  maxFiles?: number
  maxFolders?: number
}

// 第 11 阶段：旧资料库整夹导入实际规模 20,578 文件 / 2,159 文件夹 / 最深 10 层，原上限（5000/1000/20）不够用
const DEFAULT_MAX_DEPTH = 32
const DEFAULT_MAX_FILES = 50000
const DEFAULT_MAX_FOLDERS = 5000

function depthOf(relativePath: string): number {
  if (!relativePath) return 0
  return relativePath.split('/').length
}

export async function scanLibraryImportFolder(
  sourceDir: string,
  libraryRootDir: string,
  options: LibraryFolderScanOptions = {}
): Promise<LibraryFolderImportPlan> {
  const raw = (sourceDir ?? '').trim()
  if (!raw) throw new AppError('请选择要导入的文件夹')
  if (raw.includes('\0')) throw new AppError('文件夹路径不合法')
  const rootPath = path.resolve(raw)
  const libraryRoot = resolveLibraryStorageRoot(libraryRootDir)
  let rootStat
  try {
    rootStat = await lstat(rootPath)
  } catch {
    throw new AppError('所选文件夹不存在或无法访问')
  }
  if (rootStat.isSymbolicLink()) throw new AppError('不能导入符号链接或联接点指向的文件夹')
  if (!rootStat.isDirectory()) throw new AppError('只能选择文件夹进行整夹导入')
  if (isInside(libraryRoot, rootPath)) throw new AppError('不能从资料库受管存储目录导入文件夹')
  const libraryInsideSource = isInside(rootPath, libraryRoot)

  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES
  const maxFolders = options.maxFolders ?? DEFAULT_MAX_FOLDERS
  const rootName = path.basename(rootPath) || '导入文件夹'
  const folders: string[] = []
  const files: LibraryFolderImportFile[] = []
  const skipped: LibraryFolderImportSkipped[] = []

  const walk = async (absDir: string, relDir: string, depth: number): Promise<void> => {
    let entries
    try {
      entries = await readdir(absDir, { withFileTypes: true })
    } catch {
      skipped.push({ relativePath: relDir || '.', reason: '目录无法读取，已跳过' })
      return
    }
    entries.sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'))
    for (const entry of entries) {
      const name = entry.name
      if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) continue
      const rel = relDir ? `${relDir}/${name}` : name
      const abs = path.join(absDir, name)
      let info
      try {
        info = await lstat(abs)
      } catch {
        skipped.push({ relativePath: rel, reason: '无法读取文件信息，已跳过' })
        continue
      }
      if (info.isSymbolicLink()) {
        skipped.push({ relativePath: rel, reason: '符号链接/联接点，已跳过' })
        continue
      }
      if (libraryInsideSource && isInside(libraryRoot, abs)) {
        skipped.push({ relativePath: rel, reason: '位于资料库受管存储目录内，已跳过' })
        continue
      }
      if (info.isDirectory()) {
        if (depth + 1 > maxDepth) {
          skipped.push({ relativePath: rel, reason: `目录层级超过 ${maxDepth} 层，已跳过` })
          continue
        }
        if (folders.length >= maxFolders) {
          skipped.push({ relativePath: rel, reason: `子文件夹数量超过上限 ${maxFolders}，已跳过` })
          continue
        }
        folders.push(rel)
        await walk(abs, rel, depth + 1)
        continue
      }
      if (info.isFile()) {
        if (files.length >= maxFiles) {
          skipped.push({ relativePath: rel, reason: `文件数量超过上限 ${maxFiles}，已跳过` })
          continue
        }
        files.push({ relativePath: rel, parentRelativePath: relDir, name, size: info.size })
        continue
      }
      skipped.push({ relativePath: rel, reason: '非普通文件，已跳过' })
    }
  }

  await walk(rootPath, '', 0)
  folders.sort((left, right) => depthOf(left) - depthOf(right) || left.localeCompare(right, 'zh-CN'))
  return {
    rootPath,
    rootName,
    folders,
    files,
    skipped,
    totalFiles: files.length,
    totalFolders: folders.length
  }
}