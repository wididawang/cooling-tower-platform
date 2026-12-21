import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import { normalizeModelKey } from './modelKey'
import { getModel, listModels, upsertModel } from './modelRepo'

export interface ModelReferenceCounts {
  materialCards: number
  materials: number
  purchaseOrders: number
  purchaseItems: number
  coolingProducts: number
  technicalDocuments: number
  total: number
}

function safeCount(sql: string, id: string): number {
  try {
    const row = getDb().prepare(sql).get(id) as { n: number } | undefined
    return Number(row?.n ?? 0)
  } catch {
    return 0
  }
}

export function countModelReferences(modelId: string): ModelReferenceCounts {
  const counts = {
    materialCards: safeCount('SELECT COUNT(*) AS n FROM material_cards WHERE model_id = ?', modelId),
    materials: safeCount('SELECT COUNT(*) AS n FROM materials WHERE model_id = ?', modelId),
    purchaseOrders: safeCount('SELECT COUNT(*) AS n FROM purchase_orders WHERE model_id = ?', modelId),
    purchaseItems: safeCount('SELECT COUNT(*) AS n FROM purchase_items WHERE model_id = ?', modelId),
    coolingProducts: safeCount('SELECT COUNT(*) AS n FROM cooling_products WHERE model_id = ?', modelId),
    technicalDocuments: safeCount('SELECT COUNT(*) AS n FROM technical_documents WHERE model_id = ?', modelId)
  }
  return { ...counts, total: Object.values(counts).reduce((sum, value) => sum + value, 0) }
}

export interface ModelCandidateGroup {
  normKey: string
  rawTexts: string[]
  occurrences: number
  sources: { table: string; label: string; count: number }[]
  suggestedModelId: string | null
  suggestedModelCode: string | null
  reason: 'alias' | 'same_norm_new' | 'unresolved'
}

interface SourceSpec {
  table: string
  column: string
  label: string
  extra?: string
}

/** 只读扫描：按原文本统计，不修改任何业务表；同归一化键的冲突绝不自动合并 */
export function scanModelCandidates(): ModelCandidateGroup[] {
  const db = getDb()
  const sources: SourceSpec[] = [
    { table: 'material_cards', column: 'tower_model', label: '单台用料卡', extra: 'deleted_at IS NULL' },
    { table: 'materials', column: 'tower_model', label: '单台用料明细' },
    { table: 'purchase_orders', column: 'model', label: '采购单' },
    { table: 'purchase_items', column: 'tower_model', label: '采购明细' },
    { table: 'cooling_products', column: 'model_label', label: '产品档案' },
    { table: 'technical_documents', column: 'product_model', label: '技术文档' }
  ]
  const models = listModels(true)
  const modelById = new Map(models.map((model) => [model.id, model]))
  const aliasToModel = new Map<string, string>()
  for (const model of models) {
    aliasToModel.set(model.normKey, model.id)
    for (const alias of model.aliases) aliasToModel.set(normalizeModelKey(alias), model.id)
  }
  const groups = new Map<string, ModelCandidateGroup>()
  for (const source of sources) {
    let rows: { raw: string | null; n: number }[] = []
    try {
      rows = db
        .prepare(
          `SELECT ${source.column} AS raw, COUNT(*) AS n FROM ${source.table}
           WHERE ${source.column} IS NOT NULL AND TRIM(${source.column}) <> ''${source.extra ? ` AND ${source.extra}` : ''}
           GROUP BY ${source.column}`
        )
        .all() as { raw: string | null; n: number }[]
    } catch {
      continue
    }
    for (const row of rows) {
      const raw = (row.raw ?? '').trim()
      if (!raw) continue
      const normKey = normalizeModelKey(raw)
      if (!normKey) continue
      const linked = db
        .prepare(`SELECT COUNT(*) AS n FROM ${source.table} WHERE TRIM(${source.column}) = ? AND model_id IS NOT NULL`)
        .get(raw) as { n: number }
      const unresolved = Number(row.n) - Number(linked?.n ?? 0)
      if (unresolved <= 0) continue
      let group = groups.get(normKey)
      if (!group) {
        const direct = models.find((model) => model.status === 'active' && model.normKey === normKey)
        const aliasId = aliasToModel.get(normKey)
        const aliasModel = aliasId ? modelById.get(aliasId) : undefined
        const target =
          direct ?? (aliasModel?.status === 'merged' && aliasModel.mergedInto ? modelById.get(aliasModel.mergedInto) : aliasModel)
        group = {
          normKey,
          rawTexts: [],
          occurrences: 0,
          sources: [],
          suggestedModelId: target?.status === 'active' ? target.id : null,
          suggestedModelCode: target?.status === 'active' ? target.modelCode : null,
          reason: target?.status === 'active' && target.normKey !== normKey ? 'alias' : direct ? 'same_norm_new' : 'unresolved'
        }
        groups.set(normKey, group)
      }
      if (!group.rawTexts.includes(raw)) group.rawTexts.push(raw)
      group.occurrences += unresolved
      const existingSource = group.sources.find((item) => item.table === source.table)
      if (existingSource) existingSource.count += unresolved
      else group.sources.push({ table: source.table, label: source.label, count: unresolved })
    }
  }
  return Array.from(groups.values()).sort((a, b) => b.occurrences - a.occurrences || a.normKey.localeCompare(b.normKey))
}

