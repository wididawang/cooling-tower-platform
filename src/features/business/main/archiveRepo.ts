import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { audit } from '@features/business/main/auditRepo'
import type { ArchivePageResult, ArchiveTypeCount, ArchivedRecord, RestoreEquipmentOutcome } from '@features/business/types'

type ArchiveKind =
  | 'supplier'
  | 'supplier_quote'
  | 'purchase_tracking'
  | 'project_milestone'
  | 'project_deliverable'
  | 'customer_requirement'
  | 'quality_inspection'
  | 'after_sales_equipment'
  | 'after_sales_work_order'
  | 'inventory_item'

const SPECS: Record<ArchiveKind, { table: string; labelExpr: string; label: string; module: string }> = {
  supplier: { table: 'suppliers', labelExpr: 'name', label: '供应商', module: 'suppliers' },
  supplier_quote: { table: 'supplier_quotes', labelExpr: "material_name || ' · ' || IFNULL(spec, '')", label: '供应商报价', module: 'suppliers' },
  purchase_tracking: { table: 'purchase_trackings', labelExpr: "material_name || ' · ' || IFNULL(po_no, '')", label: '采购跟踪', module: 'suppliers' },
  project_milestone: { table: 'project_milestones', labelExpr: 'title', label: '项目里程碑', module: 'milestones' },
  project_deliverable: { table: 'project_deliverables', labelExpr: 'title', label: '项目交付项', module: 'milestones' },
  customer_requirement: { table: 'customer_requirements', labelExpr: "title || ' · ' || customer_name", label: '客户需求', module: 'requirements' },
  quality_inspection: { table: 'quality_inspections', labelExpr: 'title', label: '质量检验', module: 'quality' },
  after_sales_equipment: { table: 'after_sales_equipment', labelExpr: "customer_name || ' · ' || IFNULL(serial_no, IFNULL(product_code, ''))", label: '售后设备', module: 'aftersales' },
  after_sales_work_order: { table: 'after_sales_work_orders', labelExpr: 'title', label: '售后工单', module: 'aftersales' },
  inventory_item: { table: 'inventory_items', labelExpr: "name || ' · ' || spec", label: '库存材料', module: 'inventory' }
}

/** 单类归档记录查询：售后工单带出所属设备及设备是否仍在归档，售后设备带出名下归档工单数 */
function queryArchived(kind: ArchiveKind, limit: number): ArchivedRecord[] {
  const db = getDb()
  const spec = SPECS[kind]
  if (kind === 'after_sales_work_order') {
    const rows = db
      .prepare(
        `SELECT w.id, w.title AS title, w.deleted_at, w.equipment_id,
          CASE WHEN e.id IS NOT NULL AND e.deleted_at IS NULL THEN 0 ELSE 1 END AS equipment_archived
         FROM after_sales_work_orders w LEFT JOIN after_sales_equipment e ON e.id = w.equipment_id
         WHERE w.deleted_at IS NOT NULL ORDER BY w.deleted_at DESC LIMIT ?`
      )
      .all(limit) as { id: string; title: string | null; deleted_at: string; equipment_id: string; equipment_archived: number }[]
    return rows.map((row) => ({
      entityType: kind,
      typeLabel: spec.label,
      id: String(row.id),
      title: row.title || '（未命名）',
      archivedAt: row.deleted_at,
      equipmentId: row.equipment_id,
      equipmentArchived: Number(row.equipment_archived) === 1
    }))
  }
  if (kind === 'after_sales_equipment') {
    const rows = db
      .prepare(
        `SELECT e.id, e.customer_name || ' · ' || IFNULL(e.serial_no, IFNULL(e.product_code, '')) AS title, e.deleted_at,
          (SELECT COUNT(*) FROM after_sales_work_orders w WHERE w.equipment_id = e.id AND w.deleted_at IS NOT NULL) AS archived_work_order_count
         FROM after_sales_equipment e WHERE e.deleted_at IS NOT NULL ORDER BY e.deleted_at DESC LIMIT ?`
      )
      .all(limit) as { id: string; title: string | null; deleted_at: string; archived_work_order_count: number }[]
    return rows.map((row) => ({
      entityType: kind,
      typeLabel: spec.label,
      id: String(row.id),
      title: row.title || '（未命名）',
      archivedAt: row.deleted_at,
      archivedWorkOrderCount: Number(row.archived_work_order_count ?? 0)
    }))
  }
  const rows = db
    .prepare(`SELECT id, ${spec.labelExpr} AS title, deleted_at FROM ${spec.table} WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT ?`)
    .all(limit) as { id: string; title: string | null; deleted_at: string }[]
  return rows.map((row) => ({ entityType: kind, typeLabel: spec.label, id: String(row.id), title: row.title || '（未命名）', archivedAt: row.deleted_at }))
}

export function listArchivedRecords(entityType?: string): ArchivedRecord[] {
  const kinds = entityType && entityType in SPECS ? [entityType as ArchiveKind] : (Object.keys(SPECS) as ArchiveKind[])
  const result: ArchivedRecord[] = []
  for (const kind of kinds) {
    try {
      result.push(...queryArchived(kind, 300))
    } catch {
      continue
    }
  }
  return result.sort((a, b) => b.archivedAt.localeCompare(a.archivedAt))
}

/**
 * 归档记录分页：每类先 COUNT，再只取当前类型的前 500 条做关键字过滤，最后统一分页。
 * 原来是每类各取 300 条一次性丢给前端，记录一多就卡。
 */
