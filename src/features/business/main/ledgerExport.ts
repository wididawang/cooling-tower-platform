import { dialog } from 'electron'
import type ExcelJS from 'exceljs'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { writeWorkbookAtomic } from '@main/utils/atomicWrite'
import { smokeExportPath } from '@main/utils/smokeExport'
import { getWorkOrderEventStats, listEquipment, listQualityInspections, listWorkOrders, listWorkOrderEventLikes } from '@features/business/main/closureRepo'
import type { AfterSalesEquipment, AfterSalesWorkOrder, QualityInspection } from '@features/business/types'
import { closeDaysCaliber, summarizeWorkOrdersByEvents, type EntityEventLike, type WorkOrderEventStats } from '@shared/workOrderStats'
import { QUALITY_STATUS_LABEL, WORK_ORDER_STATUS_LABEL } from '@shared/ledgerLabels'
import { formatLedgerTime } from '@shared/ledgerPrint'
import type { QualityFilterOptions, WorkOrderFilterOptions } from '@shared/ledgerFilter'
import { resolveAfterSalesScope, resolveQualityScope, type AfterSalesScope, type QualityScope } from '@shared/ledgerScope'
import { addSheet, loadExcelJS } from '@features/business/main/excelSheet'

export interface LedgerExportResult {
  file: string | null
  canceled?: boolean
}

function stamp(now: Date): string {
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
}

const text = (value: string | null | undefined): string => (value && value.trim() ? value : '')

const projectText = (code: string | null, name: string | null): string => (code ? `${code} ${name ?? ''}`.trim() : '')

async function pickSavePath(title: string, defaultPath: string): Promise<string | null> {
  const smoke = smokeExportPath(defaultPath)
  if (smoke) return smoke
  const result = await dialog.showSaveDialog({
    title,
    defaultPath,
    filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }]
  })
  if (result.canceled || !result.filePath) return null
  return result.filePath
}

/** 售后 Excel：设备档案（含每台设备工单数/未关闭/平均关闭天数）+ 服务工单 + 汇总；filterNote 有值时按当前筛选口径标注
 *  平均关闭天数按事件日志首次“关闭工单”事件精确计算，缺事件的历史工单回退旧估算并标注“含估算” */
export function buildAfterSalesWorkbook(
  equipment: AfterSalesEquipment[],
  orders: AfterSalesWorkOrder[],
  now: Date,
  filterNote?: string,
  events: EntityEventLike[] = [],
  precomputedStats?: WorkOrderEventStats
): ExcelJS.Workbook {
  const Excel = loadExcelJS()
  const workbook = new Excel.Workbook()
  workbook.creator = '科尔德冷却设备技术平台'
  workbook.created = now
  const stats = precomputedStats ?? summarizeWorkOrdersByEvents(orders, events)
  const scopeCaliber = filterNote ? '按当前筛选统计' : '全量'
  const ordersByEquipment = new Map<string, AfterSalesWorkOrder[]>()
  for (const order of orders) {
    const list = ordersByEquipment.get(order.equipmentId) ?? []
    list.push(order)
    ordersByEquipment.set(order.equipmentId, list)
  }
  addSheet(
    workbook,
    '汇总',
    [
      { header: '指标', key: 'item', width: 24 },
      { header: '数值', key: 'value', width: 20 },
      { header: '口径', key: 'caliber', width: 70 }
    ],
    [
      { item: '生成时间', value: formatLedgerTime(now.toISOString()), caliber: '本机时间' },
      ...(filterNote ? [{ item: '筛选条件', value: filterNote, caliber: '导出时的列表筛选条件' }] : []),
      { item: '设备档案', value: equipment.length, caliber: filterNote ? scopeCaliber : 'after_sales_equipment 全量' },
      { item: '服务工单', value: stats.total, caliber: filterNote ? scopeCaliber : 'after_sales_work_orders 全量' },
      { item: '未关闭工单', value: stats.open, caliber: '状态不是 closed 的工单' },
      { item: '已关闭工单', value: stats.closed, caliber: '状态为 closed 的工单' },
      { item: '平均关闭天数', value: stats.avgCloseDays ?? '—', caliber: closeDaysCaliber(stats) }
    ]
  )
  addSheet(
    workbook,
    '设备档案',
    [
      { header: '客户', key: 'customerName', width: 24 },
      { header: '关联项目', key: 'project', width: 26 },
      { header: '产品型号', key: 'productCode', width: 18 },
      { header: '出厂编号', key: 'serialNo', width: 18 },
      { header: '安装日期', key: 'installedAt', width: 14 },
      { header: '工单数', key: 'orderCount', width: 10 },
      { header: '未关闭', key: 'openCount', width: 10 },
      { header: '平均关闭天数', key: 'avgCloseDays', width: 14 },
      { header: '备注', key: 'note', width: 30 }
    ],
    equipment.map((item) => {
      const own = ordersByEquipment.get(item.id) ?? []
      const ownStats = summarizeWorkOrdersByEvents(own, events)
      return {
        customerName: item.customerName,
        project: projectText(item.projectCode, item.projectName),
        productCode: text(item.productCode),
        serialNo: text(item.serialNo),
        installedAt: text(item.installedAt),
        orderCount: ownStats.total,
        openCount: ownStats.open,
        avgCloseDays: ownStats.avgCloseDays ?? '—',
        note: text(item.note)
      }
    })
  )
  addSheet(
    workbook,
    '服务工单',
    [
      { header: '设备', key: 'equipmentLabel', width: 28 },
      { header: '工单标题', key: 'title', width: 24 },
      { header: '状态', key: 'statusLabel', width: 12 },
      { header: '维修人员', key: 'technician', width: 12 },
      { header: '问题', key: 'issue', width: 30 },
      { header: '备件', key: 'partsNote', width: 24 },
      { header: '处理结果', key: 'resolution', width: 30 },
      { header: '计划上门', key: 'scheduledDate', width: 14 },
      { header: '回访日期', key: 'revisitDue', width: 14 },
      { header: '回访记录', key: 'revisitNote', width: 24 },
      { header: '创建时间', key: 'createdAt', width: 18 },
      { header: '最近更新', key: 'updatedAt', width: 18 }
    ],
    orders.map((item) => ({
      equipmentLabel: item.equipmentLabel,
      title: item.title,
      statusLabel: WORK_ORDER_STATUS_LABEL[item.status] ?? item.status,
      technician: text(item.technician),
      issue: text(item.issue),
      partsNote: text(item.partsNote),
      resolution: text(item.resolution),
      scheduledDate: text(item.scheduledDate),
      revisitDue: text(item.revisitDue),
      revisitNote: text(item.revisitNote),
      createdAt: formatLedgerTime(item.createdAt),
      updatedAt: formatLedgerTime(item.updatedAt)
    }))
  )
  return workbook
}

