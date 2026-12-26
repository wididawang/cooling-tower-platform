import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { buildScheme } from '@features/selector/main/selectorService'
import { applyAdjustments, validateTowerQty } from '@features/selector/domain/calculation'
import type { ModelMaterial } from '@features/engineering/types'
import type { ModelLibraryFile } from '@features/library/types'
import type { ManualMaterialInput, SchemeAdjustments, SchemeIssue, SchemeResult } from '@features/selector/types'
import type {
  OrderCalculationSnapshot,
  OrderCreateInput,
  OrderDetail,
  OrderDraftUpdateInput,
  OrderListQuery,
  OrderModelSnapshot,
  OrderStatus,
  OrderSummary
} from '@features/orders/types'

/**
 * V4.0 P4 客户订单服务（主进程）：
 * - 保存订单时把当时的型号、单台用料、计算结果冻结成快照
 * - 历史订单只读展示快照，之后改工程资料库不影响历史订单
 * - 复制历史订单为新订单时从当前资料库重新计算，不覆盖旧单
 * - 客户订单编号已取消：不生成、不保存编号
 * - 只提供 Excel 导出（打印不做）
 */

type Db = ReturnType<typeof getDb>

function nowIso(): string {
  return new Date().toISOString()
}

function emptyAdjustments(): SchemeAdjustments {
  return { qtyEdits: {}, removedRowIds: [], addedRows: [] }
}

/** 防御性清洗人工调整（IPC 层已做结构校验，这里再兜底一次） */
function sanitizeAdjustments(input: SchemeAdjustments | undefined): SchemeAdjustments {
  if (!input || typeof input !== 'object') return emptyAdjustments()
  const qtyEdits: Record<string, number> = {}
  for (const [key, value] of Object.entries(input.qtyEdits ?? {})) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) qtyEdits[key] = value
  }
  const removedRowIds = Array.isArray(input.removedRowIds)
    ? [...new Set(input.removedRowIds.filter((id): id is string => typeof id === 'string' && id.length > 0))]
    : []
  const addedRows: ManualMaterialInput[] = Array.isArray(input.addedRows)
    ? input.addedRows.map((row) => ({
        id: String(row.id ?? randomUUID()),
        category: String(row.category ?? '').trim(),
        name: row.name ? String(row.name).trim() : undefined,
        spec: String(row.spec ?? '').trim(),
        unit: String(row.unit ?? '').trim(),
        qty: typeof row.qty === 'number' && Number.isFinite(row.qty) ? row.qty : Number.NaN,
        note: row.note ? String(row.note).trim() : undefined
      }))
    : []
  return { qtyEdits, removedRowIds, addedRows }
}

function adjustmentKey(adj: SchemeAdjustments): string {
  return JSON.stringify(adj)
}

function localDateText(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

// ---------- 订单行 ----------

interface OrderRow {
  id: string
  customer_name: string
  note: string | null
  status: string
  tower_qty: number
  model_id: string | null
  model_code: string | null
  created_at: string
  updated_at: string
  confirmed_at: string | null
  cancelled_at: string | null
  calculation_snapshot_json?: string | null
}

interface SnapshotRow {
  id: string
  order_id: string
  model_id: string | null
  model_code: string | null
  model_snapshot_json: string | null
  material_snapshot_json: string | null
  calculation_snapshot_json: string | null
  created_at: string
}

function toStatus(value: string): OrderStatus {
  return value === 'confirmed' || value === 'cancelled' ? value : 'draft'
}

function parseJson<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback
  try {
    return JSON.parse(json) as T
  } catch {
    return fallback
  }
}

function countFromRow(row: OrderRow): { rowCount: number; errorCount: number } {
  const calc = parseJson<Partial<OrderCalculationSnapshot>>(row.calculation_snapshot_json, {})
  const issues = calc.final?.issues ?? []
  return {
    rowCount: calc.final?.rows?.length ?? 0,
    errorCount: issues.filter((issue) => issue.level === 'error').length
  }
}

function mapSummary(row: OrderRow, counts?: { rowCount: number; errorCount: number }): OrderSummary {
  const computed = counts ?? countFromRow(row)
  return {
    id: row.id,
    customerName: row.customer_name,
    note: row.note,
    status: toStatus(row.status),
    towerQty: row.tower_qty,
    modelId: row.model_id,
    modelCode: row.model_code,
    rowCount: computed.rowCount,
    errorCount: computed.errorCount,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    confirmedAt: row.confirmed_at,
    cancelledAt: row.cancelled_at
  }
}

const ORDER_SELECT = `
  SELECT o.*, s.calculation_snapshot_json
  FROM customer_orders o
  LEFT JOIN order_snapshots s ON s.order_id = o.id`

