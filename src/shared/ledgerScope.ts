/**
 * 台账导出/打印的范围解析：把页面上的筛选条件落到“真正要导出的设备和记录”上。
 * 纯函数，不碰数据库；导出、打印和单测共用同一份口径。
 */
import type { AfterSalesEquipment, AfterSalesWorkOrder, QualityInspection } from '@shared/types'
import { QUALITY_STATUS_LABEL, WORK_ORDER_STATUS_LABEL } from '@shared/ledgerLabels'
import {
  filterEquipment,
  filterQualityInspections,
  filterWorkOrders,
  type DateRangeFilter,
  type QualityFilterOptions,
  type WorkOrderFilterOptions
} from '@shared/ledgerFilter'

export interface AfterSalesScope {
  equipment: AfterSalesEquipment[]
  orders: AfterSalesWorkOrder[]
  /** 是否带了筛选条件；为 false 时就是全量台账 */
  filtered: boolean
  /** 给汇总表、打印页眉看的一句筛选条件说明；无筛选时为空串 */
  filterNote: string
}

const equipmentLabel = (item: AfterSalesEquipment): string =>
  `${item.customerName} · ${item.serialNo || item.productCode || '未填编号'}`

function rangeNote(dateRange?: DateRangeFilter): string | null {
  const from = dateRange?.from?.trim() || null
  const to = dateRange?.to?.trim() || null
  if (!from && !to) return null
  return `期间：${from ?? '不限'} ~ ${to ?? '不限'}`
}

export function resolveAfterSalesScope(
  allEquipment: AfterSalesEquipment[],
  allOrders: AfterSalesWorkOrder[],
  filter: WorkOrderFilterOptions = {}
): AfterSalesScope {
  const equipmentId = filter.equipmentId && filter.equipmentId !== 'all' ? filter.equipmentId : null
  const equipmentKeyword = filter.equipmentKeyword?.trim() ?? ''
  const status = filter.status && filter.status !== 'all' ? filter.status : null
  const keyword = filter.keyword?.trim() ?? ''
  const period = rangeNote(filter.dateRange)

  // 设备关键字先圈定设备；工单只在命中设备的范围内再叠加原有工单筛选
  const searchedEquipment = equipmentKeyword ? filterEquipment(allEquipment, equipmentKeyword) : allEquipment
  const searchedIds = new Set(searchedEquipment.map((item) => item.id))
  const candidateOrders = equipmentKeyword ? allOrders.filter((order) => searchedIds.has(order.equipmentId)) : allOrders
  const orders = filterWorkOrders(candidateOrders, {
    equipmentId: equipmentId ?? 'all',
    status: status ?? 'all',
    keyword,
    dateRange: filter.dateRange
  })

  const parts: string[] = []
  if (equipmentId) {
    const target = allEquipment.find((item) => item.id === equipmentId)
    parts.push(`设备：${target ? equipmentLabel(target) : equipmentId}`)
  }
  if (equipmentKeyword) parts.push(`设备关键字：${equipmentKeyword}`)
  if (status) parts.push(`状态：${WORK_ORDER_STATUS_LABEL[status] ?? status}`)
  if (keyword) parts.push(`关键字：${keyword}`)
  if (period) parts.push(period)
  const filtered = parts.length > 0

  let equipment: AfterSalesEquipment[]
  if (equipmentKeyword) {
    // 设备关键字口径下，设备范围直接取搜索命中的设备，不能由工单反推（否则无工单的命中设备会被漏掉）
    equipment = equipmentId ? searchedEquipment.filter((item) => item.id === equipmentId) : searchedEquipment
  } else if (filtered) {
    equipment = allEquipment.filter((item) => item.id === equipmentId || orders.some((order) => order.equipmentId === item.id))
  } else {
    equipment = allEquipment
  }
  return { equipment, orders, filtered, filterNote: parts.join('；') }
}

export interface QualityScope {
  records: QualityInspection[]
  filtered: boolean
  filterNote: string
}

export function resolveQualityScope(allRecords: QualityInspection[], filter: QualityFilterOptions = {}): QualityScope {
  const records = filterQualityInspections(allRecords, filter)
  const projectId = filter.projectId && filter.projectId !== 'all' ? filter.projectId : null
  const status = filter.status && filter.status !== 'all' ? filter.status : null
  const keyword = filter.keyword?.trim() ?? ''
  const period = rangeNote(filter.dateRange)
  const parts: string[] = []
  if (projectId) {
    const target = allRecords.find((item) => item.projectId === projectId)
    const label = target ? `${target.projectCode ?? ''} ${target.projectName ?? ''}`.trim() : ''
    parts.push(`项目：${label || projectId}`)
  }
  if (status) parts.push(`状态：${QUALITY_STATUS_LABEL[status] ?? status}`)
  if (keyword) parts.push(`关键字：${keyword}`)
  if (period) parts.push(period)
  return { records, filtered: parts.length > 0, filterNote: parts.join('；') }
}