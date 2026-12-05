import { randomUUID } from 'crypto'
import { getDb } from '../db'
import { FILE_KINDS, isFileKind, searchKeywordVariants } from '../../shared/constants'
import type {
  FileKind,
  Workspace,
  WorkspaceDetail,
  WorkspaceFile,
  WorkspaceFilePage,
  WorkspaceQuery,
  WorkspaceRoot
} from '../../shared/types'

interface WorkspaceRow {
  id: string
  name: string
  note: string | null
  created_at: string
  updated_at: string
}

interface WorkspaceFileRow {
  id: number
  workspace_id: string
  workspace_name: string
  path: string
  dir: string
  name: string
  ext: string | null
  size_bytes: number
  modified_at: string
  kind: string
}

function toKind(value: string): FileKind {
  return isFileKind(value) ? value : 'other'
}

function emptyKinds(): Record<FileKind, number> {
  const record = {} as Record<FileKind, number>
  for (const kind of FILE_KINDS) record[kind] = 0
  return record
}

function mapFile(row: WorkspaceFileRow): WorkspaceFile {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    workspaceName: row.workspace_name,
    path: row.path,
    dir: row.dir,
    name: row.name,
    ext: row.ext,
    sizeBytes: row.size_bytes,
    modifiedAt: row.modified_at,
    kind: toKind(row.kind)
  }
}

export function listWorkspaces(): Workspace[] {
  const db = getDb()
  const rows = db
    .prepare('SELECT id, name, note, created_at, updated_at FROM workspaces ORDER BY updated_at DESC')
    .all() as WorkspaceRow[]
  const counts = db
    .prepare('SELECT workspace_id, kind, COUNT(*) AS count FROM workspace_files GROUP BY workspace_id, kind')
    .all() as { workspace_id: string; kind: string; count: number }[]
  const map = new Map<string, Record<FileKind, number>>()
  for (const row of counts) {
    const kinds = map.get(row.workspace_id) ?? emptyKinds()
    kinds[toKind(row.kind)] += row.count
    map.set(row.workspace_id, kinds)
  }
  return rows.map((row) => {
    const byKind = map.get(row.id) ?? emptyKinds()
    const total = FILE_KINDS.reduce((sum, kind) => sum + byKind[kind], 0)
    return {
      id: row.id,
      name: row.name,
      note: row.note,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      fileCount: total,
      byKind
    }
  })
}

export function findWorkspace(id: string): Workspace | null {
  return listWorkspaces().find((item) => item.id === id) ?? null
}

export function createWorkspace(name: string, note: string | null): Workspace {
  const now = new Date().toISOString()
  const id = randomUUID()
  getDb()
    .prepare('INSERT INTO workspaces (id, name, note, created_at, updated_at) VALUES (@id, @name, @note, @now, @now)')
    .run({ id, name, note, now })
  return {
    id,
    name,
    note,
    createdAt: now,
    updatedAt: now,
    fileCount: 0,
    byKind: emptyKinds()
  }
}

export function updateWorkspace(id: string, patch: { name?: string; note?: string | null }): void {
  const assignments: string[] = []
  const params: Record<string, string | null> = { id, updatedAt: new Date().toISOString() }
  if (patch.name !== undefined) {
    assignments.push('name = @name')
    params.name = patch.name
  }
  if (patch.note !== undefined) {
    assignments.push('note = @note')
    params.note = patch.note
  }
  if (assignments.length === 0) return
  getDb()
    .prepare(`UPDATE workspaces SET ${assignments.join(', ')}, updated_at = @updatedAt WHERE id = @id`)
    .run(params)
}

export function deleteWorkspace(id: string): void {
  getDb().prepare('DELETE FROM workspaces WHERE id = ?').run(id)
}

export function touchWorkspace(id: string): void {
  getDb().prepare('UPDATE workspaces SET updated_at = @now WHERE id = @id').run({
    id,
    now: new Date().toISOString()
  })
}

export function listRoots(workspaceId: string): WorkspaceRoot[] {
  const rows = getDb()
    .prepare('SELECT id, path, is_dir, added_at FROM workspace_roots WHERE workspace_id = ? ORDER BY added_at')
    .all(workspaceId) as { id: string; path: string; is_dir: number; added_at: string }[]
  return rows.map((row) => ({ id: row.id, path: row.path, isDir: row.is_dir === 1, addedAt: row.added_at }))
}

export function insertRoot(workspaceId: string, rootPath: string, isDir: boolean): void {
  const exists = getDb()
    .prepare('SELECT 1 FROM workspace_roots WHERE workspace_id = ? AND path = ? LIMIT 1')
    .get(workspaceId, rootPath)
  if (exists) return
  getDb()
    .prepare(
      'INSERT OR IGNORE INTO workspace_roots (id, workspace_id, path, is_dir, added_at) VALUES (@id, @ws, @path, @isDir, @now)'
    )
    .run({
      id: randomUUID(),
      ws: workspaceId,
      path: rootPath,
      isDir: isDir ? 1 : 0,
      now: new Date().toISOString()
    })
}

