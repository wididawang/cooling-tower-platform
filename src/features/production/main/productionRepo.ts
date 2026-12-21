import { createHash, randomUUID } from 'crypto'
import { existsSync, readFileSync, statSync } from 'fs'
import path from 'path'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { resolveModelId } from '@features/models/main/modelRepo'
import type {
  AssemblyItem,
  AssemblyItemResult,
  AssemblyRecord,
  AssemblyRecordStatus,
  AssemblyTemplate,
  AssemblyTemplateItem,
  CuttingBatch,
  CuttingBatchItem,
  CuttingBatchStatus,
  CuttingFile,
  CuttingFileCheckResult,
  PartImportPreview,
  PartImportPreviewRow,
  PartItem,
  PartItemInput,
  PartRevision,
  PartRevisionStatus,
  PartReviewStatus,
  ProductionEvent
} from '@features/production/types'

type DbRow = Record<string, unknown>
const OPERATOR = '本机操作人'

function nowIso(): string {
  return new Date().toISOString()
}

function textOrNull(value: unknown): string | null {
  const text = value === null || value === undefined ? '' : String(value).trim()
  return text ? text : null
}

function nonNegativeNumber(value: unknown, label: string, optional = true): number | null {
  if (value === null || value === undefined || value === '') {
    if (optional) return null
    throw new AppError(`${label}不能为空`)
  }
  const num = Number(value)
  if (!Number.isFinite(num) || num < 0) throw new AppError(`${label}必须是不小于 0 的数字`)
  return num
}

function positiveNumber(value: unknown, label: string): number {
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) throw new AppError(`${label}必须大于 0`)
  return num
}

function logEvent(
  projectId: string,
  entityType: string,
  entityId: string,
  action: string,
  detail: string | null = null,
  operator: string = OPERATOR,
  at: string = nowIso()
): void {
  getDb()
    .prepare(
      `INSERT INTO production_events (project_id, entity_type, entity_id, action, detail, operator, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(projectId, entityType, entityId, action, detail, operator, at)
}

function ensureProject(projectId: string): { id: string; code: string; name: string } {
  const row = getDb()
    .prepare('SELECT id, code, name FROM projects WHERE id = ? AND deleted_at IS NULL')
    .get(projectId) as { id: string; code: string; name: string } | undefined
  if (!row) throw new AppError('项目不存在或已删除')
  return row
}

/* ------------------------------- 板件清单 ------------------------------- */

interface RevisionRow extends DbRow {
  id: string
  project_id: string
  project_code: string | null
  project_name: string | null
  revision_no: string
  drawing_no: string | null
  drawing_version: string | null
  drawing_hash: string | null
  source_type: string
  source_file_path: string | null
  source_file_hash: string | null
  status: string
  confirmed_by: string | null
  confirmed_at: string | null
  note: string | null
  created_at: string
  updated_at: string
  item_count?: number
  approved_count?: number
  total_qty?: number | null
}

function mapRevision(row: RevisionRow): PartRevision {
  return {
    id: row.id,
    projectId: row.project_id,
    projectCode: row.project_code,
    projectName: row.project_name,
    revisionNo: row.revision_no,
    drawingNo: row.drawing_no,
    drawingVersion: row.drawing_version,
    drawingHash: row.drawing_hash,
    sourceType: row.source_type === 'import' ? 'import' : 'manual',
    sourceFilePath: row.source_file_path,
    sourceFileHash: row.source_file_hash,
    status: (row.status === 'confirmed' ? 'confirmed' : 'draft') as PartRevisionStatus,
    confirmedBy: row.confirmed_by,
    confirmedAt: row.confirmed_at,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    itemCount: Number(row.item_count ?? 0),
    approvedCount: Number(row.approved_count ?? 0),
    totalQty: Number(row.total_qty ?? 0)
  }
}

const REVISION_SELECT = `
  SELECT r.*, p.code AS project_code, p.name AS project_name,
    (SELECT COUNT(*) FROM part_items i WHERE i.revision_id = r.id) AS item_count,
    (SELECT COUNT(*) FROM part_items i WHERE i.revision_id = r.id AND i.review_status = 'approved') AS approved_count,
    (SELECT COALESCE(SUM(i.qty), 0) FROM part_items i WHERE i.revision_id = r.id) AS total_qty
  FROM part_revisions r
  LEFT JOIN projects p ON p.id = r.project_id
`

export function listRevisions(projectId: string): PartRevision[] {
  ensureProject(projectId)
  const rows = getDb()
    .prepare(`${REVISION_SELECT} WHERE r.project_id = ? ORDER BY r.created_at DESC`)
    .all(projectId) as unknown as RevisionRow[]
  return rows.map(mapRevision)
}

function getRevisionRow(id: string): RevisionRow {
  const row = getDb().prepare(`${REVISION_SELECT} WHERE r.id = ?`).get(id) as unknown as RevisionRow | undefined
  if (!row) throw new AppError('板件清单版本不存在')
  return row
}

function requireDraftRevision(id: string): RevisionRow {
  const row = getRevisionRow(id)
  if (row.status === 'confirmed') throw new AppError('该板件清单版本已确认锁定，请复制为新版本后再修改')
  return row
}

export function saveRevision(input: {
  id?: string
  projectId: string
  revisionNo: string
  drawingNo?: string | null
  drawingVersion?: string | null
  drawingHash?: string | null
  note?: string | null
}): PartRevision {
  const project = ensureProject(input.projectId)
  const revisionNo = input.revisionNo.trim()
  if (!revisionNo) throw new AppError('板件清单版本号不能为空')
  if (revisionNo.length > 60) throw new AppError('版本号不能超过 60 个字')
  const db = getDb()
  const now = nowIso()
  if (input.id) {
    const current = requireDraftRevision(input.id)
    if (current.project_id !== project.id) throw new AppError('不能修改其他项目的板件清单版本')
    db.prepare(
      `UPDATE part_revisions SET revision_no = ?, drawing_no = ?, drawing_version = ?, drawing_hash = ?, note = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      revisionNo,
      textOrNull(input.drawingNo),
      textOrNull(input.drawingVersion),
      textOrNull(input.drawingHash),
      textOrNull(input.note),
      now,
      input.id
    )
    logEvent(project.id, 'part_revision', input.id, 'revision_update', `更新板件清单版本 ${revisionNo}`)
    return mapRevision(getRevisionRow(input.id))
  }
  const exists = db
    .prepare('SELECT 1 FROM part_revisions WHERE project_id = ? AND revision_no = ?')
    .get(project.id, revisionNo)
  if (exists) throw new AppError(`版本号「${revisionNo}」在该项目下已存在`)
  const id = randomUUID()
  db.prepare(
    `INSERT INTO part_revisions
      (id, project_id, revision_no, drawing_no, drawing_version, drawing_hash, source_type, status, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'manual', 'draft', ?, ?, ?)`
  ).run(
    id,
    project.id,
    revisionNo,
    textOrNull(input.drawingNo),
    textOrNull(input.drawingVersion),
    textOrNull(input.drawingHash),
    textOrNull(input.note),
    now,
    now
  )
  logEvent(project.id, 'part_revision', id, 'revision_create', `新建板件清单版本 ${revisionNo}`)
  return mapRevision(getRevisionRow(id))
}

