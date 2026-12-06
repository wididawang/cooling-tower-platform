import { rename, rm } from 'fs/promises'
import type ExcelJSType from 'exceljs'
import type { PurchaseOrderDetail } from '@shared/types'
import { getOrderDetail } from '@features/purchase/main/purchaseRepo'
import { normalizeCategory, sanitizeUnit } from '@features/purchase/main/categories'
import { EXCEL_BORDER, loadExcelJs } from '@features/purchase/main/excelBase'
import { AppError } from '@main/utils/result'
import { logger } from '@main/utils/logger'

/** 导出列数：序号 / 组件名称 / 型号规格 / 数量 / 单位 / 备注 */
const COLS = 6

/**
 * 按用户给的「冷却塔订单配置表」模板结构导出 xlsx（不含价格、产地）：
 * 标题、抬头三行、表头、13 个组件分组（序号/组件名纵向合并）、备注、合计、下单日期。
 */
async function buildOrderWorkbook(detail: PurchaseOrderDetail): Promise<import('exceljs').Workbook> {
  const ExcelJS = loadExcelJs()
  const { order, items, groups } = detail
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Sheet1', {
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true }
  })

  ws.columns = [{ width: 6 }, { width: 12 }, { width: 26 }, { width: 8 }, { width: 7 }, { width: 40 }]

  const row = (index: number): ExcelJSType.Row => ws.getRow(index)

  // 标题
  ws.mergeCells('A1:F1')
  const title = ws.getCell('A1')
  title.value = '冷却塔订单配置表'
  title.font = { size: 16, bold: true }
  title.alignment = { horizontal: 'center', vertical: 'middle' }
  row(1).height = 30

  // 抬头第一行：型号 / 数量
  ws.getCell('A2').value = '型号：'
  ws.getCell('B2').value = order.model
  ws.getCell('D2').value = '数量:'
  ws.getCell('E2').value = `${order.towerQty}台`
  // 抬头第二行：单位名称 / 发货日期
  ws.getCell('A3').value = '单位名称：'
  ws.getCell('B3').value = order.customer ?? ''
  ws.getCell('D3').value = '发货日期：'
  ws.getCell('E3').value = order.shipDate ?? ''
  // 抬头第三行：发货地址 / 联系电话
  ws.getCell('A4').value = '发货地址：'
  ws.mergeCells('B4:C4')
  ws.getCell('B4').value = order.shipAddress ?? ''
  ws.getCell('D4').value = '联系电话：'
  ws.getCell('E4').value = order.contactPhone ?? ''
  for (const index of [2, 3, 4]) {
    row(index).height = 22
    for (let col = 1; col <= COLS; col += 1) {
      ws.getCell(index, col).alignment = { vertical: 'middle', wrapText: true }
    }
  }

  // 表头
  const headers = ['序号', '组件\n名称', '型号规格', '数量', '单位', '备注']
  headers.forEach((text, index) => {
    const cell = ws.getCell(5, index + 1)
    cell.value = text
    cell.font = { bold: true }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F4F7' } }
  })
  row(5).height = 30

  // 分组按订单里保存的顺序；数据里出现但没登记的组补在后面，避免漏行
  const known = new Set(groups.map((group) => group.key))
  const orphanKeys = [...new Set(items.map((item) => normalizeCategory(item.category)))].filter(
    (key) => !known.has(key)
  )
  const renderGroups = [...groups, ...orphanKeys.map((key) => ({ key, name: key }))]

  let cursor = 6
  const groupRanges: { from: number; to: number }[] = []

  renderGroups.forEach((group, groupIndex) => {
    const groupItems = items.filter((item) => normalizeCategory(item.category) === group.key)
    const start = cursor
    if (groupItems.length === 0) {
      ws.getCell(cursor, 1).value = groupIndex + 1
      ws.getCell(cursor, 2).value = group.name
      ws.getCell(cursor, 3).value = ''
      ws.getCell(cursor, 4).value = ''
      cursor += 1
    } else {
      groupItems.forEach((item, index) => {
        const at = cursor + index
        if (index === 0) {
          ws.getCell(at, 1).value = groupIndex + 1
          ws.getCell(at, 2).value = group.name
        }
        ws.getCell(at, 3).value = item.spec || item.name
        ws.getCell(at, 4).value = item.qty
        // 历史行单位可能是空串，界面按「件」显示，导出也跟界面统一，别出现有数没单位
        ws.getCell(at, 5).value = sanitizeUnit(item.unit, '件')
        ws.getCell(at, 6).value = item.conflict ? `与历史不一致：${item.conflict}` : item.note ?? ''
      })
      if (groupItems.length > 1) {
        ws.mergeCells(start, 1, cursor + groupItems.length - 1, 1)
        ws.mergeCells(start, 2, cursor + groupItems.length - 1, 2)
      }
      cursor += groupItems.length
    }
    groupRanges.push({ from: start, to: cursor - 1 })
  })

  // 备注 / 合计 / 下单日期
  ws.getCell(cursor, 1).value = '备注'
  ws.mergeCells(cursor, 2, cursor, COLS)
  ws.getCell(cursor, 2).value = order.note ?? ''
  ws.getRow(cursor).height = 26
  cursor += 1

  ws.mergeCells(cursor, 1, cursor, 2)
  ws.getCell(cursor, 1).value = '合计'
  ws.getCell(cursor, 3).value = `${renderGroups.length} 组 · ${items.length} 行`
  cursor += 1

  ws.getCell(cursor, 1).value = '下单日期：'
  ws.getCell(cursor, 2).value = order.orderDate ?? ''

  // 统一边框与对齐
  for (let r = 5; r <= cursor; r += 1) {
    for (let c = 1; c <= COLS; c += 1) {
      const cell = ws.getCell(r, c)
      cell.border = EXCEL_BORDER
      if (c === 1 || c === 4 || c === 5) cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
      else if (!cell.alignment) cell.alignment = { vertical: 'middle', wrapText: true }
    }
  }
  for (const range of groupRanges) {
    if (range.from === range.to) continue
    for (let r = range.from; r <= range.to; r += 1) {
      ws.getCell(r, 1).alignment = { horizontal: 'center', vertical: 'middle' }
      ws.getCell(r, 2).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    }
  }

  return wb
}

export async function exportOrderFile(orderId: string, targetPath: string): Promise<string> {
  const detail = getOrderDetail(orderId)
  const wb = await buildOrderWorkbook(detail)
  // 先写同目录临时文件再改名：导出中途失败（磁盘满、文件被 Excel 占用）不会把上一版清单写坏
  const staging = `${targetPath}.tmp-${Date.now()}`
  try {
    await wb.xlsx.writeFile(staging)
    await rename(staging, targetPath)
  } catch (error) {
    await rm(staging, { force: true }).catch(() => undefined)
    logger.error(`导出采购清单失败：${targetPath}`, error)
    throw new AppError('导出失败：目标文件可能正被 Excel 打开，或被占用；关掉它再试一次')
  }
  logger.info(`已导出采购清单：${detail.order.code} → ${targetPath}（${detail.items.length} 行）`)
  return targetPath
}

