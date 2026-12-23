import { randomUUID } from 'crypto'
import { statSync } from 'fs'
import path from 'path'
import { APP_VERSION } from '@shared/constants'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { buildScheme } from '@features/selector/main/selectorService'
import { applyAdjustments, validateTowerQty } from '@features/selector/domain/calculation'
import type { ConfigMaterial, ConfigRevisionInfo, ConfigSpec } from '@features/engineering/types'
import type {
  ManualMaterialInput,
  SchemeAdjustments,
  SchemeEngineeringFiles,
  SchemeIssue,
  SchemeResult
} from '@features/selector/types'
import type {
  OrderCalculationSnapshot,
  OrderConfigSnapshot,
  OrderCreateInput,
  OrderDetail,
  OrderDraftUpdateInput,
  OrderFileCheck,
  OrderFileSnapshot,
  OrderListQuery,
  OrderStatus,
  OrderSummary
} from '@features/orders/types'

/**
 * V4.0 P4 客户订单服务（主进程）：
 * - 保存订单时把当时的配置、用料、计算结果、工程文件位置冻结成快照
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

/** 合并计算/配置异常与工程文件异常，同一问题只报一次，warn 升级为 error */
function mergeIssues(calcIssues: SchemeIssue[], fileIssues: SchemeIssue[]): SchemeIssue[] {
  const out: SchemeIssue[] = []
  const index = new Map<string, number>()
  for (const issue of [...calcIssues, ...fileIssues]) {
    const key = `${issue.code}|${issue.message}`
    const at = index.get(key)
    if (at === undefined) {
      index.set(key, out.length)
      out.push(issue)
    } else if (out[at]?.level === 'warn' && issue.level === 'error') {
      out[at] = issue
    }
  }
  return out
}

function currentLibraryVersion(db: Db): string {
  try {
    const row = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get() as
      | { version: number | null }
      | undefined
    return `${APP_VERSION} / schema v${row?.version ?? 0}`
  } catch {
    return APP_VERSION
  }
}

function localDateText(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function pathExists(target: string | null, kind: 'file' | 'dir'): boolean {
  if (!target) return false
  try {
    const stat = statSync(target)
    return kind === 'dir' ? stat.isDirectory() : stat.isFile()
  } catch {
    return false
  }
}

// ---------- 订单行 ----------

interface OrderRow {
  id: string
  customer_name: string
  note: string | null
  status: string
  tower_qty: number
  configuration_id: string | null
  revision_id: string | null
  model_code: string | null
  configuration_code: string | null
  configuration_name: string | null
  revision_code: string | null
  created_at: string
  updated_at: string
  confirmed_at: string | null
  cancelled_at: string | null
  calculation_snapshot_json?: string | null
  engineering_snapshot_json?: string | null
}

interface SnapshotRow {
  id: string
  order_id: string
  configuration_id: string | null
  revision_id: string | null
  configuration_snapshot_json: string | null
  material_snapshot_json: string | null
  calculation_snapshot_json: string | null
  engineering_snapshot_json: string | null
  library_version: string | null
  created_at: string
}

interface FileSnapRow {
  id: string
  snapshot_id: string
  file_type: string | null
  original_directory: string | null
  original_file_path: string | null
  file_name: string | null
  revision: string | null
  file_exists_at_order_time: number | null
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
  const eng = parseJson<Partial<SchemeEngineeringFiles>>(row.engineering_snapshot_json, {})
  const calcIssues = calc.final?.issues ?? []
  const fileIssues = eng.issues ?? []
  const issues = mergeIssues(calcIssues, fileIssues)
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
    configurationId: row.configuration_id,
    revisionId: row.revision_id,
    modelCode: row.model_code,
    configurationCode: row.configuration_code,
    configurationName: row.configuration_name,
    revisionCode: row.revision_code,
    rowCount: computed.rowCount,
    errorCount: computed.errorCount,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    confirmedAt: row.confirmed_at,
    cancelledAt: row.cancelled_at
  }
}

const ORDER_SELECT = `
  SELECT o.*, s.calculation_snapshot_json, s.engineering_snapshot_json
  FROM customer_orders o
  LEFT JOIN order_snapshots s ON s.order_id = o.id`

function readOrderWithSnapshot(db: Db, orderId: string): OrderRow {
  const row = db.prepare(`${ORDER_SELECT} WHERE o.id = ?`).get(orderId) as unknown as OrderRow | undefined
  if (!row) throw new AppError('订单不存在或已被删除')
  return row
}

// ---------- 快照构建 ----------

