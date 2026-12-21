import type { Result } from '@shared/result'

/** 资料库：索引 G:\lc 里的现成文件，不复制、不搬动 */

/** 资料库分类：闭式塔 / 开式塔 / 还没归类的 */
export type LibraryCategory = 'closed' | 'open' | 'other'

/** 资料库里的一个文件，指向磁盘上的真实位置，不做复制 */
export interface LibraryFile {
  path: string
  dir: string
  name: string
  ext: string | null
  sizeBytes: number
  modifiedAt: string
  category: LibraryCategory
  /** manual 表示人工指定过，重新扫描不会被自动规则覆盖 */
  categorySource: 'auto' | 'manual'
  /** 这个文件来自哪个来源目录（用户自定义的多个路径之一） */
  root: string
  /** 从文件内容里抽出来的一小段摘要，抽不出来的类型为空 */
  summary: string
  /** 从内容里提取的工程关键词：塔型、尺寸、功率等，参与检索 */
  keywords: string
}

export interface LibraryQuery {
  keyword?: string
  category?: LibraryCategory
  /** 只看某个目录下（含子目录）的文件 */
  dir?: string
  ext?: string
  /** 一次查一组扩展名，比如“三维图纸”一组 */
  exts?: string[]
  page?: number
  pageSize?: number
}

export interface LibraryPage {
  items: LibraryFile[]
  total: number
  page: number
  pageSize: number
}

/** 目录树节点，totalFiles 含子目录 */
export interface LibraryDirNode {
  path: string
  name: string
  directFiles: number
  totalFiles: number
  totalBytes: number
}

export interface LibraryStats {
  totalFiles: number
  totalBytes: number
  byCategory: Record<LibraryCategory, number>
  lastScanAt: string | null
  scanning: boolean
  scanned: number
  currentDir: string
  /** 当前用户定义的来源目录（可多个） */
  roots: string[]
  /** 每个来源目录各自的文件数，目录树顶层按来源分组时显示 */
  byRoot: Record<string, number>
  /** 已抽出内容摘要的文件数 */
  extracted: number
  /** 当前生效的索引 generation（TASK-04） */
  generationId?: number
  /** 上次扫描是否为部分扫描（跳过不可访问目录） */
  partial?: boolean
  /** 上次扫描跳过的目录/文件数 */
  skippedCount?: number
}

export interface LibraryScanOptions {
  /** 显式允许部分扫描：无权限/不存在的来源目录跳过并记录，默认 false（严格模式，失败保留旧索引） */
  allowPartial?: boolean
}

export interface LibraryScanResult {
  totalFiles: number
  totalBytes: number
  byCategory: Record<LibraryCategory, number>
  elapsedMs: number
  generationId?: number
  partial?: boolean
  skippedCount?: number
}

export interface LibraryExportResult {
  jsonPath: string
  csvPath: string
  totalFiles: number
}

export interface LibraryApi {
  scan: (options?: LibraryScanOptions) => Promise<Result<LibraryScanResult>>
  cancelScan: () => Promise<Result<boolean>>
  stats: () => Promise<Result<LibraryStats>>
  query: (query: LibraryQuery) => Promise<Result<LibraryPage>>
  tree: (parent: string) => Promise<Result<LibraryDirNode[]>>
  setCategory: (filePath: string, category: LibraryCategory) => Promise<Result<LibraryStats>>
  setDirCategory: (dirPath: string, category: LibraryCategory) => Promise<Result<number>>
  reveal: (filePath: string) => Promise<Result<void>>
  open: (filePath: string) => Promise<Result<void>>
  exportIndex: () => Promise<Result<LibraryExportResult>>
  /** 当前来源目录列表 */
  roots: () => Promise<Result<string[]>>
  /** 选一个文件夹加进来源目录（不复制、不搬动） */
  pickRoot: () => Promise<Result<string | null>>
  /** 直接按路径加来源目录 */
  addRoot: (dirPath: string) => Promise<Result<string[]>>
  /** 移除一个来源目录（只从索引里去掉，磁盘文件不动） */
  removeRoot: (dirPath: string) => Promise<Result<string[]>>
}
