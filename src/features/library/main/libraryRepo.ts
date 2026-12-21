import { getDb } from '@main/db'
import { isLibraryCategory } from '@shared/constants'
import type {
  LibraryCategory,
  LibraryDirNode,
  LibraryFile,
  LibraryPage,
  LibraryQuery
} from '@shared/types'

/**
 * 资料库索引仓储（TASK-04）：
 * library_files / library_dirs 按 generation_id 隔离 staging 与 active；
 * 所有查询只看当前 active generation，扫描期间旧索引始终可用。
 */

interface LibraryFileRow {
  path: string
  dir: string
  name: string
  ext: string | null
  size_bytes: number
  modified_at: string
  category: string
  category_source: string
  root: string
  summary: string | null
  keywords: string | null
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
    categorySource: row.category_source === 'manual' ? 'manual' : 'auto',
    root: row.root,
    summary: row.summary ?? '',
    keywords: row.keywords ?? ''
  }
}

export interface ScanGenerationRow {
  id: number
  status: 'staging' | 'active' | 'superseded' | 'failed' | 'cancelled'
  started_at: string
  finished_at: string | null
  file_count: number
  dir_count: number
  skipped_count: number
  partial_scan: number
  duration_ms: number | null
  error: string | null
  root_status_json?: string | null
  scanned_dir_count?: number
  stat_error_count?: number
  permission_error_count?: number
  skipped_rule_count?: number
  duplicate_path_count?: number
}

export interface ScanGenerationDetails {
  roots?: { path: string; status: 'scanned' | 'skipped'; reason?: string }[]
  scannedDirCount?: number
  statErrorCount?: number
  permissionErrorCount?: number
  skippedRuleCount?: number
  duplicatePathCount?: number
}

export function activeGenerationId(): number | null {
  const row = getDb()
    .prepare("SELECT id FROM library_scan_generations WHERE status = 'active' ORDER BY id DESC LIMIT 1")
    .get() as { id: number } | undefined
  return row ? Number(row.id) : null
}

export function getActiveGeneration(): ScanGenerationRow | null {
  const row = getDb()
    .prepare("SELECT * FROM library_scan_generations WHERE status = 'active' ORDER BY id DESC LIMIT 1")
    .get() as ScanGenerationRow | undefined
  return row ?? null
}

export function createScanGeneration(startedAt: string): number {
  const result = getDb()
    .prepare("INSERT INTO library_scan_generations (status, started_at) VALUES ('staging', ?)")
    .run(startedAt)
  return Number(result.lastInsertRowid)
}

/** 把崩溃/断电遗留的 staging generation 标为失败并清理其临时行 */
export function failStaleStagingGenerations(): number {
  const db = getDb()
  const rows = db
    .prepare("SELECT id FROM library_scan_generations WHERE status = 'staging' ORDER BY id")
    .all() as { id: number }[]
  for (const row of rows) {
    db.prepare(
      "UPDATE library_scan_generations SET status = 'failed', finished_at = ?, error = COALESCE(error, '上次扫描未正常结束') WHERE id = ?"
    ).run(new Date().toISOString(), row.id)
  }
  return rows.length
}

export function failGeneration(
  generationId: number,
  status: 'failed' | 'cancelled',
  error: string,
  durationMs: number,
  skippedCount = 0,
  partialScan = false
): void {
  const db = getDb()
  db.transaction(() => {
    db.prepare(
      `UPDATE library_scan_generations
         SET status = ?, finished_at = ?, error = ?, duration_ms = ?, skipped_count = ?, partial_scan = ?
       WHERE id = ?`
    ).run(status, new Date().toISOString(), error.slice(0, 500), durationMs, skippedCount, partialScan ? 1 : 0, generationId)
  })()
  // staging 数据只在失败后删除；active generation 始终不受影响
  void cleanupGenerationRows(generationId)
}

export function countGenerationRows(generationId: number): { files: number; dirs: number } {
  const db = getDb()
  const files = db.prepare('SELECT COUNT(*) AS n FROM library_files WHERE generation_id = ?').get(generationId) as {
    n: number
  }
  const dirs = db.prepare('SELECT COUNT(*) AS n FROM library_dirs WHERE generation_id = ?').get(generationId) as {
    n: number
  }
  return { files: Number(files.n), dirs: Number(dirs.n) }
}

