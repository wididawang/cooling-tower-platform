import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { normalizeCategory, qtyProblem } from '@shared/categories'
import { guessCardKind } from '@features/engineering/domain/modelRules'
import type {
  MaterialImportApplyResult,
  MaterialImportApproveInput,
  MaterialImportBatch,
  MaterialImportBatchDetail,
  MaterialImportCreateResult,
  MaterialImportDiff,
  MaterialImportDiffRow,
  MaterialImportRejectInput,
  MaterialImportStagingRow,
  MaterialImportStatus
} from '@features/materialImport/types'

/**
 * 待审核通道（0049）：豆包数据进门闸门。
 *
 * 流程：豆包 JSON → 校验（整批拒绝并给错误清单）→ 落暂存 pending →
 * 差异报告（暂存 vs 现行用料卡）→ approve 同事务全量替换该型号用料卡
 * 并写 audit_events / reject 只改状态留痕。
 * 豆包数据在 approve 之前绝不进 materials（权威源不污染）。
 */

type Db = ReturnType<typeof getDb>

function nowIso(): string {
  return new Date().toISOString()
}

/** 型号归一键：去全部空格 + 大写（大小写不敏感唯一） */
export function normalizeModelCode(modelCode: string): string {
  return modelCode.replace(/\s+/g, '').toUpperCase()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

// ---------- 豆包 JSON 校验 ----------

interface NormalizedRow {
  rowNo: number
  category: string
  name: string | null
  spec: string
  qtyPerTower: number | null
  qtyBlank: boolean
  unit: string
  note: string | null
  sourceRef: string
  confidence: string
  raw: Record<string, unknown>
}

interface NormalizedImport {
  modelCode: string
  source: string
  towerKind: string | null
  note: string | null
  rows: NormalizedRow[]
}

const CONFIDENCE_ALIAS: Record<string, string> = {
  高: '高',
  中: '中',
  低: '低',
  high: '高',
  medium: '中',
  low: '低'
}

function normalizeTowerKind(value: unknown): string | null {
  const text = textOf(value)
  if (!text) return null
  if (text === 'closed' || text === '闭式') return 'closed'
  if (text === 'open' || text === '开式') return 'open'
  return null
}

/**
 * 按《给豆包的整理规范》校验：modelCode 必填、单台口径、用量可空须标记
 * qty_blank、不猜数（分类/规格/单位缺失即拒绝）、每条带来源与置信度。
 * 任一错误整批拒绝，errors 为完整清单（逐行定位），不做部分导入。
 */
export function validateMaterialImport(input: unknown): { errors: string[]; data: NormalizedImport | null } {
  const errors: string[] = []
  if (!isRecord(input)) return { errors: ['导入内容必须是 JSON 对象'], data: null }

  const modelCodeRaw = textOf(input.modelCode ?? input.model_code ?? input['型号'])
  const modelCode = modelCodeRaw.replace(/\s+/g, '')
  if (!modelCode) errors.push('缺少 modelCode（型号）')
  else if (modelCode.length > 64) errors.push(`modelCode 过长（${modelCode.length} 字符，上限 64）`)

  const source = textOf(input.source) || 'doubao'
  const towerKindRaw = input.towerKind ?? input.kind ?? input['塔型类别']
  const towerKind = normalizeTowerKind(towerKindRaw)
  if (towerKindRaw !== undefined && towerKindRaw !== null && textOf(towerKindRaw) && !towerKind) {
    errors.push(`塔型类别无法识别：${String(towerKindRaw)}（应为 开式/闭式 或 open/closed）`)
  }
  const note = textOf(input.note) || null

  const rawRows = input.materials ?? input.materialRows ?? input.rows ?? input['用料卡']
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    errors.push('缺少物料行数组 materials（每型号一个 JSON，用料卡不能为空）')
    return { errors, data: null }
  }
  if (rawRows.length > 2000) errors.push(`物料行过多（${rawRows.length} 行，上限 2000）`)

  const rows: NormalizedRow[] = []
  const seenKeys = new Map<string, number>()
  rawRows.forEach((rawRow, index) => {
    const rowNo = index + 1
    const label = `第 ${rowNo} 行`
    if (!isRecord(rawRow)) {
      errors.push(`${label}：必须是对象`)
      return
    }
    const category = normalizeCategory(textOf(rawRow.category ?? rawRow['分类'] ?? rawRow['组件分类']))
    const spec = textOf(rawRow.spec ?? rawRow['规格']).replace(/\s+/g, ' ')
    const name = textOf(rawRow.name ?? rawRow['名称']) || null
    const unit = textOf(rawRow.unit ?? rawRow['单位'])
    const rowNote = textOf(rawRow.note ?? rawRow['备注']) || null
    if (!category) errors.push(`${label}：缺少分类（不猜数，原文没有请在备注说明并整批退回补齐）`)
    if (!spec) errors.push(`${label}：缺少规格`)
    if (!unit) errors.push(`${label}（${category} ${spec}）：缺少单位`)

    // 来源：sourceRef 直给，或 sourceFile + sourceLocation 拼
    const sourceFile = textOf(rawRow.sourceFile ?? rawRow['来源文件'])
    const sourceLocation = textOf(rawRow.sourceLocation ?? rawRow['来源位置'] ?? rawRow['来源页码'])
    const sourceRef =
      textOf(rawRow.sourceRef ?? rawRow.source_ref) ||
      (sourceFile ? (sourceLocation ? `${sourceFile} @ ${sourceLocation}` : sourceFile) : '')
    if (!sourceRef) errors.push(`${label}（${category} ${spec}）：缺少来源（sourceRef 或 sourceFile），无来源不收`)

    const confidenceRaw = textOf(rawRow.confidence ?? rawRow['置信度'])
    const confidence = CONFIDENCE_ALIAS[confidenceRaw] ?? CONFIDENCE_ALIAS[confidenceRaw.toLowerCase()]
    if (!confidence) {
      errors.push(`${label}（${category} ${spec}）：置信度缺失或无法识别（应为 高/中/低）`)
    }

    // 单台口径：显式声明了台数/总量的行，必须带折算说明且用量已是单台量
    const towerCount = rawRow.towerCount ?? rawRow.qtyTowerCount ?? rawRow['台数']
    const conversionNote = textOf(rawRow.conversionNote ?? rawRow['折算说明'])
    if (typeof towerCount === 'number' && towerCount > 1 && !conversionNote) {
      errors.push(`${label}（${category} ${spec}）：原文为 ${towerCount} 台总量但无折算说明，疑似未折算为单台用量`)
    }
    if (rawRow.qtyTotal !== undefined || rawRow.totalQty !== undefined) {
      errors.push(`${label}（${category} ${spec}）：出现总量字段 qtyTotal，请折算为单台用量 qtyPerTower 后再交`)
    }
    const basis = textOf(rawRow.qtyBasis ?? rawRow['用量口径'])
    if (basis && !['perTower', '单台', 'per_tower'].includes(basis)) {
      errors.push(`${label}（${category} ${spec}）：用量口径「${basis}」不是单台口径`)
    }

    // 用量：有数必须是正数；留空必须显式 qty_blank 标记
    const qtyRaw = rawRow.qtyPerTower ?? rawRow.qty_per_tower ?? rawRow['单台用量']
    const qtyBlank = rawRow.qty_blank === true || rawRow.qtyBlank === true
    if (rawRow.qtyBlankConfirmed === true || rawRow.qty_blank_confirmed === true) {
      errors.push(`${label}（${category} ${spec}）：留空确认 qty_blank_confirmed 只能由审核人做，豆包不得自填`)
    }
    let qtyPerTower: number | null = null
    if (qtyRaw === null || qtyRaw === undefined || qtyRaw === '') {
      if (!qtyBlank) {
        errors.push(`${label}（${category} ${spec}）：单台用量为空但未标记 qty_blank（留空须显式标记待人工确认）`)
      }
    } else if (typeof qtyRaw !== 'number' || !Number.isFinite(qtyRaw)) {
      errors.push(`${label}（${category} ${spec}）：单台用量必须是数字（现在是 ${JSON.stringify(qtyRaw)}）`)
    } else if (qtyBlank) {
      errors.push(`${label}（${category} ${spec}）：单台用量有值（${qtyRaw}）却标记 qty_blank，互相矛盾`)
    } else if (qtyRaw <= 0) {
      errors.push(`${label}（${category} ${spec}）：单台用量必须是正数（现在是 ${qtyRaw}），无量请留空并标记 qty_blank`)
    } else {
      const problem = qtyProblem(unit, qtyRaw)
      if (problem) errors.push(`${label}（${category} ${spec}）：${problem}`)
      qtyPerTower = qtyRaw
    }

    // 同批重复（分类+规格）：冲突上报不裁决，整批退回
    if (category && spec) {
      const key = `${category}\u0000${spec}`
      const prev = seenKeys.get(key)
      if (prev !== undefined) {
        errors.push(`${label}（${category} ${spec}）：与第 ${prev} 行分类+规格重复，冲突须上报裁决，不得自行保留两行`)
      } else {
        seenKeys.set(key, rowNo)
      }
    }

    rows.push({
      rowNo,
      category,
      name,
      spec,
      qtyPerTower,
      qtyBlank: qtyPerTower === null,
      unit,
      note: rowNote,
      sourceRef,
      confidence: confidence ?? '',
      raw: rawRow
    })
  })

  if (errors.length > 0) return { errors, data: null }
  return { errors, data: { modelCode, source, towerKind, note, rows } }
}