export function confirmRevision(id: string, confirmedBy?: string | null): PartRevision {
  const db = getDb()
  const now = nowIso()
  const run = db.transaction(() => {
    const revision = requireDraftRevision(id)
    const items = db
      .prepare('SELECT review_status FROM part_items WHERE revision_id = ?')
      .all(id) as { review_status: string }[]
    if (items.length === 0) throw new AppError('板件清单至少需要一条板件才能确认')
    const rejected = items.filter((item) => item.review_status === 'rejected').length
    if (rejected > 0) throw new AppError(`还有 ${rejected} 条板件被驳回，请先修改或删除后再确认`)
    const operator = textOrNull(confirmedBy) ?? OPERATOR
    db.prepare("UPDATE part_items SET review_status = 'approved', updated_at = ? WHERE revision_id = ? AND review_status = 'pending'").run(now, id)
    db.prepare(
      "UPDATE part_revisions SET status = 'confirmed', confirmed_by = ?, confirmed_at = ?, updated_at = ? WHERE id = ?"
    ).run(operator, now, now, id)
    logEvent(revision.project_id, 'part_revision', id, 'revision_confirm', `确认板件清单 ${revision.revision_no}（${items.length} 条，已锁定）`, operator, now)
  })
  run()
  return mapRevision(getRevisionRow(id))
}

function nextRevisionNo(raw: string): string {
  const matched = raw.match(/^(.*?)(\d+)$/)
  if (!matched) return `${raw}-2`
  const prefix = matched[1] ?? ''
  const digits = matched[2] ?? '1'
  return `${prefix}${String(Number(digits) + 1).padStart(digits.length, '0')}`
}

export function cloneRevision(id: string, newRevisionNo?: string | null): PartRevision {
  const db = getDb()
  const source = getRevisionRow(id)
  const project = ensureProject(source.project_id)
  const proposed = textOrNull(newRevisionNo) ?? nextRevisionNo(source.revision_no)
  const exists = db.prepare('SELECT 1 FROM part_revisions WHERE project_id = ? AND revision_no = ?').get(project.id, proposed)
  if (exists) throw new AppError(`版本号「${proposed}」在该项目下已存在`)
  const now = nowIso()
  const newId = randomUUID()
  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO part_revisions
        (id, project_id, revision_no, drawing_no, drawing_version, drawing_hash, source_type, source_file_path, source_file_hash, status, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`
    ).run(
      newId,
      project.id,
      proposed,
      source.drawing_no,
      source.drawing_version,
      source.drawing_hash,
      source.source_type,
      source.source_file_path,
      source.source_file_hash,
      textOrNull(source.note),
      now,
      now
    )
    const items = db.prepare('SELECT * FROM part_items WHERE revision_id = ? ORDER BY created_at, part_code').all(id) as unknown as DbRow[]
    const insert = db.prepare(
      `INSERT INTO part_items
        (id, revision_id, project_id, model_id, tower_model, drawing_no, drawing_version, drawing_hash, part_code, name, material,
         thickness_mm, length_mm, width_mm, qty, unit, note, source_type, review_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    )
    for (const item of items) {
      insert.run(
        randomUUID(),
        newId,
        project.id,
        item.model_id ?? null,
        item.tower_model ?? null,
        item.drawing_no ?? null,
        item.drawing_version ?? null,
        item.drawing_hash ?? null,
        item.part_code,
        item.name,
        item.material ?? null,
        item.thickness_mm ?? null,
        item.length_mm ?? null,
        item.width_mm ?? null,
        item.qty,
        item.unit ?? '件',
        item.note ?? null,
        item.source_type ?? 'manual',
        now,
        now
      )
    }
    logEvent(project.id, 'part_revision', newId, 'revision_clone', `从 ${source.revision_no} 复制新版本 ${proposed}（${items.length} 条，待复核）`, OPERATOR, now)
  })
  run()
  return mapRevision(getRevisionRow(newId))
}

interface PartItemRow extends DbRow {
  id: string
  revision_id: string
  project_id: string
  model_id: string | null
  tower_model: string | null
  drawing_no: string | null
  drawing_version: string | null
  drawing_hash: string | null
  part_code: string
  name: string
  material: string | null
  thickness_mm: number | null
  length_mm: number | null
  width_mm: number | null
  qty: number
  unit: string
  note: string | null
  source_type: string
  review_status: string
  created_at: string
  updated_at: string
}

