import { rename, rm } from 'fs/promises'
import { buildCustomerOrderWorkbook } from '@features/orders/main/workbook'
import { getOrderDetail } from '@features/orders/main/orderService'
import type { OrderDetail } from '@features/orders/types'
import { AppError } from '@main/utils/result'
import { logger } from '@main/utils/logger'

/**
 * V4.0 P4 客户订单 Excel 导出：只写 Excel 文件，不复制/移动任何工程文件。
 */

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