// ---------- 批次读写 ----------

interface BatchRow {
  id: string
  source: string
  model_code: string
  model_id: string | null
  tower_kind: string | null
  status: string
  note: string | null
  row_count: number
  created_at: string
  reviewed_at: string | null
  reviewed_by: string | null
  applied_at: string | null
}

const BATCH_SELECT = `
  SELECT b.*,
    (SELECT COUNT(*) FROM material_import_staging s WHERE s.batch_id = b.id) AS row_count
  FROM material_import_batches b`

function mapBatch(row: BatchRow): MaterialImportBatch {
  const status: MaterialImportStatus =
    row.status === 'approved' || row.status === 'rejected' || row.status === 'applied' ? row.status : 'pending'
  return {
    id: row.id,
    source: row.source,
    modelCode: row.model_code,
    modelId: row.model_id,
    towerKind: row.tower_kind,
    status,
    note: row.note,
    rowCount: row.row_count,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by,
    appliedAt: row.applied_at
  }
}

function readBatch(db: Db, batchId: string): MaterialImportBatch {
  const row = db.prepare(`${BATCH_SELECT} WHERE b.id = ?`).get(batchId) as unknown as BatchRow | undefined
  if (!row) throw new AppError('导入批次不存在')
  return mapBatch(row)
}

