import { getDb } from '../db'
import { isLibraryCategory } from '../../shared/constants'
import type {
  LibraryCategory,
  LibraryDirNode,
  LibraryFile,
  LibraryPage,
  LibraryQuery
} from '../../shared/types'

export interface LibraryFileRow {
  path: string
  dir: string
  name: string
  ext: string | null
  size_bytes: number
  modified_at: string
  category: string
  category_source: string
}

function toCategory(value: string): LibraryCategory {
  return isLibraryCategory(value) ? value : 'other'
}

function mapFile(row: LibraryFileRow): LibraryFile {
  return {
    path: row.path,
    dir: row.dir,
    name: row.name,
    ext: row.ext,
    sizeBytes: row.size_bytes,
    modifiedAt: row.modified_at,
    category: toCategory(row.category),
    categorySource: row.category_source === 'manual' ? 'manual' : 'auto'
  }
}

/** 清空索引（每次扫描重建，人工分类会在扫描后重新贴回） */
export function clearIndex(): void {
  const db = getDb()
  db.exec('DELETE FROM library_files; DELETE FROM library_dirs;')
}

/** 扫描前把人工指定的分类记下来：路径 -> 分类 */
export function loadManualCategories(): Map<string, LibraryCategory> {
  const rows = getDb()
    .prepare("SELECT path, category FROM library_files WHERE category_source = 'manual'")
    .all() as { path: string; category: string }[]
  const map = new Map<string, LibraryCategory>()
  for (const row of rows) map.set(row.path, toCategory(row.category))
  return map
}

/** 批量写文件，放在一个事务里，8 万条也就两三秒 */
export function insertFiles(files: LibraryFile[]): void {
  const db = getDb()
  const insert = db.prepare(
    `INSERT INTO library_files (path, dir, name, ext, size_bytes, modified_at, category, category_source, scanned_at)
     VALUES (@path, @dir, @name, @ext, @sizeBytes, @modifiedAt, @category, @categorySource, @scannedAt)`
  )
  const write = db.transaction((rows: LibraryFile[]) => {
    for (const row of rows) insert.run({ ...row, scannedAt: new Date().toISOString() })
  })
  write(files)
}

export interface DirRow {
  path: string
  parent: string
  name: string
  directFiles: number
  totalFiles: number
  totalBytes: number
}

export function replaceDirs(dirs: DirRow[]): void {
  const db = getDb()
  const insert = db.prepare(
    `INSERT OR REPLACE INTO library_dirs (path, parent, name, direct_files, total_files, total_bytes)
     VALUES (@path, @parent, @name, @directFiles, @totalFiles, @totalBytes)`
  )
  const write = db.transaction((rows: DirRow[]) => {
    for (const row of rows) insert.run(row)
  })
  write(dirs)
}

/** LIKE 里 \\ % _ 三个字符要转义，Windows 路径全是反斜杠，一个都不能漏 */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`)
}

interface BuildWhereResult {
  where: string
  params: Record<string, string>
}

function buildWhere(query: LibraryQuery): BuildWhereResult {
  const conditions: string[] = []
  const params: Record<string, string> = {}
  if (query.category) {
    conditions.push('category = @category')
    params.category = query.category
  }
  if (query.ext) {
    conditions.push('ext = @ext')
    params.ext = query.ext.toLowerCase()
  }
  const exts = query.exts?.filter((item) => item.trim().length > 0)
  if (exts && exts.length > 0) {
    const placeholders = exts.map((_, index) => `@exts${index}`)
    conditions.push(`ext IN (${placeholders.join(', ')})`)
    exts.forEach((item, index) => {
      params[`exts${index}`] = item.toLowerCase()
    })
  }
  const dir = query.dir?.trim()
  if (dir) {
    // 选目录时默认连子目录一起看；前缀里“目录 + 反斜杠”都要按 LIKE 规则转义
    conditions.push("(dir = @dir OR dir LIKE @dirPrefix ESCAPE '\\')")
    params.dir = dir
    params.dirPrefix = `${escapeLike(dir)}\\\\%`
  }
  const keyword = query.keyword?.trim()
  if (keyword) {
    conditions.push("(name LIKE @keyword ESCAPE '\\' OR dir LIKE @keyword ESCAPE '\\')")
    params.keyword = `%${escapeLike(keyword)}%`
  }
  return { where: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '', params }
}

export function listFiles(query: LibraryQuery): LibraryPage {
  const db = getDb()
  const pageSize = Math.min(Math.max(query.pageSize ?? 50, 10), 500)
  const page = Math.max(query.page ?? 1, 1)
  const offset = (page - 1) * pageSize
  const { where, params } = buildWhere(query)
  const total = (
    db.prepare(`SELECT COUNT(*) AS count FROM library_files ${where}`).get(params) as { count: number }
  ).count
  const rows = db
    .prepare(
      `SELECT path, dir, name, ext, size_bytes, modified_at, category, category_source
       FROM library_files ${where}
       ORDER BY modified_at DESC, path ASC
       LIMIT @limit OFFSET @offset`
    )
    .all({ ...params, limit: pageSize, offset }) as LibraryFileRow[]
  return { items: rows.map(mapFile), total, page, pageSize }
}

export function listChildDirs(parent: string): LibraryDirNode[] {
  const rows = getDb()
    .prepare(
      `SELECT path, name, direct_files AS directFiles, total_files AS totalFiles, total_bytes AS totalBytes
       FROM library_dirs WHERE parent = @parent ORDER BY name`
    )
    .all({ parent }) as LibraryDirNode[]
  return rows
}

export function countByCategory(): Record<LibraryCategory, number> {
  const rows = getDb()
    .prepare('SELECT category, COUNT(*) AS count FROM library_files GROUP BY category')
    .all() as { category: string; count: number }[]
  const result: Record<LibraryCategory, number> = { closed: 0, open: 0, other: 0 }
  for (const row of rows) result[toCategory(row.category)] += row.count
  return result
}

export function totals(): { totalFiles: number; totalBytes: number } {
  const row = getDb()
    .prepare('SELECT COUNT(*) AS files, IFNULL(SUM(size_bytes), 0) AS bytes FROM library_files')
    .get() as { files: number; bytes: number }
  return { totalFiles: row.files, totalBytes: row.bytes }
}

/** 人工改单个文件的分类 */
export function setFileCategory(filePath: string, category: LibraryCategory): void {
  getDb()
    .prepare("UPDATE library_files SET category = @category, category_source = 'manual' WHERE path = @path")
    .run({ path: filePath, category })
}

/** 人工把整个目录（含子目录）一次性归类 */
export function setDirCategory(dirPath: string, category: LibraryCategory): number {
  const result = getDb()
    .prepare(
      "UPDATE library_files SET category = @category, category_source = 'manual' WHERE path LIKE @prefix ESCAPE '\\'"
    )
    .run({ category, prefix: `${escapeLike(dirPath)}\\\\%` })
  return result.changes
}

export function existsPath(filePath: string): boolean {
  return getDb().prepare('SELECT 1 FROM library_files WHERE path = ? LIMIT 1').get(filePath) !== undefined
}
