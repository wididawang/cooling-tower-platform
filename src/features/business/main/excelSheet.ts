import type ExcelJS from 'exceljs'
import { loadExcelJs } from '@main/utils/excelRuntime'

/** 全项目统一的 ExcelJS 运行时加载入口：公共层 out/vendor/exceljs.cjs 优先 + node_modules 兜底 */
export function loadExcelJS(): typeof import('exceljs') {
  return loadExcelJs()
}

/** 报表与台账共用的 Excel 工作表样式：深蓝表头、冻结首行、全表居中换行 */
export function styleHeader(sheet: ExcelJS.Worksheet): void {
  const header = sheet.getRow(1)
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4E89' } }
  header.alignment = { vertical: 'middle', horizontal: 'center' }
  sheet.views = [{ state: 'frozen', ySplit: 1 }]
}

export function addSheet(
  workbook: ExcelJS.Workbook,
  name: string,
  columns: { header: string; key: string; width: number }[],
  rows: Record<string, unknown>[]
): void {
  const sheet = workbook.addWorksheet(name)
  sheet.columns = columns
  for (const row of rows) sheet.addRow(row)
  styleHeader(sheet)
  sheet.columns.forEach((column) => {
    column.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
  })
}