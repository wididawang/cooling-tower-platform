import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { normalizeModelKey } from './modelKey'

export interface TowerModel {
  id: string
  modelCode: string
  normKey: string
  status: 'active' | 'merged' | 'retired'
  mergedInto: string | null
  note: string | null
  aliases: string[]
}

interface ModelRow {
  id: string
  model_code: string
  norm_key: string
  status: string
  merged_into: string | null
  note: string | null
}

interface ModelStateRow {
  id: string
  model_code: string
  status: string
  merged_into: string | null
}

interface AliasRow {
  model_id: string
  alias: string
}

function mapStatus(status: string): TowerModel['status'] {
  if (status === 'merged' || status === 'retired') return status
  return 'active'
}

function mapModel(row: ModelRow, aliases: string[]): TowerModel {
  return {
    id: row.id,
    modelCode: row.model_code,
    normKey: row.norm_key,
    status: mapStatus(row.status),
    mergedInto: row.merged_into,
    note: row.note,
    aliases
  }
}

/** 一次性把多个型号的别名查出来，避免列表里逐个查库 */
function aliasesFor(modelIds: string[]): Map<string, string[]> {
  const result = new Map<string, string[]>()
  if (modelIds.length === 0) return result
  const placeholders = modelIds.map(() => '?').join(',')
  const rows = getDb()
    .prepare(
      `SELECT model_id, alias FROM tower_aliases
       WHERE model_id IN (${placeholders})
       ORDER BY created_at, alias`
    )
    .all(...modelIds) as AliasRow[]
  for (const row of rows) {
    const list = result.get(row.model_id) ?? []
    list.push(row.alias)
    result.set(row.model_id, list)
  }
  return result
}

export function listModels(includeMerged = false): TowerModel[] {
  const rows = getDb()
    .prepare(
      `SELECT id, model_code, norm_key, status, merged_into, note
       FROM tower_models
       ${includeMerged ? '' : "WHERE status = 'active'"}
       ORDER BY norm_key`
    )
    .all() as ModelRow[]
  const aliases = aliasesFor(rows.map((row) => row.id))
  return rows.map((row) => mapModel(row, aliases.get(row.id) ?? []))
}

export function getModel(id: string): TowerModel | null {
  const row = getDb()
    .prepare(
      `SELECT id, model_code, norm_key, status, merged_into, note
       FROM tower_models WHERE id = ?`
    )
    .get(id) as ModelRow | undefined
  if (!row) return null
  const aliases = getDb()
    .prepare('SELECT alias FROM tower_aliases WHERE model_id = ? ORDER BY created_at, alias')
    .all(id) as { alias: string }[]
  return mapModel(
    row,
    aliases.map((item) => item.alias)
  )
}

export function resolveModelId(raw: string): string | null {
  const norm = normalizeModelKey(raw)
  if (!norm) return null
  const alias = getDb().prepare('SELECT model_id FROM tower_aliases WHERE norm_alias = ?').get(norm) as
    { model_id: string } | undefined
  if (!alias) return null

  let cursor = alias.model_id
  const seen = new Set<string>()
  for (let hop = 0; hop < 10; hop += 1) {
    if (seen.has(cursor)) return null
    seen.add(cursor)
    const model = getDb()
      .prepare('SELECT id, model_code, status, merged_into FROM tower_models WHERE id = ?')
      .get(cursor) as ModelStateRow | undefined
    if (!model) return null
    if (model.status === 'active') return model.id
    if (model.status === 'merged' && model.merged_into) {
      cursor = model.merged_into
      continue
    }
    return null
  }
  return null
}

export function upsertModel(input: { modelCode: string; note?: string | null }): TowerModel {
  const db = getDb()
  const modelCode = input.modelCode.trim()
  if (!modelCode) throw new AppError('型号不能为空')
  const normKey = normalizeModelKey(modelCode)
  if (!normKey) throw new AppError(`型号「${modelCode}」归一化后是空的，不能作为型号`)

  const existing = db.prepare('SELECT id FROM tower_models WHERE norm_key = ?').get(normKey) as
    { id: string } | undefined
  if (existing) throw new AppError(`型号「${modelCode}」已经存在`)

  const id = randomUUID()
  const now = new Date().toISOString()
  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO tower_models (id, model_code, norm_key, status, merged_into, note, created_at, updated_at)
       VALUES (?, ?, ?, 'active', NULL, ?, ?, ?)`
    ).run(id, modelCode, normKey, input.note?.trim() || null, now, now)
    db.prepare(
      `INSERT INTO tower_aliases (id, model_id, alias, norm_alias, source, created_at)
       VALUES (?, ?, ?, ?, 'self', ?)`
    ).run(randomUUID(), id, modelCode, normKey, now)
  })
  run()

  const model = getModel(id)
  if (!model) throw new AppError('型号刚写入就找不到了，请重试')
  return model
}

export function addAlias(modelId: string, alias: string, source = 'manual'): void {
  const db = getDb()
  const text = alias.trim()
  const norm = normalizeModelKey(text)
  if (!text || !norm) throw new AppError('这个写法归一化后是空的，不能作为别名')

  const model = db.prepare('SELECT id, model_code, status FROM tower_models WHERE id = ?').get(modelId) as
    ModelStateRow | undefined
  if (!model) throw new AppError('型号不存在，不能加别名')
  if (model.status !== 'active') throw new AppError(`型号「${model.model_code}」不是启用状态，不能加别名`)

  const existing = db
    .prepare(
      `SELECT a.model_id, m.model_code FROM tower_aliases a
       JOIN tower_models m ON m.id = a.model_id
       WHERE a.norm_alias = ?`
    )
    .get(norm) as { model_id: string; model_code: string } | undefined
  if (existing) {
    if (existing.model_id === modelId) return
    throw new AppError(`写法「${text}」已经属于型号「${existing.model_code}」，要合并两个型号用 mergeModels`)
  }

  db.prepare(
    `INSERT INTO tower_aliases (id, model_id, alias, norm_alias, source, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(randomUUID(), modelId, text, norm, source, new Date().toISOString())
}

export function mergeModels(fromId: string, toId: string): void {
  if (fromId === toId) throw new AppError('不能把型号合并到它自己')

  const db = getDb()
  const from = getModel(fromId)
  if (!from) throw new AppError('要合并的型号不存在')
  const to = getModel(toId)
  if (!to) throw new AppError('合并目标型号不存在')
  if (from.status !== 'active') {
    throw new AppError(`型号「${from.modelCode}」当前状态是 ${from.status}，只有启用中的型号能合并`)
  }
  if (to.status !== 'active') {
    throw new AppError(`目标型号「${to.modelCode}」当前状态是 ${to.status}，只有启用中的型号能接收合并`)
  }

  const now = new Date().toISOString()
  const run = db.transaction(() => {
    db.prepare('UPDATE tower_aliases SET model_id = ? WHERE model_id = ?').run(toId, fromId)
    for (const table of ['material_cards', 'materials', 'purchase_orders', 'purchase_items', 'cooling_products', 'technical_documents']) {
      db.prepare(`UPDATE ${table} SET model_id = ? WHERE model_id = ?`).run(toId, fromId)
    }
    db.prepare(`UPDATE tower_models SET status = 'merged', merged_into = ?, updated_at = ? WHERE id = ?`).run(
      toId,
      now,
      fromId
    )
  })
  run()
}
