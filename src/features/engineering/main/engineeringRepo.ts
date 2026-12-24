import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { normalizeModelKey } from '@features/engineering/domain/modelKey'
import { compareTowerModel, guessCardKind } from '@features/engineering/domain/modelRules'
import { checkConfigIntegrity } from '@features/engineering/domain/configCheck'
import type {
  ConfigDetail,
  ConfigDuplicateInput,
  ConfigIssue,
  ConfigMaterial,
  ConfigMaterialInput,
  ConfigMaterialPatch,
  ConfigRevisionInfo,
  ConfigSpec,
  ConfigSummary,
  ConfigUpdateInput,
  ConfigCreateInput,
  EngineeringModel,
  MaterialImportInput,
  ConfigMaterialImportResult,
  SpecInput
} from '@features/engineering/types'

/**
 * V4.0 工程资料库仓库：塔型档案（tower_models）→ 塔型配置（tower_configurations）
 * → 规格参数（configuration_specs）/ 单台用料（materials，挂在该配置的 material_cards 上）/ 配置版本（configuration_revisions）。
 * 一个配置一张用料卡：material_cards.configuration_id 唯一；旧 V3.0 卡回填为各塔型的「默认配置」。
 */

const ACTOR = '本机用户'

function nowIso(): string {
  return new Date().toISOString()
}

type Db = ReturnType<typeof getDb>

// ---------- 塔型档案 ----------

interface ModelRow {
  id: string
  model_code: string
  norm_key: string
  status: string
  note: string | null
  config_count: number
  created_at: string
  updated_at: string
}