interface SnapshotPayload {
  config: OrderConfigSnapshot
  revision: ConfigRevisionInfo | null
  specs: ConfigSpec[]
  materials: ConfigMaterial[]
  calculation: OrderCalculationSnapshot
  engineering: SchemeEngineeringFiles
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
  const engineering: SchemeEngineeringFiles = {
    ...scheme.engineeringFiles,
    checkedAt: nowIso()
  }
  const issues = mergeIssues(final.issues, engineering.issues)
  return {
    config: {
      modelCode: scheme.config.modelCode,
      configurationCode: scheme.config.configurationCode,
      configurationName: scheme.config.configurationName,
      productCategory: scheme.config.productCategory,
      status: scheme.config.status
    },
    revision: scheme.revision,
    specs: scheme.specs,
    materials: scheme.rawMaterials,
    calculation: {
      // 客户名称和备注存进订单表，这里只冻结采购计算
      base,
      adjustments,
      final
    },
    engineering,
    issues
  }
}

function buildFileSnapshots(
  engineering: SchemeEngineeringFiles,
  revisionCode: string | null,
  orderTime: string
): Array<Omit<OrderFileSnapshot, 'id'>> {
  const set = engineering.set
  if (!set) return []
  const list: Array<Omit<OrderFileSnapshot, 'id'>> = []
  const add = (fileType: string, value: string | null, kind: 'file' | 'dir'): void => {
    if (!value) return
    const isFile = kind === 'file'
    list.push({
      fileType,
      originalDirectory: isFile ? path.dirname(value) : value,
      originalFilePath: isFile ? value : null,
      fileName: isFile ? path.basename(value) : null,
      revision: revisionCode,
      fileExistsAtOrderTime: pathExists(value, kind),
      createdAt: orderTime
    })
  }
  add('source_root', set.sourceRoot, 'dir')
  add('cad_directory', set.cadDirectory, 'dir')
  add('cad_main', set.cadMainFile, 'file')
  add('inventor_directory', set.inventorDirectory, 'dir')
  add('inventor_assembly', set.inventorAssemblyFile, 'file')
  return list
}

interface InsertOrderInput {
  customerName: string
  note: string | null
  towerQty: number
  configurationId: string
  adjustments: SchemeAdjustments
  confirm: boolean
}

function insertOrder(db: Db, input: InsertOrderInput): string {
  const customerName = input.customerName.trim()
  if (!customerName) throw new AppError('客户名称不能为空')
  if (customerName.length > 80) throw new AppError('客户名称太长了')
  const note = (input.note ?? '').trim() || null
  if (note && note.length > 300) throw new AppError('订单备注太长了')
  const qtyError = validateTowerQty(input.towerQty)
  if (qtyError) throw new AppError(qtyError)

  const scheme = buildScheme({
    configurationId: input.configurationId,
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
         id, customer_name, note, status, tower_qty, configuration_id, revision_id,
         model_code, configuration_code, configuration_name, revision_code,
         created_at, updated_at, confirmed_at, cancelled_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    ).run(
      orderId,
      customerName,
      note,
      status,
      input.towerQty,
      scheme.config.id,
      scheme.revision?.id ?? null,
      scheme.config.modelCode,
      scheme.config.configurationCode,
      scheme.config.configurationName,
      scheme.revision?.revisionCode ?? null,
      now,
      now,
      input.confirm ? now : null
    )
    db.prepare(
      `INSERT INTO order_snapshots (
         id, order_id, configuration_id, revision_id,
         configuration_snapshot_json, material_snapshot_json, calculation_snapshot_json,
         engineering_snapshot_json, library_version, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      snapshotId,
      orderId,
      scheme.config.id,
      scheme.revision?.id ?? null,
      JSON.stringify({ config: payload.config, revision: payload.revision, specs: payload.specs }),
      JSON.stringify(payload.materials),
      JSON.stringify(payload.calculation),
      JSON.stringify(payload.engineering),
      currentLibraryVersion(db),
      now
    )
    const insertFile = db.prepare(
      `INSERT INTO order_file_snapshots (
         id, snapshot_id, file_type, original_directory, original_file_path, file_name,
         revision, file_exists_at_order_time, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const file of buildFileSnapshots(payload.engineering, scheme.revision?.revisionCode ?? null, now)) {
      insertFile.run(
        randomUUID(),
        snapshotId,
        file.fileType,
        file.originalDirectory,
        file.originalFilePath,
        file.fileName,
        file.revision,
        file.fileExistsAtOrderTime ? 1 : 0,
        file.createdAt
      )
    }
    return orderId
  })
  return run()
}

// ---------- 写操作 ----------

