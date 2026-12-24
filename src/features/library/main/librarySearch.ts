import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { readDerivedText } from './libraryStorage'
import type {
  LibraryFile,
  LibraryFileContentStatus,
  LibrarySearchFacet,
  LibrarySearchIndexRebuildResult,
  LibrarySearchInput,
  LibrarySearchItem,
  LibrarySearchMatchSource,
  LibrarySearchResult,
  LibrarySearchScope,
  LibrarySearchSort,
  LibrarySearchStats
} from '../types'

/**
 * 资料库全文检索（第 9.2 阶段）：
 * - 索引表 library_search_fts 是 FTS5 trigram 虚拟表，只作为“可重建的派生索引”；
 *   原始数据始终是 library_files / library_folders / library_file_contents + derived 解析文本；
 * - 索引按当前有效版本维护：文件名、所在文件夹路径、扩展名/MIME 元数据、当前版本解析正文；
 *   版本升级时清空旧正文，解析完成后写入新正文；软删除移除索引，恢复后重新同步；
 * - 关键词 >= 3 个字符走 FTS5 MATCH 子串检索（中文、英文通用），更短关键词回退 LIKE；
 * - 索引记录缺失/版本不一致/损坏时：查询回退到文件名/文件夹匹配（返回 indexDegraded），
 *   启动维护与手动“重建索引”会从原始数据完整重建索引，不影响受管文件与业务记录。
 */

const FTS_CREATE_SQL = `CREATE VIRTUAL TABLE IF NOT EXISTS library_search_fts USING fts5(
  file_id UNINDEXED,
  version_checksum UNINDEXED,
  name,
  folder_names,
  extension,
  meta,
  body,
  tokenize = 'trigram'
)`

interface SearchFileRow {
  id: string
  folder_id: string
  name: string
  extension: string | null
  mime_type: string | null
  file_size: number
  checksum: string
  storage_key: string
  created_at: string
  updated_at: string
  deleted_at: string | null
  parse_status: string | null
  parse_error: string | null
  version_number: number | null
  content_checksum: string | null
  derived_key: string | null
}

function normalizeStatus(raw: string | null | undefined): LibraryFileContentStatus {
  if (raw === 'pending' || raw === 'processing' || raw === 'completed' || raw === 'failed' || raw === 'unsupported') {
    return raw
  }
  if (raw === 'ready') return 'completed'
  return 'pending'
}

function mapFile(row: SearchFileRow): LibraryFile {
  return {
    id: row.id,
    folderId: row.folder_id,
    name: row.name,
    extension: row.extension,
    mimeType: row.mime_type,
    fileSize: Number(row.file_size),
    checksum: row.checksum,
    storageKey: row.storage_key,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    parseStatus: normalizeStatus(row.parse_status),
    parseError: row.parse_error ?? null
  }
}

function loadFolderPathMap(db = getDb()): Map<string, { name: string; path: string }> {
  const rows = db.prepare('SELECT id, parent_id, name FROM library_folders').all() as unknown as Array<{
    id: string
    parent_id: string | null
    name: string
  }>
  const byId = new Map(rows.map((row) => [row.id, row]))
  const result = new Map<string, { name: string; path: string }>()
  const resolve = (folderId: string): { name: string; path: string } => {
    const cached = result.get(folderId)
    if (cached) return cached
    const segments: string[] = []
    const seen = new Set<string>()
    let current = byId.get(folderId)
    let name = ''
    if (current) name = current.name
    while (current && !seen.has(current.id)) {
      seen.add(current.id)
      segments.unshift(current.name)
      current = current.parent_id ? byId.get(current.parent_id) : undefined
    }
    const info = { name, path: segments.join(' / ') }
    result.set(folderId, info)
    return info
  }
  for (const row of rows) resolve(row.id)
  return result
}

function searchMeta(extension: string | null, mimeType: string | null): string {
  return [extension ?? '', mimeType ?? ''].filter((part) => part.trim().length > 0).join(' ')
}

