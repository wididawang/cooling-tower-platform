import type { AfterSalesEquipment, AfterSalesWorkOrder, QualityInspection, QualityStatus, WorkOrderStatus } from '@shared/types'

export type WorkOrderStatusFilter = 'all' | WorkOrderStatus
export type QualityStatusFilter = 'all' | QualityStatus

function matchesKeyword(keyword: string | undefined, parts: Array<string | null | undefined>): boolean {
  const needle = keyword?.trim().toLowerCase()
  if (!needle) return true
  return parts.some((part) => typeof part === 'string' && part.toLowerCase().includes(needle))
}

export interface DateRangeFilter {
  /** 本地日期 YYYY-MM-DD，含当天 */
  from?: string | null
  to?: string | null
}

export interface WorkOrderFilterOptions {
  equipmentId?: string
  /** 设备档案关键字：只保留设备命中的工单，设备范围也按该关键字取 */
  equipmentKeyword?: string
  status?: WorkOrderStatusFilter
  keyword?: string
  dateRange?: DateRangeFilter
}

const DATE_YMD = /^\d{4}-\d{2}-\d{2}$/

const pad2 = (value: number): string => `${value}`.padStart(2, '0')

/** 本地日期 YYYY-MM-DD */
export function localDateYmd(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

/** 校验并规范化本地日期 YYYY-MM-DD；非法日期返回 null */
export function normalizeLocalDate(value: string | null | undefined): string | null {
  const text = value?.trim() ?? ''
  if (!DATE_YMD.test(text)) return null
  const [y, m, d] = text.split('-').map(Number)
  const date = new Date(2000, 0, 1, 0, 0, 0, 0)
  date.setFullYear(y, m - 1, d)
  date.setHours(0, 0, 0, 0)
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null
  return text
}

function localMidnight(y: number, m: number, d: number): Date {
  const date = new Date(2000, 0, 1, 0, 0, 0, 0)
  date.setFullYear(y, m - 1, d)
  date.setHours(0, 0, 0, 0)
  return date
}

export interface LocalDayBounds {
  fromDate: string | null
  toDate: string | null
  /** 本地起始日零点对应的 ISO 时间（含） */
  fromIso: string | null
  /** 本地结束日次日零点对应的 ISO 时间（不含） */
  toIso: string | null
}

/** 报表期间唯一时间口径：按运行机器的本地时区，把 YYYY-MM-DD 转成 [fromIso, toIso) 边界 */
export function localDayBounds(range?: DateRangeFilter): LocalDayBounds {
  const fromDate = normalizeLocalDate(range?.from)
  const toDate = normalizeLocalDate(range?.to)
  const startDate = fromDate ? localMidnight(Number(fromDate.slice(0, 4)), Number(fromDate.slice(5, 7)), Number(fromDate.slice(8, 10))) : null
  const endDate = toDate ? localMidnight(Number(toDate.slice(0, 4)), Number(toDate.slice(5, 7)), Number(toDate.slice(8, 10)) + 1) : null
  return { fromDate, toDate, fromIso: startDate ? startDate.toISOString() : null, toIso: endDate ? endDate.toISOString() : null }
}

/** 把记录时间转成可与 localDayBounds 边界直接比较的时间戳；纯日期按本地零点解释 */
function comparableTime(value: string | null | undefined): number | null {
  if (!value) return null
  const text = value.trim()
  if (!text) return null
  if (DATE_YMD.test(text)) {
    const normalized = normalizeLocalDate(text)
    if (!normalized) return null
    return localMidnight(Number(normalized.slice(0, 4)), Number(normalized.slice(5, 7)), Number(normalized.slice(8, 10))).getTime()
  }
  const time = Date.parse(text)
  return Number.isFinite(time) ? time : null
}

export function inDateRange(value: string | null | undefined, range?: DateRangeFilter): boolean {
  const { fromIso, toIso } = localDayBounds(range)
  if (!fromIso && !toIso) return true
  const time = comparableTime(value)
  if (time === null) return false
  if (fromIso && time < Date.parse(fromIso)) return false
  if (toIso && time >= Date.parse(toIso)) return false
  return true
}

/** 售后工单筛选：设备、状态、关键字、期间都只影响列表展示，不改任何数据 */
export function filterWorkOrders(
  orders: AfterSalesWorkOrder[],
  { equipmentId = 'all', status = 'all', keyword = '', dateRange }: WorkOrderFilterOptions
): AfterSalesWorkOrder[] {
  return orders.filter((order) => {
    if (equipmentId !== 'all' && order.equipmentId !== equipmentId) return false
    if (status !== 'all' && order.status !== status) return false
    if (!inDateRange(order.createdAt, dateRange)) return false
    return matchesKeyword(keyword, [
      order.title,
      order.issue,
      order.technician,
      order.partsNote,
      order.resolution,
      order.equipmentLabel,
      order.revisitDue,
      order.revisitNote
    ])
  })
}

export interface QualityFilterOptions {
  projectId?: string
  status?: QualityStatusFilter
  keyword?: string
  dateRange?: DateRangeFilter
}

/** 回访到期口径（报表汇总与明细共用）：工单未关闭、填了回访日期且回访日期不晚于今天 */
export function isRevisitDue(order: Pick<AfterSalesWorkOrder, 'status' | 'revisitDue'>, today: string): boolean {
  if (order.status === 'closed') return false
  const due = order.revisitDue?.trim()
  if (!due) return false
  return due <= today
}

/** 质量检验“未关闭”口径：计划/进行/整改/复验（不合格单列，不算未关闭） */
export const QUALITY_OPEN_STATUSES: readonly QualityStatus[] = ['planned', 'in_progress', 'rectifying', 'rechecking']

export type ReportDetailKind = 'quality' | 'workorder' | 'equipment'
export type ReportMetric = 'total' | 'open' | 'failed' | 'closed' | 'revisitDue' | 'equipment'

/** 报表卡片可下钻的指标白名单：kind 与 metric 必须配套，避免调用方传矛盾组合 */
export const REPORT_METRICS_BY_KIND: Record<ReportDetailKind, readonly ReportMetric[]> = {
  quality: ['total', 'open', 'failed', 'closed'],
  workorder: ['open', 'revisitDue'],
  equipment: ['equipment']
}

export function matchQualityMetric(item: Pick<QualityInspection, 'status'>, metric?: ReportMetric): boolean {
  if (!metric || metric === 'total') return true
  if (metric === 'open') return QUALITY_OPEN_STATUSES.includes(item.status)
  if (metric === 'failed') return item.status === 'failed'
  if (metric === 'closed') return item.status === 'closed'
  return false
}

export function matchWorkOrderMetric(order: Pick<AfterSalesWorkOrder, 'status' | 'revisitDue'>, metric: ReportMetric | undefined, today: string): boolean {
  if (!metric) return true
  if (metric === 'open') return order.status !== 'closed'
  if (metric === 'revisitDue') return isRevisitDue(order, today)
  return false
}

/** 报表质量卡片下钻：与 buildReportSummary 用同一筛选 + 同一状态判定 */
export function filterReportQualityInspections(
  records: QualityInspection[],
  options: { from?: string | null; to?: string | null; metric?: ReportMetric }
): QualityInspection[] {
  return filterQualityInspections(records, { dateRange: { from: options.from, to: options.to } }).filter((item) =>
    matchQualityMetric(item, options.metric)
  )
}

/** 报表售后工单卡片下钻：与 buildReportSummary 用同一筛选 + 同一状态/回访到期判定 */
export function filterReportWorkOrders(
  orders: AfterSalesWorkOrder[],
  options: { from?: string | null; to?: string | null; metric?: ReportMetric; today: string }
): AfterSalesWorkOrder[] {
  return filterWorkOrders(orders, { dateRange: { from: options.from, to: options.to } }).filter((order) =>
    matchWorkOrderMetric(order, options.metric, options.today)
  )
}

/** 报表设备档案卡片下钻：按设备创建时间落在期间内（未归档设备） */
export function filterEquipmentInRange(equipment: AfterSalesEquipment[], from?: string | null, to?: string | null): AfterSalesEquipment[] {
  return equipment.filter((item) => inDateRange(item.createdAt, { from, to }))
}

/** 售后设备档案关键字搜索：客户、项目、型号、出厂编号、安装日期、备注 */
export function filterEquipment(equipment: AfterSalesEquipment[], keyword = ''): AfterSalesEquipment[] {
  return equipment.filter((item) =>
    matchesKeyword(keyword, [
      item.customerName,
      item.projectCode,
      item.projectName,
      item.productCode,
      item.serialNo,
      item.installedAt,
      item.note
    ])
  )
}

/** 质量检验记录筛选：项目、状态、关键字都只影响列表展示，不改任何数据 */
export function filterQualityInspections(
  records: QualityInspection[],
  { projectId = 'all', status = 'all', keyword = '', dateRange }: QualityFilterOptions
): QualityInspection[] {
  return records.filter((item) => {
    if (projectId !== 'all' && item.projectId !== projectId) return false
    if (status !== 'all' && item.status !== status) return false
    if (!inDateRange(item.createdAt, dateRange)) return false
    return matchesKeyword(keyword, [
      item.title,
      item.standardNote,
      item.measuredValue,
      item.resultNote,
      item.projectCode,
      item.projectName
    ])
  })
}