function mapPartItem(row: PartItemRow): PartItem {
  return {
    id: row.id,
    revisionId: row.revision_id,
    projectId: row.project_id,
    modelId: row.model_id,
    towerModel: row.tower_model,
    drawingNo: row.drawing_no,
    drawingVersion: row.drawing_version,
    drawingHash: row.drawing_hash,
    partCode: row.part_code,
    name: row.name,
    material: row.material,
    thicknessMm: row.thickness_mm === null ? null : Number(row.thickness_mm),
    lengthMm: row.length_mm === null ? null : Number(row.length_mm),
    widthMm: row.width_mm === null ? null : Number(row.width_mm),
    qty: Number(row.qty),
    unit: row.unit || '件',
    note: row.note,
    sourceType: row.source_type === 'import' ? 'import' : 'manual',
    reviewStatus: (row.review_status as PartReviewStatus) || 'pending',
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function getPartRow(id: string): PartItemRow | undefined {
  return getDb().prepare('SELECT * FROM part_items WHERE id = ?').get(id) as unknown as PartItemRow | undefined
}

export function listParts(revisionId: string): PartItem[] {
  getRevisionRow(revisionId)
  const rows = getDb()
    .prepare('SELECT * FROM part_items WHERE revision_id = ? ORDER BY part_code COLLATE NOCASE, created_at')
    .all(revisionId) as unknown as PartItemRow[]
  return rows.map(mapPartItem)
}

export function savePartItem(input: PartItemInput): PartItem {
  const db = getDb()
  const revision = requireDraftRevision(input.revisionId)
  const partCode = input.partCode.trim()
  const name = input.name.trim()
  if (!partCode) throw new AppError('板件编码不能为空')
  if (!name) throw new AppError('板件名称不能为空')
  const qty = positiveNumber(input.qty, '数量')
  const thickness = nonNegativeNumber(input.thicknessMm, '厚度')
  const length = nonNegativeNumber(input.lengthMm, '长度')
  const width = nonNegativeNumber(input.widthMm, '宽度')
  const towerModel = textOrNull(input.towerModel)
  const modelId = textOrNull(input.modelId) ?? (towerModel ? resolveModelId(towerModel) : null)
  const duplicate = db
    .prepare('SELECT id FROM part_items WHERE revision_id = ? AND part_code = ? AND id <> ?')
    .get(revision.id, partCode, input.id ?? '')
  if (duplicate) throw new AppError(`板件编码「${partCode}」在该版本内已存在`)
  const now = nowIso()
  if (input.id) {
    const existing = getPartRow(input.id)
    if (!existing || existing.revision_id !== revision.id) throw new AppError('板件不存在或不属于当前版本')
    db.prepare(
      `UPDATE part_items SET model_id = ?, tower_model = ?, drawing_no = ?, drawing_version = ?, drawing_hash = ?,
        part_code = ?, name = ?, material = ?, thickness_mm = ?, length_mm = ?, width_mm = ?, qty = ?, unit = ?, note = ?,
        review_status = ?, updated_at = ? WHERE id = ?`
    ).run(
      modelId,
      towerModel,
      textOrNull(input.drawingNo),
      textOrNull(input.drawingVersion),
      textOrNull(input.drawingHash),
      partCode,
      name,
      textOrNull(input.material),
      thickness,
      length,
      width,
      qty,
      textOrNull(input.unit) ?? '件',
      textOrNull(input.note),
      input.reviewStatus ?? existing.review_status,
      now,
      input.id
    )
    logEvent(revision.project_id, 'part_item', input.id, 'part_update', `更新板件 ${partCode} ${name}`)
    return mapPartItem(getPartRow(input.id) as PartItemRow)
  }
  const id = randomUUID()
  db.prepare(
    `INSERT INTO part_items
      (id, revision_id, project_id, model_id, tower_model, drawing_no, drawing_version, drawing_hash, part_code, name, material,
       thickness_mm, length_mm, width_mm, qty, unit, note, source_type, review_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?)`
  ).run(
    id,
    revision.id,
    revision.project_id,
    modelId,
    towerModel,
    textOrNull(input.drawingNo),
    textOrNull(input.drawingVersion),
    textOrNull(input.drawingHash),
    partCode,
    name,
    textOrNull(input.material),
    thickness,
    length,
    width,
    qty,
    textOrNull(input.unit) ?? '件',
    textOrNull(input.note),
    input.reviewStatus ?? 'pending',
    now,
    now
  )
  logEvent(revision.project_id, 'part_item', id, 'part_create', `新增板件 ${partCode} ${name} × ${qty}`)
  return mapPartItem(getPartRow(id) as PartItemRow)
}

export function deletePartItem(id: string): void {
  const db = getDb()
  const existing = getPartRow(id)
  if (!existing) throw new AppError('板件不存在')
  requireDraftRevision(existing.revision_id)
  const used = db
    .prepare('SELECT COUNT(*) AS n FROM cutting_batch_items bi JOIN cutting_batches b ON b.id = bi.batch_id WHERE bi.part_item_id = ? AND b.status <> ?')
    .get(id, 'cancelled') as { n: number }
  if (Number(used.n) > 0) throw new AppError('该板件已进入未取消的切割批次，不能删除')
  db.prepare('DELETE FROM part_items WHERE id = ?').run(id)
  logEvent(existing.project_id, 'part_item', id, 'part_delete', `删除板件 ${existing.part_code} ${existing.name}`)
}

export function setPartReview(id: string, status: PartReviewStatus): PartItem {
  const existing = getPartRow(id)
  if (!existing) throw new AppError('板件不存在')
  requireDraftRevision(existing.revision_id)
  if (!['pending', 'approved', 'rejected'].includes(status)) throw new AppError('审核状态不正确')
  const now = nowIso()
  getDb().prepare('UPDATE part_items SET review_status = ?, updated_at = ? WHERE id = ?').run(status, now, id)
  logEvent(existing.project_id, 'part_item', id, 'part_review', `板件 ${existing.part_code} 审核状态改为 ${status}`)
  return mapPartItem(getPartRow(id) as PartItemRow)
}

function sha256OfFile(filePath: string): { hash: string; size: number } {
  const stat = statSync(filePath)
  if (!stat.isFile()) throw new AppError(`不是文件：${filePath}`)
  const buffer = readFileSync(filePath)
  return { hash: createHash('sha256').update(buffer).digest('hex'), size: stat.size }
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'object') {
    const extra = value as { richText?: { text?: string }[]; result?: unknown; text?: string }
    if (Array.isArray(extra.richText)) return extra.richText.map((item) => item.text ?? '').join('').trim()
    if (extra.result !== undefined) return cellText(extra.result)
    if (typeof extra.text === 'string') return extra.text.trim()
  }
  return String(value).trim()
}

function cellNumber(value: unknown): number | null {
  const text = cellText(value).replace(/[，,\s]/g, '').replace(/[。．]/g, '.')
  if (!text) return null
  const num = Number(text)
  return Number.isFinite(num) ? num : null
}

/** 解析板件清单 Excel：只读、不写库；返回可预览行与无效行 */
export async function parsePartImportFile(filePath: string): Promise<PartImportPreview> {
  const resolved = path.resolve(filePath)
  if (!existsSync(resolved)) throw new AppError('导入文件不存在')
  const { loadExcelJs } = await import('@main/utils/excelRuntime')
  const ExcelJS = loadExcelJs()
  const workbook = new ExcelJS.Workbook()
  try {
    await workbook.xlsx.readFile(resolved)
  } catch {
    throw new AppError('读取 Excel 失败，请确认文件是 .xlsx 且未被占用')
  }
  const sheet = workbook.worksheets.find((item) => item.rowCount > 0) ?? workbook.worksheets[0]
  if (!sheet) throw new AppError('Excel 里没有工作表')
  const headerRow = Math.min(Math.max(sheet.rowCount, 1), 15)
  let foundHeader = 0
  for (let rowNumber = 1; rowNumber <= headerRow; rowNumber += 1) {
    const values = (sheet.getRow(rowNumber).values as unknown[]).map((value) => cellText(value).replace(/\s/g, ''))
    if (values.some((value) => value.includes('板件编码')) && values.some((value) => value.includes('名称'))) {
      foundHeader = rowNumber
      break
    }
  }
  if (!foundHeader) throw new AppError('没有找到板件表头：至少需要「板件编码」「名称」两列')
  const columns = new Map<string, number>()
  const header = sheet.getRow(foundHeader)
  for (let col = 1; col <= header.cellCount; col += 1) {
    const label = cellText(header.getCell(col).value).replace(/\s/g, '')
    if (label) columns.set(label, col)
  }
  const find = (...labels: string[]): number => {
    const exact = labels.find((label) => columns.has(label.replace(/\s/g, '')))
    if (exact) return columns.get(exact.replace(/\s/g, '')) ?? 0
    for (const [label, col] of columns) {
      if (labels.some((needle) => label.includes(needle.replace(/\s/g, '')))) return col
    }
    return 0
  }
  const col = {
    code: find('板件编码', '编码'),
    name: find('板件名称', '名称'),
    towerModel: find('塔型/型号', '塔型', '型号'),
    drawingNo: find('图号'),
    drawingVersion: find('图纸版本', '版本'),
    drawingHash: find('图纸哈希', '哈希'),
    material: find('材质', '材料'),
    thickness: find('厚度'),
    length: find('长度'),
    width: find('宽度'),
    qty: find('数量'),
    unit: find('单位'),
    note: find('备注')
  }
  if (!col.code || !col.name) throw new AppError('板件清单至少需要「板件编码」「名称」两列')
  const rows: PartImportPreviewRow[] = []
  const invalidRows: { rowNumber: number; message: string }[] = []
  const seen = new Set<string>()
  let totalRows = 0
  for (let rowNumber = foundHeader + 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber)
    const code = cellText(row.getCell(col.code).value)
    const name = cellText(row.getCell(col.name).value)
    if (!code && !name) continue
    totalRows += 1
    if (!code) {
      invalidRows.push({ rowNumber, message: '板件编码为空' })
      continue
    }
    if (!name) {
      invalidRows.push({ rowNumber, message: '板件名称为空' })
      continue
    }
    if (seen.has(code)) {
      invalidRows.push({ rowNumber, message: `板件编码「${code}」在导入文件中重复` })
      continue
    }
    const qty = cellNumber(col.qty ? row.getCell(col.qty).value : null)
    if (qty === null || qty <= 0) {
      invalidRows.push({ rowNumber, message: '数量必须大于 0' })
      continue
    }
    const thickness = cellNumber(col.thickness ? row.getCell(col.thickness).value : null)
    const length = cellNumber(col.length ? row.getCell(col.length).value : null)
    const width = cellNumber(col.width ? row.getCell(col.width).value : null)
    if ([thickness, length, width].some((value) => value !== null && value < 0)) {
      invalidRows.push({ rowNumber, message: '厚度/长度/宽度不能为负数' })
      continue
    }
    seen.add(code)
    const towerModel = textOrNull(col.towerModel ? row.getCell(col.towerModel).value : null)
    rows.push({
      rowNumber,
      partCode: code,
      name,
      towerModel,
      modelId: towerModel ? resolveModelId(towerModel) : null,
      drawingNo: textOrNull(col.drawingNo ? row.getCell(col.drawingNo).value : null),
      drawingVersion: textOrNull(col.drawingVersion ? row.getCell(col.drawingVersion).value : null),
      drawingHash: textOrNull(col.drawingHash ? row.getCell(col.drawingHash).value : null),
      material: textOrNull(col.material ? row.getCell(col.material).value : null),
      thicknessMm: thickness,
      lengthMm: length,
      widthMm: width,
      qty,
      unit: textOrNull(col.unit ? row.getCell(col.unit).value : null) ?? '件',
      note: textOrNull(col.note ? row.getCell(col.note).value : null)
    })
  }
  return {
    filePath: resolved,
    fileName: path.basename(resolved),
    sheetName: sheet.name,
    rows,
    invalidRows,
    totalRows
  }
}