/** 第 11 阶段：library_search_fts.file_id 是 UNINDEXED 列，不能用来定位行；统一通过映射表拿 rowid */
function getFtsRowid(db: ReturnType<typeof getDb>, fileId: string): number | null {
  const row = db.prepare('SELECT fts_rowid FROM library_search_ids WHERE file_id = ?').get(fileId) as
    | { fts_rowid: number }
    | undefined
  return row ? Number(row.fts_rowid) : null
}

function nextFtsRowid(db: ReturnType<typeof getDb>): number {
  const row = db.prepare('SELECT COALESCE(MAX(rowid), 0) + 1 AS next FROM library_search_fts').get() as { next: number }
  return Number(row.next)
}

function readExistingBody(fileId: string): string {
  try {
    const db = getDb()
    const rowid = getFtsRowid(db, fileId)
    if (rowid === null) return ''
    const row = db.prepare('SELECT body FROM library_search_fts WHERE rowid = ?').get(rowid) as
      | { body: string | null }
      | undefined
    return row?.body ?? ''
  } catch {
    return ''
  }
}

/** 同步单个文件到全文索引：名称/文件夹/元数据总是更新；body 未传时保留现有正文（改名/移动不丢正文）；索引异常不向业务抛错 */
export function syncLibrarySearchFile(fileId: string, options: { body?: string } = {}): void {
  try {
    syncLibrarySearchFileCore(fileId, options)
  } catch {
    /* 全文索引是派生数据：缺失/损坏时不影响导入、改名、移动、删除等业务，启动自检或手动重建会修复 */
  }
}

function syncLibrarySearchFileCore(fileId: string, options: { body?: string }): void {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT f.*, COALESCE(c.status, 'pending') AS parse_status, c.error_message AS parse_error,
              c.version_number AS version_number, c.checksum AS content_checksum, c.derived_key AS derived_key
       FROM library_files f
       LEFT JOIN library_file_contents c ON c.file_id = f.id
       WHERE f.id = ? AND f.deleted_at IS NULL`
    )
    .get(fileId) as SearchFileRow | undefined
  if (!row) {
    removeLibrarySearchFile(fileId)
    return
  }
  const folder = loadFolderPathMap(db).get(row.folder_id)
  const body = typeof options.body === 'string' ? options.body : readExistingBody(fileId)
  const values = {
    versionChecksum: row.content_checksum ?? row.checksum,
    name: row.name,
    folderNames: folder?.path ?? '',
    extension: row.extension ?? '',
    meta: searchMeta(row.extension, row.mime_type),
    body
  }
  const existing = getFtsRowid(db, fileId)
  if (existing !== null) {
    const updated = db
      .prepare(
        `UPDATE library_search_fts
         SET version_checksum = ?, name = ?, folder_names = ?, extension = ?, meta = ?, body = ?
         WHERE rowid = ?`
      )
      .run(values.versionChecksum, values.name, values.folderNames, values.extension, values.meta, values.body, existing)
    if (Number(updated?.changes ?? 0) > 0) return
    // 映射指向的索引行已不存在（例如索引被手动清理）：删掉旧映射后按新行插入
    db.prepare('DELETE FROM library_search_ids WHERE file_id = ?').run(fileId)
  }
  const rowid = nextFtsRowid(db)
  db.prepare(
    `INSERT INTO library_search_fts (rowid, file_id, version_checksum, name, folder_names, extension, meta, body)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(rowid, fileId, values.versionChecksum, values.name, values.folderNames, values.extension, values.meta, values.body)
  db.prepare('INSERT OR REPLACE INTO library_search_ids (file_id, fts_rowid) VALUES (?, ?)').run(fileId, rowid)
}

export function removeLibrarySearchFile(fileId: string): void {
  try {
    const db = getDb()
    const rowid = getFtsRowid(db, fileId)
    if (rowid !== null) db.prepare('DELETE FROM library_search_fts WHERE rowid = ?').run(rowid)
    db.prepare('DELETE FROM library_search_ids WHERE file_id = ?').run(fileId)
  } catch {
    /* 索引表异常不影响业务删除；后续重建索引会修正 */
  }
}

