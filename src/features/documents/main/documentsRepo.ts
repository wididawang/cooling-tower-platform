import { existsSync } from 'fs'
import { stat } from 'fs/promises'
import path from 'path'
import { getDb } from '@main/db'
import { getSetting, setSetting } from '@features/settings/main/settingsRepo'
import type {
  DocCategory,
  DocIndexCheckResult,
  DocLog,
  DocStatus,
  DuplicateDocumentGroup,
  TechDocument,
  TechDocumentInput,
  TechDocumentPage,
  TechDocumentQuery,
  TechDocumentStats
} from '@features/documents/types'
import { AppError } from '@main/utils/result'

const KEY_LAST_CHECK = 'docIndexLastCheck'
const STAT_CONCURRENCY = 16
const CACHE_TTL_MS = 8000

interface DocRow {
  id: number
  doc_code: string | null
  title: string
  category: string
  product_model: string | null
  project_id: string | null
  file_path: string
  file_path_key: string | null
  file_ext: string | null
  file_size: number
  version: string | null
  status: string
  doc_date: string | null
  source: string | null
  owner: string | null
  note: string | null
  created_at: string
  updated_at: string
  updated_by: string | null
  deleted_at: string | null
  deleted_by: string | null
  file_exists: number
  file_checked_at: string | null
}

interface FileStateCacheEntry {
  exists: boolean
  checkedAt: number
}

const fileStateCache = new Map<string, FileStateCacheEntry>()