function mapModel(row: ModelRow): EngineeringModel {
  return {
    id: row.id,
    modelCode: row.model_code,
    normKey: row.norm_key,
    status: row.status,
    note: row.note,
    configCount: row.config_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

const MODEL_SELECT = `
  SELECT t.*, (SELECT COUNT(*) FROM tower_configurations c WHERE c.tower_model_id = t.id) AS config_count
  FROM tower_models t`

export function listModels(): EngineeringModel[] {
  const rows = getDb().prepare(MODEL_SELECT).all() as unknown as ModelRow[]
  return rows.map(mapModel).sort((left, right) => compareTowerModel(left.modelCode, right.modelCode))
}

function readModel(db: Db, id: string): ModelRow {
  const row = db
    .prepare(`${MODEL_SELECT} WHERE t.id = ?`)
    .get(id) as unknown as ModelRow | undefined
  if (!row) throw new AppError('塔型不存在')
  return row
}

export function createModel(input: { modelCode: string; note?: string }): EngineeringModel {
  const db = getDb()
  const code = input.modelCode.trim()
  if (!code) throw new AppError('塔型型号不能为空')
  if (code.length > 60) throw new AppError('塔型型号太长了')
  const norm = normalizeModelKey(code)
  if (!norm) throw new AppError('塔型型号不能只有符号')
  const note = input.note?.trim() || null
  const run = db.transaction(() => {
    const exists = db.prepare('SELECT id FROM tower_models WHERE norm_key = ?').get(norm) as { id: string } | undefined
    if (exists) throw new AppError(`塔型「${code}」已存在，不能重复建`)
    const id = randomUUID()
    const now = nowIso()
    db.prepare(
      `INSERT INTO tower_models (id, model_code, norm_key, status, note, created_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?)`
    ).run(id, code, norm, note, now, now)
    return id
  })
  const id = run()
  return mapModel(readModel(db, id))
}

export function removeModel(modelId: string): void {
  const db = getDb()
  const run = db.transaction(() => {
    const model = readModel(db, modelId)
    if (model.config_count > 0) {
      throw new AppError(`塔型「${model.model_code}」下还有 ${model.config_count} 套配置，先删配置再删塔型`)
    }
    db.prepare('DELETE FROM tower_aliases WHERE model_id = ?').run(modelId)
    db.prepare('DELETE FROM tower_models WHERE id = ?').run(modelId)
  })
  run()
}

// ---------- 配置 ----------

interface ConfigRow {
  id: string
  tower_model_id: string
  model_code: string
  configuration_code: string
  configuration_name: string
  product_category: string | null
  description: string | null
  status: string
  is_legacy_default: number
  current_revision_id: string | null
  current_revision_code: string | null
  material_count: number
  spec_count: number
  created_at: string
  updated_at: string
}

function mapConfig(row: ConfigRow): ConfigSummary {
  return {
    id: row.id,
    towerModelId: row.tower_model_id,
    modelCode: row.model_code,
    configurationCode: row.configuration_code,
    configurationName: row.configuration_name,
    productCategory: row.product_category,
    description: row.description,
    status: row.status,
    isLegacyDefault: row.is_legacy_default === 1,
    currentRevisionId: row.current_revision_id,
    currentRevisionCode: row.current_revision_code,
    materialCount: row.material_count,
    specCount: row.spec_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

const CONFIG_SELECT = `
  SELECT c.*, tm.model_code,
    (SELECT r.revision_code FROM configuration_revisions r WHERE r.id = c.current_revision_id) AS current_revision_code,
    (SELECT COUNT(*) FROM materials m JOIN material_cards mc ON mc.id = m.card_id
      WHERE mc.configuration_id = c.id AND mc.deleted_at IS NULL) AS material_count,
    (SELECT COUNT(*) FROM configuration_specs s WHERE s.configuration_id = c.id) AS spec_count
  FROM tower_configurations c
  JOIN tower_models tm ON tm.id = c.tower_model_id`

function readConfigRow(db: Db, id: string): ConfigRow {
  const row = db.prepare(`${CONFIG_SELECT} WHERE c.id = ?`).get(id) as unknown as ConfigRow | undefined
  if (!row) throw new AppError('配置不存在')
  return row
}

function sortConfigs(rows: ConfigSummary[]): ConfigSummary[] {
  return [...rows].sort(
    (left, right) =>
      compareTowerModel(left.modelCode, right.modelCode) ||
      Number(right.isLegacyDefault) - Number(left.isLegacyDefault) ||
      left.configurationCode.localeCompare(right.configurationCode, 'zh-CN', { numeric: true })
  )
}

export function listConfigs(modelId?: string): ConfigSummary[] {
  const db = getDb()
  const rows = modelId
    ? (db.prepare(`${CONFIG_SELECT} WHERE c.tower_model_id = ?`).all(modelId) as unknown as ConfigRow[])
    : (db.prepare(CONFIG_SELECT).all() as unknown as ConfigRow[])
  return sortConfigs(rows.map(mapConfig))
}

interface CardRow {
  id: string
  tower_model: string
  kind: string | null
}

function readConfigCard(db: Db, configId: string): CardRow {
  const card = db
    .prepare('SELECT id, tower_model, kind FROM material_cards WHERE configuration_id = ? AND deleted_at IS NULL')
    .get(configId) as unknown as CardRow | undefined
  if (!card) throw new AppError('该配置没有用料卡，资料不完整')
  return card
}

function assertCodeFree(db: Db, towerModelId: string, code: string, ignoreId?: string): void {
  const clash = db
    .prepare(
      'SELECT id FROM tower_configurations WHERE tower_model_id = ? AND upper(configuration_code) = upper(?)'
    )
    .all(towerModelId, code) as unknown as { id: string }[]
  if (clash.some((row) => row.id !== ignoreId)) {
    throw new AppError(`该塔型下已有配置代码「${code}」，换一个`)
  }
}

// ---------- 规格参数 ----------

interface SpecRow {
  id: string
  configuration_id: string
  attribute_key: string
  attribute_name: string
  attribute_value: string
  unit: string | null
  created_at: string
}

function listSpecs(db: Db, configId: string): ConfigSpec[] {
  const rows = db
    .prepare('SELECT * FROM configuration_specs WHERE configuration_id = ? ORDER BY created_at, attribute_key')
    .all(configId) as unknown as SpecRow[]
  return rows.map((row) => ({
    id: row.id,
    configurationId: row.configuration_id,
    attributeKey: row.attribute_key,
    attributeName: row.attribute_name,
    attributeValue: row.attribute_value,
    unit: row.unit,
    createdAt: row.created_at
  }))
}

// ---------- 单台用料 ----------

interface MaterialRow {
  id: string
  card_id: string | null
  category: string
  name: string
  spec: string
  unit: string
  qty_per_tower: number | null
  qty_blank_confirmed: number
  sort_order: number
  note: string | null
}

function listConfigMaterials(db: Db, configId: string): ConfigMaterial[] {
  const rows = db
    .prepare(
      `SELECT m.id, m.card_id, m.category, m.name, m.spec, m.unit, m.qty_per_tower, m.qty_blank_confirmed, m.sort_order, m.note
       FROM materials m JOIN material_cards mc ON mc.id = m.card_id
       WHERE mc.configuration_id = ? AND mc.deleted_at IS NULL
       ORDER BY m.sort_order, m.category, m.spec`
    )
    .all(configId) as unknown as MaterialRow[]
  return rows.map((row) => ({
    id: row.id,
    cardId: row.card_id,
    category: row.category,
    name: row.name,
    spec: row.spec,
    unit: row.unit,
    qtyPerTower: row.qty_per_tower,
    qtyBlankConfirmed: row.qty_blank_confirmed === 1 && row.qty_per_tower === null,
    sortOrder: row.sort_order,
    note: row.note
  }))
}

// ---------- 配置版本 ----------

interface RevisionRow {
  id: string
  configuration_id: string
  revision_code: string
  status: string
  material_snapshot_json: string | null
  specification_snapshot_json: string | null
  engineering_file_snapshot_json: string | null
  created_at: string
  created_by: string | null
  note: string | null
}

function revisionNumber(code: string): number {
  const matched = /^V(\d+)$/i.exec(code)
  return matched ? Number(matched[1]) : 0
}

function listRevisionRows(db: Db, configId: string): RevisionRow[] {
  const rows = db
    .prepare('SELECT * FROM configuration_revisions WHERE configuration_id = ?')
    .all(configId) as unknown as RevisionRow[]
  return rows.sort((left, right) => revisionNumber(right.revision_code) - revisionNumber(left.revision_code))
}

function listRevisions(db: Db, configId: string): ConfigRevisionInfo[] {
  return listRevisionRows(db, configId).map((row) => ({
    id: row.id,
    configurationId: row.configuration_id,
    revisionCode: row.revision_code,
    status: row.status,
    note: row.note,
    createdBy: row.created_by,
    createdAt: row.created_at
  }))
}

/** 工程文件绑定快照（随版本记录；未绑定时为 null） */
function readFileSnap(db: Db, configId: string): Record<string, unknown> | null {
  const row = db
    .prepare(
      `SELECT source_root, cad_directory, cad_main_file, inventor_directory, inventor_assembly_file
       FROM engineering_file_sets WHERE configuration_id = ?`
    )
    .get(configId) as
    | {
        source_root: string | null
        cad_directory: string | null
        cad_main_file: string | null
        inventor_directory: string | null
        inventor_assembly_file: string | null
      }
    | undefined
  if (!row) return null
  return {
    sourceRoot: row.source_root,
    cadDirectory: row.cad_directory,
    cadMainFile: row.cad_main_file,
    inventorDirectory: row.inventor_directory,
    inventorAssemblyFile: row.inventor_assembly_file
  }
}

function buildSnapshots(db: Db, configId: string): { materials: string; specs: string; engineering: string } {
  const materials = listConfigMaterials(db, configId).map((row) => ({
    id: row.id,
    category: row.category,
    name: row.name,
    spec: row.spec,
    unit: row.unit,
    qtyPerTower: row.qtyPerTower,
    qtyBlankConfirmed: row.qtyBlankConfirmed,
    sortOrder: row.sortOrder,
    note: row.note
  }))
  const specs = listSpecs(db, configId).map((row) => ({
    attributeKey: row.attributeKey,
    attributeName: row.attributeName,
    attributeValue: row.attributeValue,
    unit: row.unit
  }))
  return {
    materials: JSON.stringify(materials),
    specs: JSON.stringify(specs),
    engineering: JSON.stringify(readFileSnap(db, configId))
  }
}

function parseArray(json: string | null): Record<string, unknown>[] {
  if (!json) return []
  try {
    const value: unknown = JSON.parse(json)
    return Array.isArray(value) ? (value as Record<string, unknown>[]) : []
  } catch {
    return []
  }
}

function materialFingerprint(json: string | null): string[] {
  return parseArray(json)
    .map((row) =>
      [
        String(row.category ?? ''),
        String(row.name ?? ''),
        String(row.spec ?? ''),
        String(row.unit ?? ''),
        row.qtyPerTower === null || row.qtyPerTower === undefined ? 'null' : String(row.qtyPerTower),
        row.qtyBlankConfirmed ? '1' : '0',
        String(row.note ?? '')
      ].join('\u0001')
    )
    .sort()
}

function specFingerprint(json: string | null): string[] {
  return parseArray(json)
    .map((row) =>
      [
        String(row.attributeKey ?? ''),
        String(row.attributeName ?? ''),
        String(row.attributeValue ?? ''),
        String(row.unit ?? '')
      ].join('\u0001')
    )
    .sort()
}

function sameList(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false
  return left.every((value, index) => value === right[index])
}

/** 生成下一个已发布版本：旧版本标 obsolete 但保留，不静默覆盖 */
export function bumpRevision(db: Db, configId: string, note: string): string {
  const rows = listRevisionRows(db, configId)
  let max = 0
  for (const row of rows) max = Math.max(max, revisionNumber(row.revision_code))
  const code = `V${max + 1}`
  const now = nowIso()
  const snapshots = buildSnapshots(db, configId)
  db.prepare(
    "UPDATE configuration_revisions SET status = 'obsolete' WHERE configuration_id = ? AND status = 'published'"
  ).run(configId)
  const id = randomUUID()
  db.prepare(
    `INSERT INTO configuration_revisions (
       id, configuration_id, revision_code, status,
       material_snapshot_json, specification_snapshot_json, engineering_file_snapshot_json,
       created_at, created_by, note
     ) VALUES (?, ?, ?, 'published', ?, ?, ?, ?, ?, ?)`
  ).run(id, configId, code, snapshots.materials, snapshots.specs, snapshots.engineering, now, ACTOR, note)
  db.prepare('UPDATE tower_configurations SET current_revision_id = ?, updated_at = ? WHERE id = ?').run(
    id,
    now,
    configId
  )
  return code
}

/** 当前版本快照与库里实际资料不一致（例如在旧「单台用料」页改过）时，自动生成新版本 */
function syncRevisionIfChanged(db: Db, configId: string): void {
  const config = readConfigRow(db, configId)
  const current = config.current_revision_id
    ? (db
        .prepare('SELECT * FROM configuration_revisions WHERE id = ?')
        .get(config.current_revision_id) as unknown as RevisionRow | undefined)
    : undefined
  const live = buildSnapshots(db, configId)
  const same =
    current !== undefined &&
    sameList(materialFingerprint(current.material_snapshot_json), materialFingerprint(live.materials)) &&
    sameList(specFingerprint(current.specification_snapshot_json), specFingerprint(live.specs)) &&
    (current.engineering_file_snapshot_json ?? 'null') === live.engineering
  if (same) return
  db.transaction(() => {
    bumpRevision(db, configId, current ? '资料有改动，自动升版' : '补建配置初始版本')
  })()
}

// ---------- 详情 ----------

export function getConfigDetail(configId: string): ConfigDetail {
  const db = getDb()
  readConfigRow(db, configId)
  syncRevisionIfChanged(db, configId)
  const config = mapConfig(readConfigRow(db, configId))
  const specs = listSpecs(db, configId)
  const materials = listConfigMaterials(db, configId)
  const revisions = listRevisions(db, configId)
  const issues: ConfigIssue[] = checkConfigIntegrity({
    config: {
      status: config.status,
      currentRevisionId: config.currentRevisionId,
      configurationCode: config.configurationCode,
      configurationName: config.configurationName
    },
    specs,
    materials
  })
  return { config, specs, materials, revisions, issues }
}

// ---------- 写操作 ----------

function cleanText(value: string | undefined | null, max: number): string {
  return (value ?? '').trim().slice(0, max)
}

export function createConfig(input: ConfigCreateInput): ConfigDetail {
  const db = getDb()
  const code = cleanText(input.configurationCode, 40)
  const name = cleanText(input.configurationName, 80)
  if (!code) throw new AppError('配置代码不能为空，例如 STANDARD、ENHANCED')
  if (!name) throw new AppError('配置名称不能为空')

  const run = db.transaction(() => {
    const model = db.prepare('SELECT id, model_code FROM tower_models WHERE id = ?').get(input.towerModelId) as
      | { id: string; model_code: string }
      | undefined
    if (!model) throw new AppError('塔型不存在')
    assertCodeFree(db, model.id, code)
    const category = cleanText(input.productCategory, 20) || null
    const kind = category === 'open' || category === 'closed' ? category : guessCardKind(model.model_code)
    const now = nowIso()
    const configId = randomUUID()
    db.prepare(
      `INSERT INTO tower_configurations (
         id, tower_model_id, configuration_code, configuration_name, product_category, description,
         status, current_revision_id, is_legacy_default, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'active', NULL, 0, ?, ?)`
    ).run(configId, model.id, code, name, category ?? kind, cleanText(input.description, 300) || null, now, now)
    db.prepare(
      `INSERT INTO material_cards (id, tower_model, kind, note, category_order, configuration_id, model_id, created_at, updated_at)
       VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?)`
    ).run(randomUUID(), model.model_code, kind, configId, model.id, now, now)
    bumpRevision(db, configId, '新建配置')
    return configId
  })
  return getConfigDetail(run())
}

export function duplicateConfig(input: ConfigDuplicateInput): ConfigDetail {
  const db = getDb()
  const code = cleanText(input.configurationCode, 40)
  const name = cleanText(input.configurationName, 80)
  if (!code) throw new AppError('配置代码不能为空')
  if (!name) throw new AppError('配置名称不能为空')

  const run = db.transaction(() => {
    const source = readConfigRow(db, input.sourceId)
    assertCodeFree(db, source.tower_model_id, code)
    const sourceCard = readConfigCard(db, source.id)
    const now = nowIso()
    const configId = randomUUID()
    const cardId = randomUUID()
    db.prepare(
      `INSERT INTO tower_configurations (
         id, tower_model_id, configuration_code, configuration_name, product_category, description,
         status, current_revision_id, is_legacy_default, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'active', NULL, 0, ?, ?)`
    ).run(configId, source.tower_model_id, code, name, source.product_category, source.description, now, now)
    db.prepare(
      `INSERT INTO material_cards (id, tower_model, kind, note, category_order, configuration_id, model_id, created_at, updated_at)
       VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?)`
    ).run(cardId, source.model_code, sourceCard.kind ?? guessCardKind(source.model_code), configId, source.tower_model_id, now, now)

    const insertSpec = db.prepare(
      `INSERT INTO configuration_specs (id, configuration_id, attribute_key, attribute_name, attribute_value, unit, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    for (const spec of listSpecs(db, source.id)) {
      insertSpec.run(randomUUID(), configId, spec.attributeKey, spec.attributeName, spec.attributeValue, spec.unit, now)
    }

    const insertMaterial = db.prepare(
      `INSERT INTO materials (id, category, tower_model, card_id, name, spec, unit, qty_per_tower, qty_blank_confirmed, sort_order, note, source, model_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    listConfigMaterials(db, source.id).forEach((row, index) => {
      insertMaterial.run(
        randomUUID(),
        row.category,
        source.model_code,
        cardId,
        row.name,
        row.spec,
        row.unit,
        row.qtyPerTower,
        row.qtyBlankConfirmed ? 1 : 0,
        index,
        row.note,
        '复制配置',
        source.tower_model_id,
        now,
        now
      )
    })
    bumpRevision(db, configId, `复制自「${source.configuration_name}」`)
    return configId
  })
  return getConfigDetail(run())
}

export function updateConfig(input: ConfigUpdateInput): ConfigDetail {
  const db = getDb()
  const name = cleanText(input.configurationName, 80)
  if (!name) throw new AppError('配置名称不能为空')
  const status = input.status ?? undefined
  if (status !== undefined && status !== 'active' && status !== 'disabled') throw new AppError('配置状态不合法')
  const run = db.transaction(() => {
    const row = readConfigRow(db, input.id)
    const category = input.productCategory === undefined ? row.product_category : cleanText(input.productCategory, 20) || null
    const description = input.description === undefined ? row.description : cleanText(input.description, 300) || null
    const nextStatus = status ?? row.status
    const metaChanged =
      name !== row.configuration_name || category !== row.product_category || description !== row.description
    db.prepare(
      `UPDATE tower_configurations
       SET configuration_name = ?, product_category = ?, description = ?, status = ?, updated_at = ?
       WHERE id = ?`
    ).run(name, category, description, nextStatus, nowIso(), input.id)
    if (metaChanged) bumpRevision(db, input.id, '修改配置信息')
    return input.id
  })
  return getConfigDetail(run())
}

/** 删除配置：连同它的物料、用料卡、规格参数、版本记录、工程文件绑定和扫描索引一起删掉；不动磁盘上的工程文件 */
export function removeConfig(configId: string): void {
  const db = getDb()
  const run = db.transaction(() => {
    readConfigRow(db, configId)
    db.prepare(
      'DELETE FROM materials WHERE card_id IN (SELECT id FROM material_cards WHERE configuration_id = ?)'
    ).run(configId)
    db.prepare('DELETE FROM material_cards WHERE configuration_id = ?').run(configId)
    db.prepare(
      'DELETE FROM engineering_file_entries WHERE file_set_id IN (SELECT id FROM engineering_file_sets WHERE configuration_id = ?)'
    ).run(configId)
    db.prepare('DELETE FROM engineering_file_sets WHERE configuration_id = ?').run(configId)
    db.prepare('DELETE FROM configuration_specs WHERE configuration_id = ?').run(configId)
    db.prepare('DELETE FROM configuration_revisions WHERE configuration_id = ?').run(configId)
    db.prepare('DELETE FROM tower_configurations WHERE id = ?').run(configId)
  })
  run()
}

export function saveSpec(input: SpecInput): ConfigDetail {
  const db = getDb()
  const key = cleanText(input.attributeKey, 60)
  const name = cleanText(input.attributeName, 60)
  const value = cleanText(input.attributeValue, 200)
  const unit = cleanText(input.unit, 20) || null
  if (!key) throw new AppError('参数标识不能为空，例如 length、pump_power')
  if (!name) throw new AppError('参数名称不能为空')
  if (!value) throw new AppError('参数值不能为空')
  const run = db.transaction(() => {
    readConfigRow(db, input.configurationId)
    const now = nowIso()
    if (input.id) {
      const exists = db
        .prepare('SELECT id FROM configuration_specs WHERE id = ? AND configuration_id = ?')
        .get(input.id, input.configurationId) as { id: string } | undefined
      if (!exists) throw new AppError('这条规格参数已经不在了，刷新再看')
      const dup = db
        .prepare(
          'SELECT id FROM configuration_specs WHERE configuration_id = ? AND attribute_key = ? AND id <> ?'
        )
        .get(input.configurationId, key, input.id) as { id: string } | undefined
      if (dup) throw new AppError(`规格参数「${key}」已存在`)
      db.prepare(
        'UPDATE configuration_specs SET attribute_key = ?, attribute_name = ?, attribute_value = ?, unit = ? WHERE id = ?'
      ).run(key, name, value, unit, input.id)
    } else {
      const dup = db
        .prepare('SELECT id FROM configuration_specs WHERE configuration_id = ? AND attribute_key = ?')
        .get(input.configurationId, key) as { id: string } | undefined
      if (dup) throw new AppError(`规格参数「${key}」已存在，直接改那一条`)
      db.prepare(
        `INSERT INTO configuration_specs (id, configuration_id, attribute_key, attribute_name, attribute_value, unit, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(randomUUID(), input.configurationId, key, name, value, unit, now)
    }
    bumpRevision(db, input.configurationId, `规格参数：${name}`)
    return input.configurationId
  })
  return getConfigDetail(run())
}

export function removeSpec(input: { id: string; configurationId: string }): ConfigDetail {
  const db = getDb()
  const run = db.transaction(() => {
    const row = db
      .prepare('SELECT id, attribute_name FROM configuration_specs WHERE id = ? AND configuration_id = ?')
      .get(input.id, input.configurationId) as { id: string; attribute_name: string } | undefined
    if (!row) throw new AppError('这条规格参数已经不在了，刷新再看')
    db.prepare('DELETE FROM configuration_specs WHERE id = ?').run(input.id)
    bumpRevision(db, input.configurationId, `删除规格参数：${row.attribute_name}`)
    return input.configurationId
  })
  return getConfigDetail(run())
}

interface MaterialCheckInput {
  category: string
  spec: string
  unit: string
  qtyPerTower: number | null
  qtyBlankConfirmed?: boolean
  note?: string
}

function validateMaterialInput(input: MaterialCheckInput): {
  category: string
  spec: string
  unit: string
  qty: number | null
  qtyBlankConfirmed: boolean
  note: string | null
} {
  const category = cleanText(input.category, 30)
  const spec = cleanText(input.spec, 120)
  const unit = cleanText(input.unit, 10)
  if (!category) throw new AppError('分类不能为空')
  if (!spec) throw new AppError('规格不能为空')
  if (!unit) throw new AppError('单位不能为空')
  const qty = input.qtyPerTower
  if (qty !== null) {
    if (!Number.isFinite(qty) || qty < 0) throw new AppError('单台用量要填 0 以上的数字，不清楚可以留空')
    if (qty > 1000000) throw new AppError('单台用量超出上限')
  }
  return {
    category,
    spec,
    unit,
    qty: qty === null ? null : Math.round(qty * 1000) / 1000,
    qtyBlankConfirmed: qty === null && Boolean(input.qtyBlankConfirmed),
    note: cleanText(input.note, 200) || null
  }
}

export function addMaterial(input: ConfigMaterialInput): ConfigDetail {
  const db = getDb()
  const clean = validateMaterialInput(input)
  const run = db.transaction(() => {
    const config = readConfigRow(db, input.configurationId)
    const card = readConfigCard(db, input.configurationId)
    const dup = db
      .prepare('SELECT id FROM materials WHERE card_id = ? AND category = ? AND spec = ?')
      .get(card.id, clean.category, clean.spec) as { id: string } | undefined
    if (dup) throw new AppError(`本配置已有「${clean.category} ${clean.spec}」，直接改那一行就行`)
    const now = nowIso()
    const maxSort = db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_sort FROM materials WHERE card_id = ?')
      .get(card.id) as { max_sort: number }
    db.prepare(
      `INSERT INTO materials (id, category, tower_model, card_id, name, spec, unit, qty_per_tower, qty_blank_confirmed, sort_order, note, source, model_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'V4配置', ?, ?, ?)`
    ).run(
      randomUUID(),
      clean.category,
      card.tower_model,
      card.id,
      cleanText(input.name, 120) || `${clean.category} ${clean.spec}`.trim(),
      clean.spec,
      clean.unit,
      clean.qty,
      clean.qtyBlankConfirmed ? 1 : 0,
      maxSort.max_sort + 1,
      clean.note,
      config.tower_model_id,
      now,
      now
    )
    bumpRevision(db, input.configurationId, `新增物料：${clean.category} ${clean.spec}`)
    return input.configurationId
  })
  return getConfigDetail(run())
}

export function updateMaterial(patch: ConfigMaterialPatch): ConfigDetail {
  const db = getDb()
  const clean = validateMaterialInput(patch)
  const run = db.transaction(() => {
    const row = db
      .prepare(
        `SELECT m.id, m.card_id, m.name, m.spec, m.unit, m.qty_per_tower, m.qty_blank_confirmed, m.note,
                mc.configuration_id, mc.tower_model, mc.deleted_at AS card_deleted
         FROM materials m JOIN material_cards mc ON mc.id = m.card_id WHERE m.id = ?`
      )
      .get(patch.id) as
      | {
          id: string
          card_id: string | null
          name: string | null
          spec: string
          unit: string
          qty_per_tower: number | null
          qty_blank_confirmed: number
          note: string | null
          configuration_id: string | null
          tower_model: string
          card_deleted: string | null
        }
      | undefined
    if (!row || row.configuration_id !== patch.configurationId || row.card_deleted) {
      throw new AppError('这一行不在该配置里，刷新再看')
    }
    const dup = db
      .prepare('SELECT id FROM materials WHERE card_id = ? AND category = ? AND spec = ? AND id <> ?')
      .get(row.card_id, clean.category, clean.spec, row.id) as { id: string } | undefined
    if (dup) throw new AppError(`本配置已有「${clean.category} ${clean.spec}」，不能重复`)
    const nextName = cleanText(patch.name, 120) || `${clean.category} ${clean.spec}`.trim()
    const changed =
      row.name !== nextName ||
      row.spec !== clean.spec ||
      row.unit !== clean.unit ||
      row.qty_per_tower !== clean.qty ||
      (row.qty_blank_confirmed === 1) !== clean.qtyBlankConfirmed ||
      (row.note ?? null) !== clean.note
    db.prepare(
      `UPDATE materials SET category = ?, name = ?, spec = ?, unit = ?, qty_per_tower = ?, qty_blank_confirmed = ?, note = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      clean.category,
      nextName,
      clean.spec,
      clean.unit,
      clean.qty,
      clean.qtyBlankConfirmed ? 1 : 0,
      clean.note,
      nowIso(),
      row.id
    )
    if (changed) bumpRevision(db, patch.configurationId, `修改物料：${clean.category} ${clean.spec}`)
    return patch.configurationId
  })
  return getConfigDetail(run())
}

export function removeMaterial(input: { id: string; configurationId: string }): ConfigDetail {
  const db = getDb()
  const run = db.transaction(() => {
    const row = db
      .prepare(
        `SELECT m.id, m.category, m.spec, mc.configuration_id, mc.deleted_at AS card_deleted
         FROM materials m JOIN material_cards mc ON mc.id = m.card_id WHERE m.id = ?`
      )
      .get(input.id) as
      | { id: string; category: string; spec: string; configuration_id: string | null; card_deleted: string | null }
      | undefined
    if (!row || row.configuration_id !== input.configurationId || row.card_deleted) {
      throw new AppError('这一行不在该配置里，刷新再看')
    }
    db.prepare('DELETE FROM materials WHERE id = ?').run(input.id)
    bumpRevision(db, input.configurationId, `删除物料：${row.category} ${row.spec}`)
    return input.configurationId
  })
  return getConfigDetail(run())
}

/** 批量导入用料（拖入 Excel 识别后调用）：整批一个事务，只升一次版本；覆盖模式先清掉本配置原有用料 */
export function importMaterials(input: MaterialImportInput): ConfigMaterialImportResult {
  const db = getDb()
  if (input.rows.length === 0) throw new AppError('没有可导入的物料行')
  const cleaned = input.rows.map((row, index) => {
    try {
      return validateMaterialInput({ ...row, note: row.note ?? undefined })
    } catch (error) {
      throw new AppError(`要导入的第 ${index + 1} 行：${error instanceof Error ? error.message : String(error)}`)
    }
  })
  const seenInFile = new Map<string, number>()
  cleaned.forEach((row, index) => {
    const key = `${row.category}\u0001${row.spec}`
    const first = seenInFile.get(key)
    if (first !== undefined) throw new AppError(`要导入的第 ${index + 1} 行和文件第 ${first} 行重复：${row.category} ${row.spec}`)
    seenInFile.set(key, index + 1)
  })

  const run = db.transaction((): { added: number; skippedExisting: number; removed: number } => {
    const config = readConfigRow(db, input.configurationId)
    const card = readConfigCard(db, input.configurationId)
    let removed = 0
    if (input.mode === 'replace') {
      removed = Number(db.prepare('DELETE FROM materials WHERE card_id = ?').run(card.id).changes ?? 0)
    }
    const existing = db.prepare('SELECT category, spec FROM materials WHERE card_id = ?').all(card.id) as unknown as {
      category: string
      spec: string
    }[]
    const existingKeys = new Set(existing.map((row) => `${row.category}\u0001${row.spec}`))
    const insert = db.prepare(
      `INSERT INTO materials (id, category, tower_model, card_id, name, spec, unit, qty_per_tower, qty_blank_confirmed, sort_order, note, source, model_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'V4配置', ?, ?, ?)`
    )
    const maxSort = db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_sort FROM materials WHERE card_id = ?')
      .get(card.id) as { max_sort: number }
    let nextSort = maxSort.max_sort + 1
    const now = nowIso()
    let added = 0
    let skippedExisting = 0
    for (const row of cleaned) {
      const key = `${row.category}\u0001${row.spec}`
      if (existingKeys.has(key)) {
        skippedExisting += 1
        continue
      }
      existingKeys.add(key)
      insert.run(
        randomUUID(),
        row.category,
        card.tower_model,
        card.id,
        `${row.category} ${row.spec}`.trim(),
        row.spec,
        row.unit,
        row.qty,
        row.qtyBlankConfirmed ? 1 : 0,
        nextSort,
        row.note,
        config.tower_model_id,
        now,
        now
      )
      nextSort += 1
      added += 1
    }
    if (added > 0 || removed > 0) {
      const source = cleanText(input.sourceName, 60)
      const parts = [`导入用料 Excel${source ? `（${source}）` : ''}`]
      if (input.mode === 'replace') parts.push(`覆盖原有 ${removed} 条`)
      parts.push(`新增 ${added} 条`)
      if (skippedExisting > 0) parts.push(`跳过已有 ${skippedExisting} 条`)
      bumpRevision(db, input.configurationId, parts.join('，'))
    }
    return { added, skippedExisting, removed }
  })
  const summary = run()
  return { detail: getConfigDetail(input.configurationId), ...summary }
}

/** 客户确认这些漏填数量的物料就是留空：打上标记，不再报「单台用量为空」，只升一次版本 */
export function confirmBlankQty(input: { configurationId: string }): ConfigDetail {
  const db = getDb()
  const run = db.transaction(() => {
    readConfigRow(db, input.configurationId)
    const card = readConfigCard(db, input.configurationId)
    const changed = Number(
      db
        .prepare(
          `UPDATE materials SET qty_blank_confirmed = 1, updated_at = ?
           WHERE card_id = ? AND qty_per_tower IS NULL AND qty_blank_confirmed = 0`
        )
        .run(nowIso(), card.id).changes ?? 0
    )
    if (changed > 0) bumpRevision(db, input.configurationId, `客户确认 ${changed} 条物料数量留空，取消「单台用量为空」提醒`)
  })
  run()
  return getConfigDetail(input.configurationId)
}

/** 拖动调整单台用料顺序：orderedIds 必须是当前配置全部物料，按传入顺序重排并升一次版本 */
export function reorderMaterials(input: { configurationId: string; orderedIds: string[] }): ConfigDetail {
  const db = getDb()
  const run = db.transaction(() => {
    readConfigRow(db, input.configurationId)
    const card = readConfigCard(db, input.configurationId)
    const rows = db.prepare('SELECT id FROM materials WHERE card_id = ?').all(card.id) as unknown as {
      id: string
    }[]
    const existing = new Set(rows.map((row) => row.id))
    const ordered = input.orderedIds
    if (
      ordered.length !== rows.length ||
      new Set(ordered).size !== ordered.length ||
      ordered.some((id) => !existing.has(id))
    ) {
      throw new AppError('用料列表变了，刷新后再调顺序')
    }
    const current = listConfigMaterials(db, input.configurationId).map((row) => row.id)
    if (current.length === ordered.length && current.every((id, index) => id === ordered[index])) return
    const now = nowIso()
    const update = db.prepare('UPDATE materials SET sort_order = ?, updated_at = ? WHERE id = ?')
    ordered.forEach((id, index) => update.run(index, now, id))
    bumpRevision(db, input.configurationId, '调整用料排序')
  })
  run()
  return getConfigDetail(input.configurationId)
}