import type { Result } from '@shared/result'

/** 资料库：索引 G:\lc 里的现成文件，不复制、不搬动 */

/** 资料库分类：闭式塔 / 开式塔 / 还没归类的 */
export type LibraryCategory = 'closed' | 'open' | 'other'

/** 资料库里的一个文件，指向 G:\lc 里的真实位置，不做复制 */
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
}

export interface LibraryScanResult {
  totalFiles: number
  totalBytes: number
  byCategory: Record<LibraryCategory, number>
  elapsedMs: number
}

export interface LibraryExportResult {
  jsonPath: string
  csvPath: string
  totalFiles: number
}

export interface LibraryApi {
  scan: () => Promise<Result<LibraryScanResult>>
  stats: () => Promise<Result<LibraryStats>>
  query: (query: LibraryQuery) => Promise<Result<LibraryPage>>
  tree: (parent: string) => Promise<Result<LibraryDirNode[]>>
  setCategory: (filePath: string, category: LibraryCategory) => Promise<Result<LibraryStats>>
  setDirCategory: (dirPath: string, category: LibraryCategory) => Promise<Result<number>>
  reveal: (filePath: string) => Promise<Result<void>>
  open: (filePath: string) => Promise<Result<void>>
  exportIndex: () => Promise<Result<LibraryExportResult>>
}
