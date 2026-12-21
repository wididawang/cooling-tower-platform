import type { Result } from '@shared/result'

/** 技术资料管理：档案信息与磁盘文件一一对应，只登记位置不改动原文件 */
export type DocStatus = 'valid' | 'void'

export interface DocCategory {
  id: number
  name: string
  sortOrder: number
  builtin: boolean
  /** 该分类下的档案数量 */
  count: number
}

export interface TechDocument {
  id: number
  docCode: string | null
  title: string
  category: string
  productModel: string | null
  projectId: string | null
  filePath: string
  fileExt: string | null
  fileSize: number
  version: string | null
  status: DocStatus
  docDate: string | null
  source: string | null
  owner: string | null
  note: string | null
  createdAt: string
  updatedAt: string
  updatedBy: string | null
  /** 磁盘上原文件当前是否存在（来自巡检/异步探测结果） */
  fileExists: boolean
  /** 软删除时间；null 表示未移除 */
  deletedAt: string | null
  deletedBy: string | null
  /** 最近一次原文件巡检时间 */
  fileCheckedAt: string | null
}

export type DocLifecycle = 'active' | 'removed' | 'all'

export interface DuplicateDocumentGroup {
  pathKey: string
  count: number
  documents: {
    id: number
    title: string
    filePath: string
    status: DocStatus
    createdAt: string
    updatedAt: string
  }[]
}

export interface TechDocumentQuery {
  keyword?: string
  category?: string
  status?: DocStatus | 'all'
  /** 文件类型分组：pdf / word / excel / ppt / cad / image / txt / other */
  extGroup?: string
  fileState?: 'all' | 'exists' | 'missing'
  productModel?: string
  /** 默认 active（有效档案）；removed 查看已移除档案；all 两者都要 */
  lifecycle?: DocLifecycle
  page?: number
  pageSize?: number
}

export interface TechDocumentPage {
  items: TechDocument[]
  total: number
  page: number
  pageSize: number
}

export interface TechDocumentStats {
  total: number
  valid: number
  void: number
  missing: number
  /** 已移除（软删除）档案数量 */
  removed: number
  byCategory: Record<string, number>
  lastCheckAt: string | null
  lastCheckMissing: number
}

export interface TechDocumentInput {
  id?: number
  docCode: string | null
  title: string
  category: string
  productModel: string | null
  projectId: string | null
  filePath: string
  version: string | null
  status: DocStatus
  docDate: string | null
  source: string | null
  owner: string | null
  note: string | null
}

export interface DocIndexCheckItem {
  id: number
  title: string
  filePath: string
}

export interface DocIndexCheckResult {
  total: number
  exists: number
  missing: number
  missingItems: DocIndexCheckItem[]
  checkedAt: string
}

export interface ArchiveFilesResult {
  added: number
  skipped: number
  skippedExamples: string[]
}

export interface DocLog {
  id: number
  documentId: number
  action: string
  detail: string | null
  operator: string | null
  createdAt: string
}

export interface DocumentsApi {
  list: (query?: TechDocumentQuery) => Promise<Result<TechDocumentPage>>
  detail: (id: number) => Promise<Result<TechDocument>>
  stats: () => Promise<Result<TechDocumentStats>>
  categories: () => Promise<Result<DocCategory[]>>
  addCategory: (name: string) => Promise<Result<DocCategory[]>>
  save: (input: TechDocumentInput) => Promise<Result<TechDocument>>
  setStatus: (id: number, status: DocStatus) => Promise<Result<TechDocument>>
  removeIndex: (id: number) => Promise<Result<void>>
  restoreIndex: (id: number) => Promise<Result<TechDocument>>
  purge: (id: number) => Promise<Result<void>>
  duplicates: () => Promise<Result<DuplicateDocumentGroup[]>>
  trash: (id: number) => Promise<Result<void>>
  checkIndex: () => Promise<Result<DocIndexCheckResult>>
  open: (id: number) => Promise<Result<void>>
  reveal: (id: number) => Promise<Result<void>>
  pickFiles: () => Promise<Result<string[]>>
  pickFolder: () => Promise<Result<string | null>>
  archiveFiles: (paths: string[], category?: string) => Promise<Result<ArchiveFilesResult>>
  archiveFolder: (dir: string, category?: string) => Promise<Result<ArchiveFilesResult>>
  logs: (id: number) => Promise<Result<DocLog[]>>
}