import { dialog } from 'electron'
import type ExcelJS from 'exceljs'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { writeWorkbookAtomic } from '@main/utils/atomicWrite'
import { smokeExportPath } from '@main/utils/smokeExport'
import {
  listEquipment,
  listInventorySafety,
  listKitProjects,
  listMilestones,
  listPurchaseTrackings,
  listQualityInspections,
  listRequirements,
  listReservations,
  listStocktakes,
  listSuppliers,
  listWorkOrders,
  listQuotes
} from '@features/business/main/closureRepo'
import type {
  AfterSalesEquipment,
  AfterSalesWorkOrder,
  CustomerRequirement,
  InventoryReservation,
  InventorySafetyRow,
  InventoryStocktake,
  KitProjectRow,
  ProjectMilestone,
  PurchaseTracking,
  QualityInspection,
  ReportFilter,
  ReportSummary,
  Supplier,
  SupplierQuote
} from '@features/business/types'
import { addSheet, loadExcelJS } from '@features/business/main/excelSheet'
import {
  REPORT_METRICS_BY_KIND,
  filterEquipmentInRange,
  filterQualityInspections,
  filterReportQualityInspections,
  filterReportWorkOrders,
  filterWorkOrders,
  inDateRange,
  localDateYmd,
  localDayBounds,
  matchQualityMetric,
  matchWorkOrderMetric,
  type ReportMetric
} from '@shared/ledgerFilter'

/** 报表下钻明细：与报表汇总同一组纯函数口径（按 created_at 本地日期，起止含当天；metric 走白名单判定） */
export function listQualityInspectionsInRange(from: string | null | undefined, to: string | null | undefined, metric?: ReportMetric): QualityInspection[] {
  return filterReportQualityInspections(listQualityInspections(), { from, to, metric })
}

export function listWorkOrdersInRange(
  from: string | null | undefined,
  to: string | null | undefined,
  metric?: ReportMetric,
  now: Date = new Date()
): AfterSalesWorkOrder[] {
  const today = localDateYmd(now)
  return filterReportWorkOrders(listWorkOrders(), { from, to, metric, today })
}

export function listEquipmentInRange(from: string | null | undefined, to: string | null | undefined): AfterSalesEquipment[] {
  return filterEquipmentInRange(listEquipment(), from, to)
}

/**
 * 报表口径对照表（改规则时两处都要核对，避免 SQL 与纯函数双路径漂移）：
 * - 质量：检验总数/未关闭/不合格/已关闭 → 纯函数 filterQualityInspections + matchQualityMetric（shared/ledgerFilter.ts）；QUALITY_OPEN_STATUSES 是“未关闭”的唯一定义。
 * - 售后工单：未完成 = status !== 'closed'；回访到期 = isRevisitDue（未关闭且回访日期 <= 本地今天）→ shared/ledgerFilter.ts；设备档案 = filterEquipmentInRange。
 * - 项目/采购/任务/需求/供应商/报价：SQL COUNT/GROUP BY + localDayBounds 的 fromIso/toIso；任务未完成 = status NOT IN ('done','cancelled')、逾期 = due_at < nowIso，改任务/采购口径时需同步改 SQL 与这里。
 * - 里程碑：SQL 按计划日期 due_date（纯日期）落在 fromDate..toDate，完成 = done、受阻 = blocked。
 * - 库存安全/预留/盘点：当前快照不按期间筛选；低库存来自 listInventorySafety 的 lowStock 纯函数。
 */
function count(sql: string, ...params: unknown[]): number {
  const row = getDb().prepare(sql).get(...params) as { n: number } | undefined
  return Number(row?.n ?? 0)
}