/** 预览后由用户确认才写入：按版本内编码去重，记录导入文件哈希与来源 */
export function applyPartImport(input: {
  projectId: string
  revisionId: string
  sourceFilePath: string
  rows: PartImportPreviewRow[]
}): { inserted: number; skipped: number; revisionId: string } {
  const project = ensureProject(input.projectId)
  const revision = requireDraftRevision(input.revisionId)
  if (revision.project_id !== project.id) throw new AppError('板件清单版本不属于当前项目')
  const db = getDb()
  const now = nowIso()
  let inserted = 0
  let skipped = 0
  let sourceHash: string | null = null
  if (input.sourceFilePath && existsSync(input.sourceFilePath)) sourceHash = sha256OfFile(input.sourceFilePath).hash
  const run = db.transaction(() => {
    db.prepare(
      `UPDATE part_revisions SET source_type = 'import', source_file_path = ?, source_file_hash = ?, updated_at = ? WHERE id = ?`
    ).run(input.sourceFilePath || null, sourceHash, now, revision.id)
    const insert = db.prepare(
      `INSERT INTO part_items
        (id, revision_id, project_id, model_id, tower_model, drawing_no, drawing_version, drawing_hash, part_code, name, material,
         thickness_mm, length_mm, width_mm, qty, unit, note, source_type, review_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import', 'pending', ?, ?)`
    )
    const exists = db.prepare('SELECT 1 FROM part_items WHERE revision_id = ? AND part_code = ?')
    for (const row of input.rows) {
      const partCode = row.partCode.trim()
      const name = row.name.trim()
      if (!partCode || !name) {
        skipped += 1
        continue
      }
      const qty = Number(row.qty)
      if (!Number.isFinite(qty) || qty <= 0) {
        skipped += 1
        continue
      }
      if (exists.get(revision.id, partCode)) {
        skipped += 1
        continue
      }
      const towerModel = textOrNull(row.towerModel)
      insert.run(
        randomUUID(),
        revision.id,
        project.id,
        row.modelId ?? (towerModel ? resolveModelId(towerModel) : null),
        towerModel,
        textOrNull(row.drawingNo),
        textOrNull(row.drawingVersion),
        textOrNull(row.drawingHash),
        partCode,
        name,
        textOrNull(row.material),
        row.thicknessMm ?? null,
        row.lengthMm ?? null,
        row.widthMm ?? null,
        qty,
        textOrNull(row.unit) ?? '件',
        textOrNull(row.note),
        now,
        now
      )
      inserted += 1
    }
    logEvent(project.id, 'part_revision', revision.id, 'part_import', `Excel 导入板件：新增 ${inserted} 条，跳过重复/无效 ${skipped} 条（${path.basename(input.sourceFilePath || '未命名')}）`, OPERATOR, now)
  })
  run()
  return { inserted, skipped, revisionId: revision.id }
}

/* ------------------------------- 切割批次 ------------------------------- */

interface BatchRow extends DbRow {
  id: string
  batch_no: string
  project_id: string
  project_code: string | null
  project_name: string | null
  revision_id: string
  revision_no: string | null
  planned_date: string | null
  owner: string | null
  equipment: string | null
  workstation: string | null
  material_lot: string | null
  status: string
  note: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  item_count?: number
  total_planned?: number | null
  total_completed?: number | null
  total_scrapped?: number | null
}

const BATCH_SELECT = `
  SELECT b.*, p.code AS project_code, p.name AS project_name, r.revision_no,
    (SELECT COUNT(*) FROM cutting_batch_items i WHERE i.batch_id = b.id) AS item_count,
    (SELECT COALESCE(SUM(i.planned_qty), 0) FROM cutting_batch_items i WHERE i.batch_id = b.id) AS total_planned,
    (SELECT COALESCE(SUM(i.completed_qty), 0) FROM cutting_batch_items i WHERE i.batch_id = b.id) AS total_completed,
    (SELECT COALESCE(SUM(i.scrapped_qty), 0) FROM cutting_batch_items i WHERE i.batch_id = b.id) AS total_scrapped
  FROM cutting_batches b
  LEFT JOIN projects p ON p.id = b.project_id
  LEFT JOIN part_revisions r ON r.id = b.revision_id
`

function mapBatch(row: BatchRow): CuttingBatch {
  return {
    id: row.id,
    batchNo: row.batch_no,
    projectId: row.project_id,
    projectCode: row.project_code,
    projectName: row.project_name,
    revisionId: row.revision_id,
    revisionNo: row.revision_no,
    plannedDate: row.planned_date,
    owner: row.owner,
    equipment: row.equipment,
    workstation: row.workstation,
    materialLot: row.material_lot,
    status: (row.status as CuttingBatchStatus) || 'planned',
    note: row.note,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    itemCount: Number(row.item_count ?? 0),
    totalPlanned: Number(row.total_planned ?? 0),
    totalCompleted: Number(row.total_completed ?? 0),
    totalScrapped: Number(row.total_scrapped ?? 0)
  }
}

function getBatchRow(id: string): BatchRow {
  const row = getDb().prepare(`${BATCH_SELECT} WHERE b.id = ?`).get(id) as unknown as BatchRow | undefined
  if (!row) throw new AppError('切割批次不存在')
  return row
}

function mapBatchItem(row: DbRow): CuttingBatchItem {
  return {
    id: String(row.id),
    batchId: String(row.batch_id),
    partItemId: String(row.part_item_id),
    partCode: String(row.part_code ?? ''),
    partName: String(row.part_name ?? ''),
    towerModel: (row.tower_model as string | null) ?? null,
    drawingNo: (row.drawing_no as string | null) ?? null,
    material: (row.material as string | null) ?? null,
    unit: String(row.unit ?? '件'),
    plannedQty: Number(row.planned_qty),
    completedQty: Number(row.completed_qty),
    scrappedQty: Number(row.scrapped_qty),
    reworkedQty: Number(row.reworked_qty),
    note: (row.note as string | null) ?? null,
    updatedAt: String(row.updated_at)
  }
}

function mapCuttingFile(row: DbRow): CuttingFile {
  return {
    id: String(row.id),
    batchId: String(row.batch_id),
    fileType: (row.file_type as string | null) ?? null,
    filePath: String(row.file_path),
    fileHash: String(row.file_hash),
    fileSize: Number(row.file_size ?? 0),
    fileVersion: (row.file_version as string | null) ?? null,
    note: (row.note as string | null) ?? null,
    changedFlag: Number(row.changed_flag) === 1,
    lastCheckedAt: (row.last_checked_at as string | null) ?? null,
    createdAt: String(row.created_at)
  }
}