/** 质量 Excel：检验记录（可按筛选缩小范围）+ 状态汇总；filterNote 有值时按当前筛选口径标注 */
export function buildQualityWorkbook(records: QualityInspection[], now: Date, filterNote?: string): ExcelJS.Workbook {
  const Excel = loadExcelJS()
  const workbook = new Excel.Workbook()
  workbook.creator = '科尔德冷却设备技术平台'
  workbook.created = now
  const countOf = (status: string): number => records.filter((item) => item.status === status).length
  addSheet(
    workbook,
    '汇总',
    [
      { header: '指标', key: 'item', width: 24 },
      { header: '数值', key: 'value', width: 20 },
      { header: '口径', key: 'caliber', width: 70 }
    ],
    [
      { item: '生成时间', value: formatLedgerTime(now.toISOString()), caliber: '本机时间' },
      ...(filterNote ? [{ item: '筛选条件', value: filterNote, caliber: '导出时的列表筛选条件' }] : []),
      { item: '检验记录', value: records.length, caliber: filterNote ? '按当前筛选统计' : 'quality_inspections 全量' },
      { item: '未关闭', value: records.filter((item) => item.status !== 'closed').length, caliber: '状态不是 closed 的记录' },
      { item: '检验计划', value: countOf('planned'), caliber: 'status = planned' },
      { item: '检验中', value: countOf('in_progress'), caliber: 'status = in_progress' },
      { item: '不合格', value: countOf('failed'), caliber: 'status = failed' },
      { item: '整改中', value: countOf('rectifying'), caliber: 'status = rectifying' },
      { item: '待复验', value: countOf('rechecking'), caliber: 'status = rechecking' },
      { item: '已关闭', value: countOf('closed'), caliber: 'status = closed' }
    ]
  )
  addSheet(
    workbook,
    '检验记录',
    [
      { header: '项目编号', key: 'projectCode', width: 16 },
      { header: '项目名称', key: 'projectName', width: 24 },
      { header: '检验项目', key: 'title', width: 26 },
      { header: '状态', key: 'statusLabel', width: 12 },
      { header: '计划日期', key: 'plannedDate', width: 14 },
      { header: '检验依据', key: 'standardNote', width: 28 },
      { header: '实测值', key: 'measuredValue', width: 20 },
      { header: '结果说明', key: 'resultNote', width: 28 },
      { header: '创建时间', key: 'createdAt', width: 18 },
      { header: '更新时间', key: 'updatedAt', width: 18 }
    ],
    records.map((item) => ({
      projectCode: text(item.projectCode),
      projectName: text(item.projectName),
      title: item.title,
      statusLabel: QUALITY_STATUS_LABEL[item.status] ?? item.status,
      plannedDate: text(item.plannedDate),
      standardNote: text(item.standardNote),
      measuredValue: text(item.measuredValue),
      resultNote: text(item.resultNote),
      createdAt: formatLedgerTime(item.createdAt),
      updatedAt: formatLedgerTime(item.updatedAt)
    }))
  )
  return workbook
}

