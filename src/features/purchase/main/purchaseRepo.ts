import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import type {
  CardMaterialImportInput,
  CardMaterialImportResult,
  ItemSource,
  Material,
  MaterialCard,
  MaterialCardCopyInput,
  MaterialCardCreateInput,
  MaterialCardDeleted,
  MaterialQuery,
  MaterialUpdateInput,
  MaterialUpsertInput,
  PurchaseCreateInput,
  PurchaseDeletedEntry,
  PurchaseGroup,
  PurchaseItem,
  PurchaseItemInput,
  PurchaseItemPatch,
  PurchaseMetaPatch,
  PurchaseOrder,
  PurchaseOrderDetail,
  PurchaseStatus,
  PurchaseUndoResult
} from '@shared/types'
import {
  CATEGORY_ORDER,
  normalizeCategory,
  qtyProblem,
  sanitizeUnit,
  unitOfCategory
} from '@features/purchase/main/categories'
import { normalizeModelKey } from '@features/purchase/main/materialExcel'
import {
  compareTowerModel,
  guessCardKind,
  parsePurchaseFiles as parseFiles,
  parsePurchaseGroups as parseGroups,
  parsePurchaseTowers as parseTowers
} from '@features/purchase/domain/purchaseRules'

export { compareTowerModel, guessCardKind }

/** 回收站里塔型名的后缀：加在卡名后面，把原名的唯一索引让出来 */
const TRASH_MARK = '#删除'

/**
 * V4.0 起一个塔型可以挂多个配置，每个配置一张用料卡。
 * 旧「单台用料」页只认 V3.0 旧卡（没挂配置的卡 + 回填的默认配置卡）；新配置卡在「工程资料库」里维护。
 */
const LEGACY_CARD_SCOPE =
  '(c.configuration_id IS NULL OR EXISTS (SELECT 1 FROM tower_configurations tc WHERE tc.id = c.configuration_id AND tc.is_legacy_default = 1))'

/** 同一张卡里「分类 + 规格」是主键，写入前先查有没有撞上别的行 */
function assertMaterialKeyFree(
  db: ReturnType<typeof getDb>,
  cardId: string | null,
  towerModel: string,
  category: string,
  spec: string,
  ignoreId?: string
): void {
  const clash = cardId
    ? (db
        .prepare('SELECT id FROM materials WHERE card_id = ? AND category = ? AND spec = ?')
        .get(cardId, category, spec) as { id: string } | undefined)
    : (db
        .prepare('SELECT id FROM materials WHERE tower_model = ? AND category = ? AND spec = ?')
        .get(towerModel, category, spec) as { id: string } | undefined)
  if (clash && clash.id !== ignoreId) {
    throw new AppError(`本卡已有「${category} ${spec}」，不能写重复的一行`)
  }
}

interface MaterialRow {
  id: string
  category: string
  tower_model: string
  card_id: string | null
  name: string
  spec: string
  unit: string
  qty_per_tower: number | null
  note: string | null
  source: string | null
  created_at: string
  updated_at: string
}

interface OrderRow {
  id: string
  code: string
  model: string
  customer: string | null
  project_id: string | null
  workspace_id: string | null
  tower_qty: number
  draft_tower_qty: number | null
  status: string
  source_files: string | null
  note: string | null
  ship_date: string | null
  ship_address: string | null
  contact_phone: string | null
  order_date: string | null
  groups_json: string | null
  towers_json: string | null
  deleted_at: string | null
  created_at: string
  updated_at: string
  item_count: number
}

interface ItemRow {
  id: string
  order_id: string
  seq: number
  category: string
  name: string
  spec: string
  unit: string | null
  qty: number
  source_kind: string
  evidence: string | null
  conflict: string | null
  note: string | null
  material_id: string | null
  tower_model: string | null
  created_at: string
  deleted_at: string | null
}

const ITEM_SOURCES: ItemSource[] = ['template', 'history', 'library', 'contract', 'ai', 'manual']

function toSource(value: string): ItemSource {
  return ITEM_SOURCES.includes(value as ItemSource) ? (value as ItemSource) : 'manual'
}

function toStatus(value: string): PurchaseStatus {
  return value === 'confirmed' || value === 'history' ? value : 'draft'
}


