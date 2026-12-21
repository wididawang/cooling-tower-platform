import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { normalizeModelKey } from './modelKey'
import { getModel, listModels } from './modelRepo'

export interface ModelMergeImpactRow {
  table: string
  label: string
  count: number
}

export interface ModelMergePreview {
  from: { id: string; modelCode: string; status: string }
  to: { id: string; modelCode: string; status: string }
  impacts: ModelMergeImpactRow[]
  totalRows: number
  aliasCount: number
  projectMentions: { towerType: number; towerGroups: number }
  sampleRowIds: { table: string; id: string }[]
}

export interface ModelReferenceSourceRow {
  table: string
  column: string
  label: string
  hasModelId: boolean
  nullable: boolean
  page: string
  importEntry: string
  totalRows: number
  missingModelId: number
  mergedRefs: number
  invalidFk: number
}

export interface ModelReferenceAudit {
  generatedAt: string
  sources: ModelReferenceSourceRow[]
  duplicateNormKeys: { normKey: string; modelIds: string[]; modelCodes: string[] }[]
  aliasConflicts: { normAlias: string; alias: string; modelCodes: string[] }[]
  mergedModels: { id: string; modelCode: string; mergedInto: string | null }[]
  projectsReadOnlyCandidates: { towerType: number; towerGroups: number; note: string }
}

export interface ModelMergeBatchRecord {
  id: string
  fromModelId: string
  fromModelCode: string
  toModelId: string
  toModelCode: string
  operator: string | null
  rolledBackAt: string | null
  note: string | null
  createdAt: string
  itemCount: number
  aliasCount: number
}

const MODELS_BY_ID_SQL = 'SELECT id, model_code, status, merged_into FROM tower_models WHERE id = ?'

/** 六个真实带 model_id 的业务来源；idColumn 是各表主键列名 */
export const MODEL_REF_TARGETS: { table: string; label: string; idColumn: string; rawColumn: string }[] = [
  { table: 'material_cards', label: '单台用料卡', idColumn: 'id', rawColumn: 'tower_model' },
  { table: 'materials', label: '单台用料明细', idColumn: 'id', rawColumn: 'tower_model' },
  { table: 'purchase_orders', label: '采购单', idColumn: 'id', rawColumn: 'model' },
  { table: 'purchase_items', label: '采购明细', idColumn: 'id', rawColumn: 'tower_model' },
  { table: 'cooling_products', label: '产品档案', idColumn: 'product_code', rawColumn: 'model_label' },
  { table: 'technical_documents', label: '技术文档', idColumn: 'id', rawColumn: 'product_model' }
]

function safeCount(sql: string, ...params: unknown[]): number {
  try {
    const row = getDb().prepare(sql).get(...params) as { n: number } | undefined
    return Number(row?.n ?? 0)
  } catch {
    return 0
  }
}

function projectMentionCounts(model: { modelCode: string; aliases: string[] }): { towerType: number; towerGroups: number } {
  const keys = new Set([normalizeModelKey(model.modelCode), ...model.aliases.map((alias) => normalizeModelKey(alias))].filter(Boolean))
  const rows = getDb().prepare('SELECT tower_type, tower_groups FROM projects WHERE deleted_at IS NULL').all() as {
    tower_type: string | null
    tower_groups: string | null
  }[]
  let towerType = 0
  let towerGroups = 0
  for (const row of rows) {
    const t = normalizeModelKey(row.tower_type ?? '')
    if (t && keys.has(t)) towerType += 1
    let groups: unknown = null
    try {
      groups = row.tower_groups ? JSON.parse(row.tower_groups) : null
    } catch {
      groups = null
    }
    const texts: string[] = []
    const collect = (value: unknown): void => {
      if (typeof value === 'string') texts.push(value)
      else if (Array.isArray(value)) value.forEach(collect)
      else if (value && typeof value === 'object') Object.values(value as Record<string, unknown>).forEach(collect)
    }
    collect(groups)
    if (texts.some((text) => keys.has(normalizeModelKey(text)))) towerGroups += 1
  }
  return { towerType, towerGroups }
}