function readOrderWithSnapshot(db: Db, orderId: string): OrderRow {
  const row = db.prepare(`${ORDER_SELECT} WHERE o.id = ?`).get(orderId) as unknown as OrderRow | undefined
  if (!row) throw new AppError('订单不存在或已被删除')
  return row
}

// ---------- 快照构建 ----------

interface SnapshotPayload {
  model: OrderModelSnapshot
  materials: ModelMaterial[]
  calculation: OrderCalculationSnapshot
  /** 建单时匹配到的图纸清单，冻结进 order_file_snapshots + model_snapshot_json */
  libraryFiles: ModelLibraryFile[]
  issues: SchemeIssue[]
}

function buildSnapshotPayload(scheme: SchemeResult, adjustments: SchemeAdjustments): SnapshotPayload {
  const base = {
    rows: scheme.rows,
    steps: scheme.steps,
    totalsByUnit: scheme.totalsByUnit,
    issues: scheme.issues
  }
  const final = applyAdjustments(base, adjustments)
  return {
    model: {
      modelCode: scheme.model.modelCode,
      productCategory: scheme.model.productCategory
    },
    materials: scheme.rawMaterials,
    calculation: {
      // 客户名称和备注存进订单表，这里只冻结采购计算
      base,
      adjustments,
      final
    },
    libraryFiles: scheme.library.files,
    issues: final.issues
  }
}

interface InsertOrderInput {
  customerName: string
  note: string | null
  towerQty: number
  modelId: string
  adjustments: SchemeAdjustments
  confirm: boolean
}

async function insertOrder(db: Db, input: InsertOrderInput): Promise<string> {
  const customerName = input.customerName.trim()
  if (!customerName) throw new AppError('客户名称不能为空')
  if (customerName.length > 80) throw new AppError('客户名称太长了')
  const note = (input.note ?? '').trim() || null
  if (note && note.length > 300) throw new AppError('订单备注太长了')
  const qtyError = validateTowerQty(input.towerQty)
  if (qtyError) throw new AppError(qtyError)

  const scheme = await buildScheme({
    modelId: input.modelId,
    towerQty: input.towerQty,
    customerName,
    note: note ?? undefined
  })
  const adjustments = sanitizeAdjustments(input.adjustments)
  const payload = buildSnapshotPayload(scheme, adjustments)
  const errors = payload.issues.filter((issue) => issue.level === 'error')
  if (input.confirm && errors.length > 0) {
    throw new AppError(`还有 ${errors.length} 条错误级异常未处理，不能确认订单：${errors[0]?.message ?? ''}`)
  }

  const run = db.transaction(() => {
    const orderId = randomUUID()
    const snapshotId = randomUUID()
    const now = nowIso()
    const status: OrderStatus = input.confirm ? 'confirmed' : 'draft'
    db.prepare(
      `INSERT INTO customer_orders (
         id, customer_name, note, status, tower_qty, model_id, model_code,
         created_at, updated_at, confirmed_at, cancelled_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    ).run(
      orderId,
      customerName,
      note,
      status,
      input.towerQty,
      scheme.model.id,
      scheme.model.modelCode,
      now,
      now,
      input.confirm ? now : null
    )
    db.prepare(
      `INSERT INTO order_snapshots (
         id, order_id, model_id, model_code,
         model_snapshot_json, material_snapshot_json, calculation_snapshot_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      snapshotId,
      orderId,
      scheme.model.id,
      scheme.model.modelCode,
      // model_snapshot_json 同时冻结图纸清单全量字段（fileId/fileSize 等表里没有的列）
      JSON.stringify({ ...payload.model, libraryFiles: payload.libraryFiles }),
      JSON.stringify(payload.materials),
      JSON.stringify(payload.calculation),
      now
    )
    // 图纸冻结进 order_file_snapshots：历史订单只读这份清单，资料库之后增删改不影响旧单
    const insertFile = db.prepare(
      `INSERT INTO order_file_snapshots (
         id, snapshot_id, file_type, original_directory, original_file_path,
         file_name, revision, file_exists_at_order_time, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
    )
    for (const file of payload.libraryFiles) {
      insertFile.run(
        randomUUID(),
        snapshotId,
        file.extension,
        file.folderPath,
        `library-file://${file.fileId}`,
        file.name,
        String(file.versionNumber),
        now
      )
    }
    return orderId
  })
  return run()
}

// ---------- 写操作 ----------

export async function createOrder(input: OrderCreateInput): Promise<OrderDetail> {
  const orderId = await insertOrder(getDb(), {
    customerName: input.customerName,
    note: input.note ?? null,
    towerQty: input.towerQty,
    modelId: input.modelId,
    adjustments: input.adjustments ?? emptyAdjustments(),
    confirm: input.confirm === true
  })
  return getOrderDetail(orderId)
}