/** 规范化路径 key：绝对路径、统一斜杠，Windows 下忽略大小写，用于查重与重复审查 */
export function normalizeDocumentPathKey(filePath: string): string {
  const normalized = path.resolve(filePath).replace(/\\/g, '/')
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

/** 文件类型分组：检索时按组过滤 */
export const EXT_GROUPS: Record<string, string[]> = {
  pdf: ['pdf'],
  word: ['doc', 'docx', 'wps', 'rtf'],
  excel: ['xls', 'xlsx', 'csv'],
  ppt: ['ppt', 'pptx'],
  cad: ['dwg', 'dxf', 'ipt', 'iam', 'idw', 'sldprt', 'sldasm', 'stp', 'step', 'igs', 'iges', 'x_t'],
  image: ['png', 'jpg', 'jpeg', 'bmp', 'gif', 'tif', 'tiff', 'webp'],
  txt: ['txt', 'md', 'log', 'ini'],
  other: []
}

function validFileExists(row: { file_exists?: number }): boolean {
  return row.file_exists === undefined ? true : Number(row.file_exists) !== 0
}

/** mapDoc 不再访问磁盘：只使用行里持久化的巡检结果或调用方刚探测到的结果 */
function mapDoc(row: DocRow, fileExists?: boolean): TechDocument {
  return {
    id: row.id,
    docCode: row.doc_code,
    title: row.title,
    category: row.category,
    productModel: row.product_model,
    projectId: row.project_id,
    filePath: row.file_path,
    fileExt: row.file_ext,
    fileSize: row.file_size,
    version: row.version,
    status: row.status === 'void' ? 'void' : 'valid',
    docDate: row.doc_date,
    source: row.source,
    owner: row.owner,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
    fileExists: fileExists ?? validFileExists(row),
    deletedAt: row.deleted_at,
    deletedBy: row.deleted_by,
    fileCheckedAt: row.file_checked_at
  }
}

async function mapLimit<T, R>(items: T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0
  const runners = Array.from({ length: Math.min(Math.max(limit, 1), items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await worker(items[index] as T, index)
    }
  })
  await Promise.all(runners)
  return results
}

async function statExists(filePath: string, force = false): Promise<boolean> {
  const now = Date.now()
  const cached = fileStateCache.get(filePath)
  if (!force && cached && now - cached.checkedAt < CACHE_TTL_MS) return cached.exists
  let exists = false
  try {
    const info = await stat(filePath)
    exists = info.isFile()
  } catch {
    exists = false
  }
  fileStateCache.set(filePath, { exists, checkedAt: now })
  return exists
}

/** 有界并发探测原文件存在性，并把变化写回 file_exists / file_checked_at */
async function refreshFileState(
  rows: { id?: number; file_path: string; file_exists?: number }[],
  options: { force?: boolean } = {}
): Promise<Map<string, boolean>> {
  const uniquePaths = [...new Set(rows.map((row) => row.file_path))]
  const checks = await mapLimit(uniquePaths, STAT_CONCURRENCY, async (filePath) => {
    const exists = await statExists(filePath, options.force ?? true)
    return [filePath, exists] as const
  })
  const result = new Map<string, boolean>(checks)
  const db = getDb()
  const checkedAt = new Date().toISOString()
  const updates: { id: number; exists: number }[] = []
  for (const row of rows) {
    if (row.id === undefined) continue
    const exists = result.get(row.file_path) ?? false
    if (validFileExists(row) !== exists) updates.push({ id: row.id, exists: exists ? 1 : 0 })
  }
  if (updates.length > 0) {
    const stmt = db.prepare('UPDATE technical_documents SET file_exists = @exists, file_checked_at = @checkedAt WHERE id = @id')
    db.transaction(() => {
      for (const item of updates) stmt.run({ id: item.id, exists: item.exists, checkedAt })
    })()
  }
  return result
}

export function clearDocumentFileStateCacheForTest(): void {
  fileStateCache.clear()
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`)
}

export function listDocCategories(): DocCategory[] {
  const rows = getDb()
    .prepare(
      `SELECT c.id, c.name, c.sort_order, c.builtin,
              (SELECT COUNT(*) FROM technical_documents d
                WHERE d.category = c.name AND d.deleted_at IS NULL) AS count
       FROM doc_categories c ORDER BY c.sort_order, c.id`
    )
    .all() as { id: number; name: string; sort_order: number; builtin: number; count: number }[]
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    sortOrder: row.sort_order,
    builtin: row.builtin === 1,
    count: row.count
  }))
}

export function addDocCategory(name: string): DocCategory[] {
  const value = name.trim()
  if (!value) throw new AppError('分类名称不能为空')
  if (value.length > 20) throw new AppError('分类名称不超过 20 个字')
  const db = getDb()
  const exists = db.prepare('SELECT 1 FROM doc_categories WHERE name = ?').get(value)
  if (exists) throw new AppError(`分类已存在：${value}`)
  const max = db.prepare('SELECT IFNULL(MAX(sort_order), 0) AS n FROM doc_categories').get() as { n: number }
  db.prepare('INSERT INTO doc_categories (name, sort_order, builtin, created_at) VALUES (?, ?, 0, ?)').run(
    value,
    max.n + 1,
    new Date().toISOString()
  )
  return listDocCategories()
}

export function categoryNames(): string[] {
  return (getDb().prepare('SELECT name FROM doc_categories ORDER BY sort_order, id').all() as { name: string }[]).map(
    (row) => row.name
  )
}

interface SqlFilter {
  conditions: string[]
  params: Record<string, string | number>
}

function buildBaseFilter(query: TechDocumentQuery): SqlFilter {
  const conditions: string[] = []
  const params: Record<string, string | number> = {}
  const lifecycle = query.lifecycle ?? 'active'
  if (lifecycle === 'active') conditions.push('deleted_at IS NULL')
  else if (lifecycle === 'removed') conditions.push('deleted_at IS NOT NULL')

  const keyword = query.keyword?.trim().slice(0, 200)
  if (keyword) {
    const terms = keyword
      .split(/\s+/)
      .filter((term) => term.length > 0)
      .slice(0, 6)
    terms.forEach((term, index) => {
      const key = `kw${index}`
      conditions.push(
        `(IFNULL(doc_code, '') LIKE @${key} ESCAPE '\\' OR title LIKE @${key} ESCAPE '\\'
          OR IFNULL(product_model, '') LIKE @${key} ESCAPE '\\' OR file_path LIKE @${key} ESCAPE '\\'
          OR IFNULL(owner, '') LIKE @${key} ESCAPE '\\' OR IFNULL(note, '') LIKE @${key} ESCAPE '\\'
          OR IFNULL(source, '') LIKE @${key} ESCAPE '\\' OR category LIKE @${key} ESCAPE '\\')`
      )
      params[key] = `%${escapeLike(term)}%`
    })
  }
  const category = query.category?.trim().slice(0, 40)
  if (category) {
    conditions.push('category = @category')
    params.category = category
  }
  if (query.status && query.status !== 'all') {
    conditions.push('status = @status')
    params.status = query.status
  }
  const productModel = query.productModel?.trim().slice(0, 80)
  if (productModel) {
    conditions.push('product_model = @productModel')
    params.productModel = productModel
  }
  const group = query.extGroup?.trim().slice(0, 20)
  if (group && group !== 'all' && group !== 'other') {
    const exts = EXT_GROUPS[group] ?? []
    if (exts.length > 0) {
      exts.forEach((ext, index) => {
        params[`ext${index}`] = ext
      })
      conditions.push(`IFNULL(file_ext, '') IN (${exts.map((_, index) => `@ext${index}`).join(', ')})`)
    }
  } else if (group === 'other') {
    const known = Object.entries(EXT_GROUPS)
      .filter(([key]) => key !== 'other')
      .flatMap(([, exts]) => exts)
    if (known.length > 0) {
      known.forEach((ext, index) => {
        params[`ext${index}`] = ext
      })
      conditions.push(`IFNULL(file_ext, '') NOT IN (${known.map((_, index) => `@ext${index}`).join(', ')})`)
    }
  }
  return { conditions, params }
}

function clampPage(value: number | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.isFinite(value) ? Math.trunc(Number(value)) : fallback
  return Math.min(Math.max(parsed, min), max)
}

/**
 * 技术档案 SQL 真分页（TASK-07）：
 * - 过滤条件与 COUNT/LIMIT/OFFSET 都下推 SQL，不再全表读出后在内存 slice；
 * - fileState 使用 file_exists 巡检状态列；显式筛选 exists/missing 时先对候选集合异步 stat 刷新；
 * - 当前页行异步 stat（有界并发）更新 file_exists 并回填，mapDoc 不访问磁盘；
 * - 入参统一截断/夹紧，防止异常分页参数拖垮查询。
 */
export async function listDocuments(query: TechDocumentQuery = {}): Promise<TechDocumentPage> {
  const db = getDb()
  const { conditions, params } = buildBaseFilter(query)
  const pageSize = clampPage(query.pageSize, 50, 10, 500)
  const page = clampPage(query.page, 1, 1, 1_000_000)
  const offset = (page - 1) * pageSize
  const fileState = query.fileState ?? 'all'

  if (fileState === 'exists' || fileState === 'missing') {
    const whereBase = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const candidates = db
      .prepare(`SELECT id, file_path, file_exists FROM technical_documents ${whereBase}`)
      .all(params) as { id: number; file_path: string; file_exists: number }[]
    await refreshFileState(candidates, { force: true })
    conditions.push(fileState === 'exists' ? 'file_exists = 1' : 'file_exists = 0')
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const totalRow = db.prepare(`SELECT COUNT(*) AS n FROM technical_documents ${where}`).get(params) as { n: number }
  const total = Number(totalRow.n)
  const rows = db
    .prepare(
      `SELECT * FROM technical_documents ${where} ORDER BY updated_at DESC, id DESC LIMIT @limit OFFSET @offset`
    )
    .all({ ...params, limit: pageSize, offset }) as DocRow[]

  const stateMap = await refreshFileState(rows, { force: true })
  const items = rows.map((row) => mapDoc(row, stateMap.get(row.file_path) ?? false))
  return { items, total, page, pageSize }
}

/** 取单条档案；默认只返回未移除档案，已移除档案需显式 includeDeleted */
export async function getDocument(
  id: number,
  options: { includeDeleted?: boolean } = {}
): Promise<TechDocument | null> {
  const row = getDb().prepare('SELECT * FROM technical_documents WHERE id = ?').get(id) as DocRow | undefined
  if (!row) return null
  if (row.deleted_at !== null && !options.includeDeleted) return null
  const exists = await statExists(row.file_path, true)
  const checkedAt = new Date().toISOString()
  if (validFileExists(row) !== exists || row.file_checked_at === null) {
    try {
      getDb()
        .prepare('UPDATE technical_documents SET file_exists = ?, file_checked_at = ? WHERE id = ?')
        .run(exists ? 1 : 0, checkedAt, id)
      row.file_exists = exists ? 1 : 0
      row.file_checked_at = checkedAt
    } catch {
      /* 读操作刷新失败不阻断返回 */
    }
  }
  return mapDoc(row, exists)
}

function getRowById(id: number): DocRow | undefined {
  return getDb().prepare('SELECT * FROM technical_documents WHERE id = ?').get(id) as DocRow | undefined
}

/** 只查未移除档案；fileExists 使用持久化巡检值，不做同步磁盘访问 */
export function findDocumentByPath(filePath: string): TechDocument | null {
  const key = normalizeDocumentPathKey(filePath)
  const row = getDb()
    .prepare('SELECT * FROM technical_documents WHERE file_path_key = ? AND deleted_at IS NULL LIMIT 1')
    .get(key) as DocRow | undefined
  return row ? mapDoc(row) : null
}

function writeDocLog(documentId: number, action: string, detail: string | null, operator = '本机用户'): void {
  getDb()
    .prepare(
      `INSERT INTO technical_document_logs (document_id, action, detail, operator, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(documentId, action, detail, operator, new Date().toISOString())
}

export interface DocFileMeta {
  ext: string | null
  size: number
}

/**
 * 新建/编辑档案：档案写入与变更日志放入同一个事务（TASK-08）。
 * 新建时按规范化 path key 检查有效档案是否重复；已移除档案不参与冲突。
 */
export async function saveDocument(
  input: TechDocumentInput,
  meta: DocFileMeta,
  operator = '本机用户'
): Promise<TechDocument> {
  const title = input.title.trim()
  if (!title) throw new AppError('资料名称不能为空')
  if (!input.category.trim()) throw new AppError('请选择资料分类')
  if (input.status !== 'valid' && input.status !== 'void') throw new AppError('资料状态不正确')
  const filePath = path.resolve(input.filePath)
  const filePathKey = normalizeDocumentPathKey(filePath)
  const now = new Date().toISOString()
  const db = getDb()
  const clean = {
    docCode: input.docCode?.trim() || null,
    title,
    category: input.category.trim(),
    productModel: input.productModel?.trim() || null,
    projectId: input.projectId?.trim() || null,
    version: input.version?.trim() || null,
    status: input.status,
    docDate: input.docDate?.trim() || null,
    source: input.source?.trim() || null,
    owner: input.owner?.trim() || null,
    note: input.note?.trim() || null
  }
  let id = input.id ?? 0

  const run = db.transaction(() => {
    if (id > 0) {
      const existing = getRowById(id)
      if (!existing) throw new AppError('资料档案不存在或已被移除')
      if (existing.deleted_at !== null) throw new AppError('资料档案已移除，请先在「已移除档案」中恢复后再编辑')
      const conflict = db
        .prepare('SELECT id, title FROM technical_documents WHERE file_path_key = ? AND deleted_at IS NULL AND id != ? LIMIT 1')
        .get(filePathKey, id) as { id: number; title: string } | undefined
      if (conflict) throw new AppError(`该文件已归档：${conflict.title}（编号 ${conflict.id}）`)
      const samePath = existing.file_path === filePath
      const existsFlag = samePath ? Number(existing.file_exists ?? 1) : 1
      db.prepare(
        `UPDATE technical_documents SET
          doc_code = @docCode, title = @title, category = @category, product_model = @productModel,
          project_id = @projectId, file_path = @filePath, file_path_key = @filePathKey,
          file_ext = @fileExt, file_size = @fileSize, file_exists = @fileExists, file_checked_at = @now,
          version = @version, status = @status, doc_date = @docDate, source = @source, owner = @owner,
          note = @note, updated_at = @now, updated_by = @operator
         WHERE id = @id`
      ).run({
        ...clean,
        filePath,
        filePathKey,
        fileExt: meta.ext,
        fileSize: meta.size,
        fileExists: existsFlag,
        now,
        operator,
        id
      })
      writeDocLog(id, 'update', '编辑资料档案信息', operator)
    } else {
      const conflict = db
        .prepare('SELECT id, title FROM technical_documents WHERE file_path_key = ? AND deleted_at IS NULL LIMIT 1')
        .get(filePathKey) as { id: number; title: string } | undefined
      if (conflict) throw new AppError(`该文件已归档：${conflict.title}（编号 ${conflict.id}）`)
      if (!existsSync(filePath)) throw new AppError('文件不存在，无法登记归档')
      const result = db
        .prepare(
          `INSERT INTO technical_documents
            (doc_code, title, category, product_model, project_id, file_path, file_path_key, file_ext, file_size,
             file_exists, file_checked_at, version, status, doc_date, source, owner, note, created_at, updated_at, updated_by)
           VALUES
            (@docCode, @title, @category, @productModel, @projectId, @filePath, @filePathKey, @fileExt, @fileSize,
             1, @now, @version, @status, @docDate, @source, @owner, @note, @now, @now, @operator)`
        )
        .run({
          ...clean,
          filePath,
          filePathKey,
          fileExt: meta.ext,
          fileSize: meta.size,
          now,
          operator
        })
      id = Number(result.lastInsertRowid)
      writeDocLog(id, 'create', '登记归档', operator)
    }
  })
  run()

  const saved = await getDocument(id, { includeDeleted: false })
  if (!saved) throw new AppError('保存资料档案失败')
  return saved
}

/** 状态变更与日志同事务 */
export async function setDocumentStatus(id: number, status: DocStatus, operator = '本机用户'): Promise<TechDocument> {
  const db = getDb()
  const run = db.transaction(() => {
    const existing = getRowById(id)
    if (!existing || existing.deleted_at !== null) throw new AppError('资料档案不存在或已被移除')
    if ((existing.status === 'void' ? 'void' : 'valid') === status) return false
    const now = new Date().toISOString()
    db.prepare('UPDATE technical_documents SET status = @status, updated_at = @now, updated_by = @operator WHERE id = @id').run({
      status,
      now,
      operator,
      id
    })
    writeDocLog(id, status === 'void' ? 'void' : 'restore', status === 'void' ? '标记为作废' : '恢复有效', operator)
    return true
  })
  run()
  const updated = await getDocument(id, { includeDeleted: false })
  if (!updated) throw new AppError('更新资料状态失败')
  return updated
}

/**
 * 移除档案索引（软删除）：保留档案记录与日志，磁盘原文件不动，
 * 可在「已移除档案」中恢复或永久清理。
 */
export function removeDocumentIndex(id: number, operator = '本机用户'): void {
  const db = getDb()
  const run = db.transaction(() => {
    const existing = getRowById(id)
    if (!existing || existing.deleted_at !== null) throw new AppError('资料档案不存在或已被移除')
    const now = new Date().toISOString()
    db.prepare(
      'UPDATE technical_documents SET deleted_at = @now, deleted_by = @operator, updated_at = @now, updated_by = @operator WHERE id = @id'
    ).run({ now, operator, id })
    writeDocLog(id, 'remove', '移除档案索引（可在已移除档案中恢复）', operator)
  })
  run()
}

/** 恢复已移除档案；若同一文件路径已有其他有效档案则拒绝恢复，避免重复冲突 */
export async function restoreDocumentIndex(id: number, operator = '本机用户'): Promise<TechDocument> {
  const db = getDb()
  const run = db.transaction(() => {
    const existing = getRowById(id)
    if (!existing) throw new AppError('资料档案不存在')
    if (existing.deleted_at === null) throw new AppError('该档案当前没有被移除')
    const key = existing.file_path_key ?? normalizeDocumentPathKey(existing.file_path)
    const conflict = db
      .prepare('SELECT id, title FROM technical_documents WHERE file_path_key = ? AND deleted_at IS NULL AND id != ? LIMIT 1')
      .get(key, id) as { id: number; title: string } | undefined
    if (conflict) {
      throw new AppError(`同一文件已有有效档案：${conflict.title}（编号 ${conflict.id}），不能重复恢复`)
    }
    const now = new Date().toISOString()
    db.prepare(
      `UPDATE technical_documents
         SET deleted_at = NULL, deleted_by = NULL, updated_at = @now, updated_by = @operator
       WHERE id = @id`
    ).run({ now, operator, id })
    writeDocLog(id, 'restore_index', '恢复已移除档案', operator)
  })
  run()
  const restored = await getDocument(id, { includeDeleted: false })
  if (!restored) throw new AppError('恢复档案失败')
  return restored
}

/** 永久清理已移除档案（含日志）；只允许清理已移除记录，防止误删有效档案 */
export function purgeDocument(id: number): void {
  const db = getDb()
  const run = db.transaction(() => {
    const existing = getRowById(id)
    if (!existing) throw new AppError('资料档案不存在')
    if (existing.deleted_at === null) throw new AppError('只有已移除的档案才能永久清理，请先移除档案')
    db.prepare('DELETE FROM technical_document_logs WHERE document_id = ?').run(id)
    db.prepare('DELETE FROM technical_documents WHERE id = ?').run(id)
  })
  run()
}

export function listDocumentLogs(documentId: number, limit = 50): DocLog[] {
  const safeLimit = clampPage(limit, 50, 1, 500)
  const rows = getDb()
    .prepare(
      'SELECT id, document_id, action, detail, operator, created_at FROM technical_document_logs WHERE document_id = ? ORDER BY created_at DESC, id DESC LIMIT ?'
    )
    .all(documentId, safeLimit) as {
    id: number
    document_id: number
    action: string
    detail: string | null
    operator: string | null
    created_at: string
  }[]
  return rows.map((row) => ({
    id: row.id,
    documentId: row.document_id,
    action: row.action,
    detail: row.detail,
    operator: row.operator,
    createdAt: row.created_at
  }))
}

/** 统计全部走 SQL 聚合（active 档案），缺失数使用上次巡检持久化的 file_exists，不再访问磁盘 */
export function documentStats(): TechDocumentStats {
  const db = getDb()
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'void' THEN 1 ELSE 0 END) AS voided,
              SUM(CASE WHEN file_exists = 0 THEN 1 ELSE 0 END) AS missing
       FROM technical_documents WHERE deleted_at IS NULL`
    )
    .get() as { total: number; voided: number | null; missing: number | null }
  const removedRow = db
    .prepare('SELECT COUNT(*) AS n FROM technical_documents WHERE deleted_at IS NOT NULL')
    .get() as { n: number }
  const byCategory: Record<string, number> = {}
  const catRows = db
    .prepare('SELECT category, COUNT(*) AS n FROM technical_documents WHERE deleted_at IS NULL GROUP BY category')
    .all() as { category: string; n: number }[]
  for (const row of catRows) byCategory[row.category] = Number(row.n)
  const total = Number(totals.total)
  const voided = Number(totals.voided ?? 0)
  const missing = Number(totals.missing ?? 0)
  let lastCheckAt: string | null = null
  let lastCheckMissing = 0
  const stored = getSetting(KEY_LAST_CHECK)
  if (stored) {
    try {
      const parsed = JSON.parse(stored) as { checkedAt?: string; missing?: number }
      lastCheckAt = parsed.checkedAt ?? null
      lastCheckMissing = typeof parsed.missing === 'number' ? parsed.missing : 0
    } catch {
      /* 旧记录损坏忽略 */
    }
  }
  return {
    total,
    valid: total - voided,
    void: voided,
    missing,
    removed: Number(removedRow.n),
    byCategory,
    lastCheckAt,
    lastCheckMissing
  }
}

/** 异步巡检有效档案原文件存在性（有界并发），结果写回 file_exists 与设置 */
export async function checkDocumentIndex(): Promise<DocIndexCheckResult> {
  const db = getDb()
  const rows = db
    .prepare('SELECT id, title, file_path, file_exists FROM technical_documents WHERE deleted_at IS NULL ORDER BY id')
    .all() as { id: number; title: string; file_path: string; file_exists: number }[]
  const checkedAt = new Date().toISOString()
  const results = await mapLimit(rows, STAT_CONCURRENCY, async (row) => {
    const exists = await statExists(row.file_path, true)
    return { ...row, exists }
  })
  const stmt = db.prepare('UPDATE technical_documents SET file_exists = @fileExists, file_checked_at = @checkedAt WHERE id = @id')
  db.transaction(() => {
    for (const row of results) {
      stmt.run({ id: row.id, fileExists: row.exists ? 1 : 0, checkedAt })
    }
  })()
  const missingItems = results
    .filter((row) => !row.exists)
    .map((row) => ({ id: row.id, title: row.title, filePath: row.file_path }))
  const result: DocIndexCheckResult = {
    total: results.length,
    exists: results.length - missingItems.length,
    missing: missingItems.length,
    missingItems,
    checkedAt
  }
  setSetting(KEY_LAST_CHECK, JSON.stringify({ checkedAt, missing: missingItems.length }))
  return result
}

/**
 * 重复档案审查报告：按规范化 file_path_key 分组列出有效档案重复项。
 * 只报告、不合并，由用户人工确认处理。
 */
export function findDuplicateDocuments(): DuplicateDocumentGroup[] {
  const db = getDb()
  const groups = db
    .prepare(
      `SELECT file_path_key AS pathKey, COUNT(*) AS count
       FROM technical_documents
       WHERE deleted_at IS NULL AND file_path_key IS NOT NULL AND file_path_key != ''
       GROUP BY file_path_key
       HAVING COUNT(*) > 1
       ORDER BY COUNT(*) DESC, file_path_key ASC`
    )
    .all() as { pathKey: string; count: number }[]
  if (groups.length === 0) return []
  const stmt = db.prepare(
    `SELECT id, title, file_path, status, created_at, updated_at
     FROM technical_documents
     WHERE deleted_at IS NULL AND file_path_key = ?
     ORDER BY id ASC`
  )
  return groups.map((group) => ({
    pathKey: group.pathKey,
    count: Number(group.count),
    documents: (
      stmt.all(group.pathKey) as {
        id: number
        title: string
        file_path: string
        status: string
        created_at: string
        updated_at: string
      }[]
    ).map((row) => ({
      id: row.id,
      title: row.title,
      filePath: row.file_path,
      status: row.status === 'void' ? ('void' as const) : ('valid' as const),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }))
  }))
}