export function deleteRoot(workspaceId: string, rootPath: string): void {
  getDb()
    .prepare('DELETE FROM workspace_roots WHERE workspace_id = ? AND path = ?')
    .run(workspaceId, rootPath)
}

export function clearFiles(workspaceId: string): void {
  getDb().prepare('DELETE FROM workspace_files WHERE workspace_id = ?').run(workspaceId)
}

export interface WorkspaceFileInput {
  path: string
  dir: string
  name: string
  ext: string | null
  sizeBytes: number
  modifiedAt: string
  kind: FileKind
}

export function insertFiles(workspaceId: string, files: WorkspaceFileInput[]): void {
  const db = getDb()
  const insert = db.prepare(
    `INSERT OR REPLACE INTO workspace_files (workspace_id, path, dir, name, ext, size_bytes, modified_at, kind, scanned_at)
     VALUES (@workspaceId, @path, @dir, @name, @ext, @sizeBytes, @modifiedAt, @kind, @scannedAt)`
  )
  const write = db.transaction((rows: WorkspaceFileInput[]) => {
    for (const row of rows) insert.run({ ...row, workspaceId, scannedAt: new Date().toISOString() })
  })
  write(files)
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`)
}

interface WhereResult {
  where: string
  params: Record<string, string | number>
}

function buildWhere(query: WorkspaceQuery): WhereResult {
  const conditions: string[] = []
  const params: Record<string, string | number> = {}
  if (query.workspaceId) {
    conditions.push('f.workspace_id = @workspaceId')
    params.workspaceId = query.workspaceId
  }
  if (query.kind) {
    conditions.push('f.kind = @kind')
    params.kind = query.kind
  }

  const tokens = (query.keyword ?? '')
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0)
  tokens.forEach((token, tokenIndex) => {
    const variants = searchKeywordVariants(token)
    const parts: string[] = []
    variants.forEach((variant, variantIndex) => {
      const key = `kw${tokenIndex}_${variantIndex}`
      params[key] = `%${escapeLike(variant)}%`
      parts.push(`(f.name LIKE @${key} ESCAPE '\\' OR f.dir LIKE @${key} ESCAPE '\\')`)
    })
    conditions.push(`(${parts.join(' OR ')})`)
  })

  return {
    where: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    params
  }
}

export function listFiles(query: WorkspaceQuery): WorkspaceFilePage {
  const db = getDb()
  const pageSize = Math.min(Math.max(query.pageSize ?? 50, 10), 500)
  const page = Math.max(query.page ?? 1, 1)
  const offset = (page - 1) * pageSize
  const { where, params } = buildWhere(query)

  const firstToken = (query.keyword ?? '').trim().split(/\s+/)[0] ?? ''
  const rankParams: Record<string, string> = {}
  let orderBy = 'f.modified_at DESC, f.path ASC'
  if (firstToken) {
    // 文件名开头命中 > 文件名里含 > 只在目录里命中
    const escaped = escapeLike(firstToken)
    rankParams.rankPrefix = `${escaped}%`
    rankParams.rankAny = `%${escaped}%`
    orderBy = `CASE WHEN f.name LIKE @rankPrefix ESCAPE '\\' THEN 0 WHEN f.name LIKE @rankAny ESCAPE '\\' THEN 1 ELSE 2 END, f.modified_at DESC, f.path ASC`
  }

  const total = (
    db
      .prepare(`SELECT COUNT(*) AS count FROM workspace_files f JOIN workspaces w ON w.id = f.workspace_id ${where}`)
      .get(params) as { count: number }
  ).count
  const rows = db
    .prepare(
      `SELECT f.id, f.workspace_id, w.name AS workspace_name, f.path, f.dir, f.name,
              f.ext, f.size_bytes, f.modified_at, f.kind
       FROM workspace_files f JOIN workspaces w ON w.id = f.workspace_id ${where}
       ORDER BY ${orderBy}
       LIMIT @limit OFFSET @offset`
    )
    .all({ ...params, ...rankParams, limit: pageSize, offset }) as WorkspaceFileRow[]
  return { items: rows.map(mapFile), total, page, pageSize }
}

export function findFile(id: number): WorkspaceFile | null {
  const row = getDb()
    .prepare(
      `SELECT f.id, f.workspace_id, w.name AS workspace_name, f.path, f.dir, f.name,
              f.ext, f.size_bytes, f.modified_at, f.kind
       FROM workspace_files f JOIN workspaces w ON w.id = f.workspace_id WHERE f.id = ?`
    )
    .get(id) as WorkspaceFileRow | undefined
  return row ? mapFile(row) : null
}

export function workspaceDetail(id: string): WorkspaceDetail | null {
  const workspace = findWorkspace(id)
  if (!workspace) return null
  return { workspace, roots: listRoots(id) }
}
