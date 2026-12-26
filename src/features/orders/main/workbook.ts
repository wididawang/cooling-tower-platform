import type ExcelJSType from 'exceljs'
import { pinyin } from 'pinyin-pro'
import { normalizeCategory, sanitizeUnit } from '@shared/categories'
import { loadExcelJs } from '@main/utils/excelRuntime'
import type { OrderDetail } from '@features/orders/types'

/** 客户订单 Excel 工作簿：沿用「冷却塔订单配置表」模板样式（抬头、组件分组、合计、下单日期） */

const COLS = 8
const BASE_WIDTHS = [10, 26.875, 14.25, 10, 10, 4.625, 13.75, 22]
const COLUMN_PADDING = [1.25, 0.625, 1.25, 1.25, 1.25, 1.125, 1.5, 1.5]
const FONT_NAME = '宋体'
const FONT_SIZE = 11
const BLACK_THIN = { style: 'thin' as const, color: { argb: 'FF000000' } }
const WORKBOOK_BORDER = { top: BLACK_THIN, left: BLACK_THIN, bottom: BLACK_THIN, right: BLACK_THIN }

interface WorkbookGroup {
  key: string
  name: string
  note?: string | null
}

interface WorkbookItem {
  category: string
  name: string
  spec: string
  unit: string
  /** 单台用量，留空为 ''（不写 0） */
  perTowerQty: number | ''
  qty: number | ''
  note: string | null
  /** 异常标注（留空/计算异常），无异常为空 */
  anomaly: string
  conflict?: string | null
}

/** 中文字符按 1.75 个列宽单位估算，接近 Excel 双击列宽交界处的自动结果 */
function visualWidth(value: unknown): number {
  return Array.from(String(value ?? '')).reduce((width, char) => {
    return width + (/[\u2E80-\u9FFF\uF900-\uFAFF\uFF01-\uFF60]/u.test(char) ? 1.75 : 1)
  }, 0)
}

function autoColumnWidth(value: unknown, columnIndex: number): number {
  return Math.min(
    60,
    Math.max(BASE_WIDTHS[columnIndex - 1], visualWidth(value) + COLUMN_PADDING[columnIndex - 1])
  )
}

/** 单位名称自动转拼音大写；英文/数字原样保留 */
export function customerNamePinyin(value: string | null | undefined): string {
  const text = (value ?? '').trim()
  if (!text) return ''
  const result = pinyin(text, { toneType: 'none', type: 'array', nonZh: 'consecutive' })
    .join('')
    .replace(/\s+/g, '')
    .toUpperCase()
  return result || text.toUpperCase()
}

function localDate(iso: string): string {
  const created = new Date(iso)
  if (Number.isNaN(created.getTime())) return iso.slice(0, 10)
  return `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, '0')}-${String(created.getDate()).padStart(2, '0')}`
}

function fitColumnWidths(ws: ExcelJSType.Worksheet, lastRow: number, firstRow = 5): void {
  const widths = [...BASE_WIDTHS]
  for (let rowIndex = firstRow; rowIndex <= lastRow; rowIndex += 1) {
    for (let colIndex = 1; colIndex <= COLS; colIndex += 1) {
      const text = ws.getCell(rowIndex, colIndex).value
      if (text === null || text === undefined || text === '') continue
      widths[colIndex - 1] = Math.max(widths[colIndex - 1], autoColumnWidth(text, colIndex))
    }
  }
  widths.forEach((width, index) => {
    ws.getColumn(index + 1).width = width
  })
}

/** 草稿/已取消订单 Excel 标注：随文件走，不能只靠界面提示；已确认订单不加 */
export const ORDER_DRAFT_BANNER = '草稿未确认，仅供核对，不可作采购/对外交付依据'