function batchItems(batchId: string): CuttingBatchItem[] {
  const rows = getDb()
    .prepare(
      `SELECT bi.*, p.part_code, p.name AS part_name, p.tower_model, p.drawing_no, p.material, p.unit
       FROM cutting_batch_items bi JOIN part_items p ON p.id = bi.part_item_id
       WHERE bi.batch_id = ? ORDER BY p.part_code COLLATE NOCASE`
    )
    .all(batchId) as unknown as DbRow[]
  return rows.map(mapBatchItem)
}

function batchFiles(batchId: string): CuttingFile[] {
  return (getDb().prepare('SELECT * FROM cutting_files WHERE batch_id = ? ORDER BY created_at').all(batchId) as unknown as DbRow[]).map(mapCuttingFile)
}

export function getCuttingBatchDetail(id: string): CuttingBatch | null {
  const row = getDb().prepare(`${BATCH_SELECT} WHERE b.id = ?`).get(id) as unknown as BatchRow | undefined
  if (!row) return null
  return { ...mapBatch(row), items: batchItems(id), files: batchFiles(id) }
}

export function listCuttingBatches(projectId?: string): CuttingBatch[] {
  const rows = (
    projectId
      ? getDb().prepare(`${BATCH_SELECT} WHERE b.project_id = ? ORDER BY b.created_at DESC`).all(projectId)
      : getDb().prepare(`${BATCH_SELECT} ORDER BY b.created_at DESC`)
  ) as unknown as BatchRow[]
  return rows.map(mapBatch)
}

function nextBatchNo(plannedDate: string): string {
  const datePart = plannedDate.replace(/-/g, '') || new Date().toISOString().slice(0, 10).replace(/-/g, '')
  const prefix = `CUT-${datePart}-`
  const rows = getDb().prepare('SELECT batch_no FROM cutting_batches WHERE batch_no LIKE ?').all(`${prefix}%`) as { batch_no: string }[]
  const max = rows.reduce((acc, row) => {
    const suffix = Number(row.batch_no.slice(prefix.length))
    return Number.isFinite(suffix) ? Math.max(acc, suffix) : acc
  }, 0)
  return `${prefix}${String(max + 1).padStart(2, '0')}`
}

export function createCuttingBatch(input: {
  projectId: string
  revisionId: string
  plannedDate?: string | null
  owner?: string | null
  equipment?: string | null
  workstation?: string | null
  materialLot?: string | null
  note?: string | null
}): CuttingBatch {
  const project = ensureProject(input.projectId)
  const db = getDb()
  const revision = getRevisionRow(input.revisionId)
  if (revision.project_id !== project.id) throw new AppError('板件清单版本不属于当前项目')
  if (revision.status !== 'confirmed') throw new AppError('请先确认板件清单版本，锁定后再创建切割批次')
  const items = db.prepare('SELECT * FROM part_items WHERE revision_id = ? ORDER BY part_code').all(revision.id) as unknown as PartItemRow[]
  if (items.length === 0) throw new AppError('该版本没有任何板件，不能创建切割批次')
  const plannedDate = textOrNull(input.plannedDate) ?? new Date().toISOString().slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(plannedDate)) throw new AppError('计划日期格式应为 YYYY-MM-DD')
  const id = randomUUID()
  const batchNo = nextBatchNo(plannedDate)
  const now = nowIso()
  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO cutting_batches
        (id, batch_no, project_id, revision_id, planned_date, owner, equipment, workstation, material_lot, status, note, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?, ?, ?)`
    ).run(
      id,
      batchNo,
      project.id,
      revision.id,
      plannedDate,
      textOrNull(input.owner),
      textOrNull(input.equipment),
      textOrNull(input.workstation),
      textOrNull(input.materialLot),
      textOrNull(input.note),
      OPERATOR,
      now,
      now
    )
    const insertItem = db.prepare(
      `INSERT INTO cutting_batch_items
        (id, batch_id, part_item_id, planned_qty, completed_qty, scrapped_qty, reworked_qty, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, 0, 0, NULL, ?, ?)`
    )
    for (const item of items) {
      if (Number(item.qty) <= 0) continue
      insertItem.run(randomUUID(), id, item.id, Number(item.qty), now, now)
    }
    logEvent(project.id, 'cutting_batch', id, 'batch_create', `创建切割批次 ${batchNo}（版本 ${revision.revision_no}，${items.length} 种板件，计划 ${plannedDate}）`, OPERATOR, now)
  })
  run()
  return getCuttingBatchDetail(id) as CuttingBatch
}

export function updateCuttingBatch(input: {
  id: string
  plannedDate?: string | null
  owner?: string | null
  equipment?: string | null
  workstation?: string | null
  materialLot?: string | null
  note?: string | null
}): CuttingBatch {
  const row = getBatchRow(input.id)
  if (row.status === 'completed' || row.status === 'cancelled') throw new AppError('已完工或已取消的批次不能修改')
  const plannedDate = input.plannedDate === undefined ? row.planned_date : textOrNull(input.plannedDate)
  if (plannedDate && !/^\d{4}-\d{2}-\d{2}$/.test(plannedDate)) throw new AppError('计划日期格式应为 YYYY-MM-DD')
  const now = nowIso()
  getDb()
    .prepare(
      `UPDATE cutting_batches SET planned_date = ?, owner = ?, equipment = ?, workstation = ?, material_lot = ?, note = ?, updated_at = ? WHERE id = ?`
    )
    .run(
      plannedDate,
      input.owner === undefined ? row.owner : textOrNull(input.owner),
      input.equipment === undefined ? row.equipment : textOrNull(input.equipment),
      input.workstation === undefined ? row.workstation : textOrNull(input.workstation),
      input.materialLot === undefined ? row.material_lot : textOrNull(input.materialLot),
      input.note === undefined ? row.note : textOrNull(input.note),
      now,
      input.id
    )
  logEvent(row.project_id, 'cutting_batch', input.id, 'batch_update', `更新切割批次 ${row.batch_no}`)
  return getCuttingBatchDetail(input.id) as CuttingBatch
}

export function cancelCuttingBatch(id: string, reason?: string | null): CuttingBatch {
  const row = getBatchRow(id)
  if (row.status === 'completed') throw new AppError('已完工批次不能取消')
  if (row.status === 'cancelled') throw new AppError('该批次已经取消')
  const now = nowIso()
  const detail = `取消批次 ${row.batch_no}${reason ? `：${reason}` : ''}`
  getDb()
    .prepare("UPDATE cutting_batches SET status = 'cancelled', note = COALESCE(?, note), updated_at = ? WHERE id = ?")
    .run(reason ? detail : row.note, now, id)
  logEvent(row.project_id, 'cutting_batch', id, 'batch_cancel', detail, OPERATOR, now)
  return getCuttingBatchDetail(id) as CuttingBatch
}

function recalcBatchStatus(batchId: string, now: string): void {
  const items = getDb().prepare('SELECT planned_qty, completed_qty, scrapped_qty FROM cutting_batch_items WHERE batch_id = ?').all(batchId) as {
    planned_qty: number
    completed_qty: number
    scrapped_qty: number
  }[]
  const anyProgress = items.some((item) => Number(item.completed_qty) > 0 || Number(item.scrapped_qty) > 0)
  const allDone = items.length > 0 && items.every((item) => Number(item.completed_qty) + Number(item.scrapped_qty) >= Number(item.planned_qty) - 1e-9)
  const next: CuttingBatchStatus = allDone ? 'completed' : anyProgress ? 'in_progress' : 'planned'
  getDb().prepare('UPDATE cutting_batches SET status = ?, updated_at = ? WHERE id = ?').run(next, now, batchId)
}

export function recordCuttingResult(input: {
  batchId: string
  partItemId: string
  completedQty: number
  scrappedQty: number
  reworkedQty: number
  reason?: string | null
  operator?: string | null
  attachmentPath?: string | null
}): CuttingBatch {
  const db = getDb()
  const batch = getBatchRow(input.batchId)
  if (batch.status === 'completed') throw new AppError('批次已完工，不能再录入切割结果')
  if (batch.status === 'cancelled') throw new AppError('批次已取消，不能录入切割结果')
  const item = db
    .prepare('SELECT * FROM cutting_batch_items WHERE batch_id = ? AND part_item_id = ?')
    .get(input.batchId, input.partItemId) as { id: string; planned_qty: number } | undefined
  if (!item) throw new AppError('该板件不在当前切割批次中')
  const completed = nonNegativeNumber(input.completedQty, '完成数量', false) as number
  const scrapped = nonNegativeNumber(input.scrappedQty ?? 0, '报废数量', false) as number
  const reworked = nonNegativeNumber(input.reworkedQty ?? 0, '返工数量', false) as number
  if (completed + scrapped > item.planned_qty + 1e-9) {
    throw new AppError(`完成数量 + 报废数量（${completed + scrapped}）不能超过计划数量 ${item.planned_qty}`)
  }
  if (reworked > completed + scrapped + 1e-9) throw new AppError('返工数量不能超过本次已切割数量（完成+报废）')
  if (reworked > 0 && !textOrNull(input.reason)) throw new AppError('有返工数量时必须填写返工原因或来源记录')
  const now = nowIso()
  const operator = textOrNull(input.operator) ?? OPERATOR
  const run = db.transaction(() => {
    db.prepare(
      `UPDATE cutting_batch_items SET completed_qty = ?, scrapped_qty = ?, reworked_qty = ?, note = ?, updated_at = ? WHERE id = ?`
    ).run(completed, scrapped, reworked, textOrNull(input.reason), now, item.id)
    db.prepare(
      `INSERT INTO cutting_results
        (id, batch_id, part_item_id, plan_qty, completed_qty, scrapped_qty, reworked_qty, reason, operator, attachment_path, operated_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      randomUUID(),
      input.batchId,
      input.partItemId,
      item.planned_qty,
      completed,
      scrapped,
      reworked,
      textOrNull(input.reason),
      operator,
      textOrNull(input.attachmentPath),
      now,
      now
    )
    recalcBatchStatus(input.batchId, now)
    logEvent(
      batch.project_id,
      'cutting_batch',
      input.batchId,
      'cutting_result',
      `录入切割结果：完成 ${completed}，报废 ${scrapped}，返工 ${reworked}${input.reason ? `（${input.reason}）` : ''}`,
      operator,
      now
    )
  })
  run()
  return getCuttingBatchDetail(input.batchId) as CuttingBatch
}

