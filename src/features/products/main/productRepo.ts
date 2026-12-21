import { getDb } from '@main/db'
import type {
  CoolingProduct,
  CoolingProductDetail,
  CoolingProductQuery,
  CoolingProductSaveInput,
  ProductChangeLog,
  ProductImportBatch,
  ProductImportStrategy,
  ProductLinkedDocument,
  ProductStatus
} from '@features/products/types'
import {
  PRODUCT_FIELD_DEFS,
  fieldDefOf,
  normalizeFieldValue,
  sameFieldValue
} from '@features/products/productFields'
import { AppError } from '@main/utils/result'
import { resolveModelId } from '@features/models/main/modelRepo'

interface ProductRow {
  product_code: string
  model_label: string
  category: string
  series: string | null
  product_name: string | null
  status: string
  nominal_tonnage: number
  cooling_capacity: string | null
  coil_group_count: number | null
  coil_diameter_mm: number | null
  long_pipe_length_mm: number | null
  short_pipe_length_mm: number | null
  coil_pipe_count: number | null
  single_row_pipe_count: number | null
  elbow_spec: string | null
  elbow_count: number | null
  long_heat_area_m2: number | null
  short_heat_area_m2: number | null
  elbow_heat_area_m2: number | null
  actual_total_heat_area_m2: number | null
  actual_area_per_ton_m2: number | null
  formula_heat_area_m2: number | null
  outer_dimensions: string | null
  auxiliary_dimensions: string | null
  spray_pump: string | null
  fan: string | null
  filler_dimensions: string | null
  filler_quantity: number | null
  spray_head_count: number | null
  pvc_board_dimensions: string | null
  pvc_board_quantity: number | null
  note: string | null
  source_file: string | null
  source_sheet: string | null
  source_row: number | null
  updated_by: string | null
  created_at: string
  updated_at: string
}

const PRODUCT_COLUMNS: { key: keyof CoolingProductSaveInput | 'sourceFile' | 'sourceSheet' | 'sourceRow'; column: string }[] = [
  { key: 'modelLabel', column: 'model_label' },
  { key: 'category', column: 'category' },
  { key: 'series', column: 'series' },
  { key: 'productName', column: 'product_name' },
  { key: 'nominalTonnage', column: 'nominal_tonnage' },
  { key: 'coolingCapacity', column: 'cooling_capacity' },
  { key: 'coilGroupCount', column: 'coil_group_count' },
  { key: 'coilDiameterMm', column: 'coil_diameter_mm' },
  { key: 'longPipeLengthMm', column: 'long_pipe_length_mm' },
  { key: 'shortPipeLengthMm', column: 'short_pipe_length_mm' },
  { key: 'coilPipeCount', column: 'coil_pipe_count' },
  { key: 'singleRowPipeCount', column: 'single_row_pipe_count' },
  { key: 'elbowSpec', column: 'elbow_spec' },
  { key: 'elbowCount', column: 'elbow_count' },
  { key: 'longHeatAreaM2', column: 'long_heat_area_m2' },
  { key: 'shortHeatAreaM2', column: 'short_heat_area_m2' },
  { key: 'elbowHeatAreaM2', column: 'elbow_heat_area_m2' },
  { key: 'actualTotalHeatAreaM2', column: 'actual_total_heat_area_m2' },
  { key: 'actualAreaPerTonM2', column: 'actual_area_per_ton_m2' },
  { key: 'formulaHeatAreaM2', column: 'formula_heat_area_m2' },
  { key: 'outerDimensions', column: 'outer_dimensions' },
  { key: 'auxiliaryDimensions', column: 'auxiliary_dimensions' },
  { key: 'sprayPump', column: 'spray_pump' },
  { key: 'fan', column: 'fan' },
  { key: 'fillerDimensions', column: 'filler_dimensions' },
  { key: 'fillerQuantity', column: 'filler_quantity' },
  { key: 'sprayHeadCount', column: 'spray_head_count' },
  { key: 'pvcBoardDimensions', column: 'pvc_board_dimensions' },
  { key: 'pvcBoardQuantity', column: 'pvc_board_quantity' },
  { key: 'note', column: 'note' }
]

