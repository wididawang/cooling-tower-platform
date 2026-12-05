import type { Result } from '@shared/result'

/** 冷却塔项目文件：把散落在磁盘上的文件挂成一个个项目窗口，只登记路径 */

/** 项目文件窗口里的文件类型 */
export type FileKind =
  | 'inventor'
  | 'cad'
  | 'sheet'
  | 'doc'
  | 'pdf'
  | 'image'
  | 'model3d'
  | 'archive'
  | 'other'

export interface Workspace {
  id: string
  name: string
  note: string | null
  createdAt: string
  updatedAt: string
  fileCount: number
  byKind: Record<FileKind, number>
}

export interface WorkspaceFile {
  id: number
  workspaceId: string
  workspaceName: string
  path: string
  dir: string
  name: string
  ext: string | null
  sizeBytes: number
  modifiedAt: string
  kind: FileKind
}

export interface WorkspaceRoot {
  id: string
  path: string
  isDir: boolean
  addedAt: string
}

export interface WorkspaceQuery {
  workspaceId?: string
  keyword?: string
  kind?: FileKind
  page?: number
  pageSize?: number
}

export interface WorkspaceFilePage {
  items: WorkspaceFile[]
  total: number
  page: number
  pageSize: number
}

export interface WorkspaceDetail {
  workspace: Workspace
  roots: WorkspaceRoot[]
}

export interface WorkspaceApi {
  list: () => Promise<Result<Workspace[]>>
  detail: (id: string) => Promise<Result<WorkspaceDetail>>
  create: (name?: string) => Promise<Result<Workspace>>
  rename: (id: string, patch: { name?: string; note?: string | null }) => Promise<Result<Workspace>>
  remove: (id: string) => Promise<Result<void>>
  addPaths: (workspaceId: string, paths: string[]) => Promise<Result<WorkspaceDetail>>
  pickAndAdd: (workspaceId: string, mode: 'file' | 'directory') => Promise<Result<WorkspaceDetail | null>>
  removeRoot: (workspaceId: string, rootPath: string) => Promise<Result<WorkspaceDetail>>
  rescan: (workspaceId: string) => Promise<Result<WorkspaceDetail>>
  query: (query: WorkspaceQuery) => Promise<Result<WorkspaceFilePage>>
  open: (id: number) => Promise<Result<void>>
  reveal: (id: number) => Promise<Result<void>>
  pathsFromDrop: (files: File[]) => string[]
}