interface StagingRow {
  id: string
  batch_id: string
  row_no: number
  category: string
  name: string | null
  spec: string
  qty_per_tower: number | null
  qty_blank: number
  unit: string
  note: string | null
  source_ref: string
  confidence: string | null
  raw_json: string
}

function listStaging(db: Db, batchId: string): MaterialImportStagingRow[] {
  const rows = db
    .prepare('SELECT * FROM material_import_staging WHERE batch_id = ? ORDER BY row_no')
    .all(batchId) as unknown as StagingRow[]
  return rows.map((row) => ({
    id: row.id,
    batchId: row.batch_id,
    rowNo: row.row_no,
    category: row.category,
    name: row.name,
    spec: row.spec,
    qtyPerTower: row.qty_per_tower,
    qtyBlank: row.qty_blank === 1,
    unit: row.unit,
    note: row.note,
    sourceRef: row.source_ref,
    confidence: row.confidence,
    rawJson: row.raw_json
  }))
}

function writeAudit(
  db: Db,
  input: { batchId: string; action: string; operator: string | null; after: Record<string, unknown> }
): void {
  db.prepare(
    `INSERT INTO audit_events (entity_type, entity_id, action, changed_fields, before_json, after_json,
                               source_module, operator, created_at, batch_id)
     VALUES ('material_import_batch', ?, ?, NULL, NULL, ?, 'materialImport', ?, ?, ?)`
  ).run(input.batchId, input.action, JSON.stringify(input.after), input.operator, nowIso(), input.batchId)
}