/** 报表汇总：可按记录创建时间筛选；库存安全/预留/盘点为当前快照口径，不按时间裁掉历史库存 */
export function buildReportSummary(now: Date = new Date(), filter: ReportFilter = {}): ReportSummary {
  const { fromIso, toIso, fromDate, toDate } = localDayBounds(filter)
  const range = (column: string): { sql: string; params: string[] } => {
    let sql = ''
    const params: string[] = []
    if (fromIso) {
      sql += ` AND ${column} >= ?`
      params.push(fromIso)
    }
    if (toIso) {
      sql += ` AND ${column} < ?`
      params.push(toIso)
    }
    return { sql, params }
  }
  const db = getDb()
  const nowIso = now.toISOString()
  const pr = range('created_at')
  const statusRows = db
    .prepare(`SELECT status, COUNT(*) AS count FROM projects WHERE deleted_at IS NULL${pr.sql} GROUP BY status ORDER BY count DESC, status`)
    .all(...pr.params) as unknown as { status: string; count: number }[]
  const projectTotal = statusRows.reduce((sum, row) => sum + Number(row.count), 0)
  const tr = range('created_at')
  const trackingRows = db
    .prepare(`SELECT status, COUNT(*) AS count FROM purchase_trackings WHERE deleted_at IS NULL${tr.sql} GROUP BY status`)
    .all(...tr.params) as unknown as { status: string; count: number }[]
  const trackingCount = (status: string): number => Number(trackingRows.find((row) => row.status === status)?.count ?? 0)
  const today = localDateYmd(now)
  const safetyRows = listInventorySafety()
  // 质量与售后卡片统一走台账的纯函数筛选，与明细下钻同源，保证卡片数字 == 明细条数
  const qualityInRange = filterQualityInspections(listQualityInspections(), { dateRange: { from: fromDate, to: toDate } })
  const ordersInRange = filterWorkOrders(listWorkOrders(), { dateRange: { from: fromDate, to: toDate } })
  const qualityCount = (metric: ReportMetric): number => qualityInRange.filter((item) => matchQualityMetric(item, metric)).length
  const orderCountByMetric = (metric: ReportMetric): number => ordersInRange.filter((order) => matchWorkOrderMetric(order, metric, today)).length
  const equipmentCount = filterEquipmentInRange(listEquipment(), fromDate, toDate).length
  let milestoneSql = 'SELECT COUNT(*) AS n, SUM(CASE WHEN status = \'done\' THEN 1 ELSE 0 END) AS done, SUM(CASE WHEN status = \'blocked\' THEN 1 ELSE 0 END) AS blocked FROM project_milestones WHERE deleted_at IS NULL'
  const milestoneParams: string[] = []
  if (fromDate) {
    milestoneSql += ' AND due_date >= ?'
    milestoneParams.push(fromDate)
  }
  if (toDate) {
    milestoneSql += ' AND due_date <= ?'
    milestoneParams.push(toDate)
  }
  const milestoneRow = db.prepare(milestoneSql).get(...milestoneParams) as { n: number; done: number | null; blocked: number | null }
  const or = range('created_at')
  const sr = range('created_at')
  const tar = range('created_at')
  const rr = range('created_at')
  const qtr = range('created_at')
  return {
    generatedAt: nowIso,
    period: { from: fromDate, to: toDate },
    projects: {
      total: projectTotal,
      byStatus: statusRows.map((row) => ({ status: row.status, count: Number(row.count) }))
    },
    purchase: {
      total: count(`SELECT COUNT(*) AS n FROM purchase_orders WHERE deleted_at IS NULL${or.sql}`, ...or.params),
      trackingTotal: count(`SELECT COUNT(*) AS n FROM purchase_trackings WHERE deleted_at IS NULL${tr.sql}`, ...tr.params),
      trackingPending: trackingCount('pending') + trackingCount('partial') + trackingCount('delayed'),
      trackingReceived: trackingCount('received')
    },
    inventory: {
      itemCount: count('SELECT COUNT(*) AS n FROM inventory_items WHERE deleted_at IS NULL'),
      lowStockCount: safetyRows.filter((row) => row.lowStock).length,
      reservedActive: count("SELECT COUNT(*) AS n FROM inventory_reservations r JOIN inventory_items i ON i.id = r.item_id WHERE r.status = 'active' AND i.deleted_at IS NULL"),
      stocktakeCount: count('SELECT COUNT(*) AS n FROM inventory_stocktakes s JOIN inventory_items i ON i.id = s.item_id WHERE i.deleted_at IS NULL')
    },
    quality: {
      total: qualityCount('total'),
      openCount: qualityCount('open'),
      failedCount: qualityCount('failed'),
      closedCount: qualityCount('closed')
    },
    afterSales: {
      equipmentCount,
      openOrders: orderCountByMetric('open'),
      revisitDue: orderCountByMetric('revisitDue')
    },
    tasks: {
      open: count(`SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NULL AND status NOT IN ('done', 'cancelled')${tar.sql}`, ...tar.params),
      overdue: count(
        `SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NULL AND status NOT IN ('done', 'cancelled') AND due_at IS NOT NULL AND due_at < ?${tar.sql}`,
        nowIso,
        ...tar.params
      ),
      done: count(`SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NULL AND status = 'done'${tar.sql}`, ...tar.params)
    },
    milestones: {
      total: Number(milestoneRow.n ?? 0),
      done: Number(milestoneRow.done ?? 0),
      blocked: Number(milestoneRow.blocked ?? 0)
    },
    requirements: {
      total: count(`SELECT COUNT(*) AS n FROM customer_requirements WHERE deleted_at IS NULL${rr.sql}`, ...rr.params),
      pending: count(`SELECT COUNT(*) AS n FROM customer_requirements WHERE deleted_at IS NULL AND status IN ('pending', 'reviewing')${rr.sql}`, ...rr.params),
      confirmed: count(`SELECT COUNT(*) AS n FROM customer_requirements WHERE deleted_at IS NULL AND status = 'confirmed'${rr.sql}`, ...rr.params)
    },
    suppliers: {
      total: count(`SELECT COUNT(*) AS n FROM suppliers WHERE deleted_at IS NULL${sr.sql}`, ...sr.params),
      quotes: count(`SELECT COUNT(*) AS n FROM supplier_quotes WHERE deleted_at IS NULL${qtr.sql}`, ...qtr.params),
      trackings: count(`SELECT COUNT(*) AS n FROM purchase_trackings WHERE deleted_at IS NULL${tr.sql}`, ...tr.params)
    }
  }
}