export function updateDraftOrder(input: OrderDraftUpdateInput): OrderDetail {
  const db = getDb()
  const run = db.transaction(() => {
    const row = readOrderWithSnapshot(db, input.orderId)
    if (toStatus(row.status) !== 'draft') throw new AppError('只有草稿订单可以修改；已确认或已取消的订单请复制为新订单')
    const snapshot = db
      .prepare('SELECT * FROM order_snapshots WHERE order_id = ?')
      .get(input.orderId) as unknown as SnapshotRow | undefined
    if (!snapshot) throw new AppError('订单快照缺失，无法修改草稿')
    const current = parseJson<OrderCalculationSnapshot | null>(snapshot.calculation_snapshot_json, null)
    if (!current || !current.base) throw new AppError('订单快照内容不完整，无法修改草稿')
    const adjustments = sanitizeAdjustments(input.adjustments)
    const final = applyAdjustments(current.base, adjustments)
    const next: OrderCalculationSnapshot = { base: current.base, adjustments, final }
    const now = nowIso()
    db.prepare('UPDATE order_snapshots SET calculation_snapshot_json = ? WHERE id = ?').run(
      JSON.stringify(next),
      snapshot.id
    )
    db.prepare('UPDATE customer_orders SET updated_at = ? WHERE id = ?').run(now, input.orderId)
  })
  run()
  return getOrderDetail(input.orderId)
}

export function confirmOrder(orderId: string): OrderDetail {
  const db = getDb()
  const run = db.transaction(() => {
    const row = readOrderWithSnapshot(db, orderId)
    const status = toStatus(row.status)
    if (status === 'confirmed') throw new AppError('订单已经确认过了')
    if (status === 'cancelled') throw new AppError('订单已取消，不能确认')
    const detail = getOrderDetail(orderId)
    const errors = detail.issues.filter((issue) => issue.level === 'error')
    if (errors.length > 0) {
      throw new AppError(`还有 ${errors.length} 条错误级异常未处理，不能确认订单：${errors[0]?.message ?? ''}`)
    }
    const now = nowIso()
    db.prepare("UPDATE customer_orders SET status = 'confirmed', confirmed_at = ?, updated_at = ? WHERE id = ?").run(
      now,
      now,
      orderId
    )
  })
  run()
  return getOrderDetail(orderId)
}

export function cancelOrder(orderId: string): OrderDetail {
  const db = getDb()
  const run = db.transaction(() => {
    const row = readOrderWithSnapshot(db, orderId)
    if (toStatus(row.status) === 'cancelled') throw new AppError('订单已经取消过了')
    const now = nowIso()
    db.prepare(
      "UPDATE customer_orders SET status = 'cancelled', cancelled_at = ?, updated_at = ? WHERE id = ?"
    ).run(now, now, orderId)
  })
  run()
  return getOrderDetail(orderId)
}

/** 复制历史订单为新订单：从当前资料库重新计算并建新快照，不覆盖旧单 */
export async function duplicateOrder(orderId: string): Promise<OrderDetail> {
  const db = getDb()
  const row = readOrderWithSnapshot(db, orderId)
  if (!row.model_id) throw new AppError('原订单没有关联型号，无法按当前资料库重新计算')
  const modelExists = db.prepare('SELECT id FROM tower_models WHERE id = ?').get(row.model_id) as
    | { id: string }
    | undefined
  if (!modelExists) {
    throw new AppError('原订单对应的型号已不存在，无法从当前资料库重算；请到「智能选型」重新选择型号并生成方案')
  }
  const sourceDate = localDateText(row.created_at)
  const baseNote = (row.note ?? '').trim()
  const suffix = `复制自 ${sourceDate} 的订单`
  const note = baseNote ? `${baseNote}；${suffix}` : suffix
  return createOrder({
    customerName: row.customer_name,
    note: note.slice(0, 300),
    modelId: row.model_id,
    towerQty: row.tower_qty,
    adjustments: emptyAdjustments(),
    confirm: false
  })
}

// ---------- 读操作 ----------