/** 校验通过才落暂存（pending）；失败整批拒绝，不写任何行 */
export function createMaterialImportBatch(input: unknown): MaterialImportCreateResult {
  const { errors, data } = validateMaterialImport(input)
  if (!data) return { ok: false, errors }
  const db = getDb()
  const batchId = randomUUID()
  const at = nowIso()
  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO material_import_batches (id, source, model_code, model_id, tower_kind, status, note, created_at)
       VALUES (?, ?, ?, NULL, ?, 'pending', ?, ?)`
    ).run(batchId, data.source, data.modelCode, data.towerKind, data.note, at)
    const insertRow = db.prepare(
      `INSERT INTO material_import_staging
         (id, batch_id, row_no, category, name, spec, qty_per_tower, qty_blank, unit, note, source_ref, confidence, raw_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const row of data.rows) {
      insertRow.run(
        randomUUID(),
        batchId,
        row.rowNo,
        row.category,
        row.name,
        row.spec,
        row.qtyPerTower,
        row.qtyBlank ? 1 : 0,
        row.unit,
        row.note,
        row.sourceRef,
        row.confidence,
        JSON.stringify(row.raw),
        at
      )
    }
    writeAudit(db, {
      batchId,
      action: 'material_import.create_pending',
      operator: null,
      after: { modelCode: data.modelCode, source: data.source, rowCount: data.rows.length }
    })
  })
  run()
  return { ok: true, batch: readBatch(db, batchId) }
}

export function listMaterialImportBatches(status?: MaterialImportStatus): MaterialImportBatch[] {
  const db = getDb()
  const rows = (status
    ? db.prepare(`${BATCH_SELECT} WHERE b.status = ? ORDER BY b.created_at DESC`).all(status)
    : db.prepare(`${BATCH_SELECT} ORDER BY b.created_at DESC`).all()) as unknown as BatchRow[]
  return rows.map(mapBatch)
}

export function getMaterialImportBatch(batchId: string): MaterialImportBatchDetail {
  const db = getDb()
  return { batch: readBatch(db, batchId), rows: listStaging(db, batchId) }
}

// ---------- 差异报告 ----------

interface CurrentMaterial {
  id: string
  category: string
  name: string
  spec: string
  unit: string
  qtyPerTower: number | null
  qtyBlankConfirmed: boolean
  note: string | null
}

interface CurrentCard {
  modelId: string
  modelCode: string
  cardId: string
  materials: CurrentMaterial[]
}

/** 按型号找现行用料卡（大小写/空格不敏感）；型号或卡不存在返回 null */
function findCurrentCard(db: Db, modelCode: string): CurrentCard | null {
  const norm = normalizeModelCode(modelCode)
  const model = db
    .prepare(
      `SELECT id, model_code FROM tower_models
       WHERE upper(replace(norm_key, ' ', '')) = ? OR upper(replace(model_code, ' ', '')) = ?
       LIMIT 1`
    )
    .get(norm, norm) as unknown as { id: string; model_code: string } | undefined
  if (!model) return null
  const card = db
    .prepare(`SELECT id FROM material_cards WHERE model_id = ? AND deleted_at IS NULL ORDER BY created_at LIMIT 1`)
    .get(model.id) as unknown as { id: string } | undefined
  if (!card) return { modelId: model.id, modelCode: model.model_code, cardId: '', materials: [] }
  const rows = db
    .prepare(
      `SELECT id, category, name, spec, unit, qty_per_tower, qty_blank_confirmed, note
       FROM materials WHERE card_id = ? ORDER BY sort_order, category, spec`
    )
    .all(card.id) as unknown as {
    id: string
    category: string
    name: string
    spec: string
    unit: string
    qty_per_tower: number | null
    qty_blank_confirmed: number
    note: string | null
  }[]
  return {
    modelId: model.id,
    modelCode: model.model_code,
    cardId: card.id,
    materials: rows.map((row) => ({
      id: row.id,
      category: row.category,
      name: row.name,
      spec: row.spec,
      unit: row.unit,
      qtyPerTower: row.qty_per_tower,
      qtyBlankConfirmed: row.qty_blank_confirmed === 1 && row.qty_per_tower === null,
      note: row.note
    }))
  }
}