const REPORT_DETAIL_KIND_LABEL: Record<'quality' | 'workorder', string> = { quality: '质量检验', workorder: '售后工单' }

function reportMetricLabel(kind: 'quality' | 'workorder', metric: ReportMetric): string {
  if (metric === 'open') return kind === 'workorder' ? '未完成工单' : '未关闭检验'
  const labels: Record<ReportMetric, string> = { total: '检验总数', open: '未关闭', failed: '不合格', closed: '已关闭', revisitDue: '回访到期', equipment: '设备档案' }
  return labels[metric]
}

export interface ReportExportData {
  summary: ReportSummary
  fromDate: string | null
  toDate: string | null
  detailKind: ReportFilter['kind']
  detailMetric: ReportMetric | undefined
  qualityRows: QualityInspection[]
  workOrderRows: AfterSalesWorkOrder[]
  exportDetailValue: string
  purchaseTrackings: PurchaseTracking[]
  inventorySafety: (Omit<InventorySafetyRow, 'lowStock'> & { lowStock: string })[]
  reservations: InventoryReservation[]
  stocktakes: InventoryStocktake[]
  milestones: ProjectMilestone[]
  requirements: CustomerRequirement[]
  suppliers: Supplier[]
  quotes: (Omit<SupplierQuote, 'isSelected'> & { isSelected: string })[]
  kitProjects: KitProjectRow[]
}

/**
 * 报表导出数据收集：汇总与各明细页读取收进同一个只读事务，返回纯数据快照。
 * 事务外只负责构建工作簿和写盘，不在写盘阶段再查询数据库。
 */