export function registerCuttingFile(input: {
  batchId: string
  filePath: string
  fileType?: string | null
  fileVersion?: string | null
  note?: string | null
}): CuttingFile[] {
  const batch = getBatchRow(input.batchId)
  if (batch.status === 'cancelled') throw new AppError('已取消批次不能登记切割文件')
  const abs = path.resolve(input.filePath.trim())
  if (!input.filePath.trim() || !existsSync(abs)) throw new AppError('切割文件不存在或路径无法读取')
  const { hash, size } = sha256OfFile(abs)
  const duplicate = getDb()
    .prepare('SELECT id FROM cutting_files WHERE batch_id = ? AND file_path = ? AND file_hash = ?')
    .get(input.batchId, abs, hash)
  if (duplicate) throw new AppError('同一批次已登记过相同哈希的切割文件，未重复写入')
  const now = nowIso()
  getDb()
    .prepare(
      `INSERT INTO cutting_files (id, batch_id, file_type, file_path, file_hash, file_size, file_version, note, changed_flag, last_checked_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    )
    .run(
      randomUUID(),
      input.batchId,
      textOrNull(input.fileType) ?? (path.extname(abs).replace('.', '').toLowerCase() || null),
      abs,
      hash,
      size,
      textOrNull(input.fileVersion),
      textOrNull(input.note),
      now,
      now
    )
  logEvent(batch.project_id, 'cutting_batch', input.batchId, 'file_register', `登记切割文件 ${path.basename(abs)}（SHA-256 ${hash.slice(0, 12)}…）`, OPERATOR, now)
  return batchFiles(input.batchId)
}

export function checkCuttingFiles(batchId: string): CuttingFileCheckResult[] {
  const files = batchFiles(batchId)
  const now = nowIso()
  const update = getDb().prepare('UPDATE cutting_files SET changed_flag = ?, last_checked_at = ? WHERE id = ?')
  const results: CuttingFileCheckResult[] = []
  for (const file of files) {
    let currentHash: string | null = null
    let status: CuttingFileCheckResult['status'] = 'ok'
    if (!existsSync(file.filePath)) {
      status = 'missing'
    } else {
      try {
        currentHash = sha256OfFile(file.filePath).hash
        status = currentHash === file.fileHash ? 'ok' : 'changed'
      } catch {
        status = 'missing'
      }
    }
    update.run(status === 'ok' ? 0 : 1, now, file.id)
    results.push({ fileId: file.id, filePath: file.filePath, status, storedHash: file.fileHash, currentHash })
  }
  return results
}

/* ------------------------------- 组装核对 ------------------------------- */

function mapTemplateItem(row: DbRow): AssemblyTemplateItem {
  return {
    id: String(row.id),
    templateId: String(row.template_id),
    title: String(row.title),
    required: Number(row.required) === 1,
    sortOrder: Number(row.sort_order ?? 0)
  }
}

export function listAssemblyTemplates(projectId: string): AssemblyTemplate[] {
  ensureProject(projectId)
  const db = getDb()
  const rows = db.prepare('SELECT * FROM assembly_templates WHERE project_id = ? ORDER BY created_at DESC').all(projectId) as unknown as DbRow[]
  return rows.map((row) => ({
    id: String(row.id),
    projectId: String(row.project_id),
    name: String(row.name),
    note: (row.note as string | null) ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    items: (db.prepare('SELECT * FROM assembly_template_items WHERE template_id = ? ORDER BY sort_order').all(String(row.id)) as unknown as DbRow[]).map(mapTemplateItem)
  }))
}

export function saveAssemblyTemplate(input: {
  id?: string
  projectId: string
  name: string
  note?: string | null
  items: { title: string; required?: boolean }[]
}): AssemblyTemplate {
  const project = ensureProject(input.projectId)
  const name = input.name.trim()
  if (!name) throw new AppError('检查表名称不能为空')
  const cleanItems = input.items.map((item) => ({ title: item.title.trim(), required: item.required !== false })).filter((item) => item.title)
  if (cleanItems.length === 0) throw new AppError('组装检查表至少需要一个检查项')
  const db = getDb()
  const now = nowIso()
  const id = input.id ?? randomUUID()
  const run = db.transaction(() => {
    if (input.id) {
      const existing = db.prepare('SELECT project_id FROM assembly_templates WHERE id = ?').get(input.id) as { project_id: string } | undefined
      if (!existing || existing.project_id !== project.id) throw new AppError('检查表模板不存在')
      db.prepare('UPDATE assembly_templates SET name = ?, note = ?, updated_at = ? WHERE id = ?').run(name, textOrNull(input.note), now, id)
      db.prepare('DELETE FROM assembly_template_items WHERE template_id = ?').run(id)
      logEvent(project.id, 'assembly_template', id, 'template_update', `更新组装检查表模板「${name}」（${cleanItems.length} 项）`, OPERATOR, now)
    } else {
      db.prepare('INSERT INTO assembly_templates (id, project_id, name, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        id,
        project.id,
        name,
        textOrNull(input.note),
        now,
        now
      )
      logEvent(project.id, 'assembly_template', id, 'template_create', `新建组装检查表模板「${name}」（${cleanItems.length} 项）`, OPERATOR, now)
    }
    const insert = db.prepare('INSERT INTO assembly_template_items (id, template_id, title, required, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    cleanItems.forEach((item, index) => insert.run(randomUUID(), id, item.title, item.required ? 1 : 0, index, now))
  })
  run()
  return listAssemblyTemplates(project.id).find((item) => item.id === id) as AssemblyTemplate
}

const DEFAULT_TEMPLATE_ITEMS = ['板件数量与清单一致', '板件规格型号核对', '紧固件与附件齐全', '外观无变形、无损伤', '标识与铭牌齐全']

function mapAssemblyItem(row: DbRow): AssemblyItem {
  return {
    id: String(row.id),
    recordId: String(row.record_id),
    title: String(row.title),
    required: Number(row.required) === 1,
    result: (row.result as AssemblyItemResult) || 'pending',
    note: (row.note as string | null) ?? null,
    photoPath: (row.photo_path as string | null) ?? null,
    checkedBy: (row.checked_by as string | null) ?? null,
    checkedAt: (row.checked_at as string | null) ?? null,
    sortOrder: Number(row.sort_order ?? 0)
  }
}

interface RecordRow extends DbRow {
  id: string
  batch_id: string
  batch_no: string | null
  project_id: string
  project_code: string | null
  project_name: string | null
  template_id: string | null
  title: string
  status: string
  owner: string | null
  note: string | null
  completed_at: string | null
  signoff_name: string | null
  signoff_at: string | null
  waived_by: string | null
  waive_reason: string | null
  created_at: string
  updated_at: string
}

function mapAssemblyRecord(row: RecordRow): AssemblyRecord {
  const items = (
    getDb().prepare('SELECT * FROM assembly_items WHERE record_id = ? ORDER BY sort_order, created_at').all(row.id) as unknown as DbRow[]
  ).map(mapAssemblyItem)
  return {
    id: row.id,
    batchId: row.batch_id,
    batchNo: row.batch_no,
    projectId: row.project_id,
    projectCode: row.project_code,
    projectName: row.project_name,
    templateId: row.template_id,
    title: row.title,
    status: (row.status as AssemblyRecordStatus) || 'open',
    owner: row.owner,
    note: row.note,
    completedAt: row.completed_at,
    signoffName: row.signoff_name,
    signoffAt: row.signoff_at,
    waivedBy: row.waived_by,
    waiveReason: row.waive_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items,
    pendingCount: items.filter((item) => item.result === 'pending').length,
    failedCount: items.filter((item) => item.result === 'fail').length,
    waivedItemCount: items.filter((item) => item.result === 'waived').length
  }
}

const RECORD_SELECT = `
  SELECT r.*, b.batch_no, p.code AS project_code, p.name AS project_name
  FROM assembly_records r
  LEFT JOIN cutting_batches b ON b.id = r.batch_id
  LEFT JOIN projects p ON p.id = r.project_id
`

function getAssemblyRecordRow(id: string): RecordRow {
  const row = getDb().prepare(`${RECORD_SELECT} WHERE r.id = ?`).get(id) as unknown as RecordRow | undefined
  if (!row) throw new AppError('组装记录不存在')
  return row
}

export function getAssemblyRecord(id: string): AssemblyRecord {
  return mapAssemblyRecord(getAssemblyRecordRow(id))
}

export function listAssemblyRecords(projectId?: string): AssemblyRecord[] {
  const rows = (
    projectId
      ? getDb().prepare(`${RECORD_SELECT} WHERE r.project_id = ? ORDER BY r.created_at DESC`).all(projectId)
      : getDb().prepare(`${RECORD_SELECT} ORDER BY r.created_at DESC`).all()
  ) as unknown as RecordRow[]
  return rows.map(mapAssemblyRecord)
}

export function createAssemblyRecord(input: {
  batchId: string
  templateId?: string | null
  title?: string | null
  owner?: string | null
  note?: string | null
}): AssemblyRecord {
  const db = getDb()
  const batch = getBatchRow(input.batchId)
  if (batch.status === 'cancelled') throw new AppError('已取消的切割批次不能创建组装记录')
  const existing = db.prepare('SELECT id FROM assembly_records WHERE batch_id = ?').get(input.batchId)
  if (existing) throw new AppError('该切割批次已有组装记录，请直接打开现有记录')
  let templateId = textOrNull(input.templateId)
  let items: { title: string; required: boolean }[] = []
  if (templateId) {
    const template = db.prepare('SELECT id, project_id FROM assembly_templates WHERE id = ?').get(templateId) as { id: string; project_id: string } | undefined
    if (!template || template.project_id !== batch.project_id) throw new AppError('组装检查表模板不存在或不属于当前项目')
    items = (
      db.prepare('SELECT title, required FROM assembly_template_items WHERE template_id = ? ORDER BY sort_order').all(templateId) as unknown as {
        title: string
        required: number
      }[]
    ).map((item) => ({ title: item.title, required: Number(item.required) === 1 }))
  } else {
    const existingTemplate = db
      .prepare('SELECT id FROM assembly_templates WHERE project_id = ? ORDER BY created_at LIMIT 1')
      .get(batch.project_id) as { id: string } | undefined
    if (existingTemplate) {
      templateId = existingTemplate.id
      items = (
        db.prepare('SELECT title, required FROM assembly_template_items WHERE template_id = ? ORDER BY sort_order').all(templateId) as unknown as {
          title: string
          required: number
        }[]
      ).map((item) => ({ title: item.title, required: Number(item.required) === 1 }))
    } else {
      const nowTpl = nowIso()
      templateId = randomUUID()
      db.prepare('INSERT INTO assembly_templates (id, project_id, name, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        templateId,
        batch.project_id,
        '项目默认组装检查表',
        '首次创建组装记录时自动生成，可按项目修改',
        nowTpl,
        nowTpl
      )
      const insertTpl = db.prepare('INSERT INTO assembly_template_items (id, template_id, title, required, sort_order, created_at) VALUES (?, ?, ?, 1, ?, ?)')
      DEFAULT_TEMPLATE_ITEMS.forEach((title, index) => insertTpl.run(randomUUID(), templateId, title, index, nowTpl))
      items = DEFAULT_TEMPLATE_ITEMS.map((title) => ({ title, required: true }))
    }
  }
  if (items.length === 0) throw new AppError('所选检查表模板没有检查项')
  const id = randomUUID()
  const now = nowIso()
  const title = textOrNull(input.title) ?? `组装核对 ${batch.batch_no}`
  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO assembly_records
        (id, batch_id, project_id, template_id, title, status, owner, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`
    ).run(id, input.batchId, batch.project_id, templateId, title, textOrNull(input.owner), textOrNull(input.note), now, now)
    const insertItem = db.prepare(
      `INSERT INTO assembly_items (id, record_id, title, required, result, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`
    )
    items.forEach((item, index) => insertItem.run(randomUUID(), id, item.title, item.required ? 1 : 0, index, now, now))
    logEvent(batch.project_id, 'assembly_record', id, 'assembly_create', `创建组装记录「${title}」（${items.length} 项）`, OPERATOR, now)
  })
  run()
  return mapAssemblyRecord(getAssemblyRecordRow(id))
}