function diffKey(category: string, spec: string): string {
  return `${normalizeCategory(category)}\u0000${spec.trim().replace(/\s+/g, ' ')}`
}

function qtyText(qty: number | null, blankConfirmed: boolean): string {
  if (qty !== null) return String(qty)
  return blankConfirmed ? '留空（已确认）' : '留空（待确认）'
}

function buildDiff(
  batch: MaterialImportBatch,
  staging: MaterialImportStagingRow[],
  current: CurrentCard | null
): MaterialImportDiff {
  const currentByKey = new Map<string, CurrentMaterial>()
  for (const row of current?.materials ?? []) currentByKey.set(diffKey(row.category, row.spec), row)

  const added: MaterialImportDiffRow[] = []
  const modified: MaterialImportDiffRow[] = []
  const removed: MaterialImportDiffRow[] = []
  const unchanged: MaterialImportDiffRow[] = []
  const matchedCurrentIds = new Set<string>()

  for (const row of staging) {
    const before = currentByKey.get(diffKey(row.category, row.spec))
    const after = {
      unit: row.unit,
      qtyPerTower: row.qtyPerTower,
      qtyBlank: row.qtyBlank,
      note: row.note,
      sourceRef: row.sourceRef
    }
    if (!before) {
      added.push({ category: row.category, spec: row.spec, before: null, after, changes: [] })
      continue
    }
    matchedCurrentIds.add(before.id)
    const changes: string[] = []
    if (before.unit !== row.unit) changes.push(`单位 ${before.unit || '空'} → ${row.unit || '空'}`)
    if (before.qtyPerTower !== row.qtyPerTower) {
      changes.push(
        `单台用量 ${qtyText(before.qtyPerTower, before.qtyBlankConfirmed)} → ${qtyText(row.qtyPerTower, false)}`
      )
    }
    if ((before.note ?? null) !== (row.note ?? null)) {
      changes.push(`备注 ${before.note ?? '空'} → ${row.note ?? '空'}`)
    }
    const entry: MaterialImportDiffRow = {
      category: row.category,
      spec: row.spec,
      before: {
        unit: before.unit,
        qtyPerTower: before.qtyPerTower,
        qtyBlankConfirmed: before.qtyBlankConfirmed,
        note: before.note
      },
      after,
      changes
    }
    if (changes.length > 0) modified.push(entry)
    else unchanged.push(entry)
  }

  for (const row of current?.materials ?? []) {
    if (matchedCurrentIds.has(row.id)) continue
    removed.push({
      category: row.category,
      spec: row.spec,
      before: {
        unit: row.unit,
        qtyPerTower: row.qtyPerTower,
        qtyBlankConfirmed: row.qtyBlankConfirmed,
        note: row.note
      },
      after: null,
      changes: []
    })
  }

  const qtyBlankCount = staging.filter((row) => row.qtyBlank).length
  const diff: MaterialImportDiff = {
    batchId: batch.id,
    modelCode: batch.modelCode,
    hasCurrentCard: Boolean(current?.cardId),
    added,
    modified,
    removed,
    unchanged,
    qtyBlankCount,
    markdown: ''
  }
  diff.markdown = renderDiffMarkdown(diff)
  return diff
}