export function collectReportExportData(now: Date = new Date(), filter: ReportFilter = {}): ReportExportData {
  const db = getDb()
  return db.transaction(() => {
    const summary = buildReportSummary(now, filter)
    const { fromDate, toDate } = localDayBounds(filter)
    const inRange = (value: string | null | undefined): boolean => inDateRange(value, { from: fromDate, to: toDate })
    const pick = <T,>(rows: T[], getter: (row: T) => string | null | undefined): T[] => rows.filter((row) => inRange(getter(row)))
    const detailKind = filter.kind
    const detailMetric = detailKind && filter.metric && REPORT_METRICS_BY_KIND[detailKind].includes(filter.metric) ? filter.metric : undefined
    const today = localDateYmd(now)
    const qualityRows =
      detailKind === 'quality' && detailMetric
        ? filterReportQualityInspections(listQualityInspections(), { from: fromDate, to: toDate, metric: detailMetric })
        : pick(listQualityInspections(), (row) => row.createdAt)
    const workOrderRows =
      detailKind === 'workorder' && detailMetric
        ? filterReportWorkOrders(listWorkOrders(), { from: fromDate, to: toDate, metric: detailMetric, today })
        : pick(listWorkOrders(), (row) => row.createdAt)
    const exportDetailValue =
      detailKind && detailMetric
        ? `${REPORT_DETAIL_KIND_LABEL[detailKind]} · ${reportMetricLabel(detailKind, detailMetric)}（${
            detailKind === 'quality' ? qualityRows.length : workOrderRows.length
          } 条）`
        : '未指定（各明细页按当前期间全区间导出）'
    return {
      summary,
      fromDate,
      toDate,
      detailKind,
      detailMetric,
      qualityRows,
      workOrderRows,
      exportDetailValue,
      purchaseTrackings: pick(listPurchaseTrackings(), (row) => row.createdAt),
      inventorySafety: listInventorySafety().map((row) => ({ ...row, lowStock: row.lowStock ? '是' : '否' })),
      reservations: pick(listReservations(), (row) => row.createdAt),
      stocktakes: pick(listStocktakes(), (row) => row.createdAt),
      milestones: pick(listMilestones(), (row) => row.dueDate),
      requirements: pick(listRequirements(), (row) => row.createdAt),
      suppliers: pick(listSuppliers(), (row) => row.createdAt),
      quotes: pick(listQuotes(), (row) => row.createdAt).map((row) => ({ ...row, isSelected: row.isSelected ? '是' : '否' })),
      kitProjects: listKitProjects()
    }
  })()
}