/** 只读扫描项目台账的塔型文本（projects.tower_type / tower_groups），只给治理候选，不回填、不自动合并 */
export function scanProjectModelCandidates(): ModelCandidateGroup[] {
  const db = getDb()
  const models = listModels(true)
  const byKey = new Map<string, (typeof models)[number]>()
  for (const model of models) {
    if (model.status !== 'active') continue
    byKey.set(model.normKey, model)
    for (const alias of model.aliases) byKey.set(normalizeModelKey(alias), model)
  }
  const groups = new Map<string, ModelCandidateGroup>()
  const rows = db.prepare('SELECT tower_type, tower_groups FROM projects WHERE deleted_at IS NULL').all() as {
    tower_type: string | null
    tower_groups: string | null
  }[]
  const add = (raw: string | null | undefined, sourceLabel: string, table: string): void => {
    const text = (raw ?? '').trim()
    if (!text) return
    const normKey = normalizeModelKey(text)
    if (!normKey) return
    const model = byKey.get(normKey)
    let group = groups.get(normKey)
    if (!group) {
      group = {
        normKey,
        rawTexts: [],
        occurrences: 0,
        sources: [],
        suggestedModelId: model?.id ?? null,
        suggestedModelCode: model?.modelCode ?? null,
        reason: model ? 'same_norm_new' : 'unresolved'
      }
      groups.set(normKey, group)
    }
    if (!group.rawTexts.includes(text)) group.rawTexts.push(text)
    group.occurrences += 1
    const existing = group.sources.find((item) => item.table === table)
    if (existing) existing.count += 1
    else group.sources.push({ table, label: sourceLabel, count: 1 })
  }
  for (const row of rows) {
    add(row.tower_type, '项目塔型', 'projects.tower_type')
    if (!row.tower_groups) continue
    try {
      const parsed: unknown = JSON.parse(row.tower_groups)
      const collect = (value: unknown): void => {
        if (typeof value === 'string') add(value, '项目塔型分组', 'projects.tower_groups')
        else if (Array.isArray(value)) value.forEach(collect)
        else if (value && typeof value === 'object') {
          const record = value as Record<string, unknown>
          if (typeof record.model === 'string') add(record.model, '项目塔型分组', 'projects.tower_groups')
          else if (typeof record.towerType === 'string') add(record.towerType, '项目塔型分组', 'projects.tower_groups')
          Object.values(record).forEach((item) => {
            if (Array.isArray(item) || (item && typeof item === 'object')) collect(item)
          })
        }
      }
      collect(parsed)
    } catch {
      add(row.tower_groups, '项目塔型分组', 'projects.tower_groups')
    }
  }
  return Array.from(groups.values()).sort((a, b) => b.occurrences - a.occurrences || a.normKey.localeCompare(b.normKey))
}

export interface ModelBackfillDecision {
  rawText: string
  modelId?: string | null
  createModelCode?: string | null
}

export interface ModelBackfillResult {
  batchId: string
  createdModels: string[]
  updatedRows: number
  skipped: { rawText: string; reason: string }[]
}

