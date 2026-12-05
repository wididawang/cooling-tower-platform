import { getDb } from '../db'
import type { AttachmentCategory } from '../../shared/types'

/** 数据库里的原始行：absPath 由 service 按项目根目录拼，repo 不碰文件系统 */
export interface AttachmentRecord {
  id: string
  projectId: string
  category: AttachmentCategory
  fileName: string
  relPath: string
  ext: string | null
  sizeBytes: number | null
  sha256: string | null
  rev: string | null
  createdAt: string
  archivedAt: string | null
  archivedPath: string | null
}

interface AttachmentRow {
  id: string
  project_id: string
  category: string
  file_name: string
  rel_path: string
  ext: string | null
  size_bytes: number | null
  sha256: string | null
  rev: string | null
  created_at: string
  deleted_at: string | null
  archived_path: string | null
}

const SELECT_COLUMNS =
  'id, project_id, category, file_name, rel_path, ext, size_bytes, sha256, rev, created_at, deleted_at, archived_path'

function mapRow(row: AttachmentRow): AttachmentRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    category: row.category as AttachmentCategory,
    fileName: row.file_name,
    relPath: row.rel_path,
    ext: row.ext,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    rev: row.rev,
    createdAt: row.created_at,
    archivedAt: row.deleted_at,
    archivedPath: row.archived_path
  }
}

export function listByProject(projectId: string, category?: AttachmentCategory): AttachmentRecord[] {
  const db = getDb()
  if (category) {
    const rows = db
      .prepare(
        `SELECT ${SELECT_COLUMNS} FROM attachments
         WHERE project_id = ? AND deleted_at IS NULL AND category = ?
         ORDER BY created_at DESC`
      )
      .all(projectId, category) as AttachmentRow[]
    return rows.map(mapRow)
  }
  const rows = db
    .prepare(
      `SELECT ${SELECT_COLUMNS} FROM attachments
       WHERE project_id = ? AND deleted_at IS NULL
       ORDER BY created_at DESC`
    )
    .all(projectId) as AttachmentRow[]
  return rows.map(mapRow)
}

export function findById(id: string): AttachmentRecord | null {
  const row = getDb()
    .prepare(`SELECT ${SELECT_COLUMNS} FROM attachments WHERE id = ?`)
    .get(id) as AttachmentRow | undefined
  return row ? mapRow(row) : null
}

export function insertAttachment(record: AttachmentRecord): void {
  getDb()
    .prepare(
      `INSERT INTO attachments
         (id, project_id, category, file_name, rel_path, ext, size_bytes, sha256, rev, created_at, deleted_at, archived_path)
       VALUES
         (@id, @projectId, @category, @fileName, @relPath, @ext, @sizeBytes, @sha256, @rev, @createdAt, @archivedAt, @archivedPath)`
    )
    .run({
      id: record.id,
      projectId: record.projectId,
      category: record.category,
      fileName: record.fileName,
      relPath: record.relPath,
      ext: record.ext,
      sizeBytes: record.sizeBytes,
      sha256: record.sha256,
      rev: record.rev,
      createdAt: record.createdAt,
      archivedAt: record.archivedAt,
      archivedPath: record.archivedPath
    })
}

/** 归档 = 记软删时间 + 记归档后路径，列表查询自动过滤 */
export function markArchived(id: string, archivedPath: string, archivedAt: string): void {
  getDb()
    .prepare('UPDATE attachments SET deleted_at = @archivedAt, archived_path = @archivedPath WHERE id = @id AND deleted_at IS NULL')
    .run({ id, archivedPath, archivedAt })
}

export function updateRev(id: string, rev: string | null): void {
  getDb().prepare('UPDATE attachments SET rev = @rev WHERE id = @id AND deleted_at IS NULL').run({ id, rev })
}

/** 同一项目同一目录下查重名用（含已归档，避免归档文件和现存文件同名） */
export function existsByRelPath(projectId: string, relPath: string): boolean {
  const row = getDb()
    .prepare('SELECT 1 FROM attachments WHERE project_id = ? AND rel_path = ? LIMIT 1')
    .get(projectId, relPath) as unknown
  return row !== undefined
}