/**
 * 原子切换：校验 staging 行数一致后，单个短事务里把旧 active 标为 superseded、新 generation 设为 active。
 * 不在切换事务里删除旧 generation 的数万行；旧数据由 cleanupGenerationRows 在事务外分批清理。
 */
export function activateGeneration(
  generationId: number,
  expectedFiles: number,
  expectedDirs: number,
  durationMs: number,
  partialScan: boolean,
  skippedCount: number,
  scannedAt: string,
  details?: ScanGenerationDetails
): { oldGenerationId: number | null } {
  const db = getDb()
  const run = db.transaction(() => {
    const counts = countGenerationRows(generationId)
    if (counts.files !== expectedFiles || counts.dirs !== expectedDirs) {
      throw new Error(
        `索引 staging 校验失败：文件期望 ${expectedFiles} 实际 ${counts.files}，目录期望 ${expectedDirs} 实际 ${counts.dirs}`
      )
    }
    const distinct = db
      .prepare('SELECT COUNT(DISTINCT path) AS n FROM library_files WHERE generation_id = ?')
      .get(generationId) as { n: number }
    if (Number(distinct.n) !== counts.files) {
      throw new Error(`索引 staging 路径唯一性校验失败：${counts.files} 行中只有 ${distinct.n} 个不同路径`)
    }
    const previous = db
      .prepare("SELECT id FROM library_scan_generations WHERE status = 'active' ORDER BY id DESC LIMIT 1")
      .get() as { id: number } | undefined
    const oldGenerationId = previous ? Number(previous.id) : null
    if (oldGenerationId !== null && oldGenerationId !== generationId) {
      db.prepare("UPDATE library_scan_generations SET status = 'superseded' WHERE id = ?").run(oldGenerationId)
    }
    db.prepare(
      `UPDATE library_scan_generations
         SET status = 'active', finished_at = ?, file_count = ?, dir_count = ?, skipped_count = ?,
             partial_scan = ?, duration_ms = ?, error = NULL,
             root_status_json = ?, scanned_dir_count = ?, stat_error_count = ?,
             permission_error_count = ?, skipped_rule_count = ?, duplicate_path_count = ?
       WHERE id = ?`
    ).run(
      new Date().toISOString(),
      expectedFiles,
      expectedDirs,
      skippedCount,
      partialScan ? 1 : 0,
      durationMs,
      details?.roots ? JSON.stringify(details.roots) : null,
      details?.scannedDirCount ?? 0,
      details?.statErrorCount ?? 0,
      details?.permissionErrorCount ?? 0,
      details?.skippedRuleCount ?? 0,
      details?.duplicatePathCount ?? 0,
      generationId
    )
    db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run('libraryLastScanAt', scannedAt)
    return { oldGenerationId }
  })
  return run()
}

/** 可中断、可重试的分批清理某个 generation 的索引行（不在切换事务中调用） */
export async function cleanupGenerationRows(generationId: number, batchSize = 5000): Promise<number> {
  const db = getDb()
  let deleted = 0
  const stmt = db.prepare(
    'DELETE FROM library_files WHERE rowid IN (SELECT rowid FROM library_files WHERE generation_id = ? LIMIT ?)'
  )
  for (;;) {
    const result = stmt.run(generationId, batchSize) as { changes?: number } | undefined
    const changes = Number(result?.changes ?? 0)
    deleted += changes
    if (changes < batchSize) break
    await new Promise((resolve) => setImmediate(resolve))
  }
  db.prepare('DELETE FROM library_dirs WHERE generation_id = ?').run(generationId)
  return deleted
}

/** 启动或切换后清理所有非 active generation 残留的行 */
export async function cleanupInactiveGenerationRows(): Promise<number> {
  const db = getDb()
  const active = activeGenerationId()
  const rows = db
    .prepare('SELECT DISTINCT generation_id AS id FROM library_files WHERE generation_id != 0 UNION SELECT DISTINCT generation_id AS id FROM library_dirs WHERE generation_id != 0')
    .all() as { id: number }[]
  let total = 0
  for (const row of rows) {
    if (active !== null && Number(row.id) === active) continue
    total += await cleanupGenerationRows(Number(row.id))
  }
  return total
}