/** 把客户订单快照里的最终采购清单写成 xlsx 工作簿 */
export async function buildCustomerOrderWorkbook(detail: OrderDetail): Promise<import('exceljs').Workbook> {
  const ExcelJS = loadExcelJs()
  const rows = detail.calculation.final.rows

  const groups: WorkbookGroup[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const key = normalizeCategory(row.category)
    if (seen.has(key)) continue
    seen.add(key)
    groups.push({ key, name: row.category || key })
  }
  const items: WorkbookItem[] = rows.map((row) => {
    const rowIssues = detail.issues.filter((issue) => issue.rowId === row.rowId)
    const anomalyParts = rowIssues.map((issue) => issue.message)
    if (row.qty === null && anomalyParts.length === 0) anomalyParts.push('单台用量留空，未计入总量，待确认')
    return {
      category: row.category,
      name: row.name,
      spec: row.spec,
      unit: row.unit,
      perTowerQty: row.perTowerQty === null ? '' : row.perTowerQty,
      qty: row.qty === null ? '' : row.qty,
      note: row.edited ? `人工调整${row.note ? ` · ${row.note}` : ''}` : row.note,
      anomaly: anomalyParts.join('；'),
      conflict: null
    }
  })

  const order = detail.order
  const model = detail.model.modelCode
  const customerPinyin = customerNamePinyin(order.customerName)

  const wb = new ExcelJS.Workbook()
  wb.creator = 'LCTERA'
  const ws = wb.addWorksheet('Sheet1', {
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true }
  })
  ws.columns = BASE_WIDTHS.map((width) => ({ width }))
  const row = (index: number): ExcelJSType.Row => ws.getRow(index)

  // 草稿/已取消：顶部加标注行（整表下移一行）+ 打印页眉；已确认不加、版式不变
  const banner =
    order.status === 'confirmed'
      ? null
      : order.status === 'cancelled'
        ? `已取消订单：${ORDER_DRAFT_BANNER}`
        : ORDER_DRAFT_BANNER
  const s = banner ? 1 : 0
  if (banner) {
    ws.mergeCells(1, 1, 1, COLS)
    const bannerCell = ws.getCell(1, 1)
    bannerCell.value = banner
    bannerCell.font = { name: FONT_NAME, size: 12, bold: true, color: { argb: 'FFB42318' } }
    bannerCell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    bannerCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3F2' } }
    row(1).height = 26
    ws.headerFooter.oddHeader = `&C&"${FONT_NAME},Bold"&12&KFFB42318 ${banner}`
  }

  // 标题
  ws.mergeCells(1 + s, 1, 1 + s, COLS)
  const title = ws.getCell(1 + s, 1)
  title.value = '冷却塔订单配置表'
  title.font = { name: FONT_NAME, size: 16, bold: true }
  title.alignment = { horizontal: 'center', vertical: 'middle' }
  row(1 + s).height = 30

  // 抬头三行
  ws.getCell(2 + s, 1).value = '型号：'
  ws.getCell(2 + s, 2).value = model
  ws.getCell(2 + s, 4).value = '数量:'
  ws.getCell(2 + s, 5).value = `${order.towerQty}台`
  ws.getCell(3 + s, 1).value = '单位名称：'
  ws.getCell(3 + s, 2).value = customerPinyin
  ws.getCell(3 + s, 4).value = '发货日期：'
  ws.getCell(3 + s, 5).value = ''
  ws.getCell(4 + s, 1).value = '发货地址：'
  ws.mergeCells(4 + s, 2, 4 + s, 3)
  ws.getCell(4 + s, 2).value = ''
  ws.getCell(4 + s, 4).value = '联系电话：'
  ws.getCell(4 + s, 5).value = ''
  for (const index of [2 + s, 3 + s, 4 + s]) {
    row(index).height = 22
    for (let col = 1; col <= COLS; col += 1) {
      ws.getCell(index, col).alignment = { vertical: 'middle', wrapText: true }
    }
  }

  // 表头
  const headers = ['序号', '组件\n名称', '型号规格', '单台用量', '数量', '单位', '备注', '异常标注']
  headers.forEach((text, index) => {
    const cell = ws.getCell(5 + s, index + 1)
    cell.value = text
    cell.font = { name: FONT_NAME, size: FONT_SIZE, bold: true }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F4F7' } }
  })
  row(5 + s).height = 30

  const known = new Set(groups.map((group) => group.key))
  const orphanKeys = [...new Set(items.map((item) => normalizeCategory(item.category)))].filter(
    (key) => !known.has(key)
  )
  const renderGroups: WorkbookGroup[] = [...groups, ...orphanKeys.map((key) => ({ key, name: key }))]

  let cursor = 6 + s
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
      const end = cursor + groupItems.length - 1
      groupItems.forEach((item, index) => {
        const at = cursor + index
        if (index === 0) {
          ws.getCell(at, 1).value = groupIndex + 1
          ws.getCell(at, 2).value = group.name
        }
        ws.getCell(at, 3).value = item.spec || item.name
        ws.getCell(at, 4).value = item.perTowerQty
        ws.getCell(at, 5).value = item.qty
        ws.getCell(at, 6).value = sanitizeUnit(item.unit, '件')
        ws.getCell(at, 8).value = item.anomaly
      })
      if (groupItems.length > 1) {
        ws.mergeCells(start, 1, end, 1)
        ws.mergeCells(start, 2, end, 2)
      }
      const groupNote = group.note?.trim()
      if (groupNote) {
        if (groupItems.length > 1) ws.mergeCells(start, 7, end, 7)
        ws.getCell(start, 7).value = groupNote
      } else {
        groupItems.forEach((item, index) => {
          ws.getCell(start + index, 7).value = item.conflict ? `与历史不一致：${item.conflict}` : (item.note ?? '')
        })
      }
      cursor = end + 1
    }
  })

  const tableEnd = cursor - 1
  const noteRow = cursor
  ws.getCell(noteRow, 1).value = '备注'
  ws.mergeCells(noteRow, 2, noteRow, COLS)
  ws.getCell(noteRow, 2).value = order.note ?? ''
  ws.getRow(noteRow).height = 26
  cursor += 1

  const totalRow = cursor
  ws.mergeCells(totalRow, 1, totalRow, 2)
  ws.getCell(totalRow, 1).value = '合计'
  ws.getCell(totalRow, 3).value = `${renderGroups.length} 组 · ${items.length} 行`
  cursor += 1

  const dateRow = cursor
  ws.getCell(dateRow, 1).value = '下单日期：'
  ws.getCell(dateRow, 2).value = localDate(order.createdAt)

  for (let r = 1; r <= dateRow; r += 1) {
    for (let c = 1; c <= COLS; c += 1) {
      const cell = ws.getCell(r, c)
      if (banner && r === 1) continue // 标注行保留红字/底色，不被通用样式覆盖
      cell.font = { name: FONT_NAME, size: r === 1 + s ? 16 : FONT_SIZE, bold: r === 1 + s || r === 5 + s }
      cell.border = WORKBOOK_BORDER
      if (r === 1 + s || r === 5 + s) {
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
      } else if (r >= 6 + s && r <= tableEnd) {
        cell.alignment =
          c === 3
            ? { horizontal: 'left', vertical: 'middle', wrapText: true }
            : { horizontal: 'center', vertical: 'middle', wrapText: true }
      } else if (r === noteRow || r === totalRow) {
        cell.alignment = {
          horizontal: r === totalRow && c === 3 ? 'left' : 'center',
          vertical: 'middle',
          wrapText: true
        }
      } else if (r === dateRow) {
        cell.alignment = {
          horizontal: c === 1 ? 'center' : 'left',
          vertical: 'middle',
          wrapText: true
        }
      } else {
        cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true }
      }
    }
  }
  ws.getRow(dateRow).height = 28

  fitColumnWidths(ws, tableEnd, 5 + s)
  const customerWidth = autoColumnWidth(customerPinyin, 2)
  const col2 = ws.getColumn(2)
  col2.width = Math.max(col2.width ?? BASE_WIDTHS[1], customerWidth)
  const customerLines = Math.max(
    1,
    Math.ceil(visualWidth(customerPinyin) / Math.max(1, customerWidth - COLUMN_PADDING[1]))
  )
  ws.getRow(3 + s).height = customerLines === 1 ? 22 : 22 + (customerLines - 1) * 16

  return wb
}