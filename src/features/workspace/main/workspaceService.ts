import { existsSync } from 'fs'
import { copyFile, mkdir, readdir, stat, utimes } from 'fs/promises'
import path from 'path'
import { shell } from 'electron'
import { classifyFileKind, LIBRARY_SKIP_DIR_NAMES, LIBRARY_SKIP_FILE_SUFFIXES } from '@shared/constants'
import type {
  CadImportResult,
  Workspace,
  WorkspaceDetail,
  WorkspaceFile,
  WorkspaceFilePage,
  WorkspaceQuery
} from '@shared/types'
import {
  clearFiles,
  createWorkspace as insertWorkspace,
  deleteRoot,
  deleteWorkspace,
  findFile,
  insertFiles,
  insertRoot,
  listFiles,
  listRoots,
  listWorkspaces,
  touchWorkspace,
  updateWorkspace as patchWorkspace,
  workspaceDetail,
  type WorkspaceFileInput
} from '@features/workspace/main/workspaceRepo'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'
import { getSettings } from '@features/settings/main/settingsService'

function assertWorkspace(id: string): Workspace {
  const workspace = listWorkspaces().find((item) => item.id === id)
  if (!workspace) throw new AppError('该窗口不存在或已删除')
  return workspace
}

export function listAllWorkspaces(): Workspace[] {
  return listWorkspaces()
}

export function createWorkspace(name?: string): Workspace {
  const trimmed = (name ?? '').trim()
  return insertWorkspace(trimmed.length > 0 ? trimmed : `新窗口 ${new Date().toLocaleDateString('zh-CN')}`, null)
}

export function renameWorkspace(id: string, patch: { name?: string; note?: string | null }): Workspace {
  assertWorkspace(id)
  if (patch.name !== undefined) {
    const name = patch.name.trim()
    if (!name) throw new AppError('窗口名称不能为空')
    patchWorkspace(id, { name })
  }
  if (patch.note !== undefined) patchWorkspace(id, { note: patch.note })
  touchWorkspace(id)
  return assertWorkspace(id)
}

export function removeWorkspace(id: string): void {
  assertWorkspace(id)
  deleteWorkspace(id)
}

function isSkippedDir(name: string): boolean {
  return LIBRARY_SKIP_DIR_NAMES.includes(name)
}

function isSkippedFile(name: string): boolean {
  const lower = name.toLowerCase()
  if (name.startsWith('~$')) return true
  return LIBRARY_SKIP_FILE_SUFFIXES.some((suffix) => lower.endsWith(suffix))
}

/** 大目录一次读成百上千个文件，隔一段就让出事件循环，别把主进程卡住 */
const YIELD_EVERY = 200

async function collectFromDir(dir: string, output: WorkspaceFileInput[]): Promise<void> {
  const stack: string[] = [dir]
  let sinceYield = 0
  while (stack.length > 0) {
    const current = stack.pop()
    if (!current) continue
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.')) continue
        if (isSkippedDir(entry.name)) continue
        stack.push(full)
        continue
      }
      if (!entry.isFile()) continue
      if (isSkippedFile(entry.name)) continue
      let size = 0
      let modified = new Date(0).toISOString()
      try {
        const info = await stat(full)
        size = info.size
        modified = info.mtime.toISOString()
      } catch {
        continue
      }
      const ext = path.extname(entry.name).toLowerCase().replace('.', '') || null
      output.push({
        path: full,
        dir: current,
        name: entry.name,
        ext,
        sizeBytes: size,
        modifiedAt: modified,
        kind: classifyFileKind(ext)
      })
      sinceYield += 1
      if (sinceYield >= YIELD_EVERY) {
        sinceYield = 0
        await new Promise((resolve) => setImmediate(resolve))
      }
    }
  }
}

async function scanRoots(workspaceId: string): Promise<void> {
  const roots = listRoots(workspaceId)
  clearFiles(workspaceId)
  const files: WorkspaceFileInput[] = []
  for (const root of roots) {
    if (!existsSync(root.path)) continue
    if (root.isDir) {
      await collectFromDir(root.path, files)
      continue
    }
    try {
      const info = await stat(root.path)
      const ext = path.extname(root.path).toLowerCase().replace('.', '') || null
      files.push({
        path: root.path,
        dir: path.dirname(root.path),
        name: path.basename(root.path),
        ext,
        sizeBytes: info.size,
        modifiedAt: info.mtime.toISOString(),
        kind: classifyFileKind(ext)
      })
    } catch {
      continue
    }
  }
  insertFiles(workspaceId, files)
  logger.info(`窗口 ${workspaceId} 扫描完成：${files.length} 个文件`)
}

/** 拖拽或选目录进来：只登记路径 + 扫一遍，文件原地不动 */
export async function addPaths(workspaceId: string, paths: string[]): Promise<WorkspaceDetail> {
  assertWorkspace(workspaceId)
  const accepted = paths.map((item) => item.trim()).filter((item) => item.length > 0)
  if (accepted.length === 0) throw new AppError('没有可添加的文件或文件夹')
  let added = 0
  for (const item of accepted) {
    if (!existsSync(item)) continue
    const info = await stat(item)
    insertRoot(workspaceId, item, info.isDirectory())
    added += 1
  }
  if (added === 0) throw new AppError('路径不存在或无法访问')
  await scanRoots(workspaceId)
  touchWorkspace(workspaceId)
  const detail = workspaceDetail(workspaceId)
  if (!detail) throw new AppError('该窗口不存在或已删除')
  return detail
}

