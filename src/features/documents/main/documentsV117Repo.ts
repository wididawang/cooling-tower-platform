import { createHash } from 'crypto'
import { existsSync, readFileSync, statSync } from 'fs'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { audit } from '@features/business/main/auditRepo'

export type DocumentLifecycleStatus = 'draft' | 'effective' | 'void' | 'superseded'

export interface DocumentVersionRecord {
  id: number
  docCode: string | null
  title: string
  category: string
  productModel: string | null
  version: string | null
  revisionNo: number
  docStatus: DocumentLifecycleStatus
  supersedesId: number | null
  effectiveDate: string | null
  expiredDate: string | null
  scopeType: string
  scopeRef: string | null
  filePath: string
  contentHash: string | null
  fulltextStatus: string
  fulltextError: string | null
  fulltextIndexedAt: string | null
  createdAt: string
  updatedAt: string
}

function mapDoc(row: Record<string, unknown>): DocumentVersionRecord {
  const rawStatus = String(row.doc_status ?? (row.status === 'void' ? 'void' : 'effective'))
  const docStatus: DocumentLifecycleStatus = (['draft', 'effective', 'void', 'superseded'] as const).includes(rawStatus as DocumentLifecycleStatus)
    ? (rawStatus as DocumentLifecycleStatus)
    : 'effective'
  return {
    id: Number(row.id),
    docCode: (row.doc_code as string | null) ?? null,
    title: String(row.title ?? ''),
    category: String(row.category ?? ''),
    productModel: (row.product_model as string | null) ?? null,
    version: (row.version as string | null) ?? null,
    revisionNo: Number(row.revision_no ?? 1),
    docStatus,
    supersedesId: row.supersedes_id == null ? null : Number(row.supersedes_id),
    effectiveDate: (row.effective_date as string | null) ?? null,
    expiredDate: (row.expired_date as string | null) ?? null,
    scopeType: String(row.scope_type ?? 'all'),
    scopeRef: (row.scope_ref as string | null) ?? null,
    filePath: String(row.file_path ?? ''),
    contentHash: (row.content_hash as string | null) ?? null,
    fulltextStatus: String(row.fulltext_status ?? 'pending'),
    fulltextError: (row.fulltext_error as string | null) ?? null,
    fulltextIndexedAt: (row.fulltext_indexed_at as string | null) ?? null,
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? '')
  }
}

const VERSION_PATTERN = /^V?\d+(\.\d+)?$/i

export function validateVersionLabel(version: string | null | undefined): string {
  const text = (version ?? '').trim()
  if (!text) return 'V1.0'
  if (!VERSION_PATTERN.test(text)) throw new AppError('版本号格式应为 V主.次（例如 V1.2）或主.次（例如 1.2）')
  return text.toUpperCase().startsWith('V') ? text.toUpperCase() : `V${text}`
}

