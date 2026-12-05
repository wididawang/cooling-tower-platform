import { getDb } from '../db'
import type { Drawing, DrawingInput, DrawingPatch } from '../../shared/types'

interface DrawingRow {
  id: string
  project_id: string
  drawing_no: string
  name: string | null
  rev: string | null
  file_path: string | null
  created_at: string
}

const SELECT_COLUMNS = 'id, project_id, drawing_no, name, rev, file_path, created_at'

const PATCH_COLUMNS: Record<keyof DrawingPatch, string> = {
  name: 'name',
  rev: 'rev',
  filePath: 'file_path'
}

function mapRow(row: DrawingRow): Drawing {
  return {
    id: row.id,
    projectId: row.project_id,
    drawingNo: row.drawing_no,
    name: row.name,
    rev: row.rev,
    filePath: row.file_path,
    createdAt: row.created_at
  }
}

export function listByProject(projectId: string): Drawing[] {
  const rows = getDb()
    .prepare(`SELECT ${SELECT_COLUMNS} FROM drawings WHERE project_id = ? ORDER BY drawing_no ASC`)
    .all(projectId) as DrawingRow[]
  return rows.map(mapRow)
}

export function findById(id: string): Drawing | null {
  const row = getDb().prepare(`SELECT ${SELECT_COLUMNS} FROM drawings WHERE id = ?`).get(id) as DrawingRow | undefined
  return row ? mapRow(row) : null
}

/** 同一项目内图号唯一，避免一个图号对多份文件 */
export function existsByNo(projectId: string, drawingNo: string): boolean {
  const row = getDb()
    .prepare('SELECT 1 FROM drawings WHERE project_id = ? AND drawing_no = ? LIMIT 1')
    .get(projectId, drawingNo) as unknown
  return row !== undefined
}

export function insertDrawing(id: string, input: DrawingInput, createdAt: string): void {
  getDb()
    .prepare(
      `INSERT INTO drawings (id, project_id, drawing_no, name, rev, file_path, created_at)
       VALUES (@id, @projectId, @drawingNo, @name, @rev, @filePath, @createdAt)`
    )
    .run({
      id,
      projectId: input.projectId,
      drawingNo: input.drawingNo,
      name: input.name ?? null,
      rev: input.rev ?? null,
      filePath: input.filePath ?? null,
      createdAt
    })
}

export function applyPatch(id: string, patch: DrawingPatch): void {
  const keys = Object.keys(patch) as (keyof DrawingPatch)[]
  if (keys.length === 0) return
  const assignments: string[] = []
  const params: Record<string, string | null> = { id }
  for (const key of keys) {
    const value = patch[key]
    if (value === undefined) continue
    assignments.push(`${PATCH_COLUMNS[key]} = @${key}`)
    params[key] = value
  }
  if (assignments.length === 0) return
  getDb().prepare(`UPDATE drawings SET ${assignments.join(', ')} WHERE id = @id`).run(params)
}

/** 只删登记记录，不动磁盘上的图纸文件 */
export function removeDrawing(id: string): void {
  getDb().prepare('DELETE FROM drawings WHERE id = ?').run(id)
}