/** 人工确认后的回填：事务内执行；原文本保留，实际旧 model_id 写入批次明细，可按批次回滚 */
export function backfillModelLinks(decisions: ModelBackfillDecision[], now: Date = new Date()): ModelBackfillResult {
  const db = getDb()
  const nowIso = now.toISOString()
  const batchId = randomUUID()
  const createdModels: string[] = []
  const skipped: { rawText: string; reason: string }[] = []
  let updatedRows = 0
  const targets: { table: string; column: string; idColumn: string }[] = [
    { table: 'material_cards', column: 'tower_model', idColumn: 'id' },
    { table: 'materials', column: 'tower_model', idColumn: 'id' },
    { table: 'purchase_orders', column: 'model', idColumn: 'id' },
    { table: 'purchase_items', column: 'tower_model', idColumn: 'id' },
    { table: 'cooling_products', column: 'model_label', idColumn: 'product_code' },
    { table: 'technical_documents', column: 'product_model', idColumn: 'id' }
  ]
  const run = db.transaction(() => {
    db.prepare('INSERT INTO model_backfill_batches (id, operator, created_at, note) VALUES (?, ?, ?, ?)').run(batchId, 'local', nowIso, `人工确认回填 ${decisions.length} 项`)
    for (const decision of decisions) {
      const raw = decision.rawText.trim()
      if (!raw) continue
      let modelId = decision.modelId?.trim() || null
      if (!modelId && decision.createModelCode?.trim()) {
        try {
          modelId = upsertModel({ modelCode: decision.createModelCode.trim() }).id
          createdModels.push(decision.createModelCode.trim())
        } catch (error) {
          skipped.push({ rawText: raw, reason: error instanceof Error ? error.message : '新建型号失败' })
          continue
        }
      }
      if (!modelId) {
        skipped.push({ rawText: raw, reason: '未指定目标型号或新标准型号，已跳过' })
        continue
      }
      const model = getModel(modelId)
      if (!model || model.status !== 'active') {
        skipped.push({ rawText: raw, reason: '目标型号不存在或已停用' })
        continue
      }
      for (const target of targets) {
        let rows: { id: string; old_model_id: string | null }[] = []
        try {
          rows = db
            .prepare(`SELECT ${target.idColumn} AS id, model_id AS old_model_id FROM ${target.table} WHERE TRIM(${target.column}) = ?`)
            .all(raw) as { id: string; old_model_id: string | null }[]
        } catch {
          continue
        }
        for (const row of rows) {
          if (row.old_model_id === model.id) continue
          db.prepare(`UPDATE ${target.table} SET model_id = ? WHERE ${target.idColumn} = ?`).run(model.id, row.id)
          db.prepare(
            'INSERT INTO model_backfill_items (batch_id, table_name, row_id, old_model_id, new_model_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
          ).run(batchId, target.table, String(row.id), row.old_model_id, model.id, nowIso)
          db.prepare(
            `INSERT INTO audit_events (entity_type, entity_id, action, changed_fields, before_json, after_json, source_module, operator, created_at)
             VALUES (?, ?, 'model_backfill', ?, ?, ?, 'models', 'local', ?)`
          ).run(
            target.table,
            String(row.id),
            `${target.column},model_id,batch_id`,
            JSON.stringify({ [target.column]: raw, model_id: row.old_model_id }),
            JSON.stringify({ [target.column]: raw, model_id: model.id, model_code: model.modelCode, batchId }),
            nowIso
          )
          updatedRows += 1
        }
      }
    }
  })
  run()
  return { batchId, createdModels, updatedRows, skipped }
}

export interface ModelBackfillBatch {
  id: string
  operator: string | null
  createdAt: string
  rolledBackAt: string | null
  note: string | null
  itemCount: number
}

export function listModelBackfillBatches(limit = 20): ModelBackfillBatch[] {
  const safe = Math.min(Math.max(Math.trunc(limit), 1), 100)
  const rows = getDb()
    .prepare(
      `SELECT b.id, b.operator, b.created_at, b.rolled_back_at, b.note, COUNT(i.id) AS item_count
       FROM model_backfill_batches b LEFT JOIN model_backfill_items i ON i.batch_id = b.id
       GROUP BY b.id ORDER BY b.created_at DESC LIMIT ?`
    )
    .all(safe) as unknown as { id: string; operator: string | null; created_at: string; rolled_back_at: string | null; note: string | null; item_count: number }[]
  return rows.map((row) => ({ id: row.id, operator: row.operator, createdAt: row.created_at, rolledBackAt: row.rolled_back_at, note: row.note, itemCount: Number(row.item_count) }))
}