/** 文件夹改名/移动/删除或批量结构变化后：修正全部有效文件的索引名称、文件夹路径，并移除失效文件索引 */
export function refreshLibrarySearchNames(): void {
  const db = getDb()
  const activeRows = db.prepare('SELECT id FROM library_files WHERE deleted_at IS NULL').all() as unknown as Array<{
    id: string
  }>
  const activeIds = new Set(activeRows.map((row) => row.id))
  let existingIds: string[] = []
  try {
    existingIds = (db.prepare('SELECT file_id FROM library_search_ids').all() as unknown as Array<{ file_id: string }>).map(
      (row) => row.file_id
    )
  } catch {
    existingIds = []
  }
  const run = db.transaction(() => {
    for (const id of existingIds) {
      if (!activeIds.has(id)) {
        try {
          removeLibrarySearchFile(id)
        } catch {
          /* ignore */
        }
      }
    }
    for (const id of activeIds) syncLibrarySearchFile(id)
  })
  try {
    run()
  } catch {
    /* 索引表异常不影响文件夹操作；后续重建索引会修正 */
  }
}

/** 从数据库原始记录 + derived 解析文本完整重建索引（索引损坏或缺失时的恢复入口，可重复执行） */
export async function rebuildLibrarySearchIndex(rootDir: string): Promise<LibrarySearchIndexRebuildResult> {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT f.*, COALESCE(c.status, 'pending') AS parse_status, c.error_message AS parse_error,
              c.version_number AS version_number, c.checksum AS content_checksum, c.derived_key AS derived_key
       FROM library_files f
       LEFT JOIN library_file_contents c ON c.file_id = f.id
       WHERE f.deleted_at IS NULL`
    )
    .all() as unknown as SearchFileRow[]
  const folderMap = loadFolderPathMap(db)
  const entries: Array<{
    fileId: string
    versionChecksum: string
    name: string
    folderNames: string
    extension: string
    meta: string
    body: string
  }> = []
  let failed = 0
  for (const row of rows) {
    let body = ''
    if (normalizeStatus(row.parse_status) === 'completed' && row.derived_key) {
      const text = await readDerivedText(row.derived_key, rootDir)
      if (text === null) failed += 1
      else body = text
    }
    entries.push({
      fileId: row.id,
      versionChecksum: row.content_checksum ?? row.checksum,
      name: row.name,
      folderNames: folderMap.get(row.folder_id)?.path ?? '',
      extension: row.extension ?? '',
      meta: searchMeta(row.extension, row.mime_type),
      body
    })
  }
  const run = db.transaction(() => {
    try {
      db.exec('DELETE FROM library_search_fts')
    } catch {
      try {
        db.exec('DROP TABLE IF EXISTS library_search_fts')
      } catch {
        /* ignore */
      }
      db.exec(FTS_CREATE_SQL)
    }
    db.exec('DELETE FROM library_search_ids')
    const insert = db.prepare(
      `INSERT INTO library_search_fts (rowid, file_id, version_checksum, name, folder_names, extension, meta, body)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const insertMap = db.prepare('INSERT INTO library_search_ids (file_id, fts_rowid) VALUES (?, ?)')
    let rowid = 0
    for (const entry of entries) {
      rowid += 1
      insert.run(rowid, entry.fileId, entry.versionChecksum, entry.name, entry.folderNames, entry.extension, entry.meta, entry.body)
      insertMap.run(entry.fileId, rowid)
    }
  })
  run()
  return { indexed: entries.length, failed }
}

export interface LibrarySearchIndexState {
  rebuilt: boolean
  indexed: number
  failed: number
  reason: string | null
}