export function renderDiffMarkdown(diff: MaterialImportDiff): string {
  const lines: string[] = [
    `# 待审核差异报告：${diff.modelCode}`,
    '',
    `- 批次：${diff.batchId}`,
    `- 现行用料卡：${diff.hasCurrentCard ? '有' : '无（全部为新增）'}`,
    `- 新增 ${diff.added.length} / 修改 ${diff.modified.length} / 删除 ${diff.removed.length} / 不变 ${diff.unchanged.length}`,
    `- 留空待确认 ${diff.qtyBlankCount} 行`,
    ''
  ]
  const section = (title: string, rows: MaterialImportDiffRow[], render: (row: MaterialImportDiffRow) => string) => {
    lines.push(`## ${title}（${rows.length}）`, '')
    if (rows.length === 0) lines.push('（无）', '')
    for (const row of rows) lines.push(render(row))
    if (rows.length > 0) lines.push('')
  }
  section(
    '新增',
    diff.added,
    (row) =>
      `- ${row.category} ${row.spec}：${qtyText(row.after?.qtyPerTower ?? null, false)} ${row.after?.unit ?? ''}（来源：${row.after?.sourceRef ?? ''}）`
  )
  section('修改', diff.modified, (row) => `- ${row.category} ${row.spec}：${row.changes.join('；')}`)
  section(
    '删除（approve 后将从用料卡移除）',
    diff.removed,
    (row) =>
      `- ${row.category} ${row.spec}：现行 ${qtyText(row.before?.qtyPerTower ?? null, row.before?.qtyBlankConfirmed ?? false)} ${row.before?.unit ?? ''}`
  )
  section('不变', diff.unchanged, (row) => `- ${row.category} ${row.spec}`)
  return lines.join('\n')
}

/** 差异报告：只出报告，不入库 */
export function diffMaterialImportBatch(batchId: string): MaterialImportDiff {
  const db = getDb()
  const batch = readBatch(db, batchId)
  const staging = listStaging(db, batchId)
  return buildDiff(batch, staging, findCurrentCard(db, batch.modelCode))
}

// ---------- 审核入库 / 拒绝 ----------

/**
 * approve：同事务以暂存为准全量替换该型号用料卡。
 * 新增行插入、修改/不变行更新（保留原 id）、现行多出行删除；
 * 每行带 import_batch_id/source_ref；留空行仅在审核人 confirmQtyBlank
 * 时写 qty_blank_confirmed=1，否则保持未确认（继续报用量为空）。
 * 型号/用料卡不存在时同事务新建。状态落 applied，audit 同事务写入。
 */