/** 按批次回滚 model_id：只回滚当前值仍等于该批次新值的行，避免覆盖之后的人工修改 */
export function rollbackModelBatch(batchId: string, now: Date = new Date()): { restored: number; skipped: number } {
  const db = getDb()
  const nowIso = now.toISOString()
  const allowed: Record<string, string> = {
    material_cards: 'id',
    materials: 'id',
    purchase_orders: 'id',
    purchase_items: 'id',
    cooling_products: 'product_code',
    technical_documents: 'id'
  }
  let restored = 0
  let skipped = 0
  const run = db.transaction(() => {
    const batch = db.prepare('SELECT id, rolled_back_at FROM model_backfill_batches WHERE id = ?').get(batchId) as { id: string; rolled_back_at: string | null } | undefined
    if (!batch) throw new Error('回填批次不存在')
    if (batch.rolled_back_at) throw new Error('这个批次已经回滚过了')
    const items = db.prepare('SELECT * FROM model_backfill_items WHERE batch_id = ? ORDER BY id').all(batchId) as unknown as {
      table_name: string
      row_id: string
      old_model_id: string | null
      new_model_id: string
    }[]
    for (const item of items) {
      const idColumn = allowed[item.table_name]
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
         VALUES (?, ?, 'model_rollback', 'model_id,batch_id', ?, ?, 'models', 'local', ?)`
      ).run(item.table_name, item.row_id, JSON.stringify({ model_id: item.new_model_id }), JSON.stringify({ model_id: item.old_model_id, batchId }), nowIso)
      restored += 1
    }
    db.prepare('UPDATE model_backfill_batches SET rolled_back_at = ? WHERE id = ?').run(nowIso, batchId)
  })
  run()
  return { restored, skipped }
}

/** 导出候选映射表（CSV 文本，带 BOM，Excel 可直接打开） */
export function exportModelCandidatesCsv(): string {
  const esc = (value: string): string => `"${value.replace(/"/g, '""')}"`
  const lines = ['rawTexts,occurrences,suggestedModelCode,reason,normKey']
  for (const group of scanModelCandidates()) {
    lines.push([esc(group.rawTexts.join(' | ')), String(group.occurrences), esc(group.suggestedModelCode ?? ''), group.reason, esc(group.normKey)].join(','))
  }
  return '\ufeff' + lines.join('\r\n')
}

/** 从 CSV 导入映射：表头 rawText,targetModelCode；目标型号必须已存在且启用，否则跳过 */
export function importModelMappingsCsv(text: string, now: Date = new Date()): ModelBackfillResult {
  const lines = text.replace(/^\ufeff/, '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (lines.length < 2) throw new Error('CSV 没有可导入的映射行')
  const header = lines[0].split(',').map((cell) => cell.trim().toLowerCase())
  const rawIdx = header.findIndex((cell) => cell === 'rawtext' || cell === 'raw_text' || cell === 'rawtexts')
  const codeIdx = header.findIndex((cell) => cell === 'targetmodelcode' || cell === 'modelcode' || cell === 'model_code')
  if (rawIdx < 0 || codeIdx < 0) throw new Error('CSV 表头需要 rawText,targetModelCode')
  const parseLine = (line: string): string[] => {
    const cells: string[] = []
    let current = ''
    let quoted = false
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') {
          current += '"'
          i += 1
        } else quoted = !quoted
      } else if (ch === ',' && !quoted) {
        cells.push(current)
        current = ''
      } else current += ch
    }
    cells.push(current)
    return cells
  }
  const models = listModels(false)
  const byCode = new Map(models.map((model) => [normalizeModelKey(model.modelCode), model]))
  const decisions: ModelBackfillDecision[] = []
  const skipped: { rawText: string; reason: string }[] = []
  for (const line of lines.slice(1)) {
    const cells = parseLine(line)
    const raw = (cells[rawIdx] ?? '').trim()
    const code = (cells[codeIdx] ?? '').trim()
    if (!raw) continue
    const model = byCode.get(normalizeModelKey(code))
    if (!model) {
      skipped.push({ rawText: raw, reason: `目标型号「${code || '空'}」不存在或未启用` })
      continue
    }
    decisions.push({ rawText: raw, modelId: model.id })
  }
  if (decisions.length === 0) {
    const failed = new Set(skipped.map((item) => item.rawText))
    if (failed.size === 0) throw new Error('CSV 没有可导入的映射行')
    throw new Error(`没有可导入的有效行：${skipped[0]?.reason ?? '请检查 targetModelCode'}`)
  }
  const result = backfillModelLinks(decisions, now)
  result.skipped.push(...skipped)
  return result
}