export function listOrders(query: OrderListQuery = {}): OrderSummary[] {
  const db = getDb()
  const rows = db.prepare(`${ORDER_SELECT} ORDER BY o.created_at DESC`).all() as unknown as OrderRow[]
  const keyword = (query.keyword ?? '').trim().toLowerCase()
  const modelCode = (query.modelCode ?? '').trim().toLowerCase()
  const status = query.status && query.status !== 'all' ? query.status : null
  const from = (query.from ?? '').trim()
  const to = (query.to ?? '').trim()

  const out: OrderSummary[] = []
  for (const row of rows) {
    const st = toStatus(row.status)
    if (status && st !== status) continue
    if (modelCode && (row.model_code ?? '').toLowerCase() !== modelCode) continue
    const date = localDateText(row.created_at)
    if (from && date < from) continue
    if (to && date > to) continue
    if (keyword) {
      const haystack = [row.customer_name, row.model_code, row.note].filter(Boolean).join(' ').toLowerCase()
      if (!haystack.includes(keyword)) continue
    }
    out.push(mapSummary(row))
  }
  return out
}

export function getOrderDetail(orderId: string): OrderDetail {
  const db = getDb()
  const row = readOrderWithSnapshot(db, orderId)
  const snapshot = db
    .prepare('SELECT * FROM order_snapshots WHERE order_id = ?')
    .get(orderId) as unknown as SnapshotRow | undefined
  if (!snapshot) throw new AppError('订单快照缺失')

  const modelSnap = parseJson<Partial<OrderModelSnapshot> & { libraryFiles?: ModelLibraryFile[] }>(
    snapshot.model_snapshot_json,
    {}
  )
  const materials = parseJson<ModelMaterial[]>(snapshot.material_snapshot_json, [])
  const calculation = parseJson<OrderCalculationSnapshot | null>(snapshot.calculation_snapshot_json, null)

  const emptyCalc: OrderCalculationSnapshot = {
    base: { rows: [], steps: [], totalsByUnit: [], issues: [] },
    adjustments: emptyAdjustments(),
    final: { rows: [], steps: [], totalsByUnit: [], issues: [] }
  }
  const calc = calculation ?? emptyCalc
  const issues = calc.final.issues ?? []

  const model: OrderModelSnapshot = {
    modelCode: modelSnap.modelCode ?? row.model_code ?? '',
    productCategory: modelSnap.productCategory ?? null
  }

  const summary = mapSummary(row, {
    rowCount: calc.final.rows.length,
    errorCount: issues.filter((issue) => issue.level === 'error').length
  })
  // 订单当前客户名/备注始终以订单表为准
  summary.customerName = row.customer_name
  summary.note = row.note

  // 图纸清单以 order_file_snapshots 为准读回；fileId/fileSize/folderId 用快照 JSON 补齐
  const frozenFiles = Array.isArray(modelSnap.libraryFiles) ? modelSnap.libraryFiles : []
  const fileRows = db
    .prepare('SELECT * FROM order_file_snapshots WHERE snapshot_id = ? ORDER BY file_name, created_at')
    .all(snapshot.id) as unknown as {
    file_type: string | null
    original_directory: string | null
    original_file_path: string | null
    file_name: string | null
    revision: string | null
  }[]
  const libraryFiles: ModelLibraryFile[] =
    fileRows.length > 0
      ? fileRows.map((fileRow) => {
          const fileId = (fileRow.original_file_path ?? '').replace(/^library-file:\/\//, '')
          const frozen = frozenFiles.find((file) => file.fileId === fileId)
          return {
            fileId,
            name: fileRow.file_name ?? frozen?.name ?? '',
            extension: fileRow.file_type ?? frozen?.extension ?? null,
            fileSize: frozen?.fileSize ?? 0,
            versionNumber: Number(fileRow.revision ?? frozen?.versionNumber ?? 0) || 0,
            folderId: frozen?.folderId ?? '',
            folderPath: fileRow.original_directory ?? frozen?.folderPath ?? ''
          }
        })
      : frozenFiles

  return {
    order: summary,
    snapshotId: snapshot.id,
    model,
    rawMaterials: materials,
    calculation: calc,
    libraryFiles,
    issues,
    snapshotCreatedAt: snapshot.created_at
  }
}

/** 供测试与界面判断：订单快照是否与当前工程资料库一致（不一致也绝不改历史订单） */
export function orderSnapshotSummary(orderId: string): {
  orderId: string
  status: OrderStatus
  rowCount: number
  errorCount: number
  adjustmentsKey: string
} {
  const db = getDb()
  const row = readOrderWithSnapshot(db, orderId)
  const snapshot = db
    .prepare('SELECT calculation_snapshot_json FROM order_snapshots WHERE order_id = ?')
    .get(orderId) as { calculation_snapshot_json: string | null } | undefined
  const calc = parseJson<OrderCalculationSnapshot | null>(snapshot?.calculation_snapshot_json ?? null, null)
  const counts = countFromRow(row)
  return {
    orderId,
    status: toStatus(row.status),
    rowCount: counts.rowCount,
    errorCount: counts.errorCount,
    adjustmentsKey: adjustmentKey(calc?.adjustments ?? emptyAdjustments())
  }
}