function mapProduct(row: ProductRow): CoolingProduct {
  return {
    productCode: row.product_code,
    modelLabel: row.model_label,
    category: row.category,
    series: row.series,
    productName: row.product_name,
    status: row.status === 'disabled' ? 'disabled' : 'active',
    nominalTonnage: row.nominal_tonnage,
    coolingCapacity: row.cooling_capacity,
    coilGroupCount: row.coil_group_count,
    coilDiameterMm: row.coil_diameter_mm,
    longPipeLengthMm: row.long_pipe_length_mm,
    shortPipeLengthMm: row.short_pipe_length_mm,
    coilPipeCount: row.coil_pipe_count,
    singleRowPipeCount: row.single_row_pipe_count,
    elbowSpec: row.elbow_spec,
    elbowCount: row.elbow_count,
    longHeatAreaM2: row.long_heat_area_m2,
    shortHeatAreaM2: row.short_heat_area_m2,
    elbowHeatAreaM2: row.elbow_heat_area_m2,
    actualTotalHeatAreaM2: row.actual_total_heat_area_m2,
    actualAreaPerTonM2: row.actual_area_per_ton_m2,
    formulaHeatAreaM2: row.formula_heat_area_m2,
    outerDimensions: row.outer_dimensions,
    auxiliaryDimensions: row.auxiliary_dimensions,
    sprayPump: row.spray_pump,
    fan: row.fan,
    fillerDimensions: row.filler_dimensions,
    fillerQuantity: row.filler_quantity,
    sprayHeadCount: row.spray_head_count,
    pvcBoardDimensions: row.pvc_board_dimensions,
    pvcBoardQuantity: row.pvc_board_quantity,
    note: row.note,
    sourceFile: row.source_file,
    sourceSheet: row.source_sheet,
    sourceRow: row.source_row,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`)
}

/** 列表查询：关键字 / 系列 / 状态 / 类别组合；保持旧版按字符串传关键字的调用兼容 */
export function listCoolingProducts(query?: CoolingProductQuery | string): CoolingProduct[] {
  const normalized: CoolingProductQuery =
    typeof query === 'string' ? { keyword: query } : (query ?? {})
  const conditions: string[] = []
  const params: Record<string, string> = {}
  const keyword = normalized.keyword?.trim()
  if (keyword) {
    conditions.push(
      `(product_code LIKE @kw ESCAPE '\\'
        OR model_label LIKE @kw ESCAPE '\\'
        OR IFNULL(product_name, '') LIKE @kw ESCAPE '\\'
        OR IFNULL(series, '') LIKE @kw ESCAPE '\\'
        OR category LIKE @kw ESCAPE '\\'
        OR IFNULL(cooling_capacity, '') LIKE @kw ESCAPE '\\'
        OR IFNULL(outer_dimensions, '') LIKE @kw ESCAPE '\\'
        OR IFNULL(spray_pump, '') LIKE @kw ESCAPE '\\'
        OR IFNULL(fan, '') LIKE @kw ESCAPE '\\'
        OR IFNULL(note, '') LIKE @kw ESCAPE '\\')`
    )
    params.kw = `%${escapeLike(keyword)}%`
  }
  const series = normalized.series?.trim()
  if (series) {
    conditions.push("IFNULL(series, '') = @series")
    params.series = series
  }
  if (normalized.status && normalized.status !== 'all') {
    conditions.push('status = @status')
    params.status = normalized.status
  }
  const category = normalized.category?.trim()
  if (category) {
    conditions.push('category = @category')
    params.category = category
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const rows = getDb()
    .prepare(
      `SELECT * FROM cooling_products ${where}
       ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, nominal_tonnage, model_label, product_code`
    )
    .all(params) as ProductRow[]
  return rows.map(mapProduct)
}

export function getCoolingProduct(productCode: string): CoolingProduct | null {
  const row = getDb().prepare('SELECT * FROM cooling_products WHERE product_code = ?').get(productCode) as
    | ProductRow
    | undefined
  return row ? mapProduct(row) : null
}

export function listProductSeries(): string[] {
  const rows = getDb()
    .prepare(
      "SELECT DISTINCT IFNULL(series, '') AS series FROM cooling_products WHERE TRIM(IFNULL(series, '')) <> '' ORDER BY series"
    )
    .all() as { series: string }[]
  return rows.map((row) => row.series)
}

interface ChangeLogInput {
  productCode: string
  action: string
  fieldLabel?: string | null
  oldValue?: string | null
  newValue?: string | null
  source: string
  operator?: string | null
}

function writeChangeLog(log: ChangeLogInput, createdAt = new Date().toISOString()): void {
  getDb()
    .prepare(
      `INSERT INTO product_change_logs
        (product_code, action, field_label, old_value, new_value, source, operator, created_at)
       VALUES (@productCode, @action, @fieldLabel, @oldValue, @newValue, @source, @operator, @createdAt)`
    )
    .run({
      productCode: log.productCode,
      action: log.action,
      fieldLabel: log.fieldLabel ?? null,
      oldValue: log.oldValue ?? null,
      newValue: log.newValue ?? null,
      source: log.source,
      operator: log.operator ?? null,
      createdAt
    })
}

export function listProductChangeLogs(productCode: string, limit = 80): ProductChangeLog[] {
  const rows = getDb()
    .prepare(
      `SELECT id, product_code, action, field_label, old_value, new_value, source, operator, created_at
       FROM product_change_logs WHERE product_code = ? ORDER BY created_at DESC, id DESC LIMIT ?`
    )
    .all(productCode, limit) as {
    id: number
    product_code: string
    action: string
    field_label: string | null
    old_value: string | null
    new_value: string | null
    source: string
    operator: string | null
    created_at: string
  }[]
  return rows.map((row) => ({
    id: row.id,
    productCode: row.product_code,
    action: row.action,
    fieldLabel: row.field_label,
    oldValue: row.old_value,
    newValue: row.new_value,
    source: row.source,
    operator: row.operator,
    createdAt: row.created_at
  }))
}

/** 关联技术资料：按「型号」或「产品编号」匹配文档档案里的产品型号字段 */
export function listLinkedDocuments(productCode: string, modelLabel: string): ProductLinkedDocument[] {
  const rows = getDb()
    .prepare(
      `SELECT id, doc_code, title, category, version, status, file_ext, file_path, updated_at
       FROM technical_documents
       WHERE product_model = @code OR product_model = @model
       ORDER BY updated_at DESC, id DESC`
    )
    .all({ code: productCode, model: modelLabel }) as {
    id: number
    doc_code: string | null
    title: string
    category: string
    version: string | null
    status: string
    file_ext: string | null
    file_path: string
    updated_at: string
  }[]
  return rows.map((row) => ({
    id: row.id,
    docCode: row.doc_code,
    title: row.title,
    category: row.category,
    version: row.version,
    status: row.status,
    fileExt: row.file_ext,
    filePath: row.file_path,
    updatedAt: row.updated_at
  }))
}

export function getCoolingProductDetail(productCode: string): CoolingProductDetail {
  const product = getCoolingProduct(productCode)
  if (!product) throw new AppError(`没有找到产品：${productCode}`)
  return {
    product,
    logs: listProductChangeLogs(productCode),
    documents: listLinkedDocuments(productCode, product.modelLabel)
  }
}

const PRODUCT_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{1,78}[A-Za-z0-9]$/

function defaultProductName(category: string, modelLabel: string, tonnage: number): string {
  return `${category} ${modelLabel} ${Math.round(tonnage)}T`
}

function validateProductInput(input: CoolingProductSaveInput): CoolingProductSaveInput {
  const productCode = input.productCode.trim()
  const modelLabel = input.modelLabel.trim()
  const category = input.category.trim() || '闭式横流塔'
  const series = normalizeFieldValue(input.series) as string | null
  if (!productCode) throw new AppError('产品编号不能为空')
  if (!PRODUCT_CODE_PATTERN.test(productCode)) {
    throw new AppError('产品编号只能使用字母、数字、点、短横线和下划线，长度 3–80 位')
  }
  if (!modelLabel) throw new AppError('塔型/型号不能为空')
  if (!Number.isFinite(input.nominalTonnage) || input.nominalTonnage <= 0) {
    throw new AppError('名义吨位必须是大于 0 的数字')
  }
  for (const def of PRODUCT_FIELD_DEFS) {
    if (def.kind !== 'number') continue
    const value = input[def.key as keyof CoolingProductSaveInput] as number | null
    if (value !== null && value !== undefined && !Number.isFinite(value)) {
      throw new AppError(`${def.label}必须是数字`)
    }
  }
  return {
    ...input,
    productCode,
    modelLabel,
    category,
    series: series ?? category,
    productName:
      (normalizeFieldValue(input.productName) as string | null) ?? defaultProductName(category, modelLabel, input.nominalTonnage)
  }
}

function rowToSaveInput(product: CoolingProduct): CoolingProductSaveInput {
  return {
    productCode: product.productCode,
    modelLabel: product.modelLabel,
    category: product.category,
    series: product.series,
    productName: product.productName,
    nominalTonnage: product.nominalTonnage,
    coolingCapacity: product.coolingCapacity,
    coilGroupCount: product.coilGroupCount,
    coilDiameterMm: product.coilDiameterMm,
    longPipeLengthMm: product.longPipeLengthMm,
    shortPipeLengthMm: product.shortPipeLengthMm,
    coilPipeCount: product.coilPipeCount,
    singleRowPipeCount: product.singleRowPipeCount,
    elbowSpec: product.elbowSpec,
    elbowCount: product.elbowCount,
    longHeatAreaM2: product.longHeatAreaM2,
    shortHeatAreaM2: product.shortHeatAreaM2,
    elbowHeatAreaM2: product.elbowHeatAreaM2,
    actualTotalHeatAreaM2: product.actualTotalHeatAreaM2,
    actualAreaPerTonM2: product.actualAreaPerTonM2,
    formulaHeatAreaM2: product.formulaHeatAreaM2,
    outerDimensions: product.outerDimensions,
    auxiliaryDimensions: product.auxiliaryDimensions,
    sprayPump: product.sprayPump,
    fan: product.fan,
    fillerDimensions: product.fillerDimensions,
    fillerQuantity: product.fillerQuantity,
    sprayHeadCount: product.sprayHeadCount,
    pvcBoardDimensions: product.pvcBoardDimensions,
    pvcBoardQuantity: product.pvcBoardQuantity,
    note: product.note
  }
}

interface FieldDiff {
  key: keyof CoolingProductSaveInput
  label: string
  oldValue: string | number | null
  newValue: string | number | null
}

function diffFields(
  before: CoolingProductSaveInput | null,
  after: CoolingProductSaveInput,
  skipNullIncoming: boolean
): FieldDiff[] {
  const diffs: FieldDiff[] = []
  for (const def of PRODUCT_FIELD_DEFS) {
    const rawIncoming = after[def.key as keyof CoolingProductSaveInput] as string | number | null | undefined
    const incoming = def.kind === 'number' ? rawIncoming : normalizeFieldValue(rawIncoming)
    const oldValue = before ? (before[def.key as keyof CoolingProductSaveInput] as string | number | null) : null
    if (skipNullIncoming && (incoming === null || incoming === undefined)) continue
    if (!sameFieldValue((incoming ?? null) as string | number | null, oldValue ?? null)) {
      diffs.push({
        key: def.key,
        label: def.label,
        oldValue: oldValue ?? null,
        newValue: (incoming ?? null) as string | number | null
      })
    }
  }
  return diffs
}

/** 预览用：更新时会变化的字段中文名 */
export function previewChangedFields(existing: CoolingProduct, incoming: CoolingProductSaveInput): string[] {
  return diffFields(rowToSaveInput(existing), incoming, true).map((diff) => diff.label)
}

function insertProduct(input: CoolingProductSaveInput, now: string, operator: string, sourceMeta: {
  sourceFile: string | null
  sourceSheet: string | null
  sourceRow: number | null
}): void {
  const columns = ['product_code', 'status', 'model_id', 'source_file', 'source_sheet', 'source_row', 'updated_by', 'created_at', 'updated_at']
  const values = ['@productCode', "'active'", '@modelId', '@sourceFile', '@sourceSheet', '@sourceRow', '@operator', '@now', '@now']
  for (const item of PRODUCT_COLUMNS) {
    columns.push(item.column)
    values.push(`@${item.key}`)
  }
  const params: Record<string, unknown> = {
    productCode: input.productCode,
    modelId: resolveModelId(input.modelLabel),
    ...sourceMeta,
    operator,
    now
  }
  for (const item of PRODUCT_COLUMNS) {
    params[item.key] = (input as unknown as Record<string, unknown>)[item.key] ?? null
  }
  getDb()
    .prepare(`INSERT INTO cooling_products (${columns.join(', ')}) VALUES (${values.join(', ')})`)
    .run(params)
}

function updateProductFields(input: CoolingProductSaveInput, now: string, operator: string, sourceMeta: {
  sourceFile?: string | null
  sourceSheet?: string | null
  sourceRow?: number | null
}): void {
  const sets = PRODUCT_COLUMNS.map((item) => `${item.column} = @${item.key}`)
  sets.push('model_id = @modelId', 'updated_by = @operator', 'updated_at = @now')
  const params: Record<string, unknown> = {
    productCode: input.productCode,
    modelId: resolveModelId(input.modelLabel),
    operator,
    now
  }
  for (const item of PRODUCT_COLUMNS) {
    params[item.key] = (input as unknown as Record<string, unknown>)[item.key] ?? null
  }
  if (sourceMeta.sourceFile !== undefined) {
    sets.push('source_file = @sourceFile', 'source_sheet = @sourceSheet', 'source_row = @sourceRow')
    params.sourceFile = sourceMeta.sourceFile
    params.sourceSheet = sourceMeta.sourceSheet ?? null
    params.sourceRow = sourceMeta.sourceRow ?? null
  }
  getDb()
    .prepare(`UPDATE cooling_products SET ${sets.join(', ')} WHERE product_code = @productCode`)
    .run(params)
}

/** 手工新增或编辑产品；新增写 create 记录，编辑只记真正变化的字段 */
export function saveCoolingProduct(input: CoolingProductSaveInput, operator = '本机用户'): CoolingProduct {
  const normalized = validateProductInput(input)
  const existing = getCoolingProduct(normalized.productCode)
  const now = new Date().toISOString()
  const write = getDb().transaction(() => {
    if (!existing) {
      insertProduct(normalized, now, operator, { sourceFile: null, sourceSheet: null, sourceRow: null })
      writeChangeLog(
        {
          productCode: normalized.productCode,
          action: 'create',
          fieldLabel: null,
          oldValue: null,
          newValue: normalized.productName,
          source: 'manual',
          operator
        },
        now
      )
      return
    }
    const diffs = diffFields(rowToSaveInput(existing), normalized, false)
    if (diffs.length === 0) return
    updateProductFields(normalized, now, operator, {})
    for (const diff of diffs) {
      writeChangeLog(
        {
          productCode: normalized.productCode,
          action: 'manual',
          fieldLabel: diff.label,
          oldValue: String(diff.oldValue ?? ''),
          newValue: String(diff.newValue ?? ''),
          source: 'manual',
          operator
        },
        now
      )
    }
  })
  write()
  const saved = getCoolingProduct(normalized.productCode)
  if (!saved) throw new AppError('保存产品失败，请重试')
  return saved
}

export function setCoolingProductStatus(
  productCode: string,
  status: ProductStatus,
  operator = '本机用户'
): CoolingProduct {
  const existing = getCoolingProduct(productCode)
  if (!existing) throw new AppError(`没有找到产品：${productCode}`)
  if (existing.status === status) return existing
  const now = new Date().toISOString()
  const write = getDb().transaction(() => {
    getDb()
      .prepare('UPDATE cooling_products SET status = @status, updated_by = @operator, updated_at = @now WHERE product_code = @code')
      .run({ status, operator, now, code: productCode })
    writeChangeLog(
      {
        productCode,
        action: status === 'disabled' ? 'disable' : 'enable',
        fieldLabel: '状态',
        oldValue: existing.status === 'disabled' ? '停用' : '在用',
        newValue: status === 'disabled' ? '停用' : '在用',
        source: 'manual',
        operator
      },
      now
    )
  })
  write()
  const updated = getCoolingProduct(productCode)
  if (!updated) throw new AppError('更新产品状态失败')
  return updated
}

export function removeCoolingProduct(productCode: string, operator = '本机用户'): void {
  const existing = getCoolingProduct(productCode)
  if (!existing) throw new AppError(`没有找到产品：${productCode}`)
  const now = new Date().toISOString()
  const remove = getDb().transaction(() => {
    getDb().prepare('DELETE FROM cooling_products WHERE product_code = ?').run(productCode)
    writeChangeLog(
      {
        productCode,
        action: 'delete',
        fieldLabel: null,
        oldValue: existing.productName ?? existing.modelLabel,
        newValue: null,
        source: 'manual',
        operator
      },
      now
    )
  })
  remove()
}

export interface ApplyImportOptions {
  fileName: string
  filePath: string
  sheetName: string
  strategy: ProductImportStrategy
  totalRows: number
  skipped: number
  errors: number
  operator?: string
  backupFile?: string | null
}

export interface ApplyImportOutcome {
  created: number
  updated: number
  skipped: number
  errors: number
  batchId: number
}

/**
 * 把解析后的 Excel 行写入数据库：
 * - 整个导入放在一个事务里，任何一行抛错全部回滚；
 * - 更新时 Excel 空白单元格保留原值，不清空已有参数；
 * - 每个字段变化都记入修改记录，并写一条导入批次记录。
 */
export function applyProductImport(
  rows: (CoolingProductSaveInput & { rowNumber?: number | null })[],
  options: ApplyImportOptions
): ApplyImportOutcome {
  if (rows.length === 0 && options.skipped === 0) throw new AppError('没有可导入的产品数据')
  const operator = options.operator ?? '本机用户'
  const source = `excel:${options.fileName}`
  const seen = new Set<string>()
  for (const row of rows) {
    if (!row.productCode.trim()) throw new AppError('导入数据中存在空产品编号')
    if (!row.modelLabel.trim()) throw new AppError('导入数据中存在空型号')
    if (!Number.isFinite(row.nominalTonnage) || row.nominalTonnage <= 0) {
      throw new AppError(`产品「${row.modelLabel}」的名义吨位不正确`)
    }
    if (seen.has(row.productCode)) throw new AppError(`Excel 中产品编号重复：${row.productCode}`)
    seen.add(row.productCode)
  }

  const db = getDb()
  const now = new Date().toISOString()
  let created = 0
  let updated = 0
  let skipped = options.skipped
  const detail: { productCode: string; action: 'create' | 'update' | 'skip'; changed: string[] }[] = []

  const write = db.transaction(() => {
    for (const row of rows) {
      const existing = getCoolingProduct(row.productCode)
      if (options.strategy === 'create' && existing) {
        skipped += 1
        detail.push({ productCode: row.productCode, action: 'skip', changed: [] })
        continue
      }
      if (options.strategy === 'update' && !existing) {
        skipped += 1
        detail.push({ productCode: row.productCode, action: 'skip', changed: [] })
        continue
      }
      const normalized = validateProductInput(row)
      if (!existing) {
        insertProduct(normalized, now, operator, {
          sourceFile: options.fileName,
          sourceSheet: options.sheetName,
          sourceRow: row.rowNumber ?? null
        })
        writeChangeLog(
          {
            productCode: normalized.productCode,
            action: 'create',
            fieldLabel: null,
            oldValue: null,
            newValue: normalized.productName,
            source,
            operator
          },
          now
        )
        created += 1
        detail.push({ productCode: normalized.productCode, action: 'create', changed: [] })
        continue
      }
      const diffs = diffFields(rowToSaveInput(existing), normalized, true)
      const merged: CoolingProductSaveInput = rowToSaveInput(existing)
      for (const diff of diffs) {
        ;(merged as unknown as Record<string, unknown>)[diff.key] = diff.newValue
        writeChangeLog(
          {
            productCode: normalized.productCode,
            action: 'import',
            fieldLabel: diff.label,
            oldValue: String(diff.oldValue ?? ''),
            newValue: String(diff.newValue ?? ''),
            source,
            operator
          },
          now
        )
      }
      updateProductFields(merged, now, operator, {
        sourceFile: options.fileName,
        sourceSheet: options.sheetName,
        sourceRow: row.rowNumber ?? null
      })
      updated += 1
      detail.push({ productCode: normalized.productCode, action: 'update', changed: diffs.map((diff) => diff.label) })
    }

    db.prepare(
      `INSERT INTO product_import_batches
        (file_name, file_path, sheet_name, strategy, total_rows, created_count, updated_count, skipped_count, error_count, operator, backup_file, created_at, detail_json)
       VALUES (@fileName, @filePath, @sheetName, @strategy, @totalRows, @created, @updated, @skipped, @errors, @operator, @backupFile, @now, @detail)`
    ).run({
      fileName: options.fileName,
      filePath: options.filePath,
      sheetName: options.sheetName,
      strategy: options.strategy,
      totalRows: options.totalRows,
      created,
      updated,
      skipped,
      errors: options.errors,
      operator,
      backupFile: options.backupFile ?? null,
      now,
      detail: JSON.stringify(detail)
    })
  })
  write()

  const batch = db.prepare('SELECT MAX(id) AS id FROM product_import_batches').get() as { id: number } | undefined
  return { created, updated, skipped, errors: options.errors, batchId: batch?.id ?? 0 }
}

export function listImportBatches(limit = 20): ProductImportBatch[] {
  const rows = getDb()
    .prepare('SELECT * FROM product_import_batches ORDER BY created_at DESC, id DESC LIMIT ?')
    .all(limit) as {
    id: number
    file_name: string
    file_path: string
    sheet_name: string
    strategy: ProductImportStrategy
    total_rows: number
    created_count: number
    updated_count: number
    skipped_count: number
    error_count: number
    operator: string | null
    backup_file: string | null
    created_at: string
  }[]
  return rows.map((row) => ({
    id: row.id,
    fileName: row.file_name,
    filePath: row.file_path,
    sheetName: row.sheet_name,
    strategy: row.strategy,
    totalRows: row.total_rows,
    createdCount: row.created_count,
    updatedCount: row.updated_count,
    skippedCount: row.skipped_count,
    errorCount: row.error_count,
    operator: row.operator,
    backupFile: row.backup_file,
    createdAt: row.created_at
  }))
}

/** 兼容旧调用：仅按行写入（无批次记录），保留给脚本或旧测试使用 */
export function applyProductImportRows(rows: CoolingProduct[]): { created: number; updated: number } {
  const outcome = applyProductImport(
    rows.map((row) => rowToSaveInput(row)),
    {
      fileName: rows[0]?.sourceFile ?? 'unknown.xlsx',
      filePath: rows[0]?.sourceFile ?? '',
      sheetName: rows[0]?.sourceSheet ?? '',
      strategy: 'upsert',
      totalRows: rows.length,
      skipped: 0,
      errors: 0
    }
  )
  return { created: outcome.created, updated: outcome.updated }
}

/** 给 Excel 预览用：判断某字段是否在更新中会变化（导出给 productExcel 用） */
export function changedFieldLabels(existing: CoolingProduct, incoming: CoolingProductSaveInput): string[] {
  return previewChangedFields(existing, incoming)
}

/** 导出字段标签表，给界面/日志展示用 */
export function productFieldLabel(key: keyof CoolingProductSaveInput): string {
  return fieldDefOf(key as never).label
}