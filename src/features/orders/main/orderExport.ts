import { rename, rm } from 'fs/promises'
import type { PurchaseGroup, PurchaseItem, PurchaseOrder } from '@features/purchase/types'
import { normalizeCategory } from '@features/purchase/main/categories'
import { buildOrderWorkbook } from '@features/purchase/main/purchaseExport'
import { getOrderDetail } from '@features/orders/main/orderService'
import type { OrderDetail } from '@features/orders/types'
import { AppError } from '@main/utils/result'
import { logger } from '@main/utils/logger'

/**
 * V4.0 P4 客户订单 Excel 导出：
 * 复用旧采购模块的 buildOrderWorkbook（「冷却塔订单配置表」样式：抬头、组件分组、合计、下单日期），
 * 只写 Excel 文件，不复制/移动任何工程文件；打印功能本阶段不做。
 */

function localDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export async function buildCustomerOrderWorkbook(detail: OrderDetail): Promise<import('exceljs').Workbook> {
  const { order, configuration, calculation } = detail
  const rows = calculation.final.rows

  const groups: PurchaseGroup[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const key = normalizeCategory(row.category)
    if (seen.has(key)) continue
    seen.add(key)
    groups.push({ key, name: row.category || key })
  }

  const items: PurchaseItem[] = rows.map((row, index) => ({
    id: row.rowId,
    orderId: order.id,
    seq: index + 1,
    category: row.category,
    name: row.name,
    spec: row.spec,
    unit: row.unit,
    // 无法计算的行不写成 0，导出为空单元格，避免看错
    qty: (row.qty === null ? '' : row.qty) as unknown as number,
    sourceKind: row.origin === 'manual' ? 'manual' : 'template',
    evidence: null,
    conflict: null,
    note: row.edited ? `人工调整${row.note ? ` · ${row.note}` : ''}` : row.note,
    materialId: null,
    towerModel: null
  }))

  const orderDate = localDate(order.createdAt)
  const purchaseOrder: PurchaseOrder = {
    id: order.id,
    code: '',
    model: configuration.modelCode,
    customer: order.customerName,
    projectId: null,
    workspaceId: null,
    towerQty: order.towerQty,
    towers: [],
    draftTowerQty: null,
    status: order.status === 'confirmed' ? 'confirmed' : 'draft',
    sourceFiles: [],
    note: order.note,
    shipDate: null,
    shipAddress: null,
    contactPhone: null,
    orderDate,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    itemCount: items.length
  }

  return buildOrderWorkbook({ order: purchaseOrder, items, groups })
}

export async function exportCustomerOrderExcel(orderId: string, targetPath: string): Promise<string> {
  const detail = getOrderDetail(orderId)
  const workbook = await buildCustomerOrderWorkbook(detail)
  const staging = `${targetPath}.tmp-${Date.now()}`
  try {
    await workbook.xlsx.writeFile(staging)
    await rename(staging, targetPath)
  } catch (error) {
    await rm(staging, { force: true }).catch(() => undefined)
    logger.error(`导出客户订单 Excel 失败：${targetPath}`, error)
    throw new AppError('导出失败：目标文件可能正被 Excel 打开，或被占用；关掉它再试一次')
  }
  logger.info(`已导出客户订单 Excel：${detail.order.customerName} → ${targetPath}（${detail.calculation.final.rows.length} 行）`)
  return targetPath
}

/** 默认文件名：型号-台数-客户-采购清单.xlsx（客户订单没有编号） */
export function defaultOrderExcelName(detail: OrderDetail): string {
  const safe = (value: string): string => value.replace(/[\\/:*?"<>|]/g, '_').trim()
  const model = safe(detail.configuration.modelCode) || '冷却塔'
  const customer = safe(detail.order.customerName) || '客户'
  return `${model}-${detail.order.towerQty}台-${customer}-采购清单.xlsx`
}