export function updateAssemblyRecord(input: {
  id: string
  title?: string
  owner?: string | null
  note?: string | null
}): AssemblyRecord {
  const row = getAssemblyRecordRow(input.id)
  if (row.status !== 'open') throw new AppError('已签核或豁免的组装记录不能修改')
  const title = input.title === undefined ? row.title : input.title.trim()
  if (!title) throw new AppError('组装记录标题不能为空')
  const now = nowIso()
  getDb()
    .prepare('UPDATE assembly_records SET title = ?, owner = ?, note = ?, updated_at = ? WHERE id = ?')
    .run(title, input.owner === undefined ? row.owner : textOrNull(input.owner), input.note === undefined ? row.note : textOrNull(input.note), now, input.id)
  logEvent(row.project_id, 'assembly_record', input.id, 'assembly_update', '更新组装记录表头')
  return mapAssemblyRecord(getAssemblyRecordRow(input.id))
}

export function updateAssemblyItem(input: {
  id: string
  result: AssemblyItemResult
  note?: string | null
  photoPath?: string | null
  checkedBy?: string | null
}): AssemblyRecord {
  const db = getDb()
  const item = db.prepare('SELECT * FROM assembly_items WHERE id = ?').get(input.id) as unknown as DbRow | undefined
  if (!item) throw new AppError('组装检查项不存在')
  const record = getAssemblyRecordRow(String(item.record_id))
  if (record.status !== 'open') throw new AppError('已签核或豁免的组装记录不能修改检查项')
  if (!['pending', 'pass', 'fail', 'waived'].includes(input.result)) throw new AppError('检查结果状态不正确')
  const note = input.note === undefined ? (item.note as string | null) : textOrNull(input.note)
  const photo = input.photoPath === undefined ? (item.photo_path as string | null) : textOrNull(input.photoPath)
  const checkedBy = input.checkedBy === undefined ? (item.checked_by as string | null) : textOrNull(input.checkedBy)
  if (input.result === 'fail' && !note) throw new AppError('填写不合格时请写明原因')
  if (input.result === 'waived' && !note) throw new AppError('豁免检查项时必须填写豁免原因')
  if (input.result === 'waived' && !checkedBy) throw new AppError('豁免检查项时必须填写确认人')
  const now = nowIso()
  db.prepare(
    'UPDATE assembly_items SET result = ?, note = ?, photo_path = ?, checked_by = ?, checked_at = ?, updated_at = ? WHERE id = ?'
  ).run(input.result, note, photo, checkedBy, input.result === 'pending' ? null : now, now, input.id)
  db.prepare('UPDATE assembly_records SET updated_at = ? WHERE id = ?').run(now, record.id)
  logEvent(record.project_id, 'assembly_record', record.id, 'assembly_item', `检查项「${String(item.title)}」结果改为 ${input.result}`, checkedBy ?? OPERATOR, now)
  return mapAssemblyRecord(getAssemblyRecordRow(record.id))
}