function mapMaterial(row: MaterialRow): Material {
  return {
    id: row.id,
    category: row.category,
    towerModel: row.tower_model,
    name: row.name,
    spec: row.spec,
    unit: row.unit,
    qtyPerTower: row.qty_per_tower,
    note: row.note,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function mapOrder(row: OrderRow): PurchaseOrder {
  let towers = parseTowers(row.towers_json, row.model, row.tower_qty)
  // 老多塔型单没有每塔的 draftQty；如果整单生成台数正好等于当前总台数，
  // 说明创建后没改过台数，可以安全地按各塔当前台数补上，避免误报“待重算”。
  if (towers.length > 1 && row.draft_tower_qty !== null && row.draft_tower_qty === row.tower_qty) {
    towers = towers.map((tower) => (tower.draftQty === undefined ? { ...tower, draftQty: tower.qty } : tower))
  }
  return {
    id: row.id,
    code: row.code,
    model: row.model,
    customer: row.customer,
    projectId: row.project_id,
    workspaceId: row.workspace_id,
    towerQty: row.tower_qty,
    towers,
    draftTowerQty: row.draft_tower_qty ?? null,
    status: toStatus(row.status),
    sourceFiles: parseFiles(row.source_files),
    note: row.note,
    shipDate: row.ship_date,
    shipAddress: row.ship_address,
    contactPhone: row.contact_phone,
    orderDate: row.order_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    itemCount: row.item_count
  }
}

function mapItem(row: ItemRow): PurchaseItem {
  return {
    id: row.id,
    orderId: row.order_id,
    seq: row.seq,
    category: normalizeCategory(row.category),
    name: row.name,
    spec: row.spec,
    unit: row.unit,
    qty: row.qty,
    sourceKind: toSource(row.source_kind),
    evidence: row.evidence,
    conflict: row.conflict,
    note: row.note,
    materialId: row.material_id,
    towerModel: row.tower_model
  }
}

export function listMaterials(query: MaterialQuery = {}): Material[] {
  const db = getDb()
  const where: string[] = []
  const params: Record<string, unknown> = {}
  // 物料挂在 card_id 上：卡片进回收站后，它的物料自动不算数；没挂卡的老数据照旧显示
  // V4.0：只看旧卡（默认配置）的物料，新配置的物料在「工程资料库」里维护
  where.push(`(c.id IS NULL OR (c.deleted_at IS NULL AND ${LEGACY_CARD_SCOPE}))`)
  if (query.cardId) {
    where.push('m.card_id = @cardId')
    params.cardId = query.cardId
  }
  if (query.towerModel) {
    where.push('m.tower_model = @towerModel')
    params.towerModel = query.towerModel
  }
  if (query.category) {
    where.push('m.category = @category')
    params.category = query.category
  }
  if (query.keyword) {
    where.push('(m.name LIKE @kw OR m.spec LIKE @kw OR m.note LIKE @kw)')
    params.kw = `%${query.keyword}%`
  }
  const sql = `SELECT m.* FROM materials m LEFT JOIN material_cards c ON c.id = m.card_id
    WHERE ${where.join(' AND ')} ORDER BY m.tower_model, m.category, m.spec`
  return (db.prepare(sql).all(params) as MaterialRow[]).map(mapMaterial)
}

export function listMaterialModels(): string[] {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT DISTINCT m.tower_model AS model FROM materials m
       LEFT JOIN material_cards c ON c.id = m.card_id
       WHERE (c.id IS NULL OR (c.deleted_at IS NULL AND ${LEGACY_CARD_SCOPE})) AND m.tower_model <> ''
       ORDER BY m.tower_model`
    )
    .all() as {
    model: string
  }[]
  return rows.map((row) => row.model)
}

export function upsertMaterial(input: MaterialUpsertInput): Material {
  const db = getDb()
  const now = new Date().toISOString()
  const name = input.name?.trim() || `${input.category} ${input.spec}`.trim()
  // 只在旧卡（默认配置）里按 分类+塔型+规格 找；新配置的物料不归旧页面改
  const existing = db
    .prepare(
      `SELECT m.* FROM materials m LEFT JOIN material_cards c ON c.id = m.card_id
       WHERE m.category = ? AND m.tower_model = ? AND m.spec = ?
         AND (m.card_id IS NULL OR (c.deleted_at IS NULL AND ${LEGACY_CARD_SCOPE}))
       LIMIT 1`
    )
    .get(input.category, input.towerModel, input.spec) as MaterialRow | undefined
  if (existing) {
    // 手动新增行撞了已有分类+规格就报错，免得把那行的数量悄悄改掉；导入时仍按覆盖处理
    if (input.strict) {
      throw new AppError(`本卡已有「${input.category} ${input.spec}」，直接在上面那一行改数量就行`)
    }
    db.prepare(
      `UPDATE materials SET name = @name, unit = @unit, qty_per_tower = @qty, note = @note,
       source = @source, updated_at = @now WHERE id = @id`
    ).run({
      id: existing.id,
      name,
      unit: input.unit ?? existing.unit,
      // 传了就用传的（含 null 清空），没传才保留旧值；备注传空串算清空
      qty: input.qtyPerTower === undefined ? existing.qty_per_tower : input.qtyPerTower,
      note: input.note === undefined ? existing.note : input.note.trim() || null,
      source: input.source ?? existing.source,
      now
    })
    const row = db.prepare('SELECT * FROM materials WHERE id = ?').get(existing.id) as MaterialRow
    return mapMaterial(row)
  }
  const id = randomUUID()
  db.prepare(
    `INSERT INTO materials (id, category, tower_model, card_id, name, spec, unit, qty_per_tower, note, source, created_at, updated_at)
     VALUES (@id, @category, @model,
       (SELECT c.id FROM material_cards c WHERE c.tower_model = @model AND c.deleted_at IS NULL AND ${LEGACY_CARD_SCOPE} LIMIT 1),
       @name, @spec, @unit, @qty, @note, @source, @now, @now)`
  ).run({
    id,
    category: input.category,
    model: input.towerModel,
    name,
    spec: input.spec,
    unit: input.unit ?? unitOfCategory(input.category) ?? '',
    qty: input.qtyPerTower ?? null,
    note: input.note ?? null,
    source: input.source ?? '手工',
    now
  })
  return mapMaterial(db.prepare('SELECT * FROM materials WHERE id = ?').get(id) as MaterialRow)
}

/**
 * 拖入采购清单识别后批量写入一张旧用料卡片（单台用料页）。
 * 整批一个事务；覆盖模式先清掉这张卡原有的物料（含没挂卡的同塔型老行）。
 */
export function importCardMaterials(input: CardMaterialImportInput): CardMaterialImportResult {
  const db = getDb()
  if (input.rows.length === 0) throw new AppError('没有可导入的物料行')
  const cleaned = input.rows.map((row, index) => {
    const category = (row.category ?? '').trim().slice(0, 30)
    const spec = (row.spec ?? '').trim().slice(0, 120)
    if (!category) throw new AppError(`要导入的第 ${index + 1} 行：分类不能为空`)
    if (!spec) throw new AppError(`要导入的第 ${index + 1} 行：规格不能为空`)
    const unit = (row.unit ?? '').trim().slice(0, 10) || unitOfCategory(category) || '件'
    const qty = row.qtyPerTower ?? null
    if (qty !== null && (!Number.isFinite(qty) || qty < 0 || qty > 1000000)) {
      throw new AppError(`要导入的第 ${index + 1} 行（${category} ${spec}）：单台数量要填 0 以上的数字，不清楚可以留空`)
    }
    const qtyIssue = qtyProblem(unit, qty)
    if (qtyIssue) throw new AppError(`要导入的第 ${index + 1} 行（${category} ${spec}）：${qtyIssue}`)
    const note = (row.note ?? '').trim().slice(0, 300)
    return { category, spec, unit, qty: qty === null ? null : Math.round(qty * 1000) / 1000, note: note || null }
  })
  const seenInFile = new Map<string, number>()
  cleaned.forEach((row, index) => {
    const key = `${row.category}\u0001${row.spec}`
    const first = seenInFile.get(key)
    if (first !== undefined) {
      throw new AppError(`要导入的第 ${index + 1} 行和文件第 ${first} 行重复：${row.category} ${row.spec}`)
    }
    seenInFile.set(key, index + 1)
  })

  const run = db.transaction((): CardMaterialImportResult => {
    const card = db
      .prepare(`SELECT c.id, c.tower_model FROM material_cards c WHERE c.id = ? AND c.deleted_at IS NULL AND ${LEGACY_CARD_SCOPE}`)
      .get(input.cardId) as { id: string; tower_model: string } | undefined
    if (!card) throw new AppError('这张用料卡片不存在或已进回收站，刷新页面再看看')
    const now = new Date().toISOString()
    let removed = 0
    if (input.mode === 'replace') {
      removed = Number(
        db
          .prepare('DELETE FROM materials WHERE card_id = ? OR (card_id IS NULL AND tower_model = ?)')
          .run(card.id, card.tower_model).changes ?? 0
      )
    }
    const existingRows = db
      .prepare(
        `SELECT category, spec FROM materials WHERE card_id = ? OR (card_id IS NULL AND tower_model = ?)`
      )
      .all(card.id, card.tower_model) as { category: string; spec: string }[]
    const existingKeys = new Set(existingRows.map((row) => `${row.category}\u0001${row.spec}`))
    const insert = db.prepare(
      `INSERT INTO materials (id, category, tower_model, card_id, name, spec, unit, qty_per_tower, note, source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Excel导入', ?, ?)`
    )
    let added = 0
    let skippedExisting = 0
    for (const row of cleaned) {
      const key = `${row.category}\u0001${row.spec}`
      if (existingKeys.has(key)) {
        skippedExisting += 1
        continue
      }
      existingKeys.add(key)
      insert.run(randomUUID(), row.category, card.tower_model, card.id, `${row.category} ${row.spec}`.trim(), row.spec, row.unit, row.qty, row.note, now, now)
      added += 1
    }
    if (added > 0 || removed > 0) {
      db.prepare('UPDATE material_cards SET updated_at = ? WHERE id = ?').run(now, card.id)
    }
    return { added, skippedExisting, removed }
  })
  return run()
}

/**
 * 改一行单台用料：一条 UPDATE 就地改，行 id 不变。
 * 以前界面是「先删再插」，改分类/规格会换 id，行组件重建、焦点丢失，中途失败还会丢整行。
 */
export function updateMaterial(input: MaterialUpdateInput): Material {
  const db = getDb()
  const row = db.prepare('SELECT * FROM materials WHERE id = ?').get(input.id) as MaterialRow | undefined
  if (!row) throw new AppError('这一行已经不在了，刷新页面再看看')
  const category = input.category?.trim() || row.category
  const spec = input.spec?.trim() || row.spec
  assertMaterialKeyFree(db, row.card_id, row.tower_model, category, spec, row.id)
  const qty = input.qtyPerTower === undefined ? row.qty_per_tower : input.qtyPerTower
  const unit = input.unit === undefined ? row.unit : input.unit.trim() || row.unit
  const note = input.note === undefined ? row.note : input.note.trim() || null
  const now = new Date().toISOString()
  db.prepare(
    `UPDATE materials SET category = @category, spec = @spec, name = @name, unit = @unit,
     qty_per_tower = @qty, note = @note, updated_at = @now WHERE id = @id`
  ).run({
    id: row.id,
    category,
    spec,
    name: `${category} ${spec}`.trim(),
    unit,
    qty,
    note,
    now
  })
  return mapMaterial(db.prepare('SELECT * FROM materials WHERE id = ?').get(row.id) as MaterialRow)
}

export function removeMaterial(id: string): void {
  getDb().prepare('DELETE FROM materials WHERE id = ?').run(id)
}

interface MaterialCardRow {
  id: string
  tower_model: string
  kind: string | null
  note: string | null
  category_order: string | null
  item_count: number
  total_qty: number
  created_at: string
  updated_at: string
}

/** 卡片上的行数与合计：以 card_id 为准，没挂卡的老行按塔型名兜底 */
const CARD_ITEM_COUNT_SQL =
  '(SELECT COUNT(*) FROM materials m WHERE m.card_id = c.id OR (m.card_id IS NULL AND m.tower_model = c.tower_model))'
const CARD_TOTAL_QTY_SQL =
  '(SELECT COALESCE(SUM(m.qty_per_tower), 0) FROM materials m WHERE m.card_id = c.id OR (m.card_id IS NULL AND m.tower_model = c.tower_model))'

function parseCategoryOrder(raw: string | null): string[] {
  if (!raw) return []
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return []
    return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
  } catch {
    return []
  }
}