/** 启动时检查索引完整性/数量/版本一致性；不一致或损坏时从原始数据自动重建（不影响正常启动） */
export async function ensureLibrarySearchIndex(rootDir: string): Promise<LibrarySearchIndexState> {
  const db = getDb()
  let reason: string | null = null
  try {
    db.exec("INSERT INTO library_search_fts(library_search_fts) VALUES('integrity-check')")
    const active = db.prepare('SELECT COUNT(*) AS n FROM library_files WHERE deleted_at IS NULL').get() as { n: number }
    const indexed = db.prepare('SELECT COUNT(*) AS n FROM library_search_fts').get() as { n: number }
    const mapped = db.prepare('SELECT COUNT(*) AS n FROM library_search_ids').get() as { n: number }
    const mismatch = db
      .prepare(
        `SELECT COUNT(*) AS n FROM library_file_contents c
         JOIN library_files f ON f.id = c.file_id
         JOIN library_search_ids m ON m.file_id = f.id
         JOIN library_search_fts s ON s.rowid = m.fts_rowid
         WHERE f.deleted_at IS NULL AND COALESCE(s.version_checksum, '') <> COALESCE(c.checksum, '')`
      )
      .get() as { n: number }
    const missingBody = db
      .prepare(
        `SELECT COUNT(*) AS n FROM library_file_contents c
         JOIN library_files f ON f.id = c.file_id
         JOIN library_search_ids m ON m.file_id = f.id
         JOIN library_search_fts s ON s.rowid = m.fts_rowid
         WHERE f.deleted_at IS NULL AND c.status = 'completed' AND COALESCE(c.char_count, 0) > 0 AND LENGTH(COALESCE(s.body, '')) = 0`
      )
      .get() as { n: number }
    if (Number(active.n) !== Number(indexed.n) || Number(active.n) !== Number(mapped.n)) {
      reason = `索引记录数量与资料库不一致（资料 ${active.n}，索引 ${indexed.n}，映射 ${mapped.n}）`
    } else if (Number(mismatch.n) > 0) reason = `索引版本与当前版本不一致（${mismatch.n} 个文件）`
    else if (Number(missingBody.n) > 0) reason = `已解析正文缺失索引（${missingBody.n} 个文件）`
    if (!reason) return { rebuilt: false, indexed: Number(indexed.n), failed: 0, reason: null }
  } catch (error) {
    reason = `全文索引完整性检查失败：${error instanceof Error ? error.message : String(error)}`
  }
  const rebuilt = await rebuildLibrarySearchIndex(rootDir)
  return { rebuilt: true, indexed: rebuilt.indexed, failed: rebuilt.failed, reason }
}

