import { getDb } from '@main/db'

/** 写一条审计事件。调用方必须在本业务事务内调用，保证业务写入与审计同成败。 */
export function audit(
  entityType: string,
  entityId: string,
  action: string,
  sourceModule: string,
  before: Record<string, unknown> | null = null,
  after: Record<string, unknown> | null = null,
  nowIso: string = new Date().toISOString()
): void {
  let changedFields: string[] = []
  if (before && after) {
    changedFields = Object.keys(after).filter((key) => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null))
  } else if (after) {
    changedFields = Object.keys(after)
  }
  getDb()
    .prepare(
      `INSERT INTO audit_events (entity_type, entity_id, action, changed_fields, before_json, after_json, source_module, operator, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'local', ?)`
    )
    .run(
      entityType,
      entityId,
      action,
      changedFields.length ? changedFields.join(',') : null,
      before ? JSON.stringify(before) : null,
      after ? JSON.stringify(after) : null,
      sourceModule,
      nowIso
    )
}

export interface AuditEventRow {
  id: number
  entityType: string
  entityId: string
  action: string
  changedFields: string[]
  before: unknown
  after: unknown
  sourceModule: string
  operator: string | null
  createdAt: string
}

export function listAuditEvents(filter: { entityType?: string; entityId?: string; limit?: number } = {}): AuditEventRow[] {
  const where: string[] = []
  const params: unknown[] = []
  if (filter.entityType) {
    where.push('entity_type = ?')
    params.push(filter.entityType)
  }
  if (filter.entityId) {
    where.push('entity_id = ?')
    params.push(filter.entityId)
  }
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500)
  const rows = getDb()
    .prepare(
      `SELECT * FROM audit_events ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`
    )
    .all(...params, limit) as unknown as {
    id: number
    entity_type: string
    entity_id: string
    action: string
    changed_fields: string | null
    before_json: string | null
    after_json: string | null
    source_module: string
    operator: string | null
    created_at: string
  }[]
  const parse = (text: string | null): unknown => {
    if (!text) return null
    try {
      return JSON.parse(text)
    } catch {
      return null
    }
  }
  return rows.map((row) => ({
    id: row.id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    action: row.action,
    changedFields: row.changed_fields ? row.changed_fields.split(',') : [],
    before: parse(row.before_json),
    after: parse(row.after_json),
    sourceModule: row.source_module,
    operator: row.operator,
    createdAt: row.created_at
  }))
}