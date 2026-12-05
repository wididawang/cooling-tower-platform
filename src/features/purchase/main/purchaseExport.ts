import type ExcelJSType from 'exceljs'
import type { PurchaseOrderDetail } from '@shared/types'
import { getOrderDetail } from '@features/purchase/main/purchaseRepo'
import { CATEGORY_ORDER, normalizeCategory } from '@features/purchase/main/purchaseService'

// exceljs 体积大、加载慢，只在真正导出时按需加载，避免拖慢启动
type ExcelJSModule = typeof import('exceljs')
function loadExcelJs(): ExcelJSModule {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require('exceljs') as ExcelJSModule
}

const THIN = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } }
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN }

/**
 * 按用户给的「冷却塔订单配置表」模板结构导出 xlsx：
 * 标题、抬头两行、表头、13 个组件分组（序号/组件名纵向合并）、合计、备注、下单日期。
 */
async function buildOrderWorkbook(detail: PurchaseOrderDetail): Promise<import('exceljs').Workbook> {
  const ExcelJS = loadExcelJs()
  const { order, items } = detail
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Sheet1', {
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true }
  })

  ws.columns = [
    { width: 6 },
    { width: 12 },
    { width: 24 },
    { width: 8 },
    { width: 10 },
    { width: 12 },
    { width: 34 }
  ]

  const row = (index: number): ExcelJSType.Row => ws.getRow(index)

  // 标题
  ws.mergeCells('A1:G1')
  const title = ws.getCell('A1')
  title.value = '冷却塔订单配置表'
  title.font = { size: 16, bold: true }
  title.alignment = { horizontal: 'center', vertical: 'middle' }
  row(1).height = 30

  // 抬头第一行：型号 / 数量
  ws.getCell('A2').value = '型号：'
  ws.getCell('B2').value = order.model
  ws.getCell('E2').value = '数量:'
  ws.getCell('F2').value = `${order.towerQty}台`
  // 抬头第二行：单位名称 / 发货日期
  ws.getCell('A3').value = '单位名称：'
  ws.getCell('B3').value = order.customer ?? ''
  ws.getCell('E3').value = '发货日期：'
  ws.getCell('F3').value = order.shipDate ?? ''
  // 抬头第三行：发货地址 / 联系电话
  ws.getCell('A4').value = '发货地址：'
  ws.mergeCells('B4:D4')
  ws.getCell('B4').value = order.shipAddress ?? ''
  ws.getCell('E4').value = '联系电话：'
  ws.mergeCells('F4:G4')
  ws.getCell('F4').value = order.contactPhone ?? ''
  for (const index of [2, 3, 4]) {
    row(index).height = 22
    for (let col = 1; col <= 7; col += 1) {
      const cell = ws.getCell(index, col)
      cell.alignment = { vertical: 'middle', wrapText: true }
    }
  }

  // 表头
  const headers = ['序号', '组件\n名称', '型号规格', '数量', '价格', '产地', '备注']
  headers.forEach((text, index) => {
    const cell = ws.getCell(5, index + 1)
    cell.value = text
    cell.font = { bold: true }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F4F7' } }
  })
  row(5).height = 30

  let cursor = 6
  const groupRanges: { from: number; to: number }[] = []

  CATEGORY_ORDER.forEach((category, groupIndex) => {
    const groupItems = items.filter((item) => normalizeCategory(item.category) === category)
    const start = cursor
    if (groupItems.length === 0) {
      ws.getCell(cursor, 1).value = groupIndex + 1
      ws.getCell(cursor, 2).value = category
      ws.getCell(cursor, 3).value = ''
      ws.getCell(cursor, 4).value = ''
      cursor += 1
    } else {
      groupItems.forEach((item, index) => {
        const at = cursor + index
        if (index === 0) {
          ws.getCell(at, 1).value = groupIndex + 1
          ws.getCell(at, 2).value = category
        }
        ws.getCell(at, 3).value = item.spec || item.name
        ws.getCell(at, 4).value = item.qty
        ws.getCell(at, 7).value = item.conflict ? `与历史不一致：${item.conflict}` : item.note ?? ''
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
  ws.mergeCells(cursor, 3, cursor, 7)
  ws.getCell(cursor, 3).value = order.note ?? ''
  ws.getRow(cursor).height = 26
  cursor += 1

  ws.mergeCells(cursor, 1, cursor, 2)
  ws.getCell(cursor, 1).value = '合计'
  ws.getCell(cursor, 3).value = `${CATEGORY_ORDER.length} 组 · ${items.length} 行`
  cursor += 1

  ws.getCell(cursor, 1).value = '下单日期：'
  ws.getCell(cursor, 2).value = order.orderDate ?? ''

  // 统一边框与对齐
  for (let r = 5; r <= cursor; r += 1) {
    for (let c = 1; c <= 7; c += 1) {
      const cell = ws.getCell(r, c)
      cell.border = BORDER
      if (c === 1 || c === 4) cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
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
  await wb.xlsx.writeFile(targetPath)
  return targetPath
}