/** 兼容保留：清空 active 索引（仅用于全部来源目录被移除时） */
export function clearIndex(): void {
  const db = getDb()
  const gen = activeGenerationId()
  if (gen === null) {
    db.exec('DELETE FROM library_dirs WHERE generation_id != 0; DELETE FROM library_files WHERE generation_id != 0;')
    return
  }
  db.transaction(() => {
    db.prepare('DELETE FROM library_files WHERE generation_id = ?').run(gen)
    db.prepare('DELETE FROM library_dirs WHERE generation_id = ?').run(gen)
  })()
}

/** 扫描前把人工指定的分类记下来：路径 -> 分类（来自 active generation） */
export function loadManualCategories(): Map<string, LibraryCategory> {
  const gen = activeGenerationId()
  const map = new Map<string, LibraryCategory>()
  if (gen === null) return map
  const rows = getDb()
    .prepare("SELECT path, category FROM library_files WHERE generation_id = ? AND category_source = 'manual'")
    .all(gen) as { path: string; category: string }[]
  for (const row of rows) map.set(row.path, toCategory(row.category))
  return map
}

export interface ExtractedRow {
  modifiedAt: string
  summary: string
  keywords: string
}

/** 上一次 active 扫描抽好的内容：文件没改过就直接复用 */
export function loadExtracted(): Map<string, ExtractedRow> {
  const gen = activeGenerationId()
  const map = new Map<string, ExtractedRow>()
  if (gen === null) return map
  const rows = getDb()
    .prepare(
      "SELECT path, modified_at, IFNULL(summary, '') AS summary, IFNULL(keywords, '') AS keywords FROM library_files WHERE generation_id = ? AND IFNULL(summary, '') <> ''"
    )
    .all(gen) as { path: string; modified_at: string; summary: string; keywords: string }[]
  for (const row of rows) {
    map.set(row.path, { modifiedAt: row.modified_at, summary: row.summary, keywords: row.keywords })
  }
  return map
}