export function approveMaterialImportBatch(input: MaterialImportApproveInput): MaterialImportApplyResult {
  const operator = input.operator.trim()
  if (!operator) throw new AppError('缺少审核人')
  const db = getDb()
  const batch = readBatch(db, input.batchId)
  if (batch.status !== 'pending') {
    throw new AppError(`批次状态为 ${batch.status}，只有 pending 批次可以审核入库`)
  }
  const staging = listStaging(db, input.batchId)
  const at = nowIso()
  let counts = { addedCount: 0, modifiedCount: 0, removedCount: 0, unchangedCount: 0 }

  const run = db.transaction(() => {
    const current = findCurrentCard(db, batch.modelCode)
    const diff = buildDiff(batch, staging, current)
    counts = {
      addedCount: diff.added.length,
      modifiedCount: diff.modified.length,
      removedCount: diff.removed.length,
      unchangedCount: diff.unchanged.length
    }

    let modelId = current?.modelId ?? null
    if (!modelId) {
      modelId = randomUUID()
      db.prepare(
        `INSERT INTO tower_models (id, model_code, norm_key, status, note, created_at, updated_at)
         VALUES (?, ?, ?, 'active', NULL, ?, ?)`
      ).run(modelId, batch.modelCode, normalizeModelCode(batch.modelCode), at, at)
    }
    let cardId = current?.cardId ?? ''
    if (!cardId) {
      cardId = randomUUID()
      db.prepare(
        `INSERT INTO material_cards (id, tower_model, kind, model_id, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?)`
      ).run(cardId, batch.modelCode, batch.towerKind ?? guessCardKind(batch.modelCode), modelId, at, at)
    }

    const currentByKey = new Map<string, CurrentMaterial>()
    for (const row of current?.materials ?? []) currentByKey.set(diffKey(row.category, row.spec), row)
    const keptIds = new Set<string>()

    const insertMaterial = db.prepare(
      `INSERT INTO materials
         (id, category, tower_model, name, spec, unit, qty_per_tower, qty_blank_confirmed,
          card_id, model_id, sort_order, source, note, import_batch_id, source_ref, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const updateMaterial = db.prepare(
      `UPDATE materials SET category = ?, tower_model = ?, name = ?, spec = ?, unit = ?,
         qty_per_tower = ?, qty_blank_confirmed = ?, model_id = ?, sort_order = ?, source = ?,
         note = ?, import_batch_id = ?, source_ref = ?, updated_at = ?
       WHERE id = ?`
    )
    for (const row of staging) {
      const existing = currentByKey.get(diffKey(row.category, row.spec))
      // 留空确认：审核人本次确认，或现行行此前已确认过，都保留 qty_blank_confirmed=1
      const qtyBlankConfirmed = row.qtyBlank && (input.confirmQtyBlank || existing?.qtyBlankConfirmed) ? 1 : 0
      if (existing) {
        keptIds.add(existing.id)
        updateMaterial.run(
          row.category,
          batch.modelCode,
          row.name ?? existing.name,
          row.spec,
          row.unit,
          row.qtyPerTower,
          qtyBlankConfirmed,
          modelId,
          row.rowNo,
          batch.source,
          row.note,
          batch.id,
          row.sourceRef,
          at,
          existing.id
        )
      } else {
        insertMaterial.run(
          randomUUID(),
          row.category,
          batch.modelCode,
          row.name ?? row.category,
          row.spec,
          row.unit,
          row.qtyPerTower,
          qtyBlankConfirmed,
          cardId,
          modelId,
          row.rowNo,
          batch.source,
          row.note,
          batch.id,
          row.sourceRef,
          at,
          at
        )
      }
    }
    const deleteMaterial = db.prepare('DELETE FROM materials WHERE id = ?')
    for (const row of current?.materials ?? []) {
      if (!keptIds.has(row.id)) deleteMaterial.run(row.id)
    }

    db.prepare(
      `UPDATE material_import_batches
       SET status = 'applied', model_id = ?, reviewed_at = ?, reviewed_by = ?, applied_at = ?,
           note = COALESCE(?, note)
       WHERE id = ?`
    ).run(modelId, at, operator, at, input.note?.trim() || null, batch.id)

    writeAudit(db, {
      batchId: batch.id,
      action: 'material_import.approve_apply',
      operator,
      after: {
        modelCode: batch.modelCode,
        modelId,
        cardId,
        ...counts,
        qtyBlankCount: diff.qtyBlankCount,
        confirmQtyBlank: Boolean(input.confirmQtyBlank)
      }
    })
  })
  run()
  return { batch: readBatch(db, input.batchId), ...counts }
}

/** reject：只改状态 + audit 留痕，不动 materials */
export function rejectMaterialImportBatch(input: MaterialImportRejectInput): MaterialImportBatch {
  const operator = input.operator.trim()
  if (!operator) throw new AppError('缺少审核人')
  const db = getDb()
  const batch = readBatch(db, input.batchId)
  if (batch.status !== 'pending') {
    throw new AppError(`批次状态为 ${batch.status}，只有 pending 批次可以拒绝`)
  }
  const at = nowIso()
  const run = db.transaction(() => {
    db.prepare(
      `UPDATE material_import_batches
       SET status = 'rejected', reviewed_at = ?, reviewed_by = ?, note = COALESCE(?, note)
       WHERE id = ?`
    ).run(at, operator, input.note?.trim() || null, batch.id)
    writeAudit(db, {
      batchId: batch.id,
      action: 'material_import.reject',
      operator,
      after: { modelCode: batch.modelCode, note: input.note?.trim() || null }
    })
  })
  run()
  return readBatch(db, input.batchId)
}