export function pageArchivedRecords(query: { entityType?: string; keyword?: string; page?: number; pageSize?: number } = {}): ArchivePageResult {
  const db = getDb()
  const kinds = Object.keys(SPECS) as ArchiveKind[]
  const pageSize = Math.min(Math.max(Math.trunc(query.pageSize ?? 50) || 50, 10), 200)
  const page = Math.max(Math.trunc(query.page ?? 1) || 1, 1)
  const keyword = query.keyword?.trim().toLowerCase() ?? ''

  const typeCounts: ArchiveTypeCount[] = []
  for (const kind of kinds) {
    const spec = SPECS[kind]
    try {
      const row = db.prepare(`SELECT COUNT(*) AS n FROM ${spec.table} WHERE deleted_at IS NOT NULL`).get() as { n: number }
      if (row.n > 0) typeCounts.push({ entityType: kind, typeLabel: spec.label, count: row.n })
    } catch {
      continue
    }
  }

  const wanted = query.entityType && query.entityType in SPECS ? [query.entityType as ArchiveKind] : kinds
  const rowsOut: ArchivedRecord[] = []
  for (const kind of wanted) {
    try {
      rowsOut.push(...queryArchived(kind, 500))
    } catch {
      continue
    }
  }

  const filtered = keyword
    ? rowsOut.filter(
        (row) =>
          row.title.toLowerCase().includes(keyword) ||
          row.typeLabel.toLowerCase().includes(keyword) ||
          row.id.toLowerCase().includes(keyword)
      )
    : rowsOut
  filtered.sort((a, b) => b.archivedAt.localeCompare(a.archivedAt))
  const total = filtered.length
  const start = (page - 1) * pageSize
  return {
    items: filtered.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    typeCounts
  }
}

export function restoreArchivedRecord(entityType: string, id: string, now: Date = new Date()): void {
  const kind = entityType as ArchiveKind
  const spec = SPECS[kind]
  if (!spec) throw new AppError('不支持的归档记录类型')
  const db = getDb()
  const nowIso = now.toISOString()
  const run = db.transaction(() => {
    const row = db.prepare(`SELECT * FROM ${spec.table} WHERE id = ?`).get(id) as Record<string, unknown> | undefined
    if (!row) throw new AppError('归档记录不存在')
    if (!row.deleted_at) throw new AppError('该记录当前未归档')
    if (kind === 'after_sales_work_order') {
      const equipment = db.prepare('SELECT id, deleted_at FROM after_sales_equipment WHERE id = ?').get(String(row.equipment_id ?? '')) as
        | { id: string; deleted_at: string | null }
        | undefined
      if (!equipment || equipment.deleted_at) throw new AppError('请先恢复该工单所属的设备档案')
    }
    if (kind === 'inventory_item') {
      const dup = db.prepare('SELECT id FROM inventory_items WHERE name = ? AND spec = ? AND deleted_at IS NULL AND id <> ?').get(row.name, row.spec, id)
      if (dup) throw new AppError('已有同名同规格的库存材料，不能恢复；请先处理现有材料')
    }
    const info = db.prepare(`UPDATE ${spec.table} SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL`).run(nowIso, id)
    if (info.changes === 0) throw new AppError('恢复失败')
    const after = kind === 'after_sales_work_order' ? { deleted_at: null, restoredBy: 'single' } : { deleted_at: null }
    audit(kind, id, 'restore', spec.module, { deleted_at: row.deleted_at }, after, nowIso)
  })
  run()
}

/**
 * 一键恢复售后设备及其名下全部归档工单：同一事务内先恢复设备，再逐条恢复工单，各自写审计，
 * 最后追加一条 restore-cascade 汇总审计（共 N+2 条）。任一步失败全部回滚。
 */
export function restoreEquipmentWithWorkOrders(equipmentId: string, now: Date = new Date()): RestoreEquipmentOutcome {
  const db = getDb()
  const nowIso = now.toISOString()
  const run = db.transaction((): RestoreEquipmentOutcome => {
    const equipment = db.prepare('SELECT * FROM after_sales_equipment WHERE id = ?').get(equipmentId) as Record<string, unknown> | undefined
    if (!equipment) throw new AppError('归档记录不存在')
    if (!equipment.deleted_at) throw new AppError('该记录当前未归档')
    const children = db
      .prepare('SELECT * FROM after_sales_work_orders WHERE equipment_id = ? AND deleted_at IS NOT NULL ORDER BY created_at, id')
      .all(equipmentId) as Record<string, unknown>[]
    const archivedWorkOrderIds = children.map((child) => String(child.id))
    const info = db.prepare('UPDATE after_sales_equipment SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL').run(nowIso, equipmentId)
    if (info.changes === 0) throw new AppError('恢复失败')
    audit('after_sales_equipment', equipmentId, 'restore', 'aftersales', { deleted_at: equipment.deleted_at }, { deleted_at: null }, nowIso)
    const restoredWorkOrderIds: string[] = []
    for (const child of children) {
      const childId = String(child.id)
      const childInfo = db.prepare('UPDATE after_sales_work_orders SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL').run(nowIso, childId)
      if (childInfo.changes === 0) throw new AppError('恢复工单失败')
      audit('after_sales_work_order', childId, 'restore', 'aftersales', { deleted_at: child.deleted_at }, { deleted_at: null, restoredBy: 'cascade' }, nowIso)
      restoredWorkOrderIds.push(childId)
    }
    audit(
      'after_sales_equipment',
      equipmentId,
      'restore-cascade',
      'aftersales',
      { archivedWorkOrderCount: archivedWorkOrderIds.length, archivedWorkOrderIds },
      { restoredCount: restoredWorkOrderIds.length, restoredWorkOrderIds },
      nowIso
    )
    return { equipmentId, restoredWorkOrderIds }
  })
  return run()
}