export function previewMergeModels(fromId: string, toId: string): ModelMergePreview {
  if (fromId === toId) throw new AppError('不能把型号合并到它自己')
  const from = getModel(fromId)
  const to = getModel(toId)
  if (!from) throw new AppError('要合并的型号不存在')
  if (!to) throw new AppError('合并目标型号不存在')
  if (from.status !== 'active') throw new AppError(`型号「${from.modelCode}」当前状态是 ${from.status}，只有启用中的型号能合并`)
  if (to.status !== 'active') throw new AppError(`目标型号「${to.modelCode}」当前状态是 ${to.status}，只有启用中的型号能接收合并`)
  const db = getDb()
  const impacts: ModelMergeImpactRow[] = MODEL_REF_TARGETS.map((target) => ({
    table: target.table,
    label: target.label,
    count: safeCount(`SELECT COUNT(*) AS n FROM ${target.table} WHERE model_id = ?`, fromId)
  }))
  const aliasCount = safeCount('SELECT COUNT(*) AS n FROM tower_aliases WHERE model_id = ?', fromId)
  const sampleRowIds: { table: string; id: string }[] = []
  for (const target of MODEL_REF_TARGETS) {
    try {
      const rows = db
        .prepare(`SELECT ${target.idColumn} AS id FROM ${target.table} WHERE model_id = ? ORDER BY ${target.idColumn} LIMIT 3`)
        .all(fromId) as { id: string }[]
      rows.forEach((row) => sampleRowIds.push({ table: target.label, id: String(row.id) }))
    } catch {
      /* ignore */
    }
  }
  return {
    from: { id: from.id, modelCode: from.modelCode, status: from.status },
    to: { id: to.id, modelCode: to.modelCode, status: to.status },
    impacts,
    totalRows: impacts.reduce((sum, item) => sum + item.count, 0),
    aliasCount,
    projectMentions: projectMentionCounts(from),
    sampleRowIds
  }
}

/** 带审计批次的型号合并：每个受影响行/别名写入 before/after 映射，事务结束后抽样校验无残留 */
export function mergeModelsAudited(fromId: string, toId: string, operator?: string | null, note?: string | null): ModelMergeBatchRecord {
  const preview = previewMergeModels(fromId, toId)
  const db = getDb()
  const now = new Date().toISOString()
  const batchId = randomUUID()
  const op = operator?.trim() || '本机操作人'
  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO model_merge_batches (id, from_model_id, from_model_code, to_model_id, to_model_code, operator, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(batchId, fromId, preview.from.modelCode, toId, preview.to.modelCode, op, note?.trim() || null, now)

    const aliasRows = db.prepare('SELECT id, model_id FROM tower_aliases WHERE model_id = ?').all(fromId) as { id: string; model_id: string }[]
    for (const alias of aliasRows) {
      db.prepare('UPDATE tower_aliases SET model_id = ? WHERE id = ?').run(toId, alias.id)
      db.prepare('INSERT INTO model_merge_aliases (batch_id, alias_id, old_model_id, new_model_id, created_at) VALUES (?, ?, ?, ?, ?)').run(batchId, alias.id, fromId, toId, now)
    }

    for (const target of MODEL_REF_TARGETS) {
      let rows: { id: string; model_id: string | null }[] = []
      try {
        rows = db
          .prepare(`SELECT ${target.idColumn} AS id, model_id FROM ${target.table} WHERE model_id = ?`)
          .all(fromId) as { id: string; model_id: string | null }[]
      } catch {
        continue
      }
      for (const row of rows) {
        db.prepare(`UPDATE ${target.table} SET model_id = ? WHERE ${target.idColumn} = ?`).run(toId, row.id)
        db.prepare(
          'INSERT INTO model_merge_items (batch_id, table_name, row_id, old_model_id, new_model_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(batchId, target.table, String(row.id), row.model_id, toId, now)
        db.prepare(
          `INSERT INTO audit_events (entity_type, entity_id, action, changed_fields, before_json, after_json, source_module, operator, created_at)
           VALUES (?, ?, 'model_merge', 'model_id,batch_id', ?, ?, 'models', ?, ?)`
        ).run(target.table, String(row.id), JSON.stringify({ model_id: row.model_id }), JSON.stringify({ model_id: toId, batch_id: batchId, from_model: preview.from.modelCode, to_model: preview.to.modelCode }), op, now)
      }
    }
    db.prepare("UPDATE tower_models SET status = 'merged', merged_into = ?, updated_at = ? WHERE id = ?").run(toId, now, fromId)
  })
  run()

  // 合并后抽样校验：六个来源都不应再有指向 fromId 的 model_id
  for (const target of MODEL_REF_TARGETS) {
    const remaining = safeCount(`SELECT COUNT(*) AS n FROM ${target.table} WHERE model_id = ?`, fromId)
    if (remaining > 0) {
      throw new AppError(`合并后校验失败：${target.label}仍有 ${remaining} 条指向「${preview.from.modelCode}」，请使用批次回滚`)
    }
  }
  return listMergeBatches(50).find((item) => item.id === batchId) as ModelMergeBatchRecord
}