export function listDocumentVersions(docId: number): DocumentVersionRecord[] {
  const db = getDb()
  const rows: Record<string, unknown>[] = []
  let current = db.prepare('SELECT * FROM technical_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined
  if (!current) throw new AppError('资料不存在')
  const seen = new Set<number>()
  while (current && !seen.has(Number(current.id))) {
    seen.add(Number(current.id))
    rows.push(current)
    const prevId: number | null = current.supersedes_id == null ? null : Number(current.supersedes_id)
    current = prevId ? (db.prepare('SELECT * FROM technical_documents WHERE id = ?').get(prevId) as Record<string, unknown> | undefined) : undefined
  }
  // 同时带出后续替代版本
  const children = db.prepare('SELECT * FROM technical_documents WHERE supersedes_id = ? ORDER BY revision_no DESC').all(docId) as Record<string, unknown>[]
  for (const child of children) if (!seen.has(Number(child.id))) rows.unshift(child)
  return rows.map(mapDoc)
}

export function setDocumentLifecycle(
  docId: number,
  status: DocumentLifecycleStatus,
  note?: string | null,
  operator = '本机操作人',
  now: Date = new Date()
): DocumentVersionRecord {
  const db = getDb()
  const row = db.prepare('SELECT * FROM technical_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined
  if (!row) throw new AppError('资料不存在')
  const nowIso = now.toISOString()
  const op = operator.trim() || '本机操作人'
  const legacyStatus = status === 'void' ? 'void' : 'valid'
  db.prepare('UPDATE technical_documents SET doc_status = ?, status = ?, updated_at = ?, updated_by = ? WHERE id = ?').run(status, legacyStatus, nowIso, op, docId)
  db.prepare('INSERT INTO technical_document_logs (document_id, action, detail, operator, created_at) VALUES (?, ?, ?, ?, ?)').run(
    docId,
    `status:${status}`,
    note?.trim() || `状态变更为 ${status}`,
    op,
    nowIso
  )
  audit('technical_document', String(docId), 'doc_status', 'documents', { docStatus: row.doc_status, status: row.status }, { docStatus: status, status: legacyStatus, note: note?.trim() || null }, nowIso)
  return mapDoc(db.prepare('SELECT * FROM technical_documents WHERE id = ?').get(docId) as Record<string, unknown>)
}

/** 创建新版本：复制现有资料元数据并指向新文件路径，旧版本保留并标记为已替代 */
export function createDocumentVersion(
  sourceId: number,
  input: { filePath: string; version: string; effectiveDate?: string | null; note?: string | null; operator?: string | null },
  now: Date = new Date()
): DocumentVersionRecord {
  const db = getDb()
  const source = db.prepare('SELECT * FROM technical_documents WHERE id = ?').get(sourceId) as Record<string, unknown> | undefined
  if (!source) throw new AppError('原资料不存在')
  const filePath = input.filePath.trim()
  if (!filePath) throw new AppError('新版本文件路径不能为空')
  if (existsSync(String(source.file_path)) && String(source.file_path) === filePath) throw new AppError('新版本需要选择不同的文件')
  const version = validateVersionLabel(input.version)
  const nowIso = now.toISOString()
  const op = input.operator?.trim() || '本机操作人'
  let createdId = 0
  const run = db.transaction(() => {
    const maxRow = db.prepare('SELECT COALESCE(MAX(revision_no), 1) AS n FROM technical_documents WHERE id = ? OR supersedes_id = ?').get(sourceId, sourceId) as { n: number }
    const nextRevision = Math.max(Number(source.revision_no ?? 1), Number(maxRow.n)) + 1
    const info = db
      .prepare(
        `INSERT INTO technical_documents
          (doc_code, title, category, product_model, project_id, file_path, file_ext, file_size, version, status, doc_date, source, owner, note,
           created_at, updated_at, updated_by, revision_no, supersedes_id, effective_date, scope_type, scope_ref, fulltext_status, doc_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'valid', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'effective')`
      )
      .run(
        source.doc_code ?? null,
        source.title,
        source.category,
        source.product_model ?? null,
        source.project_id ?? null,
        filePath,
        filePath.includes('.') ? filePath.slice(filePath.lastIndexOf('.') + 1).toLowerCase() : null,
        existsSync(filePath) ? statSync(filePath).size : 0,
        version,
        input.effectiveDate?.trim() || nowIso.slice(0, 10),
        source.source ?? null,
        source.owner ?? null,
        input.note?.trim() || null,
        nowIso,
        nowIso,
        op,
        nextRevision,
        sourceId,
        input.effectiveDate?.trim() || nowIso.slice(0, 10),
        String(source.scope_type ?? 'all'),
        (source.scope_ref as string | null) ?? null
      )
    createdId = Number(info.lastInsertRowid)
    db.prepare("UPDATE technical_documents SET doc_status = 'superseded', status = 'valid', expired_date = ?, updated_at = ?, updated_by = ? WHERE id = ?").run(
      input.effectiveDate?.trim() || nowIso.slice(0, 10),
      nowIso,
      op,
      sourceId
    )
    db.prepare('INSERT INTO technical_document_logs (document_id, action, detail, operator, created_at) VALUES (?, ?, ?, ?, ?)').run(
      sourceId,
      'superseded',
      `被版本 ${version}（#${createdId}）替代`,
      op,
      nowIso
    )
    db.prepare('INSERT INTO technical_document_logs (document_id, action, detail, operator, created_at) VALUES (?, ?, ?, ?, ?)').run(
      createdId,
      'version:create',
      `由 #${sourceId} 生成新版本 ${version}`,
      op,
      nowIso
    )
    audit('technical_document', String(createdId), 'version_create', 'documents', { supersedesId: sourceId }, { version, filePath, revisionNo: nextRevision }, nowIso)
  })
  run()
  return mapDoc(db.prepare('SELECT * FROM technical_documents WHERE id = ?').get(createdId) as Record<string, unknown>)
}

function fileHash(filePath: string): string | null {
  try {
    if (!existsSync(filePath)) return null
    return createHash('sha256').update(readFileSync(filePath)).digest('hex')
  } catch {
    return null
  }
}

function extractText(filePath: string): string {
  try {
    if (!existsSync(filePath)) return ''
    const ext = filePath.toLowerCase().slice(filePath.lastIndexOf('.'))
    if (['.txt', '.md', '.csv', '.json', '.log', '.xml', '.html', '.htm'].includes(ext)) {
      return readFileSync(filePath, 'utf8').slice(0, 200_000)
    }
  } catch {
    /* 文件读不到时仅索引元数据 */
  }
  return ''
}

/** 单条资料全文索引：写 FTS5（元数据 + 可读文本），并把作业状态落库 */
export function indexDocumentFulltext(docId: number, now: Date = new Date()): DocumentVersionRecord {
  const db = getDb()
  const row = db.prepare('SELECT * FROM technical_documents WHERE id = ?').get(docId) as Record<string, unknown> | undefined
  if (!row) throw new AppError('资料不存在')
  const nowIso = now.toISOString()
  const jobId = `doc-${docId}-${now.getTime()}`
  db.prepare('INSERT INTO document_index_jobs (id, document_id, status, started_at, created_at) VALUES (?, ?, ?, ?, ?)').run(jobId, docId, 'running', nowIso, nowIso)
  try {
    const content = extractText(String(row.file_path ?? ''))
    db.prepare('DELETE FROM document_fts WHERE doc_id = ?').run(String(docId))
    db.prepare('INSERT INTO document_fts (doc_id, title, doc_code, product_model, content) VALUES (?, ?, ?, ?, ?)').run(
      String(docId),
      String(row.title ?? ''),
      String(row.doc_code ?? ''),
      String(row.product_model ?? ''),
      [row.note ?? '', row.category ?? '', row.version ?? '', content].join('\n')
    )
    db.prepare("UPDATE technical_documents SET fulltext_status = 'done', fulltext_error = NULL, fulltext_indexed_at = ?, content_hash = COALESCE(content_hash, ?) WHERE id = ?").run(
      nowIso,
      fileHash(String(row.file_path ?? '')),
      docId
    )
    db.prepare("UPDATE document_index_jobs SET status = 'done', finished_at = ? WHERE id = ?").run(nowIso, jobId)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    db.prepare("UPDATE technical_documents SET fulltext_status = 'failed', fulltext_error = ? WHERE id = ?").run(message.slice(0, 500), docId)
    db.prepare("UPDATE document_index_jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ?").run(message.slice(0, 500), nowIso, jobId)
  }
  return mapDoc(db.prepare('SELECT * FROM technical_documents WHERE id = ?').get(docId) as Record<string, unknown>)
}

/** 重新索引待处理/失败资料（最多 limit 条），失败记录保留错误供重试 */
export function reindexPendingDocuments(limit = 50, now: Date = new Date()): { processed: number; failed: number; pending: number } {
  const db = getDb()
  const rows = db
    .prepare("SELECT id FROM technical_documents WHERE status = 'valid' AND fulltext_status IN ('pending', 'failed') ORDER BY updated_at DESC LIMIT ?")
    .all(Math.min(Math.max(limit, 1), 200)) as { id: number }[]
  let failed = 0
  for (const row of rows) {
    const result = indexDocumentFulltext(Number(row.id), now)
    if (result.fulltextStatus === 'failed') failed += 1
  }
  const pending = Number((db.prepare("SELECT COUNT(*) AS n FROM technical_documents WHERE status = 'valid' AND fulltext_status IN ('pending', 'failed')").get() as { n: number }).n)
  return { processed: rows.length, failed, pending }
}

export function searchDocumentsFulltext(query: string, limit = 50): DocumentVersionRecord[] {
  const db = getDb()
  const text = query.trim()
  if (!text) return []
  const max = Math.min(Math.max(limit, 1), 200)
  const ids: number[] = []
  if (text.length >= 3) {
    try {
      const safe = `"${text.replace(/"/g, '""')}"`
      const rows = db.prepare('SELECT doc_id FROM document_fts WHERE document_fts MATCH ? LIMIT ?').all(safe, max) as { doc_id: string }[]
      for (const row of rows) ids.push(Number(row.doc_id))
    } catch {
      /* 全文查询失败时退回 LIKE */
    }
  }
  if (ids.length === 0) {
    const like = `%${text.replace(/[%_]/g, '\\$&')}%`
    const rows = db
      .prepare(
        `SELECT id FROM technical_documents WHERE status = 'valid' AND (title LIKE ? ESCAPE '\\' OR IFNULL(doc_code,'') LIKE ? ESCAPE '\\' OR IFNULL(product_model,'') LIKE ? ESCAPE '\\')
         ORDER BY updated_at DESC LIMIT ?`
      )
      .all(like, like, like, max) as { id: number }[]
    ids.push(...rows.map((row) => Number(row.id)))
  }
  if (ids.length === 0) return []
  const placeholders = ids.map(() => '?').join(',')
  const rows = db.prepare(`SELECT * FROM technical_documents WHERE id IN (${placeholders}) AND status = 'valid'`).all(...ids) as Record<string, unknown>[]
  const byId = new Map(rows.map((row) => [Number(row.id), mapDoc(row)]))
  return ids.map((id) => byId.get(id)).filter((item): item is DocumentVersionRecord => Boolean(item))
}

export interface DocumentQualityReport {
  generatedAt: string
  total: number
  missingFiles: { id: number; title: string; filePath: string }[]
  duplicateHashes: { hash: string; documents: { id: number; title: string; filePath: string }[] }[]
  invalidPaths: { id: number; title: string; filePath: string }[]
  versionConflicts: { docCode: string; documents: { id: number; title: string; version: string | null }[] }[]
  pendingFulltext: number
  failedFulltext: { id: number; title: string; error: string | null }[]
}

export function buildDocumentQualityReport(now: Date = new Date()): DocumentQualityReport {
  const db = getDb()
  const rows = db.prepare('SELECT * FROM technical_documents ORDER BY id').all() as Record<string, unknown>[]
  const missingFiles: DocumentQualityReport['missingFiles'] = []
  const invalidPaths: DocumentQualityReport['invalidPaths'] = []
  const byHash = new Map<string, { id: number; title: string; filePath: string }[]>()
  const effectiveByCode = new Map<string, { id: number; title: string; version: string | null }[]>()
  const failedFulltext: DocumentQualityReport['failedFulltext'] = []
  let pendingFulltext = 0
  let total = 0
  for (const raw of rows) {
    if (raw.status === 'void' && raw.doc_status === 'void') continue
    total += 1
    const doc = mapDoc(raw)
    if (!doc.filePath.trim() || /[\0<>|]/.test(doc.filePath)) invalidPaths.push({ id: doc.id, title: doc.title, filePath: doc.filePath })
    else if (!existsSync(doc.filePath)) missingFiles.push({ id: doc.id, title: doc.title, filePath: doc.filePath })
    const hash = doc.contentHash || fileHash(doc.filePath)
    if (hash) {
      const list = byHash.get(hash) ?? []
      list.push({ id: doc.id, title: doc.title, filePath: doc.filePath })
      byHash.set(hash, list)
    }
    if (doc.docStatus === 'effective' && doc.docCode?.trim()) {
      const key = doc.docCode.trim().toUpperCase()
      const list = effectiveByCode.get(key) ?? []
      list.push({ id: doc.id, title: doc.title, version: doc.version })
      effectiveByCode.set(key, list)
    }
    if (doc.fulltextStatus === 'pending') pendingFulltext += 1
    if (doc.fulltextStatus === 'failed') failedFulltext.push({ id: doc.id, title: doc.title, error: doc.fulltextError })
  }
  const duplicateHashes = Array.from(byHash.entries())
    .filter(([, documents]) => documents.length > 1)
    .map(([hash, documents]) => ({ hash, documents }))
  const versionConflicts = Array.from(effectiveByCode.entries())
    .filter(([, documents]) => documents.length > 1)
    .map(([docCode, documents]) => ({ docCode, documents }))
  return {
    generatedAt: now.toISOString(),
    total,
    missingFiles,
    duplicateHashes,
    invalidPaths,
    versionConflicts,
    pendingFulltext,
    failedFulltext
  }
}