import { existsSync, readdirSync, statSync } from 'fs'
import path from 'path'
import { shell } from 'electron'
import { classifyFileKind, LIBRARY_SKIP_DIR_NAMES, LIBRARY_SKIP_FILE_SUFFIXES } from '@shared/constants'
import type {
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

function collectFromDir(dir: string, output: WorkspaceFileInput[]): void {
  const stack: string[] = [dir]
  while (stack.length > 0) {
    const current = stack.pop()
    if (!current) continue
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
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
        const info = statSync(full)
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
    }
  }
}

function scanRoots(workspaceId: string): void {
  const roots = listRoots(workspaceId)
  clearFiles(workspaceId)
  const files: WorkspaceFileInput[] = []
  for (const root of roots) {
    if (!existsSync(root.path)) continue
    if (root.isDir) {
      collectFromDir(root.path, files)
      continue
    }
    try {
      const info = statSync(root.path)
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
export function addPaths(workspaceId: string, paths: string[]): WorkspaceDetail {
  assertWorkspace(workspaceId)
  const accepted = paths.map((item) => item.trim()).filter((item) => item.length > 0)
  if (accepted.length === 0) throw new AppError('没有可添加的文件或文件夹')
  let added = 0
  for (const item of accepted) {
    if (!existsSync(item)) continue
    const info = statSync(item)
    insertRoot(workspaceId, item, info.isDirectory())
    added += 1
  }
  if (added === 0) throw new AppError('路径不存在或无法访问')
  scanRoots(workspaceId)
  touchWorkspace(workspaceId)
  const detail = workspaceDetail(workspaceId)
  if (!detail) throw new AppError('该窗口不存在或已删除')
  return detail
}

export function removeRoot(workspaceId: string, rootPath: string): WorkspaceDetail {
  assertWorkspace(workspaceId)
  deleteRoot(workspaceId, rootPath)
  scanRoots(workspaceId)
  touchWorkspace(workspaceId)
  const detail = workspaceDetail(workspaceId)
  if (!detail) throw new AppError('该窗口不存在或已删除')
  return detail
}

export function rescanWorkspace(workspaceId: string): WorkspaceDetail {
  assertWorkspace(workspaceId)
  scanRoots(workspaceId)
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