function folderSubtreeIds(db: ReturnType<typeof getDb>, folderId: string): string[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE subtree(id) AS (
         SELECT id FROM library_folders WHERE id = ? AND deleted_at IS NULL
         UNION ALL
         SELECT f.id FROM library_folders f JOIN subtree s ON f.parent_id = s.id WHERE f.deleted_at IS NULL
       )
       SELECT id FROM subtree`
    )
    .all(folderId) as unknown as Array<{ id: string }>
  return rows.map((row) => row.id)
}

function likeTerm(value: string): string {
  return `%${value.replace(/[\\%_]/g, (match) => `\\${match}`)}%`
}

function buildSnippet(body: string, terms: string[]): string | null {
  const lower = body.toLowerCase()
  let index = -1
  let length = 0
  for (const term of terms) {
    const found = lower.indexOf(term.toLowerCase())
    if (found >= 0) {
      index = found
      length = term.length
      break
    }
  }
  if (index < 0) return null
  const start = Math.max(0, index - 48)
  const end = Math.min(body.length, index + length + 72)
  let text = body.slice(start, end).replace(/\s+/g, ' ').trim()
  if (start > 0) text = `…${text}`
  if (end < body.length) text = `${text}…`
  return text
}

function compareItems(left: LibrarySearchItem, right: LibrarySearchItem, sort: LibrarySearchSort, order: 'asc' | 'desc'): number {
  const dir = order === 'asc' ? 1 : -1
  let result = 0
  switch (sort) {
    case 'updated':
      result = left.file.updatedAt.localeCompare(right.file.updatedAt)
      break
    case 'created':
      result = left.file.createdAt.localeCompare(right.file.createdAt)
      break
    case 'size':
      result = left.file.fileSize - right.file.fileSize
      break
    case 'name':
    default:
      result = left.file.name.localeCompare(right.file.name, 'zh-CN')
      break
  }
  if (result !== 0) return result * dir
  return left.file.name.localeCompare(right.file.name, 'zh-CN') || left.file.id.localeCompare(right.file.id)
}

/** 统一资料库检索：范围（当前/子目录/全部）+ 文件名/文件夹/元数据/正文 + 类型筛选 + 排序 + 分页 */
export function searchLibrary(input: LibrarySearchInput = {}): LibrarySearchResult {
  const db = getDb()
  const view = input.view === 'recent' ? 'recent' : 'browse'
  const folderId = input.folderId?.trim() || null
  if (folderId) {
    const folder = db.prepare('SELECT id FROM library_folders WHERE id = ? AND deleted_at IS NULL').get(folderId)
    if (!folder) throw new AppError('文件夹不存在或已删除')
  }
  let scope: LibrarySearchScope
  if (view === 'recent' || !folderId) scope = 'all'
  else if (input.scope === 'subtree') scope = 'subtree'
  else if (input.scope === 'all') scope = 'all'
  else scope = 'folder'
  let allowedFolderIds: Set<string> | null = null
  if (scope === 'folder' && folderId) allowedFolderIds = new Set([folderId])
  else if (scope === 'subtree' && folderId) allowedFolderIds = new Set(folderSubtreeIds(db, folderId))

  const allRows = db
    .prepare(
      `SELECT f.*, COALESCE(c.status, 'pending') AS parse_status, c.error_message AS parse_error,
              c.version_number AS version_number, c.checksum AS content_checksum, c.derived_key AS derived_key
       FROM library_files f
       LEFT JOIN library_file_contents c ON c.file_id = f.id
       WHERE f.deleted_at IS NULL`
    )
    .all() as unknown as SearchFileRow[]
  const folderMap = loadFolderPathMap(db)
  const scopeRows = allowedFolderIds ? allRows.filter((row) => allowedFolderIds!.has(row.folder_id)) : allRows

  // 范围统计与类型分面：忽略关键词与类型筛选，用来说明“未解析”与“没有匹配内容”的区别
  const stats: LibrarySearchStats = { total: scopeRows.length, completed: 0, pending: 0, processing: 0, failed: 0, unsupported: 0 }
  const facetCounts = new Map<string | null, number>()
  for (const row of scopeRows) {
    stats[normalizeStatus(row.parse_status)] += 1
    const key = (row.extension ?? '').trim().toLowerCase() || null
    facetCounts.set(key, (facetCounts.get(key) ?? 0) + 1)
  }
  const facets: LibrarySearchFacet[] = [...facetCounts.entries()]
    .map(([extension, count]) => ({ extension, count }))
    .sort((left, right) => right.count - left.count || (left.extension ?? '').localeCompare(right.extension ?? ''))

  const extensionFilter = (input.extension ?? '').trim().toLowerCase()
  const keyword = (input.keyword ?? '').trim()
  const terms = keyword ? keyword.split(/\s+/).filter((term) => term.length > 0).slice(0, 6) : []
  let indexDegraded = false
  let indexMessage: string | null = null
  const markDegraded = (error: unknown): void => {
    if (indexDegraded) return
    indexDegraded = true
    indexMessage = `全文索引不可用，已回退为文件名/文件夹匹配：${error instanceof Error ? error.message : String(error)}`
  }

  const candidates = scopeRows.filter((row) => {
    if (!extensionFilter || extensionFilter === 'all') return true
    const ext = (row.extension ?? '').trim().toLowerCase()
    if (extensionFilter === '__none__') return ext.length === 0
    return ext === extensionFilter.replace(/^\./, '')
  })

  let items: LibrarySearchItem[] = []
  if (terms.length === 0) {
    items = candidates.map((row) => toSearchItem(row, folderMap, [], null))
  } else {
    const candidateIds = new Set(candidates.map((row) => row.id))
    const lowerTerms = terms.map((term) => term.toLowerCase())
    let matchedIds: Set<string> | null = null
    for (const term of terms) {
      const termLower = term.toLowerCase()
      const ids = new Set<string>()
      // 名称 / 文件夹路径 / 元数据：直接在范围内匹配（即使全文索引损坏也能工作）
      for (const row of candidates) {
        const folderPath = folderMap.get(row.folder_id)?.path ?? ''
        const meta = searchMeta(row.extension, row.mime_type)
        if (
          row.name.toLowerCase().includes(termLower) ||
          folderPath.toLowerCase().includes(termLower) ||
          meta.toLowerCase().includes(termLower)
        ) {
          ids.add(row.id)
        }
      }
      // 正文：优先 FTS5 trigram，小于 3 个字符时回退 LIKE（索引损坏则回退并标记）
      try {
        const ftsIds =
          [...term].length >= 3
            ? (db
                .prepare('SELECT file_id FROM library_search_fts WHERE library_search_fts MATCH ?')
                .all(`"${term.replace(/"/g, '""')}"`) as unknown as Array<{ file_id: string }>)
            : (db
                .prepare("SELECT file_id FROM library_search_fts WHERE body LIKE ? ESCAPE '\\'")
                .all(likeTerm(term)) as unknown as Array<{ file_id: string }>)
        for (const row of ftsIds) if (candidateIds.has(row.file_id)) ids.add(row.file_id)
      } catch (error) {
        markDegraded(error)
      }
      if (matchedIds === null) {
        matchedIds = ids
      } else {
        const previous: Set<string> = matchedIds
        const intersection = new Set<string>()
        for (const id of previous) if (ids.has(id)) intersection.add(id)
        matchedIds = intersection
      }
    }
    const finalIds = matchedIds ?? new Set<string>()
    const bodyById = new Map<string, string>()
    if (finalIds.size > 0) {
      try {
        const idList = [...finalIds]
        const placeholders = idList.map(() => '?').join(', ')
        const rows = db
          .prepare(
            `SELECT m.file_id AS file_id, s.body AS body
             FROM library_search_ids m
             JOIN library_search_fts s ON s.rowid = m.fts_rowid
             WHERE m.file_id IN (${placeholders})`
          )
          .all(...idList) as unknown as Array<{ file_id: string; body: string | null }>
        for (const row of rows) bodyById.set(row.file_id, row.body ?? '')
      } catch (error) {
        markDegraded(error)
      }
    }
    for (const row of candidates) {
      if (!finalIds.has(row.id)) continue
      const folderPath = folderMap.get(row.folder_id)?.path ?? ''
      const folderName = folderMap.get(row.folder_id)?.name ?? ''
      const meta = searchMeta(row.extension, row.mime_type)
      const nameLower = row.name.toLowerCase()
      const folderLower = folderPath.toLowerCase()
      const metaLower = meta.toLowerCase()
      const body = bodyById.get(row.id) ?? ''
      const bodyLower = body.toLowerCase()
      const sources = new Set<LibrarySearchMatchSource>()
      for (const termLower of lowerTerms) {
        if (nameLower.includes(termLower)) sources.add('name')
        if (folderLower.includes(termLower)) sources.add('folder')
        if (metaLower.includes(termLower)) sources.add('metadata')
        if (bodyLower.includes(termLower)) sources.add('content')
      }
      if (sources.size === 0) continue
      const orderedSources: LibrarySearchMatchSource[] = ['name', 'folder', 'metadata', 'content'].filter((source) =>
        sources.has(source as LibrarySearchMatchSource)
      ) as LibrarySearchMatchSource[]
      const snippet = sources.has('content') ? buildSnippet(body, terms) : null
      items.push({ ...toSearchItem(row, folderMap, orderedSources, snippet), folderName: folderName || folderPath })
    }
  }

  const defaultSort: LibrarySearchSort = view === 'recent' ? 'created' : 'name'
  const sort: LibrarySearchSort = input.sort ?? defaultSort
  const order = input.order ?? (sort === 'name' ? 'asc' : 'desc')
  items.sort((left, right) => compareItems(left, right, sort, order))

  const pageSize = Math.min(200, Math.max(1, Math.floor(Number(input.pageSize) || 50)))
  const total = items.length
  const maxPage = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(maxPage, Math.max(1, Math.floor(Number(input.page) || 1)))
  const start = (page - 1) * pageSize
  return {
    items: items.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    keyword,
    scope,
    view,
    stats,
    facets,
    indexDegraded,
    indexMessage
  }
}

function toSearchItem(
  row: SearchFileRow,
  folderMap: Map<string, { name: string; path: string }>,
  matchSources: LibrarySearchMatchSource[],
  snippet: string | null
): LibrarySearchItem {
  const folder = folderMap.get(row.folder_id)
  return {
    file: mapFile(row),
    folderId: row.folder_id,
    folderName: folder?.name ?? '',
    folderPath: folder?.path ?? '',
    matchSources,
    snippet,
    versionNumber: Number(row.version_number ?? 1)
  }
}