export function signOffAssembly(id: string, signoffName: string): AssemblyRecord {
  const db = getDb()
  const row = getAssemblyRecordRow(id)
  if (row.status !== 'open') throw new AppError('该组装记录已经签核或豁免，不能重复签核')
  const name = signoffName.trim()
  if (!name) throw new AppError('签核人不能为空')
  const items = db.prepare('SELECT * FROM assembly_items WHERE record_id = ?').all(id) as unknown as DbRow[]
  const required = items.filter((item) => Number(item.required) === 1)
  const blockers = required.filter((item) => item.result !== 'pass' && item.result !== 'waived')
  if (blockers.length > 0) {
    throw new AppError(`还有 ${blockers.filter((item) => item.result === 'pending').length} 项待检查、${blockers.filter((item) => item.result === 'fail').length} 项不合格，处理完才能签核`)
  }
  const now = nowIso()
  const waivedCount = items.filter((item) => item.result === 'waived').length
  db.prepare(
    "UPDATE assembly_records SET status = 'completed', signoff_name = ?, signoff_at = ?, completed_at = ?, updated_at = ? WHERE id = ?"
  ).run(name, now, now, now, id)
  logEvent(
    row.project_id,
    'assembly_record',
    id,
    'assembly_signoff',
    `组装记录签核完成（签核人 ${name}，豁免检查项 ${waivedCount} 项${waivedCount > 0 ? '，已在结论中单独标记' : ''}）`,
    name,
    now
  )
  return mapAssemblyRecord(getAssemblyRecordRow(id))
}

export function waiveAssembly(input: { id: string; waivedBy: string; reason: string }): AssemblyRecord {
  const db = getDb()
  const row = getAssemblyRecordRow(input.id)
  if (row.status !== 'open') throw new AppError('该组装记录已经签核或豁免，不能重复处理')
  const waivedBy = input.waivedBy.trim()
  const reason = input.reason.trim()
  if (!waivedBy) throw new AppError('豁免人不能为空')
  if (!reason) throw new AppError('豁免原因不能为空')
  const items = db.prepare('SELECT result FROM assembly_items WHERE record_id = ?').all(input.id) as { result: string }[]
  const pending = items.filter((item) => item.result === 'pending').length
  const failed = items.filter((item) => item.result === 'fail').length
  const now = nowIso()
  db.prepare(
    "UPDATE assembly_records SET status = 'waived', waived_by = ?, waive_reason = ?, completed_at = ?, updated_at = ? WHERE id = ?"
  ).run(waivedBy, reason, now, now, input.id)
  logEvent(
    row.project_id,
    'assembly_record',
    input.id,
    'assembly_waive',
    `组装记录豁免（豁免人 ${waivedBy}，原因：${reason}；未完成 ${pending} 项、不合格 ${failed} 项保持原状态）`,
    waivedBy,
    now
  )
  return mapAssemblyRecord(getAssemblyRecordRow(input.id))
}

/* ------------------------------- 时间线 ------------------------------- */

export function listProductionTimeline(projectId: string): ProductionEvent[] {
  ensureProject(projectId)
  const rows = getDb()
    .prepare('SELECT * FROM production_events WHERE project_id = ? ORDER BY created_at DESC, id DESC LIMIT 200')
    .all(projectId) as unknown as DbRow[]
  return rows.map((row) => ({
    id: Number(row.id),
    projectId: String(row.project_id),
    entityType: String(row.entity_type),
    entityId: String(row.entity_id),
    action: String(row.action),
    detail: (row.detail as string | null) ?? null,
    operator: (row.operator as string | null) ?? null,
    createdAt: String(row.created_at)
  }))
}

export function getProjectProductionSummary(projectId: string): {
  revisionCount: number
  confirmedRevisionCount: number
  batchCount: number
  completedBatchCount: number
  assemblyCount: number
  completedAssemblyCount: number
  waivedAssemblyCount: number
} {
  const db = getDb()
  const count = (sql: string): number => Number((db.prepare(sql).get(projectId) as { n: number }).n)
  return {
    revisionCount: count('SELECT COUNT(*) AS n FROM part_revisions WHERE project_id = ?'),
    confirmedRevisionCount: count("SELECT COUNT(*) AS n FROM part_revisions WHERE project_id = ? AND status = 'confirmed'"),
    batchCount: count('SELECT COUNT(*) AS n FROM cutting_batches WHERE project_id = ?'),
    completedBatchCount: count("SELECT COUNT(*) AS n FROM cutting_batches WHERE project_id = ? AND status = 'completed'"),
    assemblyCount: count('SELECT COUNT(*) AS n FROM assembly_records WHERE project_id = ?'),
    completedAssemblyCount: count("SELECT COUNT(*) AS n FROM assembly_records WHERE project_id = ? AND status = 'completed'"),
    waivedAssemblyCount: count("SELECT COUNT(*) AS n FROM assembly_records WHERE project_id = ? AND status = 'waived'")
  }
}