/** 报表工作簿构建：只接收已收集的数据快照，不再查询数据库 */
export function buildReportExportWorkbook(data: ReportExportData, now: Date = new Date()): ExcelJS.Workbook {
  const { summary, fromDate, toDate, exportDetailValue } = data
  const workbook = new (loadExcelJS().Workbook)()
  workbook.creator = '科尔德冷却设备技术平台'
  workbook.created = now
  addSheet(
    workbook,
    '口径说明',
    [
      { header: '报表项', key: 'item', width: 28 },
      { header: '口径', key: 'caliber', width: 80 },
      { header: '数值', key: 'value', width: 16 }
    ],
    [
      { item: '生成时间', caliber: '本机时间', value: now.toLocaleString('zh-CN') },
      { item: '筛选期间', caliber: '起止日期均含当天（按本地日期），明细页统一按记录创建时间 created_at 筛选；库存安全/预留/盘点为当前快照', value: `${fromDate ?? '不限'} ~ ${toDate ?? '不限'}` },
      { item: '导出明细口径', caliber: '按卡片指标导出时，对应明细页只含该指标记录；汇总指标和其余明细页仍按当前期间全量', value: exportDetailValue },
      { item: '项目状态分布', caliber: 'projects 表未删除项目按 status 统计', value: summary.projects.total },
      { item: '采购跟踪', caliber: 'purchase_trackings 全量，未到货=待交付/部分/延期', value: summary.purchase.trackingTotal },
      { item: '库存安全', caliber: 'inventory_items 原数量对比 inventory_safety 安全量，低于或等于记为低库存', value: summary.inventory.lowStockCount },
      { item: '质量检验', caliber: 'quality_inspections 按状态统计，未关闭=计划/进行/整改/复验', value: summary.quality.total },
      { item: '售后', caliber: '非关闭工单计入未完成；回访日期不晚于今天计入回访到期', value: summary.afterSales.openOrders },
      { item: '任务', caliber: '未删除且状态非完成/取消计入未完成；due_at 早于当前时间计入逾期', value: summary.tasks.open }
    ]
  )
  addSheet(
    workbook,
    '项目状态',
    [
      { header: '状态', key: 'status', width: 20 },
      { header: '数量', key: 'count', width: 12 }
    ],
    summary.projects.byStatus
  )
  addSheet(
    workbook,
    '采购跟踪',
    [
      { header: '采购单号', key: 'poNo', width: 18 },
      { header: '物料', key: 'materialName', width: 24 },
      { header: '规格', key: 'spec', width: 20 },
      { header: '供应商', key: 'supplierName', width: 22 },
      { header: '订购', key: 'orderedQty', width: 10 },
      { header: '已到货', key: 'receivedQty', width: 10 },
      { header: '单位', key: 'unit', width: 8 },
      { header: '预计到货', key: 'expectedDate', width: 14 },
      { header: '状态', key: 'status', width: 12 }
    ],
    data.purchaseTrackings.map((row) => ({ ...row }))
  )
  addSheet(
    workbook,
    '库存安全与预留',
    [
      { header: '材料', key: 'name', width: 24 },
      { header: '规格', key: 'spec', width: 20 },
      { header: '库存数量', key: 'qty', width: 12 },
      { header: '单位', key: 'unit', width: 8 },
      { header: '安全量', key: 'safetyQty', width: 10 },
      { header: '已预留', key: 'reservedQty', width: 10 },
      { header: '可用', key: 'availableQty', width: 10 },
      { header: '低库存', key: 'lowStock', width: 10 }
    ],
    data.inventorySafety.map((row) => ({ ...row }))
  )
  addSheet(
    workbook,
    '库存预留明细',
    [
      { header: '材料', key: 'itemName', width: 24 },
      { header: '规格', key: 'itemSpec', width: 20 },
      { header: '项目编号', key: 'projectCode', width: 16 },
      { header: '项目名称', key: 'projectName', width: 24 },
      { header: '预留数量', key: 'qty', width: 10 },
      { header: '单位', key: 'unit', width: 8 },
      { header: '状态', key: 'status', width: 10 }
    ],
    data.reservations.map((row) => ({ ...row }))
  )
  addSheet(
    workbook,
    '库存盘点',
    [
      { header: '材料', key: 'itemName', width: 24 },
      { header: '规格', key: 'itemSpec', width: 20 },
      { header: '系统数量', key: 'systemQty', width: 10 },
      { header: '实盘数量', key: 'countedQty', width: 10 },
      { header: '差异', key: 'diffQty', width: 10 },
      { header: '单位', key: 'unit', width: 8 },
      { header: '备注', key: 'note', width: 24 },
      { header: '盘点时间', key: 'createdAt', width: 22 }
    ],
    data.stocktakes.map((row) => ({ ...row }))
  )
  addSheet(
    workbook,
    '质量检验',
    [
      { header: '检验项目', key: 'title', width: 26 },
      { header: '项目编号', key: 'projectCode', width: 16 },
      { header: '标准/依据', key: 'standardNote', width: 28 },
      { header: '计划日期', key: 'plannedDate', width: 14 },
      { header: '实测值', key: 'measuredValue', width: 20 },
      { header: '结果说明', key: 'resultNote', width: 28 },
      { header: '状态', key: 'status', width: 12 }
    ],
    data.qualityRows.map((row) => ({ ...row }))
  )
  addSheet(
    workbook,
    '售后工单',
    [
      { header: '工单标题', key: 'title', width: 26 },
      { header: '设备', key: 'equipmentLabel', width: 28 },
      { header: '问题', key: 'issue', width: 28 },
      { header: '状态', key: 'status', width: 12 },
      { header: '维修人', key: 'technician', width: 12 },
      { header: '备件', key: 'partsNote', width: 22 },
      { header: '处理结果', key: 'resolution', width: 28 },
      { header: '回访日期', key: 'revisitDue', width: 14 },
      { header: '回访记录', key: 'revisitNote', width: 26 }
    ],
    data.workOrderRows.map((row) => ({ ...row }))
  )
  addSheet(
    workbook,
    '里程碑与交付',
    [
      { header: '项目编号', key: 'projectCode', width: 16 },
      { header: '项目名称', key: 'projectName', width: 24 },
      { header: '里程碑', key: 'title', width: 26 },
      { header: '计划日期', key: 'dueDate', width: 14 },
      { header: '状态', key: 'status', width: 12 },
      { header: '进度%', key: 'progress', width: 10 },
      { header: '风险说明', key: 'riskNote', width: 28 }
    ],
    data.milestones.map((row) => ({ ...row }))
  )
  addSheet(
    workbook,
    '客户需求',
    [
      { header: '客户', key: 'customerName', width: 22 },
      { header: '需求标题', key: 'title', width: 26 },
      { header: '需求描述', key: 'requirementText', width: 36 },
      { header: '待确认参数', key: 'pendingParams', width: 30 },
      { header: '技术评估', key: 'technicalNote', width: 30 },
      { header: '状态', key: 'status', width: 12 },
      { header: '项目编号', key: 'projectCode', width: 16 }
    ],
    data.requirements.map((row) => ({ ...row }))
  )
  addSheet(
    workbook,
    '供应商与报价',
    [
      { header: '供应商', key: 'name', width: 24 },
      { header: '联系人', key: 'contact', width: 14 },
      { header: '电话', key: 'phone', width: 18 },
      { header: '备注', key: 'note', width: 28 }
    ],
    data.suppliers.map((row) => ({ ...row }))
  )
  addSheet(
    workbook,
    '报价明细',
    [
      { header: '供应商', key: 'supplierName', width: 24 },
      { header: '物料', key: 'materialName', width: 24 },
      { header: '规格', key: 'spec', width: 20 },
      { header: '数量', key: 'qty', width: 10 },
      { header: '单位', key: 'unit', width: 8 },
      { header: '单价', key: 'unitPrice', width: 12 },
      { header: '交期(天)', key: 'leadDays', width: 10 },
      { header: '有效期', key: 'validUntil', width: 14 },
      { header: '已选定', key: 'isSelected', width: 10 }
    ],
    data.quotes.map((row) => ({ ...row }))
  )
  addSheet(
    workbook,
    '齐套情况',
    [
      { header: '项目编号', key: 'projectCode', width: 16 },
      { header: '项目名称', key: 'projectName', width: 24 },
      { header: '预留物料种数', key: 'reservedCount', width: 14 },
      { header: '缺料种数', key: 'shortageCount', width: 12 }
    ],
    data.kitProjects.map((row) => ({ ...row }))
  )
  return workbook
}

/** 报表中心导出：先确定保存路径（取消则不读数据库），再在只读事务内收集快照，事务外构建并原子写盘 */
export async function exportReportExcel(now: Date = new Date(), filter: ReportFilter = {}): Promise<{ file: string | null; canceled?: boolean }> {
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  const defaultPath = `科尔德运营报表_${stamp}.xlsx`
  let filePath = smokeExportPath(defaultPath)
  if (!filePath) {
    const result = await dialog.showSaveDialog({
      title: '导出运营报表',
      defaultPath,
      filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }]
    })
    if (result.canceled || !result.filePath) return { file: null, canceled: true }
    filePath = result.filePath
  }
  try {
    const data = collectReportExportData(now, filter)
    const workbook = buildReportExportWorkbook(data, now)
    await writeWorkbookAtomic(workbook, filePath)
    return { file: filePath }
  } catch (err) {
    throw new AppError(`导出报表失败：${err instanceof Error ? err.message : '未知错误'}`)
  }
}