/** CAD 卡只收这两种图纸；dwt/dgn 属于模板/其他格式，仍按原来的「添加文件」登记，不自动入库 */
const CAD_LIBRARY_EXTS = new Set(['dwg', 'dxf'])

function pathKey(value: string): string {
  return process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value)
}

/** 拖进来的文件如果已经在图纸库里，就别复制第二份，直接登记原路径 */
function isInsideDir(filePath: string, dir: string): boolean {
  const file = pathKey(filePath)
  const root = pathKey(dir)
  return file === root || file.startsWith(root + path.sep)
}

async function copyCadToLibrary(root: string, source: string): Promise<string> {
  if (isInsideDir(source, root)) return source
  const info = await stat(source)
  const ext = path.extname(source)
  const base = path.basename(source, ext)
  let target = path.join(root, path.basename(source))
  let index = 2
  while (existsSync(target)) {
    target = path.join(root, `${base} (${index})${ext}`)
    index += 1
  }
  await copyFile(source, target)
  // 让卡片里的“修改时间”还是原图纸的时间，方便判断版本
  await utimes(target, info.atime, info.mtime).catch(() => undefined)
  return target
}

/**
 * CAD 卡拖入/添加：先把 dwg/dxf 复制到设置里的「CAD 图纸库」，
 * 再把副本登记到卡片。原文件不动；非 CAD 或读不到的文件跳过并回报。
 */
export async function importCadFiles(workspaceId: string, paths: string[]): Promise<CadImportResult> {
  assertWorkspace(workspaceId)
  const accepted = paths.map((item) => item.trim()).filter((item) => item.length > 0)
  if (accepted.length === 0) throw new AppError('没有拿到拖入的 CAD 文件路径，请改用「添加 CAD」')
  const root = getSettings().cadLibraryDir
  try {
    await mkdir(root, { recursive: true })
  } catch {
    throw new AppError(`CAD 图纸库不可用：${root}，请到设置里换一个目录`)
  }

  const copied: string[] = []
  const skipped: string[] = []
  for (const source of accepted) {
    if (!existsSync(source)) {
      skipped.push(`${path.basename(source)}（文件不存在）`)
      continue
    }
    let info
    try {
      info = await stat(source)
    } catch {
      skipped.push(`${path.basename(source)}（无法读取）`)
      continue
    }
    if (!info.isFile()) {
      skipped.push(`${path.basename(source)}（不是文件）`)
      continue
    }
    const ext = path.extname(source).toLowerCase().replace('.', '')
    if (!CAD_LIBRARY_EXTS.has(ext)) {
      skipped.push(`${path.basename(source)}（不是 dwg/dxf）`)
      continue
    }
    try {
      copied.push(await copyCadToLibrary(root, source))
    } catch (error) {
      skipped.push(`${path.basename(source)}（复制失败：${error instanceof Error ? error.message : '未知错误'}）`)
    }
  }
  if (copied.length === 0) {
    throw new AppError(`没有可导入的 CAD（只收 dwg/dxf）：${skipped.slice(0, 3).join('；')}`)
  }
  const detail = await addPaths(workspaceId, copied)
  logger.info(`CAD 入库：卡片 ${workspaceId} 新增 ${copied.length} 个，目录 ${root}`)
  return { detail, imported: copied.length, skipped, dir: root }
}

export async function removeRoot(workspaceId: string, rootPath: string): Promise<WorkspaceDetail> {
  assertWorkspace(workspaceId)
  deleteRoot(workspaceId, rootPath)
  await scanRoots(workspaceId)
  touchWorkspace(workspaceId)
  const detail = workspaceDetail(workspaceId)
  if (!detail) throw new AppError('该窗口不存在或已删除')
  return detail
}

export async function rescanWorkspace(workspaceId: string): Promise<WorkspaceDetail> {
  assertWorkspace(workspaceId)
  await scanRoots(workspaceId)
  touchWorkspace(workspaceId)
  const detail = workspaceDetail(workspaceId)
  if (!detail) throw new AppError('该窗口不存在或已删除')
  return detail
}

export function queryWorkspaceFiles(query: WorkspaceQuery): WorkspaceFilePage {
  return listFiles(query)
}

export function resolveWorkspaceDetail(id: string): WorkspaceDetail {
  const detail = workspaceDetail(id)
  if (!detail) throw new AppError('该窗口不存在或已删除')
  return detail
}

function resolveFile(id: number): WorkspaceFile {
  const file = findFile(id)
  if (!file) throw new AppError('文件记录不存在，重新扫一遍窗口')
  if (!existsSync(file.path)) throw new AppError('文件已被移动或删除')
  return file
}

export async function openWorkspaceFile(id: number): Promise<void> {
  const file = resolveFile(id)
  const failure = await shell.openPath(file.path)
  if (failure.length > 0) throw new AppError(`打开失败：${failure}`)
}

export function revealWorkspaceFile(id: number): void {
  shell.showItemInFolder(resolveFile(id).path)
}