/** 批量写 staging 文件；显式带 generation_id，不影响 active generation 的任何行 */
export function insertFilesForGeneration(generationId: number, files: LibraryFile[]): void {
  if (files.length === 0) return
  const db = getDb()
  const insert = db.prepare(
    `INSERT INTO library_files
      (generation_id, path, dir, name, ext, size_bytes, modified_at, category, category_source, root, summary, keywords, scanned_at)
     VALUES
      (@generationId, @path, @dir, @name, @ext, @sizeBytes, @modifiedAt, @category, @categorySource, @root, @summary, @keywords, @scannedAt)`
  )
  const scannedAt = new Date().toISOString()
  const write = db.transaction((rows: LibraryFile[]) => {
    for (const row of rows) {
      insert.run({
        generationId,
        path: row.path,
        dir: row.dir,
        name: row.name,
        ext: row.ext,
        sizeBytes: row.sizeBytes,
        modifiedAt: row.modifiedAt,
        category: row.category,
        categorySource: row.categorySource,
        root: row.root,
        summary: row.summary,
        keywords: row.keywords,
        scannedAt
      })
    }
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

export function replaceDirsForGeneration(generationId: number, dirs: DirRow[]): void {
  const db = getDb()
  const insert = db.prepare(
    `INSERT OR REPLACE INTO library_dirs (path, generation_id, parent, name, direct_files, total_files, total_bytes)
     VALUES (@path, @generationId, @parent, @name, @directFiles, @totalFiles, @totalBytes)`
  )
  const write = db.transaction((rows: DirRow[]) => {
    for (const row of rows) insert.run({ ...row, generationId })
  })
  write(dirs)
}

/**
 * 部分扫描（allowPartial）时，把不可访问来源目录在 active generation 里的旧索引原样带入 staging。
 * 这样新索引在“可访问目录刷新 + 不可访问目录保留旧数据”之间仍是一次原子切换，不会把旧目录记录清空。
 */
export function copyActiveRootRows(
  generationId: number,
  root: string
): { files: number; dirs: number; bytes: number } {
  const db = getDb()
  const active = activeGenerationId()
  if (active === null || active === generationId) return { files: 0, dirs: 0, bytes: 0 }
  const prefix = `${escapeLike(root)}\\\\%`
  const scannedAt = new Date().toISOString()
  const run = db.transaction(() => {
    const fileResult = db
      .prepare(
        `INSERT INTO library_files
          (generation_id, path, dir, name, ext, size_bytes, modified_at, category, category_source, root, summary, keywords, scanned_at)
         SELECT @generationId, path, dir, name, ext, size_bytes, modified_at, category, category_source, root, summary, keywords, @scannedAt
         FROM library_files WHERE generation_id = @active AND root = @root`
      )
      .run({ generationId, active, root, scannedAt }) as { changes?: number }
    const dirResult = db
      .prepare(
        `INSERT OR IGNORE INTO library_dirs (path, generation_id, parent, name, direct_files, total_files, total_bytes)
         SELECT path, @generationId, parent, name, direct_files, total_files, total_bytes
         FROM library_dirs WHERE generation_id = @active AND (path = @root OR path LIKE @prefix ESCAPE '\\')`
      )
      .run({ generationId, active, root, prefix }) as { changes?: number }
    const sum = db
      .prepare('SELECT IFNULL(SUM(size_bytes), 0) AS bytes FROM library_files WHERE generation_id = @active AND root = @root')
      .get({ active, root }) as { bytes: number }
    return {
      files: Number(fileResult.changes ?? 0),
      dirs: Number(dirResult.changes ?? 0),
      bytes: Number(sum.bytes ?? 0)
    }
  })
  return run()
}

/** LIKE 里 \\ % _ 三个字符要转义，Windows 路径全是反斜杠，一个都不能漏 */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`)
}

interface BuildWhereResult {
  where: string
  params: Record<string, string | number>
}

function buildWhere(query: LibraryQuery, generationId: number): BuildWhereResult {
  const conditions: string[] = ['generation_id = @generationId']
  const params: Record<string, string | number> = { generationId }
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
  const dir = query.dir?.trim().slice(0, 600)
  if (dir) {
    conditions.push("(dir = @dir OR dir LIKE @dirPrefix ESCAPE '\\')")
    params.dir = dir
    params.dirPrefix = `${escapeLike(dir)}\\\\%`
  }
  const keyword = query.keyword?.trim().slice(0, 200)
  if (keyword) {
    const terms = keyword
      .split(/\s+/)
      .filter((term) => term.length > 0)
      .slice(0, 6)
    terms.forEach((term, index) => {
      const key = `keyword${index}`
      conditions.push(
        `(name LIKE @${key} ESCAPE '\\' OR dir LIKE @${key} ESCAPE '\\' OR IFNULL(summary, '') LIKE @${key} ESCAPE '\\' OR IFNULL(keywords, '') LIKE @${key} ESCAPE '\\')`
      )
      params[key] = `%${escapeLike(term)}%`
    })
  }
  return { where: `WHERE ${conditions.join(' AND ')}`, params }
}

export function listFiles(query: LibraryQuery): LibraryPage {
  const db = getDb()
  const gen = activeGenerationId()
  const pageSize = Math.min(Math.max(Math.trunc(Number(query.pageSize) || 50), 10), 500)
  const page = Math.min(Math.max(Math.trunc(Number(query.page) || 1), 1), 1_000_000)
  if (gen === null) return { items: [], total: 0, page, pageSize }
  const offset = (page - 1) * pageSize
  const { where, params } = buildWhere(query, gen)
  const total = (
    db.prepare(`SELECT COUNT(*) AS count FROM library_files ${where}`).get(params) as { count: number }
  ).count
  const rows = db
    .prepare(
      `SELECT path, dir, name, ext, size_bytes, modified_at, category, category_source, root, summary, keywords
       FROM library_files ${where}
       ORDER BY modified_at DESC, path ASC
       LIMIT @limit OFFSET @offset`
    )
    .all({ ...params, limit: pageSize, offset }) as LibraryFileRow[]
  return { items: rows.map(mapFile), total: Number(total), page, pageSize }
}

export function listChildDirs(parent: string): LibraryDirNode[] {
  const gen = activeGenerationId()
  if (gen === null) return []
  const rows = getDb()
    .prepare(
      `SELECT path, name, direct_files AS directFiles, total_files AS totalFiles, total_bytes AS totalBytes
       FROM library_dirs WHERE generation_id = @gen AND parent = @parent ORDER BY name`
    )
    .all({ gen, parent }) as LibraryDirNode[]
  return rows
}

/** 来源目录变化后，把不属于任何来源的 active 索引记录摘掉；磁盘上的文件不动 */
export function pruneOutsideRoots(roots: string[]): void {
  const db = getDb()
  const gen = activeGenerationId()
  if (gen === null) return
  if (roots.length === 0) {
    db.transaction(() => {
      db.prepare('DELETE FROM library_files WHERE generation_id = ?').run(gen)
      db.prepare('DELETE FROM library_dirs WHERE generation_id = ?').run(gen)
    })()
    return
  }
  const clauses: string[] = []
  const params: Record<string, string | number> = { gen }
  roots.forEach((root, index) => {
    clauses.push(`(path = @root${index} OR path LIKE @prefix${index} ESCAPE '\\')`)
    params[`root${index}`] = root
    params[`prefix${index}`] = `${escapeLike(root)}\\\\%`
  })
  const condition = clauses.join(' OR ')
  const remove = db.transaction(() => {
    db.prepare(`DELETE FROM library_files WHERE generation_id = @gen AND NOT (${condition})`).run(params)
    db.prepare(`DELETE FROM library_dirs WHERE generation_id = @gen AND NOT (${condition})`).run(params)
  })
  remove()
}

export function countByCategory(): Record<LibraryCategory, number> {
  const gen = activeGenerationId()
  const result: Record<LibraryCategory, number> = { closed: 0, open: 0, other: 0 }
  if (gen === null) return result
  const rows = getDb()
    .prepare('SELECT category, COUNT(*) AS count FROM library_files WHERE generation_id = ? GROUP BY category')
    .all(gen) as { category: string; count: number }[]
  for (const row of rows) result[toCategory(row.category)] += Number(row.count)
  return result
}

export function totals(): { totalFiles: number; totalBytes: number } {
  const gen = activeGenerationId()
  if (gen === null) return { totalFiles: 0, totalBytes: 0 }
  const row = getDb()
    .prepare('SELECT COUNT(*) AS files, IFNULL(SUM(size_bytes), 0) AS bytes FROM library_files WHERE generation_id = ?')
    .get(gen) as { files: number; bytes: number }
  return { totalFiles: Number(row.files), totalBytes: Number(row.bytes) }
}

/** 每个来源目录各有多少文件 */
export function countByRoot(): Record<string, number> {
  const gen = activeGenerationId()
  if (gen === null) return {}
  const rows = getDb()
    .prepare('SELECT root, COUNT(*) AS count FROM library_files WHERE generation_id = ? GROUP BY root')
    .all(gen) as { root: string; count: number }[]
  const result: Record<string, number> = {}
  for (const row of rows) result[row.root] = Number(row.count)
  return result
}

/** 有多少个文件抽出了内容摘要：界面上用来说明“内容检索”覆盖到哪 */
export function countExtracted(): number {
  const gen = activeGenerationId()
  if (gen === null) return 0
  const row = getDb()
    .prepare("SELECT COUNT(*) AS count FROM library_files WHERE generation_id = ? AND IFNULL(summary, '') <> ''")
    .get(gen) as { count: number }
  return Number(row.count)
}

function activeGenOrThrow(): number {
  const gen = activeGenerationId()
  if (gen === null) throw new Error('资料库索引尚未建立')
  return gen
}

/** 人工改单个文件的分类 */
export function setFileCategory(filePath: string, category: LibraryCategory): void {
  const gen = activeGenOrThrow()
  getDb()
    .prepare(
      "UPDATE library_files SET category = @category, category_source = 'manual' WHERE generation_id = @gen AND path = @path"
    )
    .run({ gen, path: filePath, category })
}

/** 人工把整个目录（含子目录）一次性归类 */
export function setDirCategory(dirPath: string, category: LibraryCategory): number {
  const gen = activeGenOrThrow()
  const result = getDb()
    .prepare(
      "UPDATE library_files SET category = @category, category_source = 'manual' WHERE generation_id = @gen AND path LIKE @prefix ESCAPE '\\'"
    )
    .run({ gen, category, prefix: `${escapeLike(dirPath)}\\\\%` })
  return result.changes
}

export function existsPath(filePath: string): boolean {
  const gen = activeGenerationId()
  if (gen === null) return false
  return (
    getDb()
      .prepare('SELECT 1 FROM library_files WHERE generation_id = ? AND path = ? LIMIT 1')
      .get(gen, filePath) !== undefined
  )
}