export function listMergeBatches(limit = 30): ModelMergeBatchRecord[] {
  const safe = Math.min(Math.max(Math.trunc(limit), 1), 100)
  const rows = getDb()
    .prepare(
      `SELECT b.*, 
        (SELECT COUNT(*) FROM model_merge_items i WHERE i.batch_id = b.id) AS item_count,
        (SELECT COUNT(*) FROM model_merge_aliases a WHERE a.batch_id = b.id) AS alias_count
       FROM model_merge_batches b ORDER BY b.created_at DESC LIMIT ?`
    )
    .all(safe) as unknown as {
    id: string
    from_model_id: string
    from_model_code: string
    to_model_id: string
    to_model_code: string
    operator: string | null
    rolled_back_at: string | null
    note: string | null
    created_at: string
    item_count: number
    alias_count: number
  }[]
  return rows.map((row) => ({
    id: row.id,
    fromModelId: row.from_model_id,
    fromModelCode: row.from_model_code,
    toModelId: row.to_model_id,
    toModelCode: row.to_model_code,
    operator: row.operator,
    rolledBackAt: row.rolled_back_at,
    note: row.note,
    createdAt: row.created_at,
    itemCount: Number(row.item_count),
    aliasCount: Number(row.alias_count)
  }))
}

/** 按批次回滚合并：只恢复当前仍指向目标型号的行，避免覆盖合并后的新一轮人工修改 */
export function rollbackMergeBatch(batchId: string, now: Date = new Date()): { restoredRows: number; restoredAliases: number; skipped: number; modelRestored: boolean } {
  const db = getDb()
  const nowIso = now.toISOString()
  const batch = db.prepare('SELECT * FROM model_merge_batches WHERE id = ?').get(batchId) as
    { id: string; from_model_id: string; to_model_id: string; rolled_back_at: string | null } | undefined
  if (!batch) throw new AppError('合并批次不存在')
  if (batch.rolled_back_at) throw new AppError('这个合并批次已经回滚过了')
  const fromModel = db.prepare(MODELS_BY_ID_SQL).get(batch.from_model_id) as { id: string; status: string; merged_into: string | null } | undefined
  if (!fromModel) throw new AppError('原型号记录已不存在，无法回滚')
  let restoredRows = 0
  let restoredAliases = 0
  let skipped = 0
  const idColumns: Record<string, string> = Object.fromEntries(MODEL_REF_TARGETS.map((target) => [target.table, target.idColumn]))
  const run = db.transaction(() => {
    const items = db.prepare('SELECT * FROM model_merge_items WHERE batch_id = ? ORDER BY id').all(batchId) as unknown as {
      table_name: string
      row_id: string
      old_model_id: string | null
      new_model_id: string
    }[]
    for (const item of items) {
      const idColumn = idColumns[item.table_name]
      if (!idColumn) {
        skipped += 1
        continue
      }
      const current = db.prepare(`SELECT model_id FROM ${item.table_name} WHERE ${idColumn} = ?`).get(item.row_id) as { model_id: string | null } | undefined
      if (!current || String(current.model_id ?? '') !== String(item.new_model_id)) {
        skipped += 1
        continue
      }
      db.prepare(`UPDATE ${item.table_name} SET model_id = ? WHERE ${idColumn} = ?`).run(item.old_model_id, item.row_id)
      db.prepare(
        `INSERT INTO audit_events (entity_type, entity_id, action, changed_fields, before_json, after_json, source_module, operator, created_at)
         VALUES (?, ?, 'model_merge_rollback', 'model_id,batch_id', ?, ?, 'models', 'local', ?)`
      ).run(item.table_name, item.row_id, JSON.stringify({ model_id: item.new_model_id }), JSON.stringify({ model_id: item.old_model_id, batch_id: batchId }), nowIso)
      restoredRows += 1
    }
    const aliases = db.prepare('SELECT * FROM model_merge_aliases WHERE batch_id = ? ORDER BY id').all(batchId) as unknown as {
      alias_id: string
      old_model_id: string
      new_model_id: string
    }[]
    for (const alias of aliases) {
      const current = db.prepare('SELECT model_id FROM tower_aliases WHERE id = ?').get(alias.alias_id) as { model_id: string } | undefined
      if (!current) {
        skipped += 1
        continue
      }
      if (current.model_id !== alias.new_model_id) {
        skipped += 1
        continue
      }
      db.prepare('UPDATE tower_aliases SET model_id = ? WHERE id = ?').run(alias.old_model_id, alias.alias_id)
      restoredAliases += 1
    }
    db.prepare("UPDATE tower_models SET status = 'active', merged_into = NULL, updated_at = ? WHERE id = ?").run(nowIso, batch.from_model_id)
    db.prepare('UPDATE model_merge_batches SET rolled_back_at = ? WHERE id = ?').run(nowIso, batchId)
  })
  run()
  return { restoredRows, restoredAliases, skipped, modelRestored: fromModel.status === 'merged' }
}