function hasAfterSalesFilter(filter: WorkOrderFilterOptions = {}): boolean {
  const equipmentId = filter.equipmentId && filter.equipmentId !== 'all' ? filter.equipmentId : null
  const equipmentKeyword = filter.equipmentKeyword?.trim() ?? ''
  const status = filter.status && filter.status !== 'all' ? filter.status : null
  const keyword = filter.keyword?.trim() ?? ''
  const from = filter.dateRange?.from?.trim() || null
  const to = filter.dateRange?.to?.trim() || null
  return Boolean(equipmentId || equipmentKeyword || status || keyword || from || to)
}

function hasQualityFilter(filter: QualityFilterOptions = {}): boolean {
  const projectId = filter.projectId && filter.projectId !== 'all' ? filter.projectId : null
  const status = filter.status && filter.status !== 'all' ? filter.status : null
  const keyword = filter.keyword?.trim() ?? ''
  const from = filter.dateRange?.from?.trim() || null
  const to = filter.dateRange?.to?.trim() || null
  return Boolean(projectId || status || keyword || from || to)
}

export interface AfterSalesExportData {
  scope: AfterSalesScope
  events: EntityEventLike[]
  stats: WorkOrderEventStats
}

/** 售后导出数据收集：同一只读快照内取范围、事件与统计；事务外再生成工作簿和写盘 */
export function collectAfterSalesExportData(filter: WorkOrderFilterOptions = {}): AfterSalesExportData {
  const db = getDb()
  return db.transaction(() => {
    const scope = resolveAfterSalesScope(listEquipment(), listWorkOrders(), filter)
    const events = listWorkOrderEventLikes()
    const stats = getWorkOrderEventStats(filter, events)
    return { scope, events, stats }
  })()
}

/** 质量导出数据收集：同一只读快照内读取记录并应用筛选 */
export function collectQualityExportData(filter: QualityFilterOptions = {}): QualityScope {
  const db = getDb()
  return db.transaction(() => resolveQualityScope(listQualityInspections(), filter))()
}

export async function exportAfterSalesExcel(now: Date = new Date(), filter: WorkOrderFilterOptions = {}): Promise<LedgerExportResult> {
  const suffix = hasAfterSalesFilter(filter) ? '_当前筛选' : ''
  const filePath = await pickSavePath('导出售后服务台账', `科尔德售后服务台账${suffix}_${stamp(now)}.xlsx`)
  if (!filePath) return { file: null, canceled: true }
  try {
    const { scope, events, stats } = collectAfterSalesExportData(filter)
    // 汇总统计统一走 getWorkOrderEventStats（与页面统计同一路径）；设备档案表每台设备仍按自身工单子集局部统计
    const workbook = buildAfterSalesWorkbook(scope.equipment, scope.orders, now, scope.filtered ? scope.filterNote : undefined, events, stats)
    await writeWorkbookAtomic(workbook, filePath)
    return { file: filePath }
  } catch (err) {
    throw new AppError(`导出售后台账失败：${err instanceof Error ? err.message : '未知错误'}`)
  }
}

export async function exportQualityExcel(now: Date = new Date(), filter: QualityFilterOptions = {}): Promise<LedgerExportResult> {
  const suffix = hasQualityFilter(filter) ? '_当前筛选' : ''
  const filePath = await pickSavePath('导出质量检验台账', `科尔德质量检验台账${suffix}_${stamp(now)}.xlsx`)
  if (!filePath) return { file: null, canceled: true }
  try {
    const scope = collectQualityExportData(filter)
    const workbook = buildQualityWorkbook(scope.records, now, scope.filtered ? scope.filterNote : undefined)
    await writeWorkbookAtomic(workbook, filePath)
    return { file: filePath }
  } catch (err) {
    throw new AppError(`导出质量台账失败：${err instanceof Error ? err.message : '未知错误'}`)
  }
}