function mapCard(row: MaterialCardRow): MaterialCard {
  return {
    id: row.id,
    towerModel: row.tower_model,
    // kind 为空的老卡按型号猜一个，别一律当成开式：KBL 卡显示成开式会让人以为筛错了
    kind: row.kind === 'closed' || row.kind === 'open' ? row.kind : guessCardKind(row.tower_model),
    note: row.note,
    itemCount: row.item_count,
    totalQtyPerTower: row.total_qty,
    categoryOrder: parseCategoryOrder(row.category_order),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

/**
 * 物料与卡片对齐：
 * 1) 老数据的 card_id 是空的，按塔型名挂到活卡上；
 * 2) 只有物料没有卡的塔型，补一张空卡，保证界面上“一个塔型一张卡”；
 * 3) 挂着回收站卡片的物料不动，恢复后照旧能用。
 * 整个流程幂等，每次读卡列表前跑一遍，代价很小。
 */
function ensureMaterialCards(): void {
  const db = getDb()
  const now = new Date().toISOString()
  const bind = db.prepare(
    `UPDATE materials SET card_id = (
       SELECT c.id FROM material_cards c
       WHERE c.tower_model = materials.tower_model AND c.deleted_at IS NULL AND ${LEGACY_CARD_SCOPE} LIMIT 1
     )
     WHERE card_id IS NULL AND tower_model <> ''`
  )
  const run = db.transaction(() => {
    bind.run()
    const models = db
      .prepare(
        `SELECT DISTINCT m.tower_model AS model FROM materials m
         WHERE m.card_id IS NULL AND m.tower_model <> ''
           AND m.tower_model NOT LIKE '%' || ? || '%'
           AND NOT EXISTS (SELECT 1 FROM material_cards c WHERE c.tower_model = m.tower_model)`
      )
      .all(TRASH_MARK) as { model: string }[]
    const insert = db.prepare(
      'INSERT OR IGNORE INTO material_cards (id, tower_model, kind, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    for (const row of models) insert.run(randomUUID(), row.model, guessCardKind(row.model), null, now, now)
    bind.run()
  })
  run()
}

function readCard(id: string): MaterialCard {
  const row = getDb()
    .prepare(
      `SELECT c.*, ${CARD_ITEM_COUNT_SQL} AS item_count, ${CARD_TOTAL_QTY_SQL} AS total_qty
       FROM material_cards c WHERE c.id = ?`
    )
    .get(id) as MaterialCardRow
  return mapCard(row)
}

export function listMaterialCards(): MaterialCard[] {
  const db = getDb()
  ensureMaterialCards()
  const rows = db
    .prepare(
      `SELECT c.*, ${CARD_ITEM_COUNT_SQL} AS item_count, ${CARD_TOTAL_QTY_SQL} AS total_qty
       FROM material_cards c WHERE c.deleted_at IS NULL AND ${LEGACY_CARD_SCOPE}`
    )
    .all() as MaterialCardRow[]
  // 字符串排序会把 KBL-1000T 排到 KBL-100T 前面，这里按数字自然序
  return rows.map(mapCard).sort((left, right) => compareTowerModel(left.towerModel, right.towerModel))
}

/** 塔型不允许「看起来是同一个」的两张卡：KBL-500T / kbl-500t / KBL500T 都算重名 */
function assertModelKeyFree(model: string, ignoreId?: string): void {
  const key = normalizeModelKey(model)
  if (!key) throw new AppError('塔型不能只有符号，写个能认出来的名字')
  const rows = getDb()
    .prepare('SELECT id, tower_model AS model FROM material_cards WHERE deleted_at IS NULL')
    .all() as {
    id: string
    model: string
  }[]
  const dup = rows.find((row) => row.id !== ignoreId && normalizeModelKey(row.model) === key)
  if (dup) throw new AppError(`塔型「${model}」和已有的「${dup.model}」是同一个型号，不能重复建卡`)
}

export function createMaterialCard(input: MaterialCardCreateInput): MaterialCard {
  const db = getDb()
  const model = input.towerModel.trim()
  assertModelKeyFree(model)
  const now = new Date().toISOString()
  const id = randomUUID()
  db.prepare(
    'INSERT INTO material_cards (id, tower_model, kind, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, model, input.kind === 'closed' ? 'closed' : 'open', input.note?.trim() || null, now, now)
  return readCard(id)
}

/** 改开式/闭式：人说了算，不再靠型号猜 */
export function setMaterialCardKind(id: string, kind: 'open' | 'closed'): MaterialCard {
  const db = getDb()
  const card = db.prepare('SELECT id, deleted_at FROM material_cards WHERE id = ?').get(id) as
    { id: string; deleted_at: string | null } | undefined
  if (!card) throw new AppError('这张卡已经不存在了')
  if (card.deleted_at) throw new AppError('回收站里的卡不能改类型，先恢复')
  db.prepare('UPDATE material_cards SET kind = ?, updated_at = ? WHERE id = ?').run(kind, new Date().toISOString(), id)
  return readCard(id)
}

/** 保存一张卡的分类顺序：去重、去空，只认这一张卡里真实存在的分类 */
export function setMaterialCardCategoryOrder(id: string, order: string[]): MaterialCard {
  const db = getDb()
  const card = db.prepare('SELECT id, deleted_at FROM material_cards WHERE id = ?').get(id) as
    { id: string; deleted_at: string | null } | undefined
  if (!card) throw new AppError('这张卡已经不存在了')
  if (card.deleted_at) throw new AppError('回收站里的卡不能改分类顺序，先恢复')
  const alive = new Set(
    (db.prepare('SELECT DISTINCT category FROM materials WHERE card_id = ?').all(id) as { category: string }[]).map(
      (row) => row.category
    )
  )
  const clean: string[] = []
  for (const item of order) {
    const category = item.trim()
    if (category && alive.has(category) && !clean.includes(category)) clean.push(category)
  }
  db.prepare('UPDATE material_cards SET category_order = ?, updated_at = ? WHERE id = ?').run(
    clean.length > 0 ? JSON.stringify(clean) : null,
    new Date().toISOString(),
    id
  )
  return readCard(id)
}

export function copyMaterialCard(input: MaterialCardCopyInput): MaterialCard {
  const db = getDb()
  const source = input.fromModel.trim()
  const target = input.toModel.trim()
  if (!target) throw new AppError('新塔型名字不能为空')
  assertModelKeyFree(target)
  const rows = listMaterials({ towerModel: source })
  if (rows.length === 0) throw new AppError(`「${source}」卡里还没有物料，没法复制`)

  const now = new Date().toISOString()
  const cardId = randomUUID()
  const sourceOrder =
    (
      db
        .prepare('SELECT category_order FROM material_cards WHERE tower_model = ? AND deleted_at IS NULL')
        .get(source) as { category_order: string | null } | undefined
    )?.category_order ?? null
  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO material_cards (id, tower_model, kind, note, category_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(cardId, target, guessCardKind(target), null, sourceOrder, now, now)
    const insert = db.prepare(
      `INSERT INTO materials (id, category, tower_model, card_id, name, spec, unit, qty_per_tower, note, source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const row of rows) {
      insert.run(
        randomUUID(),
        row.category,
        target,
        cardId,
        row.name,
        row.spec,
        row.unit,
        row.qtyPerTower,
        row.note,
        `复制自 ${source}`,
        now,
        now
      )
    }
  })
  run()
  return readCard(cardId)
}

/**
 * 删卡 = 进回收站，不是真删。
 * 只把卡名改成「原名#删除时间戳」让出唯一索引，物料一行都不动：
 * 物料挂在 card_id 上，卡一软删，它的物料自然就查不到了（listMaterials 按 card 过滤）。
 */
export function removeMaterialCard(id: string): void {
  const db = getDb()
  const card = db.prepare('SELECT tower_model AS model, deleted_at FROM material_cards WHERE id = ?').get(id) as
    { model: string; deleted_at: string | null } | undefined
  if (!card) throw new AppError('这张卡已经不存在了')
  if (card.deleted_at) return
  const now = new Date().toISOString()
  const stamp = now.replace(/[-:TZ.]/g, '').slice(0, 14)
  // 同一秒删两张同型号卡时只靠时间戳会撞唯一索引，再补一段随机
  const trash = `${card.model}${TRASH_MARK}${stamp}-${randomUUID().slice(0, 8)}`
  db.prepare('UPDATE material_cards SET tower_model = ?, original_model = ?, deleted_at = ? WHERE id = ?').run(
    trash,
    card.model,
    now,
    id
  )
}

/** 回收站里的卡：塔型名用 original_model，界面显示原名 */
export function listDeletedMaterialCards(): MaterialCardDeleted[] {
  purgeExpiredMaterialCards()
  const rows = getDb()
    .prepare(
      `SELECT c.id, COALESCE(c.original_model, c.tower_model) AS tower_model, c.deleted_at,
       (SELECT COUNT(*) FROM materials m WHERE m.card_id = c.id) AS item_count
       FROM material_cards c WHERE c.deleted_at IS NOT NULL ORDER BY c.deleted_at DESC`
    )
    .all() as { id: string; tower_model: string; deleted_at: string; item_count: number }[]
  return rows.map((row) => ({
    id: row.id,
    towerModel: row.tower_model,
    itemCount: row.item_count,
    deletedAt: row.deleted_at
  }))
}

/** 从回收站恢复：原名被新卡占了就报错，不硬恢复。物料挂在 card_id 上，不用动。 */
export function restoreMaterialCard(id: string): void {
  const db = getDb()
  const card = db
    .prepare('SELECT tower_model AS model, original_model, deleted_at FROM material_cards WHERE id = ?')
    .get(id) as { model: string; original_model: string | null; deleted_at: string | null } | undefined
  if (!card || !card.deleted_at) throw new AppError('这张卡不在回收站里')
  const target = (card.original_model ?? card.model).trim()
  assertModelKeyFree(target, id)
  // 回收站里还有同型号的另一张：UNIQUE 索引不让两张同名卡同时存在，先让用户处理
  const key = normalizeModelKey(target)
  const siblings = db
    .prepare(
      'SELECT COALESCE(original_model, tower_model) AS model FROM material_cards WHERE deleted_at IS NOT NULL AND id <> ?'
    )
    .all(id) as { model: string }[]
  if (siblings.some((row) => normalizeModelKey(row.model) === key)) {
    throw new AppError(`回收站里还有一张「${target}」，两张同型号的卡不能同时恢复，先彻底删掉一张`)
  }
  db.prepare('UPDATE material_cards SET tower_model = ?, original_model = NULL, deleted_at = NULL WHERE id = ?').run(
    target,
    id
  )
}

/** 彻底删除：连着挂在卡上的物料一起清掉 */
export function purgeMaterialCard(id: string): void {
  const db = getDb()
  const card = db.prepare('SELECT tower_model AS model, deleted_at FROM material_cards WHERE id = ?').get(id) as
    { model: string; deleted_at: string | null } | undefined
  if (!card) return
  if (!card.deleted_at) throw new AppError('先删除这张卡，才能彻底清除')
  const run = db.transaction(() => {
    db.prepare('DELETE FROM materials WHERE card_id = ? OR (card_id IS NULL AND tower_model = ?)').run(id, card.model)
    db.prepare('DELETE FROM material_cards WHERE id = ?').run(id)
  })
  run()
}

/** 回收站只留 30 天，超时的连同物料一起清掉 */
export function purgeExpiredMaterialCards(): void {
  const db = getDb()
  const before = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
  const rows = db
    .prepare('SELECT id, tower_model AS model FROM material_cards WHERE deleted_at IS NOT NULL AND deleted_at < ?')
    .all(before) as { id: string; model: string }[]
  if (rows.length === 0) return
  const run = db.transaction(() => {
    for (const row of rows) {
      db.prepare('DELETE FROM materials WHERE card_id = ? OR (card_id IS NULL AND tower_model = ?)').run(
        row.id,
        row.model
      )
      db.prepare('DELETE FROM material_cards WHERE id = ?').run(row.id)
    }
  })
  run()
}

/**
 * 改卡名：卡名和物料的冗余塔型列一起改，行 id 不变。
 * 关联靠 card_id，所以不会再撞「同名物料行」的唯一索引。
 * 已经生成的订单明细存的是型号文字，按设计不受影响。
 */
export function renameMaterialCard(id: string, nextModel: string): MaterialCard {
  const db = getDb()
  const model = nextModel.trim()
  if (!model) throw new AppError('塔型名字不能为空')
  const card = db.prepare('SELECT tower_model AS model, deleted_at FROM material_cards WHERE id = ?').get(id) as
    { model: string; deleted_at: string | null } | undefined
  if (!card) throw new AppError('这张卡已经不存在了')
  if (card.deleted_at) throw new AppError('回收站里的卡不能改名，先恢复')
  assertModelKeyFree(model, id)
  if (model === card.model) return readCard(id)
  const now = new Date().toISOString()
  const run = db.transaction(() => {
    // tower_model 只是冗余展示列，跟着卡名同步；真正的关联是 card_id
    db.prepare('UPDATE materials SET tower_model = ?, updated_at = ? WHERE card_id = ?').run(model, now, id)
    db.prepare('UPDATE material_cards SET tower_model = ?, updated_at = ? WHERE id = ?').run(model, now, id)
  })
  run()
  return readCard(id)
}

/** 导入用：按塔型确保卡存在，返回 true 表示这次新建了卡 */
export function ensureMaterialCard(towerModel: string): boolean {
  const db = getDb()
  const key = normalizeModelKey(towerModel)
  const rows = db.prepare('SELECT tower_model AS model FROM material_cards WHERE deleted_at IS NULL').all() as {
    model: string
  }[]
  if (rows.some((row) => normalizeModelKey(row.model) === key)) return false
  const now = new Date().toISOString()
  db.prepare(
    'INSERT OR IGNORE INTO material_cards (id, tower_model, kind, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(randomUUID(), towerModel, guessCardKind(towerModel), null, now, now)
  return true
}

export interface MaterialTowerRow {
  category: string
  spec: string
  unit: string
  qtyPerTower: number | null
  note: string | null
}

/** 导入用：整卡覆盖写（先清这张卡，再按行写回），一个事务里完成，中途失败就整卡不动 */
export function replaceMaterialsForTower(towerModel: string, rows: MaterialTowerRow[]): number {
  const db = getDb()
  const now = new Date().toISOString()
  const card = db
    .prepare('SELECT id FROM material_cards WHERE tower_model = ? AND deleted_at IS NULL LIMIT 1')
    .get(towerModel) as { id: string } | undefined
  const cardId = card?.id ?? null
  let written = 0
  const run = db.transaction(() => {
    db.prepare('DELETE FROM materials WHERE card_id = ? OR (card_id IS NULL AND tower_model = ?)').run(
      cardId,
      towerModel
    )
    const insert = db.prepare(
      `INSERT INTO materials (id, category, tower_model, card_id, name, spec, unit, qty_per_tower, note, source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const seen = new Set<string>()
    for (const row of rows) {
      const key = `${row.category}\u0000${row.spec}`
      if (seen.has(key)) continue
      seen.add(key)
      insert.run(
        randomUUID(),
        row.category,
        towerModel,
        cardId,
        `${row.category} ${row.spec}`.trim(),
        row.spec,
        row.unit,
        row.qtyPerTower,
        row.note,
        'Excel 导入',
        now,
        now
      )
      written += 1
    }
    db.prepare('UPDATE material_cards SET updated_at = ? WHERE id = ?').run(now, cardId)
  })
  run()
  return written
}

export function listOrders(): PurchaseOrder[] {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT o.*, (SELECT COUNT(*) FROM purchase_items i WHERE i.order_id = o.id AND i.deleted_at IS NULL) AS item_count
       FROM purchase_orders o WHERE o.deleted_at IS NULL ORDER BY o.created_at DESC`
    )
    .all() as OrderRow[]
  return rows.map(mapOrder)
}

function getOrder(id: string): PurchaseOrder | null {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT o.*, (SELECT COUNT(*) FROM purchase_items i WHERE i.order_id = o.id AND i.deleted_at IS NULL) AS item_count
       FROM purchase_orders o WHERE o.id = ? AND o.deleted_at IS NULL`
    )
    .get(id) as OrderRow | undefined
  return row ? mapOrder(row) : null
}

function listItems(orderId: string): PurchaseItem[] {
  const db = getDb()
  const rows = db
    .prepare('SELECT * FROM purchase_items WHERE order_id = ? AND deleted_at IS NULL ORDER BY seq ASC, rowid ASC')
    .all(orderId) as ItemRow[]
  return rows.map(mapItem)
}

export function getOrderDetail(id: string): PurchaseOrderDetail {
  const order = getOrder(id)
  if (!order) throw new AppError('订单不存在')
  const items = listItems(id)
  return { order, items, groups: buildGroups(id, items) }
}

function defaultGroups(): PurchaseGroup[] {
  return CATEGORY_ORDER.map((category) => ({ key: category, name: category }))
}


/** 订单的组件分组：存过就按存的顺序；老订单按模板 13 组在前，数据里多出来的组补在后面 */
function buildGroups(orderId: string, items: PurchaseItem[]): PurchaseGroup[] {
  const row = getDb().prepare('SELECT groups_json FROM purchase_orders WHERE id = ?').get(orderId) as
    { groups_json: string | null } | undefined
  const stored = parseGroups(row?.groups_json ?? null)
  if (stored) return stored
  const groups = defaultGroups()
  const known = new Set(groups.map((group) => group.key))
  for (const item of items) {
    const key = normalizeCategory(item.category)
    if (known.has(key)) continue
    known.add(key)
    groups.push({ key, name: key })
  }
  return groups
}

/** 保存组件分组（顺序 + 显示名），只改这一列，不动明细 */
export function updateGroups(orderId: string, groups: PurchaseGroup[]): PurchaseGroup[] {
  const db = getDb()
  const cleaned = cleanGroups(groups)
  recordChange(orderId, '调整组件', () => {
    db.prepare('UPDATE purchase_orders SET groups_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(cleaned),
      new Date().toISOString(),
      orderId
    )
  })
  return cleaned
}

const GROUP_TEMPLATE_KEY = 'purchase.groupTemplate'

/** 默认组件模板：新订单直接套用，省得每单重调一遍 */
export function readGroupTemplate(): PurchaseGroup[] | null {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(GROUP_TEMPLATE_KEY) as
    { value: string } | undefined
  return parseGroups(row?.value ?? null)
}

export function saveGroupTemplate(groups: PurchaseGroup[]): PurchaseGroup[] {
  // 模板只存顺序和显示名；组件备注属于具体订单，不跟着模板带到下一单
  const cleaned = cleanGroups(groups).map(({ key, name }) => ({ key, name }))
  getDb()
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(GROUP_TEMPLATE_KEY, JSON.stringify(cleaned))
  return cleaned
}

function cleanGroups(groups: PurchaseGroup[]): PurchaseGroup[] {
  const cleaned: PurchaseGroup[] = []
  const seen = new Set<string>()
  for (const group of groups) {
    const key = group.key.trim()
    const name = group.name.trim()
    if (!key || !name || seen.has(key)) continue
    seen.add(key)
    const note = typeof group.note === 'string' ? group.note.trim().slice(0, 500) : ''
    cleaned.push(note ? { key, name, note } : { key, name })
  }
  if (cleaned.length === 0) throw new AppError('至少要保留一个组件')
  return cleaned
}

/** 删掉一个组件：明细打软删除、组从列表里摘掉（界面会先让用户确认），现场留给撤销 */
export function removeGroup(orderId: string, key: string): void {
  const db = getDb()
  const items = listItems(orderId)
  const groups = buildGroups(orderId, items)
  if (groups.filter((group) => group.key !== key).length === 0) throw new AppError('至少要保留一个组件')
  const removed = items.filter((item) => normalizeCategory(item.category) === key)
  recordChange(orderId, `删除组件「${groups.find((group) => group.key === key)?.name ?? key}」`, () => {
    const remove = db.transaction(() => {
      softDeleteItems(removed.map((item) => item.id))
      const next = groups.filter((group) => group.key !== key)
      db.prepare('UPDATE purchase_orders SET groups_json = ?, updated_at = ? WHERE id = ?').run(
        JSON.stringify(next),
        new Date().toISOString(),
        orderId
      )
    })
    remove()
  })
}

/** 按「组件顺序 + seq」把整单明细排成一条线，排序只在这条线上动，再回写 seq */
function orderItems(orderId: string, items: PurchaseItem[]): PurchaseItem[] {
  const ordered: PurchaseItem[] = []
  const used = new Set<string>()
  for (const group of buildGroups(orderId, items)) {
    for (const item of items) {
      if (used.has(item.id) || normalizeCategory(item.category) !== group.key) continue
      ordered.push(item)
      used.add(item.id)
    }
  }
  for (const item of items) {
    if (!used.has(item.id)) ordered.push(item)
  }
  return ordered
}

function writeSeq(ordered: PurchaseItem[], categoryOfMoved?: { id: string; category: string }): void {
  const db = getDb()
  const rewrite = db.transaction(() => {
    const statement = db.prepare('UPDATE purchase_items SET seq = ? WHERE id = ?')
    ordered.forEach((item, at) => statement.run(at + 1, item.id))
    if (categoryOfMoved) {
      db.prepare('UPDATE purchase_items SET category = ? WHERE id = ?').run(
        categoryOfMoved.category,
        categoryOfMoved.id
      )
    }
  })
  rewrite()
}

/** 同一组件内上移/下移一行 */
export function moveItem(id: string, dir: 'up' | 'down'): void {
  const row = getDb().prepare('SELECT * FROM purchase_items WHERE id = ?').get(id) as ItemRow | undefined
  if (!row || row.deleted_at) throw new AppError('明细行不存在')
  const ordered = orderItems(row.order_id, listItems(row.order_id))
  const index = ordered.findIndex((item) => item.id === id)
  const target = dir === 'up' ? index - 1 : index + 1
  if (index < 0 || target < 0 || target >= ordered.length) return
  if (normalizeCategory(ordered[target].category) !== normalizeCategory(ordered[index].category)) return
  const moved = ordered[index]
  ordered[index] = ordered[target]
  ordered[target] = moved
  recordChange(row.order_id, '调整行顺序', () => writeSeq(ordered))
}

/** 拖到某一行前面；跨组件拖时这行跟着目标换组件 */
export function moveItemTo(id: string, targetId: string): void {
  if (id === targetId) return
  const row = getDb().prepare('SELECT * FROM purchase_items WHERE id = ?').get(id) as ItemRow | undefined
  if (!row || row.deleted_at) throw new AppError('明细行不存在')
  const ordered = orderItems(row.order_id, listItems(row.order_id))
  const from = ordered.findIndex((item) => item.id === id)
  if (from < 0) return
  const [moved] = ordered.splice(from, 1)
  const to = ordered.findIndex((item) => item.id === targetId)
  if (to < 0) return
  const targetCategory = normalizeCategory(ordered[to].category)
  ordered.splice(to, 0, moved)
  const category = normalizeCategory(moved.category)
  recordChange(row.order_id, '拖动行位置', () =>
    writeSeq(ordered, category === targetCategory ? undefined : { id: moved.id, category: targetCategory })
  )
}

function nextCode(): string {
  const db = getDb()
  const today = new Date()
  const ymd = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`
  const prefix = `PO-${ymd}-`
  // 按数字取最大值：字符串排序里 PO-…-99 会排在 PO-…-100 后面，第 100 单就撞号了
  const rows = db.prepare('SELECT code FROM purchase_orders WHERE code LIKE ?').all(`${prefix}%`) as {
    code: string
  }[]
  let max = 0
  for (const row of rows) {
    const value = Number(row.code.slice(prefix.length))
    if (Number.isInteger(value) && value > max) max = value
  }
  return `${prefix}${String(max + 1).padStart(2, '0')}`
}

export function createOrder(input: PurchaseCreateInput): PurchaseOrderDetail {
  const db = getDb()
  const id = randomUUID()
  const nowDate = new Date()
  const now = nowDate.toISOString()
  const orderDate = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(
    nowDate.getDate()
  ).padStart(2, '0')}`
  const code = nextCode()
  const groups = input.groups ? cleanGroups(input.groups) : readGroupTemplate()
  db.prepare(
    `INSERT INTO purchase_orders (id, code, model, customer, project_id, workspace_id, tower_qty, status, source_files, note, groups_json, towers_json, order_date, created_at, updated_at)
     VALUES (@id, @code, @model, @customer, @projectId, NULL, @qty, 'draft', @sourceFiles, @note, @groups, @towers, @orderDate, @now, @now)`
  ).run({
    id,
    code,
    model: input.model,
    customer: input.customer?.trim() || null,
    projectId: input.projectId?.trim() || null,
    qty: input.towerQty && input.towerQty > 0 ? input.towerQty : 1,
    note: input.note?.trim() || null,
    sourceFiles: input.sourceFiles?.length ? JSON.stringify(input.sourceFiles) : '[]',
    groups: groups ? JSON.stringify(groups) : null,
    towers: input.towers && input.towers.length > 1 ? JSON.stringify(input.towers) : null,
    orderDate,
    now
  })
  return getOrderDetail(id)
}

export function removeOrder(id: string): void {
  const db = getDb()
  const order = getOrder(id)
  if (!order) return
  recordChange(id, '删除订单', () => {
    const now = new Date().toISOString()
    db.prepare('UPDATE purchase_orders SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, id)
  })
}

export function setOrderStatus(id: string, status: PurchaseStatus): PurchaseOrder {
  const db = getDb()
  recordChange(id, '修改订单状态', () => {
    db.prepare('UPDATE purchase_orders SET status = ?, updated_at = ? WHERE id = ?').run(
      status,
      new Date().toISOString(),
      id
    )
  })
  const order = getOrder(id)
  if (!order) throw new AppError('订单不存在')
  return order
}

export function updateOrderMeta(patch: PurchaseMetaPatch): PurchaseOrder {
  const db = getDb()
  const row = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(patch.id) as OrderRow | undefined
  if (!row || row.deleted_at) throw new AppError('订单不存在')
  let oldTowers = parseTowers(row.towers_json, row.model, row.tower_qty)
  // 与 mapOrder 同一套兼容：老多塔型单没有每塔 draftQty，但整单生成台数等于当前总台数时，
  // 说明创建后没改过台数，先按各塔当前台数补上；否则改一台塔会把另一台也误标成“没生成过”。
  if (oldTowers.length > 1 && row.draft_tower_qty !== null && row.draft_tower_qty === row.tower_qty) {
    oldTowers = oldTowers.map((tower) => (tower.draftQty === undefined ? { ...tower, draftQty: tower.qty } : tower))
  }
  const towers = patch.towers
    ? patch.towers
        .map((tower) => {
          const model = tower.model.trim()
          const qty = Number(tower.qty)
          // 改台数只改 qty，原塔型已经生成到几台要保留；新加的塔型没有 draftQty，
          // 界面会显示“还没生成”，不会拿别的塔型的材料冒充。
          const old = oldTowers.find((item) => item.model === model)
          return old?.draftQty !== undefined ? { model, qty, draftQty: old.draftQty } : { model, qty }
        })
        .filter((tower) => tower.model && Number.isInteger(tower.qty) && tower.qty >= 1 && tower.qty <= 1000)
    : null
  if (patch.towers && (!towers || towers.length < 2)) throw new AppError('合并订单至少要有两个塔型')
  const nextQty = towers ? towers.reduce((sum, tower) => sum + tower.qty, 0) : patch.towerQty
  // 合并订单改某台塔的台数时，标题里的「X 台」也跟着重写，避免标题和页签对不上
  const nextModel = towers
    ? towers.map((tower) => `${tower.model} ${tower.qty}台`).join(' + ')
    : patch.model === undefined
      ? row.model
      : patch.model
  recordChange(patch.id, '修改订单信息', () => {
    db.prepare(
      `UPDATE purchase_orders SET model = @model, customer = @customer, project_id = @projectId, tower_qty = @qty, note = @note,
       towers_json = @towers, ship_date = @shipDate, ship_address = @shipAddress, contact_phone = @phone, order_date = @orderDate,
       updated_at = @now WHERE id = @id`
    ).run({
      id: patch.id,
      model: nextModel,
      customer: patch.customer === undefined ? row.customer : patch.customer,
      projectId: patch.projectId === undefined ? row.project_id : patch.projectId,
      qty: nextQty === undefined ? row.tower_qty : nextQty,
      towers: towers ? JSON.stringify(towers) : row.towers_json,
      note: patch.note === undefined ? row.note : patch.note,
      shipDate: patch.shipDate === undefined ? row.ship_date : patch.shipDate,
      shipAddress: patch.shipAddress === undefined ? row.ship_address : patch.shipAddress,
      phone: patch.contactPhone === undefined ? row.contact_phone : patch.contactPhone,
      orderDate: patch.orderDate === undefined ? row.order_date : patch.orderDate,
      now: new Date().toISOString()
    })
  })
  const order = getOrder(patch.id)
  if (!order) throw new AppError('订单不存在')
  return order
}

function nextSeq(orderId: string): number {
  const db = getDb()
  const row = db.prepare('SELECT MAX(seq) AS maxSeq FROM purchase_items WHERE order_id = ?').get(orderId) as {
    maxSeq: number | null
  }
  return (row.maxSeq ?? 0) + 1
}

export function addItem(input: PurchaseItemInput): PurchaseItem {
  const db = getDb()
  const id = randomUUID()
  const now = new Date().toISOString()
  // 界面已经拦了一道，这里再收一道：万一有别的入口直接调 IPC，也不能把 1.5 件 / 负数写进库
  const unit = sanitizeUnit(input.unit ?? unitOfCategory(input.category), '件')
  const qty = input.qty ?? 0
  const problem = qtyProblem(unit, qty)
  if (problem) throw new AppError(problem)
  recordChange(input.orderId, '添加 1 行明细', () => {
    db.prepare(
      `INSERT INTO purchase_items (id, order_id, seq, category, name, spec, unit, qty, source_kind, evidence, conflict, note, material_id, tower_model, created_at)
       VALUES (@id, @orderId, @seq, @category, @name, @spec, @unit, @qty, @source, NULL, NULL, @note, @materialId, @towerModel, @now)`
    ).run({
      id,
      orderId: input.orderId,
      seq: nextSeq(input.orderId),
      category: input.category,
      name: input.name,
      spec: input.spec,
      unit,
      qty,
      source: input.sourceKind ?? 'manual',
      note: input.note ?? null,
      materialId: input.materialId ?? null,
      towerModel: input.towerModel?.trim() || null,
      now
    })
    db.prepare('UPDATE purchase_orders SET updated_at = ? WHERE id = ?').run(now, input.orderId)
  })
  const row = db.prepare('SELECT * FROM purchase_items WHERE id = ?').get(id) as ItemRow
  return mapItem(row)
}

export function updateItem(patch: PurchaseItemPatch): PurchaseItem {
  const db = getDb()
  const row = db.prepare('SELECT * FROM purchase_items WHERE id = ?').get(patch.id) as ItemRow | undefined
  if (!row || row.deleted_at) throw new AppError('明细行不存在')
  // 只改分类（拖到别的组）时，单位要跟着分类走：目标分类有约定单位（喷淋水泵按台）就换成它，
  // 否则把一行挪进「喷淋水泵」组还留着“件”，导出就成了“12 件喷淋水泵”
  let nextUnit = patch.unit === undefined ? row.unit : sanitizeUnit(patch.unit, row.unit || '件')
  if (patch.unit === undefined && patch.category !== undefined) {
    const nextDefault = unitOfCategory(normalizeCategory(patch.category))
    // 数量是 1.5 米这种小数时，硬换成「台」会变成库里不合规的数，这时候宁可保留原单位
    if (nextDefault && qtyProblem(nextDefault, patch.qty ?? row.qty) === null) nextUnit = nextDefault
  }
  const nextQty = patch.qty ?? row.qty
  // 只在「这次真的动了数量或单位」时校验，历史里的老行只改备注/规格不会被卡住
  if (patch.qty !== undefined || patch.unit !== undefined) {
    const problem = qtyProblem(nextUnit?.trim() || '件', nextQty)
    if (problem) throw new AppError(problem)
  }
  recordChange(row.order_id, '修改明细', () => {
    db.prepare(
      `UPDATE purchase_items SET qty = @qty, spec = @spec, name = @name, unit = @unit, category = @category,
       note = @note, conflict = @conflict, source_kind = @source WHERE id = @id`
    ).run({
      id: patch.id,
      qty: nextQty,
      spec: patch.spec ?? row.spec,
      name: patch.name ?? row.name,
      unit: nextUnit,
      category: patch.category ?? row.category,
      note: patch.note === undefined ? row.note : patch.note,
      conflict: patch.conflict === undefined ? row.conflict : patch.conflict,
      source: patch.sourceKind ?? row.source_kind
    })
    db.prepare('UPDATE purchase_orders SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), row.order_id)
  })
  return mapItem(db.prepare('SELECT * FROM purchase_items WHERE id = ?').get(patch.id) as ItemRow)
}

/** 撤销/重做用整单快照：订单一行 + 明细全量，改动前存一份、改动后再存一份，回退就是整张还原 */
interface OrderSnapshot {
  order: OrderRow
  items: ItemRow[]
}

interface UndoEntry {
  orderId: string
  label: string
  before: OrderSnapshot
  after: OrderSnapshot
}

const UNDO_LIMIT = 10
// 撤销栈按订单分开存：在 A 单改完切到 B 按 Ctrl+Z，不会把 A 悄悄回滚
const undoStacks = new Map<string, UndoEntry[]>()
const redoStacks = new Map<string, UndoEntry[]>()

function stackOf(map: Map<string, UndoEntry[]>, orderId: string): UndoEntry[] {
  let stack = map.get(orderId)
  if (!stack) {
    stack = []
    map.set(orderId, stack)
  }
  return stack
}

function pushUndo(entry: UndoEntry): void {
  const stack = stackOf(undoStacks, entry.orderId)
  stack.push(entry)
  while (stack.length > UNDO_LIMIT) stack.shift()
  // 同一订单有新改动，它的重做栈就失效；别的订单不受影响
  redoStacks.delete(entry.orderId)
}

/** 清掉某张订单的撤销/重做记录（关闭撤销提示条时用） */
export function clearUndo(orderId: string): void {
  undoStacks.delete(orderId)
  redoStacks.delete(orderId)
}

/** 事务回滚后把刚 push 的那一步撤销记录拿掉；不要误删这张单更早的撤销历史 */
export function dropLastUndo(orderId: string): void {
  const stack = undoStacks.get(orderId)
  if (!stack || stack.length === 0) return
  stack.pop()
  // 这一步刚让重做栈失效，回滚后没法恢复旧的重做栈，保持为空比留错数据安全
  redoStacks.delete(orderId)
}

function readSnapshot(orderId: string): OrderSnapshot {
  const db = getDb()
  const order = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(orderId) as OrderRow | undefined
  if (!order) throw new AppError('订单不存在')
  const items = db
    .prepare('SELECT * FROM purchase_items WHERE order_id = ? ORDER BY seq ASC, rowid ASC')
    .all(orderId) as ItemRow[]
  return { order, items }
}

function restoreSnapshot(snapshot: OrderSnapshot): boolean {
  const db = getDb()
  const order = snapshot.order
  if (!db.prepare('SELECT 1 FROM purchase_orders WHERE id = ?').get(order.id)) return false
  const run = db.transaction(() => {
    db.prepare(
      `UPDATE purchase_orders SET code = @code, model = @model, customer = @customer, project_id = @projectId,
       workspace_id = @workspaceId, tower_qty = @qty, draft_tower_qty = @draftQty,
       status = @status, source_files = @sourceFiles, note = @note,
       ship_date = @shipDate, ship_address = @shipAddress, contact_phone = @phone, order_date = @orderDate,
       groups_json = @groups, towers_json = @towers, deleted_at = @deletedAt, created_at = @createdAt, updated_at = @updatedAt
       WHERE id = @id`
    ).run({
      id: order.id,
      code: order.code,
      model: order.model,
      customer: order.customer,
      projectId: order.project_id,
      workspaceId: order.workspace_id,
      qty: order.tower_qty,
      draftQty: order.draft_tower_qty,
      status: order.status,
      sourceFiles: order.source_files,
      note: order.note,
      shipDate: order.ship_date,
      shipAddress: order.ship_address,
      phone: order.contact_phone,
      orderDate: order.order_date,
      groups: order.groups_json,
      towers: order.towers_json,
      deletedAt: order.deleted_at,
      createdAt: order.created_at,
      updatedAt: order.updated_at
    })
    db.prepare('DELETE FROM purchase_items WHERE order_id = ?').run(order.id)
    const insert = db.prepare(
      `INSERT INTO purchase_items (id, order_id, seq, category, name, spec, unit, qty, source_kind,
       evidence, conflict, note, material_id, tower_model, created_at, deleted_at)
       VALUES (@id, @orderId, @seq, @category, @name, @spec, @unit, @qty, @source,
       @evidence, @conflict, @note, @materialId, @towerModel, @createdAt, @deletedAt)`
    )
    for (const item of snapshot.items) {
      insert.run({
        id: item.id,
        orderId: item.order_id,
        seq: item.seq,
        category: item.category,
        name: item.name,
        spec: item.spec,
        unit: item.unit,
        qty: item.qty,
        source: item.source_kind,
        evidence: item.evidence,
        conflict: item.conflict,
        note: item.note,
        materialId: item.material_id,
        towerModel: item.tower_model,
        createdAt: item.created_at,
        deletedAt: item.deleted_at
      })
    }
  })
  run()
  return true
}

/** 包一次改动：改前改后各存一张快照，撤销直接回到改前；动作本身和快照写入同一个事务 */
function recordChange(orderId: string, label: string, action: () => void): void {
  const db = getDb()
  db.transaction(() => {
    const before = readSnapshot(orderId)
    action()
    pushUndo({ orderId, label, before, after: readSnapshot(orderId) })
  })()
}

function softDeleteItems(ids: string[]): void {
  const statement = getDb().prepare('UPDATE purchase_items SET deleted_at = ? WHERE id = ?')
  const now = new Date().toISOString()
  for (const id of ids) statement.run(now, id)
}

export function removeItem(id: string): void {
  const db = getDb()
  const row = db.prepare('SELECT * FROM purchase_items WHERE id = ?').get(id) as ItemRow | undefined
  if (!row || row.deleted_at) return
  recordChange(row.order_id, '删除 1 行明细', () => {
    softDeleteItems([id])
    db.prepare('UPDATE purchase_orders SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), row.order_id)
  })
}

/** 撤销这张订单的上一步：整单还原到操作前；别的订单的撤销栈不受影响 */
export function undoDelete(orderId: string): PurchaseUndoResult | null {
  const stack = undoStacks.get(orderId)
  const entry = stack?.[stack.length - 1]
  if (!stack || !entry) return null
  if (!restoreSnapshot(entry.before)) {
    undoStacks.delete(orderId)
    redoStacks.delete(orderId)
    return null
  }
  stack.pop()
  stackOf(redoStacks, orderId).push(entry)
  return { orderId: entry.orderId, label: entry.label, remaining: stack.length }
}

/** 重做：把这张订单撤销掉的那一步重新做一遍 */
export function redoDelete(orderId: string): PurchaseUndoResult | null {
  const stack = redoStacks.get(orderId)
  const entry = stack?.[stack.length - 1]
  if (!stack || !entry) return null
  if (!restoreSnapshot(entry.after)) {
    undoStacks.delete(orderId)
    redoStacks.delete(orderId)
    return null
  }
  stack.pop()
  stackOf(undoStacks, orderId).push(entry)
  return { orderId: entry.orderId, label: entry.label, remaining: stackOf(undoStacks, orderId).length }
}

/** 最近删除：订单在前、单行在后，最多各 30 条；顺手清掉超过 30 天的 */
export function listDeleted(): PurchaseDeletedEntry[] {
  const db = getDb()
  purgeExpired()
  const orders = db
    .prepare(
      `SELECT o.id, o.code, o.model, o.customer, o.deleted_at,
        (SELECT COUNT(*) FROM purchase_items i WHERE i.order_id = o.id) AS n
       FROM purchase_orders o WHERE o.deleted_at IS NOT NULL ORDER BY o.deleted_at DESC LIMIT 30`
    )
    .all() as { id: string; code: string; model: string; customer: string | null; deleted_at: string; n: number }[]
  const items = db
    .prepare(
      `SELECT i.id, i.order_id, i.category, i.spec, i.name, i.qty, i.deleted_at, o.code, o.model
       FROM purchase_items i JOIN purchase_orders o ON o.id = i.order_id
       WHERE i.deleted_at IS NOT NULL AND o.deleted_at IS NULL ORDER BY i.deleted_at DESC LIMIT 30`
    )
    .all() as {
    id: string
    order_id: string
    category: string
    spec: string
    name: string
    qty: number
    deleted_at: string
    code: string
    model: string
  }[]
  const result: PurchaseDeletedEntry[] = orders.map((row) => ({
    kind: 'order',
    id: row.id,
    label: `订单 ${row.code} ${row.model}${row.customer ? ` · ${row.customer}` : ''}`,
    detail: `含 ${row.n} 行明细`,
    deletedAt: row.deleted_at
  }))
  for (const row of items) {
    result.push({
      kind: 'item',
      id: row.id,
      label: `${row.code} ${row.model} · ${normalizeCategory(row.category)} ${row.spec || row.name}`,
      detail: `数量 ${row.qty}`,
      deletedAt: row.deleted_at
    })
  }
  return result
}

export function restoreDeleted(kind: 'order' | 'item', id: string): void {
  const db = getDb()
  if (kind === 'order') {
    db.prepare('UPDATE purchase_orders SET deleted_at = NULL WHERE id = ?').run(id)
    return
  }
  const row = db.prepare('SELECT * FROM purchase_items WHERE id = ?').get(id) as ItemRow | undefined
  if (!row) return
  // 订单还在回收站里时，单独恢复明细会变成“看不见的孤儿行”，先让用户恢复订单
  const order = db.prepare('SELECT deleted_at FROM purchase_orders WHERE id = ?').get(row.order_id) as
    { deleted_at: string | null } | undefined
  if (!order || order.deleted_at) throw new AppError('这张订单还在「最近删除」里，先把订单恢复')
  db.prepare('UPDATE purchase_items SET deleted_at = NULL WHERE id = ?').run(id)
  const key = normalizeCategory(row.category)
  const groups = buildGroups(row.order_id, listItems(row.order_id))
  if (!groups.some((group) => group.key === key)) {
    db.prepare('UPDATE purchase_orders SET groups_json = ? WHERE id = ?').run(
      JSON.stringify([...groups, { key, name: key }]),
      row.order_id
    )
  }
}

function orderHasReceivingLinks(db: ReturnType<typeof getDb>, orderId: string): boolean {
  const trackings = db.prepare('SELECT COUNT(*) AS n FROM purchase_trackings WHERE purchase_order_id = ?').get(orderId) as { n: number }
  const receipts = db.prepare('SELECT COUNT(*) AS n FROM purchase_receipts WHERE purchase_order_id = ?').get(orderId) as { n: number }
  return Number(trackings.n) > 0 || Number(receipts.n) > 0
}

function itemHasReceivingLinks(db: ReturnType<typeof getDb>, itemId: string, orderId: string): boolean {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM purchase_trackings WHERE order_item_id = ? OR source_key = 'po:' || ? || ':' || ?")
    .get(itemId, orderId, itemId) as { n: number }
  const receipt = db.prepare('SELECT COUNT(*) AS n FROM purchase_receipts WHERE order_item_id = ?').get(itemId) as { n: number }
  return Number(row.n) > 0 || Number(receipt.n) > 0
}

/** 最近删除保留 30 天；过期且没有跟踪/收货引用的才清理，有引用的保留不删 */
function purgeExpired(): void {
  const db = getDb()
  const before = new Date(Date.now() - 30 * 86400000).toISOString()
  const orders = db
    .prepare('SELECT id FROM purchase_orders WHERE deleted_at IS NOT NULL AND deleted_at < ?')
    .all(before) as { id: string }[]
  const purge = db.transaction(() => {
    for (const order of orders) {
      if (orderHasReceivingLinks(db, order.id)) continue
      const items = db.prepare('SELECT id FROM purchase_items WHERE order_id = ?').all(order.id) as { id: string }[]
      if (items.some((item) => itemHasReceivingLinks(db, item.id, order.id))) continue
      db.prepare('DELETE FROM purchase_items WHERE order_id = ?').run(order.id)
      db.prepare('DELETE FROM purchase_orders WHERE id = ?').run(order.id)
    }
    db.prepare(
      `DELETE FROM purchase_items WHERE deleted_at IS NOT NULL AND deleted_at < ?
       AND NOT EXISTS (SELECT 1 FROM purchase_trackings t WHERE t.order_item_id = purchase_items.id OR t.source_key = 'po:' || purchase_items.order_id || ':' || purchase_items.id)
       AND NOT EXISTS (SELECT 1 FROM purchase_receipts r WHERE r.order_item_id = purchase_items.id)`
    ).run(before)
  })
  purge()
}

/** 彻底删除：有跟踪或收货记录的订单/明细禁止清理，避免留下孤儿数据 */
export function purgeDeleted(kind: 'order' | 'item', id: string): void {
  const db = getDb()
  if (kind === 'order') {
    if (orderHasReceivingLinks(db, id)) {
      throw new AppError('这张采购单已经生成采购跟踪或收货记录，不能彻底删除；保留订单或先处理相关跟踪')
    }
    const run = db.transaction(() => {
      db.prepare('DELETE FROM purchase_items WHERE order_id = ?').run(id)
      db.prepare('DELETE FROM purchase_orders WHERE id = ? AND deleted_at IS NOT NULL').run(id)
    })
    run()
    return
  }
  const item = db.prepare('SELECT order_id FROM purchase_items WHERE id = ? AND deleted_at IS NOT NULL').get(id) as { order_id: string } | undefined
  if (!item) return
  if (itemHasReceivingLinks(db, id, item.order_id)) {
    throw new AppError('这条明细已经生成采购跟踪或收货记录，不能彻底删除')
  }
  db.prepare('DELETE FROM purchase_items WHERE id = ? AND deleted_at IS NOT NULL').run(id)
}

/** 一键清空「最近删除」：有跟踪/收货引用的订单先阻断并说明，其余才清理 */
export function purgeAllDeleted(): { orders: number; items: number } {
  const db = getDb()
  const orderRows = db.prepare('SELECT id, code FROM purchase_orders WHERE deleted_at IS NOT NULL').all() as { id: string; code: string }[]
  const linked = orderRows.filter((order) => orderHasReceivingLinks(db, order.id))
  if (linked.length > 0) {
    throw new AppError(`有 ${linked.length} 张采购单已经生成跟踪或收货记录（如 ${linked[0].code}），不能彻底删除；请保留这些订单`)
  }
  let orders = 0
  let items = 0
  const run = db.transaction(() => {
    for (const order of orderRows) {
      const orderItems = db.prepare('SELECT id FROM purchase_items WHERE order_id = ?').all(order.id) as { id: string }[]
      if (orderItems.some((item) => itemHasReceivingLinks(db, item.id, order.id))) continue
      orders += 1
      items += db.prepare('DELETE FROM purchase_items WHERE order_id = ?').run(order.id).changes
      db.prepare('DELETE FROM purchase_orders WHERE id = ?').run(order.id)
    }
    items += db.prepare(
      `DELETE FROM purchase_items WHERE deleted_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM purchase_trackings t WHERE t.order_item_id = purchase_items.id OR t.source_key = 'po:' || purchase_items.order_id || ':' || purchase_items.id)
       AND NOT EXISTS (SELECT 1 FROM purchase_receipts r WHERE r.order_item_id = purchase_items.id)`
    ).run().changes
  })
  run()
  return { orders, items }
}

/** 用资料库标准用量重算草稿行（保留手工行，替换上次自动生成的行） */
export function replaceDraftItems(
  orderId: string,
  items: PurchaseItemInput[],
  towerQty: number,
  draftQtyByModel?: Record<string, number>
): void {
  const db = getDb()
  recordChange(orderId, '按资料库生成草稿', () => {
    const now = new Date().toISOString()
    // 旧自动行不硬删：标成已删除，万一生成错了还能从「最近删除」捞回来
    db.prepare(
      `UPDATE purchase_items SET deleted_at = @now
       WHERE order_id = @orderId AND deleted_at IS NULL AND source_kind IN ('library','ai','history','template')`
    ).run({ now, orderId })
    for (const item of items) {
      // 批量生成不整单失败：单位收口、数量兜底，单位对不上的行直接挂「待核对」，让人一眼看到
      const unit = sanitizeUnit(item.unit, '件')
      const qty = Number.isFinite(item.qty ?? Number.NaN) && (item.qty ?? 0) >= 0 ? (item.qty ?? 0) : 0
      const unitIssue = qtyProblem(unit, qty)
      db.prepare(
        `INSERT INTO purchase_items (id, order_id, seq, category, name, spec, unit, qty, source_kind, evidence, conflict, note, material_id, tower_model, created_at)
         VALUES (@id, @orderId, @seq, @category, @name, @spec, @unit, @qty, @source, @evidence, @conflict, @note, @materialId, @towerModel, @now)`
      ).run({
        id: randomUUID(),
        orderId,
        seq: nextSeq(orderId),
        category: item.category,
        name: item.name,
        spec: item.spec,
        unit,
        qty,
        source: item.sourceKind ?? 'library',
        evidence: item.evidence ?? null,
        conflict: item.conflict ?? unitIssue ?? null,
        note: item.note ?? null,
        materialId: item.materialId ?? null,
        towerModel: item.towerModel?.trim() || null,
        now
      })
    }
    const order = db.prepare('SELECT model, tower_qty, towers_json FROM purchase_orders WHERE id = ?').get(orderId) as
      { model: string; tower_qty: number; towers_json: string | null } | undefined
    if (!order) throw new AppError('订单不存在')
    let towersJson: string | null = null
    let nextDraftQty = towerQty
    if (draftQtyByModel) {
      const towers = parseTowers(order.towers_json, order.model, order.tower_qty).map((tower) => {
        const generatedQty = draftQtyByModel[tower.model]
        return generatedQty !== undefined ? { ...tower, draftQty: generatedQty } : tower
      })
      towersJson = JSON.stringify(towers)
      nextDraftQty = towers.reduce((sum, tower) => sum + (tower.draftQty ?? 0), 0)
    }
    db.prepare(
      'UPDATE purchase_orders SET updated_at = ?, draft_tower_qty = ?, towers_json = COALESCE(?, towers_json) WHERE id = ?'
    ).run(now, nextDraftQty, towersJson, orderId)
  })
}

/** 多塔型订单里只替换某一台塔的自动行；其它塔型和手工行都不动 */
export function replaceTowerDraftItems(
  orderId: string,
  towerModel: string,
  items: PurchaseItemInput[],
  towerQty: number
): void {
  const db = getDb()
  const row = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(orderId) as OrderRow | undefined
  if (!row || row.deleted_at) throw new AppError('订单不存在')
  let towers = parseTowers(row.towers_json, row.model, row.tower_qty)
  if (towers.length > 1 && row.draft_tower_qty !== null && row.draft_tower_qty === row.tower_qty) {
    towers = towers.map((item) => (item.draftQty === undefined ? { ...item, draftQty: item.qty } : item))
  }
  const tower = towers.find((item) => item.model === towerModel)
  if (!tower) throw new AppError(`订单里没有塔型「${towerModel}」`)
  recordChange(orderId, `按单台用料重算「${towerModel}」`, () => {
    const now = new Date().toISOString()
    db.prepare(
      `UPDATE purchase_items SET deleted_at = @now
       WHERE order_id = @orderId AND tower_model = @towerModel AND deleted_at IS NULL
         AND source_kind IN ('library','ai','history','template')`
    ).run({ now, orderId, towerModel })
    for (const item of items) {
      const unit = sanitizeUnit(item.unit, '件')
      const qty = Number.isFinite(item.qty ?? Number.NaN) && (item.qty ?? 0) >= 0 ? (item.qty ?? 0) : 0
      const unitIssue = qtyProblem(unit, qty)
      db.prepare(
        `INSERT INTO purchase_items (id, order_id, seq, category, name, spec, unit, qty, source_kind, evidence, conflict, note, material_id, tower_model, created_at)
         VALUES (@id, @orderId, @seq, @category, @name, @spec, @unit, @qty, @source, @evidence, @conflict, @note, @materialId, @towerModel, @now)`
      ).run({
        id: randomUUID(),
        orderId,
        seq: nextSeq(orderId),
        category: item.category,
        name: item.name,
        spec: item.spec,
        unit,
        qty,
        source: item.sourceKind ?? 'library',
        evidence: item.evidence ?? null,
        conflict: item.conflict ?? unitIssue ?? null,
        note: item.note ?? null,
        materialId: item.materialId ?? null,
        towerModel,
        now
      })
    }
    const nextTowers = towers.map((item) => (item.model === towerModel ? { ...item, draftQty: towerQty } : item))
    const nextDraftQty = nextTowers.reduce((sum, item) => sum + (item.draftQty ?? 0), 0)
    db.prepare('UPDATE purchase_orders SET updated_at = ?, draft_tower_qty = ?, towers_json = ? WHERE id = ?').run(
      now,
      nextDraftQty,
      JSON.stringify(nextTowers),
      orderId
    )
  })
}

export function recordAnalysisRun(inputPath: string, model: string | null, summary: string): void {
  const db = getDb()
  db.prepare(
    `INSERT INTO analysis_runs (id, order_id, input_path, mode, status, summary, created_at)
     VALUES (?, NULL, ?, 'rule', 'done', ?, ?)`
  ).run(randomUUID(), inputPath, `${model ?? '未识别'}｜${summary}`, new Date().toISOString())
}