export function createOrder(input: OrderCreateInput): OrderDetail {
  const orderId = insertOrder(getDb(), {
    customerName: input.customerName,
    note: input.note ?? null,
    towerQty: input.towerQty,
    configurationId: input.configurationId,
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
    const lost = detail.files.filter((file) => file.fileExistsAtOrderTime && !file.existsNow)
    if (lost.length > 0) {
      throw new AppError(
        `有 ${lost.length} 个订单引用的工程文件找不到了：${lost[0]?.originalFilePath ?? lost[0]?.originalDirectory ?? ''}。请先在工程资料库恢复文件`
      )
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
export function duplicateOrder(orderId: string): OrderDetail {
  const db = getDb()
  const row = readOrderWithSnapshot(db, orderId)
  if (!row.configuration_id) throw new AppError('原订单没有关联配置，无法按当前资料库重新计算')
  const configExists = db
    .prepare('SELECT id, configuration_name FROM tower_configurations WHERE id = ?')
    .get(row.configuration_id) as { id: string; configuration_name: string } | undefined
  if (!configExists) {
    throw new AppError('原订单对应的配置已不存在，无法从当前资料库重算；请到「智能选型」重新选择配置并生成方案')
  }
  const sourceDate = localDateText(row.created_at)
  const baseNote = (row.note ?? '').trim()
  const suffix = `复制自 ${sourceDate} 的订单`
  const note = baseNote ? `${baseNote}；${suffix}` : suffix
  return createOrder({
    customerName: row.customer_name,
    note: note.slice(0, 300),
    configurationId: row.configuration_id,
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
      const haystack = [row.customer_name, row.model_code, row.configuration_name, row.note, row.revision_code]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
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

  const configSnap = parseJson<{
    config?: OrderConfigSnapshot
    revision?: ConfigRevisionInfo | null
    specs?: ConfigSpec[]
  }>(snapshot.configuration_snapshot_json, {})
  const materials = parseJson<ConfigMaterial[]>(snapshot.material_snapshot_json, [])
  const calculation = parseJson<OrderCalculationSnapshot | null>(snapshot.calculation_snapshot_json, null)
  const engineering = parseJson<SchemeEngineeringFiles | null>(snapshot.engineering_snapshot_json, null)

  const emptyCalc: OrderCalculationSnapshot = {
    base: { rows: [], steps: [], totalsByUnit: [], issues: [] },
    adjustments: emptyAdjustments(),
    final: { rows: [], steps: [], totalsByUnit: [], issues: [] }
  }
  const calc = calculation ?? emptyCalc
  const eng: SchemeEngineeringFiles = engineering ?? {
    status: 'not_bound',
    set: null,
    entries: [],
    issues: [],
    note: '保存时没有工程文件信息',
    checkedAt: snapshot.created_at
  }
  const issues = mergeIssues(calc.final.issues ?? [], eng.issues ?? [])

  const fileRows = db
    .prepare('SELECT * FROM order_file_snapshots WHERE snapshot_id = ? ORDER BY file_type, created_at')
    .all(snapshot.id) as unknown as FileSnapRow[]
  const files: OrderFileCheck[] = fileRows.map((file) => {
    const snapshotFile: OrderFileSnapshot = {
      id: file.id,
      fileType: file.file_type ?? 'other',
      originalDirectory: file.original_directory,
      originalFilePath: file.original_file_path,
      fileName: file.file_name,
      revision: file.revision,
      fileExistsAtOrderTime: file.file_exists_at_order_time === 1,
      createdAt: file.created_at
    }
    const target = snapshotFile.originalFilePath ?? snapshotFile.originalDirectory
    const existsNow = target
      ? snapshotFile.originalFilePath
        ? pathExists(target, 'file')
        : pathExists(target, 'dir')
      : false
    return { ...snapshotFile, existsNow }
  })

  const config: OrderConfigSnapshot = configSnap.config ?? {
    modelCode: row.model_code ?? '',
    configurationCode: row.configuration_code ?? '',
    configurationName: row.configuration_name ?? '',
    productCategory: null,
    status: 'active'
  }

  const summary = mapSummary(row, {
    rowCount: calc.final.rows.length,
    errorCount: issues.filter((issue) => issue.level === 'error').length
  })
  // 订单当前客户名/备注始终以订单表为准
  summary.customerName = row.customer_name
  summary.note = row.note

  return {
    order: summary,
    snapshotId: snapshot.id,
    configuration: config,
    revision: configSnap.revision ?? null,
    specs: configSnap.specs ?? [],
    rawMaterials: materials,
    calculation: calc,
    engineering: eng,
    files,
    issues,
    libraryVersion: snapshot.library_version ?? '',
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