/** 型号引用完整性报表：只读检查，不自动修改数据 */
export function buildModelReferenceAudit(now: Date = new Date()): ModelReferenceAudit {
  const db = getDb()
  const sources: ModelReferenceSourceRow[] = [
    {
      table: 'projects.tower_type',
      column: 'tower_type',
      label: '项目台账·塔型文本（只读候选，无 model_id）',
      hasModelId: false,
      nullable: true,
      page: '项目台账 / 项目详情',
      importEntry: '无',
      totalRows: safeCount("SELECT COUNT(*) AS n FROM projects WHERE deleted_at IS NULL AND tower_type IS NOT NULL AND TRIM(tower_type) <> ''"),
      missingModelId: 0,
      mergedRefs: 0,
      invalidFk: 0
    },
    {
      table: 'projects.tower_groups',
      column: 'tower_groups',
      label: '项目台账·塔型分组文本（只读候选，无 model_id）',
      hasModelId: false,
      nullable: true,
      page: '项目台账 / 项目详情',
      importEntry: '无',
      totalRows: safeCount("SELECT COUNT(*) AS n FROM projects WHERE deleted_at IS NULL AND tower_groups IS NOT NULL AND TRIM(tower_groups) <> ''"),
      missingModelId: 0,
      mergedRefs: 0,
      invalidFk: 0
    }
  ]
  for (const target of MODEL_REF_TARGETS) {
    let totalRows = 0
    let missingModelId = 0
    let mergedRefs = 0
    let invalidFk = 0
    try {
      totalRows = safeCount(`SELECT COUNT(*) AS n FROM ${target.table}`)
      missingModelId = safeCount(
        `SELECT COUNT(*) AS n FROM ${target.table} WHERE (model_id IS NULL OR TRIM(model_id) = '') AND ${target.rawColumn} IS NOT NULL AND TRIM(${target.rawColumn}) <> ''`
      )
      mergedRefs = safeCount(
        `SELECT COUNT(*) AS n FROM ${target.table} t JOIN tower_models m ON m.id = t.model_id WHERE m.status = 'merged'`
      )
      invalidFk = safeCount(
        `SELECT COUNT(*) AS n FROM ${target.table} t LEFT JOIN tower_models m ON m.id = t.model_id WHERE t.model_id IS NOT NULL AND TRIM(t.model_id) <> '' AND m.id IS NULL`
      )
    } catch {
      /* 表不存在时按 0 处理 */
    }
    const meta: Record<string, { page: string; importEntry: string; nullable: boolean }> = {
      material_cards: { page: '单台用料 / 用料卡', importEntry: 'Excel 导入', nullable: true },
      materials: { page: '单台用料明细', importEntry: 'Excel / 采购清单生成', nullable: true },
      purchase_orders: { page: '采购清单 / 采购单', importEntry: '采购单导入', nullable: true },
      purchase_items: { page: '采购清单明细', importEntry: '单台用料生成', nullable: true },
      cooling_products: { page: '产品技术数据库', importEntry: '产品 Excel 导入', nullable: true },
      technical_documents: { page: '技术资料管理', importEntry: '技术档案登记', nullable: true }
    }
    const extra = meta[target.table] ?? { page: '', importEntry: '', nullable: true }
    sources.push({
      table: target.table,
      column: target.rawColumn,
      label: target.label,
      hasModelId: true,
      nullable: extra.nullable,
      page: extra.page,
      importEntry: extra.importEntry,
      totalRows,
      missingModelId,
      mergedRefs,
      invalidFk
    })
  }
  const dupRows = db
    .prepare(
      `SELECT norm_key, GROUP_CONCAT(id) AS ids, GROUP_CONCAT(model_code) AS codes
       FROM tower_models GROUP BY norm_key HAVING COUNT(*) > 1`
    )
    .all() as { norm_key: string; ids: string; codes: string }[]
  const aliasRows = db
    .prepare(
      `SELECT a.norm_alias, GROUP_CONCAT(a.alias) AS aliases, GROUP_CONCAT(m.model_code) AS codes, COUNT(DISTINCT a.model_id) AS n
       FROM tower_aliases a JOIN tower_models m ON m.id = a.model_id
       GROUP BY a.norm_alias HAVING n > 1`
    )
    .all() as { norm_alias: string; aliases: string; codes: string; n: number }[]
  const merged = db
    .prepare("SELECT id, model_code, merged_into FROM tower_models WHERE status = 'merged' ORDER BY model_code")
    .all() as { id: string; model_code: string; merged_into: string | null }[]
  const models = listModels(true)
  const candidateModels = models.filter((model) => model.status === 'active')
  const counts = candidateModels.map((model) => projectMentionCounts(model))
  return {
    generatedAt: now.toISOString(),
    sources,
    duplicateNormKeys: dupRows.map((row) => ({ normKey: row.norm_key, modelIds: String(row.ids).split(','), modelCodes: String(row.codes).split(',') })),
    aliasConflicts: aliasRows.map((row) => ({ normAlias: row.norm_alias, alias: row.aliases, modelCodes: row.codes.split(',') })),
    mergedModels: merged.map((row) => ({ id: row.id, modelCode: row.model_code, mergedInto: row.merged_into })),
    projectsReadOnlyCandidates: {
      towerType: counts.reduce((sum, item) => sum + item.towerType, 0),
      towerGroups: counts.reduce((sum, item) => sum + item.towerGroups, 0),
      note: '项目台账的塔型文本只做只读扫描候选展示，不自动回填、不自动合并；已确认塔型与产品型号为两个实体。'
    }
  }
}