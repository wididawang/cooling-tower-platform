/**
 * 台账筛选 URL 参数 → 导出/打印入参的纯函数（V1.13 N7）。
 * 页面与契约测试共用这一份口径，避免“地址栏里看到的筛选”和“点导出实际带的条件”各算各的。
 */
import type { AfterSalesLedgerFilter, QualityLedgerFilter } from '@shared/types'

export interface UrlParamsLike {
  get(name: string): string | null
}

export const AFTER_SALES_URL_KEYS = {
  tab: 'as.tab',
  equipment: 'as.equipment',
  status: 'as.status',
  keyword: 'as.keyword',
  equipmentKeyword: 'as.eqKeyword'
} as const

export const QUALITY_URL_KEYS = { status: 'q.status', project: 'q.project', keyword: 'q.keyword' } as const

export const AFTER_SALES_TAB_VALUES = ['orders', 'equipment'] as const
export type AfterSalesTab = (typeof AFTER_SALES_TAB_VALUES)[number]
export const ORDER_STATUS_FILTER_VALUES = ['all', 'open', 'in_progress', 'reviewing', 'closed'] as const
export const QUALITY_STATUS_FILTER_VALUES = ['all', 'planned', 'in_progress', 'failed', 'rectifying', 'rechecking', 'closed'] as const

export function enumParam<T extends string>(raw: string | null | undefined, allowed: readonly T[], fallback: T): T {
  if (!raw) return fallback
  return (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback
}

export function textParam(raw: string | null | undefined, maxLength = 120): string {
  if (!raw) return ''
  return raw.trim().slice(0, maxLength)
}

/** 售后 tab：新参数 as.tab 优先，兼容旧的裸 tab 参数；非法值回退订单 tab */
export function parseAfterSalesTab(params: UrlParamsLike): AfterSalesTab {
  const raw = params.get(AFTER_SALES_URL_KEYS.tab) ?? params.get('tab')
  return enumParam(raw, AFTER_SALES_TAB_VALUES, 'orders')
}

export interface AfterSalesFilterInput {
  tab: AfterSalesTab
  equipmentId?: string
  status?: string
  keyword?: string
  equipmentKeyword?: string
}

/** 页面当前筛选 → 导出入参：两个 tab 互不串扰，工单 tab 只带工单三条件，设备 tab 只带设备关键字 */
export function buildAfterSalesExportFilter(input: AfterSalesFilterInput): AfterSalesLedgerFilter {
  if (input.tab === 'equipment') return { equipmentKeyword: textParam(input.equipmentKeyword) }
  return {
    equipmentId: textParam(input.equipmentId, 80) || 'all',
    status: enumParam(input.status, ORDER_STATUS_FILTER_VALUES, 'all'),
    keyword: textParam(input.keyword)
  }
}

/** 从 URL 参数直接还原导出入参（等价页面走一遍 useUrl* 筛选后的 exportFilter） */
export function afterSalesExportFilterFromParams(
  params: UrlParamsLike,
  options: { validEquipmentIds?: readonly string[] } = {}
): AfterSalesLedgerFilter {
  const tab = parseAfterSalesTab(params)
  const rawEquipment = textParam(params.get(AFTER_SALES_URL_KEYS.equipment), 80)
  const equipmentId = rawEquipment && (!options.validEquipmentIds || options.validEquipmentIds.includes(rawEquipment)) ? rawEquipment : 'all'
  return buildAfterSalesExportFilter({
    tab,
    equipmentId,
    status: enumParam(params.get(AFTER_SALES_URL_KEYS.status), ORDER_STATUS_FILTER_VALUES, 'all'),
    keyword: textParam(params.get(AFTER_SALES_URL_KEYS.keyword)),
    equipmentKeyword: textParam(params.get(AFTER_SALES_URL_KEYS.equipmentKeyword))
  })
}

export interface QualityFilterInput {
  projectId?: string
  status?: string
  keyword?: string
}

export function buildQualityExportFilter(input: QualityFilterInput): QualityLedgerFilter {
  return {
    projectId: textParam(input.projectId, 80) || 'all',
    status: enumParam(input.status, QUALITY_STATUS_FILTER_VALUES, 'all'),
    keyword: textParam(input.keyword)
  }
}

export function qualityExportFilterFromParams(
  params: UrlParamsLike,
  options: { validProjectIds?: readonly string[] } = {}
): QualityLedgerFilter {
  const rawProject = textParam(params.get(QUALITY_URL_KEYS.project), 80)
  const projectId = rawProject && (!options.validProjectIds || options.validProjectIds.includes(rawProject)) ? rawProject : 'all'
  return buildQualityExportFilter({
    projectId,
    status: enumParam(params.get(QUALITY_URL_KEYS.status), QUALITY_STATUS_FILTER_VALUES, 'all'),
    keyword: textParam(params.get(QUALITY_URL_KEYS.keyword))
  })
}