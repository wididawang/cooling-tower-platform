import { copyFile, mkdir, rename, rm, stat } from 'fs/promises'
import path from 'path'
import type ExcelJSType from 'exceljs'
import { pinyin } from 'pinyin-pro'
import type { PurchaseExportResult, PurchaseGroup, PurchaseOrderDetail } from '@shared/types'
import { purchasePackageFolderName } from '@features/purchase/main/purchasePackageName'
import { getOrderDetail } from '@features/purchase/main/purchaseRepo'
import { normalizeCategory, sanitizeUnit } from '@features/purchase/main/categories'
import { loadExcelJs } from '@features/purchase/main/excelBase'
import { getSettings } from '@features/settings/main/settingsService'
import { AppError } from '@main/utils/result'
import { logger } from '@main/utils/logger'

/** 导出列数：序号 / 组件名称 / 型号规格 / 数量 / 单位 / 备注 */
const COLS = 6

/** 按参考表和用户手工双击列宽后的结果起步，之后按内容自动微调 */
const BASE_WIDTHS = [10, 26.875, 14.25, 10, 4.625, 13.75]
/** 各列文字两侧和字间留白；按 11pt 宋体的实际列宽估算 */
const COLUMN_PADDING = [1.25, 0.625, 1.25, 1.25, 1.125, 1.5]
const FONT_NAME = '宋体'
const FONT_SIZE = 11

/** 采购清单用黑细线；库存/材料表仍用公共灰色边框 */
const BLACK_THIN = { style: 'thin' as const, color: { argb: 'FF000000' } }
const PURCHASE_BORDER = { top: BLACK_THIN, left: BLACK_THIN, bottom: BLACK_THIN, right: BLACK_THIN }

/** 中文字符按 1.75 个列宽单位估算，接近 Excel 双击列宽交界处的自动结果 */
function visualWidth(value: unknown): number {
  return Array.from(String(value ?? '')).reduce((width, char) => {
    return width + (/[\u2E80-\u9FFF\uF900-\uFAFF\uFF01-\uFF60]/u.test(char) ? 1.75 : 1)
  }, 0)
}

/** 按列别留白算列宽；只增不减，避免短内容把表压得过窄 */
function autoColumnWidth(value: unknown, columnIndex: number): number {
  return Math.min(
    60,
    Math.max(
      BASE_WIDTHS[columnIndex - 1],
      visualWidth(value) + COLUMN_PADDING[columnIndex - 1]
    )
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

/** 本机日期 YYYY-MM-DD，不用 UTC 的 toISOString().slice(0, 10) */
function localDate(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

/** 下单日期优先用订单里保存的；老单没填就用创建时间，按本机日期写 */
export function orderDateText(order: Pick<PurchaseOrderDetail['order'], 'orderDate' | 'createdAt'>): string {
  const saved = order.orderDate?.trim()
  if (saved) return saved.slice(0, 10)
  const created = new Date(order.createdAt)
  return Number.isNaN(created.getTime()) ? '' : localDate(created)
}

/** 自动按内容算列宽；C/F 的基线按用户双击自动调整后的结果收窄，长内容仍会继续加宽 */
function fitColumnWidths(ws: ExcelJSType.Worksheet, lastRow: number): void {
  const widths = [...BASE_WIDTHS]
  for (let rowIndex = 5; rowIndex <= lastRow; rowIndex += 1) {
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

/**
 * 按用户给的「冷却塔订单配置表」模板结构导出 xlsx（不含价格、产地）：
 * 标题、抬头三行、表头、13 个组件分组（序号/组件名纵向合并）、备注、合计、下单日期。
 */
export async function buildOrderWorkbook(
  detail: PurchaseOrderDetail,
  tower?: { model: string; qty: number }
): Promise<import('exceljs').Workbook> {
  const ExcelJS = loadExcelJs()
  const { order, groups } = detail
  const items = tower ? detail.items.filter((item) => item.towerModel === tower.model) : detail.items
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Sheet1', {
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true }
  })

  ws.columns = BASE_WIDTHS.map((width) => ({ width }))

  const row = (index: number): ExcelJSType.Row => ws.getRow(index)

  // 标题
  ws.mergeCells('A1:F1')
  const title = ws.getCell('A1')
  title.value = '冷却塔订单配置表'
  title.font = { name: FONT_NAME, size: 16, bold: true }
  title.alignment = { horizontal: 'center', vertical: 'middle' }
  row(1).height = 30

  // 抬头第一行：型号 / 数量
  ws.getCell('A2').value = '型号：'
  ws.getCell('B2').value = tower?.model ?? order.model
  ws.getCell('D2').value = '数量:'
  ws.getCell('E2').value = `${tower?.qty ?? order.towerQty}台`
  // 抬头第二行：单位名称（中文转大写拼音） / 发货日期
  ws.getCell('A3').value = '单位名称：'
  const customerPinyin = customerNamePinyin(order.customer)
  ws.getCell('B3').value = customerPinyin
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
    cell.font = { name: FONT_NAME, size: FONT_SIZE, bold: true }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F4F7' } }
  })
  row(5).height = 30

  // 分组按订单里保存的顺序；数据里出现但没登记的组补在后面，避免漏行
  const known = new Set(groups.map((group) => group.key))
  const orphanKeys = [...new Set(items.map((item) => normalizeCategory(item.category)))].filter(
    (key) => !known.has(key)
  )
  const present = new Set(items.map((item) => normalizeCategory(item.category)))
  const baseGroups = tower ? groups.filter((group) => present.has(group.key)) : groups
  const renderGroups: PurchaseGroup[] = [...baseGroups, ...orphanKeys.map((key) => ({ key, name: key }))]

  let cursor = 6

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
        ws.getCell(at, 4).value = item.qty
        // 历史行单位可能是空串，界面按「件」显示，导出也跟界面统一，别出现有数没单位
        ws.getCell(at, 5).value = sanitizeUnit(item.unit, '件')
      })
      if (groupItems.length > 1) {
        ws.mergeCells(start, 1, end, 1)
        ws.mergeCells(start, 2, end, 2)
      }
      // 组件备注写在 F 列，和组件名称同一组纵向合并；没有组件备注才保留每行自己的备注
      const groupNote = group.note?.trim()
      if (groupNote) {
        if (groupItems.length > 1) ws.mergeCells(start, 6, end, 6)
        ws.getCell(start, 6).value = groupNote
      } else {
        groupItems.forEach((item, index) => {
          ws.getCell(start + index, 6).value = item.conflict
            ? `与历史不一致：${item.conflict}`
            : (item.note ?? '')
        })
      }
      cursor = end + 1
    }
  })

  const tableEnd = cursor - 1
  // 备注 / 合计 / 下单日期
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
  ws.getCell(dateRow, 2).value = orderDateText(order)

  // 统一字体、黑边框和对齐：组件名称/数量/单位/备注居中，规格保持左对齐
  for (let r = 1; r <= dateRow; r += 1) {
    for (let c = 1; c <= COLS; c += 1) {
      const cell = ws.getCell(r, c)
      cell.font = { name: FONT_NAME, size: r === 1 ? 16 : FONT_SIZE, bold: r === 1 || r === 5 }
      cell.border = PURCHASE_BORDER
      if (r === 1 || r === 5) {
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
      } else if (r >= 6 && r <= tableEnd) {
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

  fitColumnWidths(ws, tableEnd)
  // 客户单位名转拼音后通常比组件名长，单独按拼音长度定 B 列和第三行高度，避免拼音被列宽裁掉
  const customerWidth = autoColumnWidth(customerPinyin, 2)
  const col2 = ws.getColumn(2)
  col2.width = Math.max(col2.width ?? BASE_WIDTHS[1], customerWidth)
  const customerLines = Math.max(
    1,
    Math.ceil(visualWidth(customerPinyin) / Math.max(1, customerWidth - COLUMN_PADDING[1]))
  )
  ws.getRow(3).height = customerLines === 1 ? 22 : 22 + (customerLines - 1) * 16

  return wb
}

export async function exportOrderFile(
  orderId: string,
  targetPath: string,
  tower?: { model: string; qty: number }
): Promise<string> {
  const detail = getOrderDetail(orderId)
  const wb = await buildOrderWorkbook(detail, tower)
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
  logger.info(
    `已导出采购清单：${detail.order.code}${tower ? ` / ${tower.model}` : ''} → ${targetPath}（${
      tower ? detail.items.filter((item) => item.towerModel === tower.model).length : detail.items.length
    } 行）`
  )
  return targetPath
}

/** 文件名里不能出现 Windows 的保留字符，型号里偶尔带 * 或 /（如 3000*1250） */
function safeFileName(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, '_').trim() || '采购清单'
}

/** 新建一个不重名的子文件夹；已经存在就依次加 -2、-3，不覆盖别人已有的目录 */
async function createPackageDir(root: string, baseName: string): Promise<string> {
  for (let index = 1; index <= 99; index += 1) {
    const name = index === 1 ? baseName : `${baseName}-${index}`
    const dir = path.join(root, name)
    try {
      await mkdir(dir)
      return dir
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw new AppError(`创建采购导出文件夹失败：${dir}`)
    }
  }
  throw new AppError('同名采购导出文件夹太多，请先整理采购清单库')
}

/** Windows 文件名不区分大小写，用 Set 去重时统一转小写 */
function usedKey(name: string): string {
  return name.toLowerCase()
}

function uniqueFileName(dir: string, name: string, used: Set<string>): string {
  const ext = path.extname(name)
  const base = path.basename(name, ext)
  let candidate = name
  let index = 2
  while (used.has(usedKey(candidate))) {
    candidate = `${base} (${index})${ext}`
    index += 1
  }
  used.add(usedKey(candidate))
  return path.join(dir, candidate)
}

/** 复制一份原文件到导出文件夹；源文件不存在只记警告，不让整张单导出失败 */
async function copyIntoPackage(
  dir: string,
  source: string,
  used: Set<string>,
  warnings: string[],
  label: string
): Promise<boolean> {
  try {
    const info = await stat(source)
    if (!info.isFile()) {
      warnings.push(`${label}不是文件：${path.basename(source)}`)
      return false
    }
    await copyFile(source, uniqueFileName(dir, path.basename(source), used))
    return true
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    warnings.push(
      code === 'ENOENT' ? `${label}已不存在：${path.basename(source)}` : `${label}复制失败：${path.basename(source)}`
    )
    return false
  }
}

/**
 * 存到设置里的「采购清单库」：每次新建「塔型-单位-台数-日期」子文件夹，
 * 里面放 Excel 清单、识别时用的合同/技术方案原件、以及用户选中的 CAD 图纸。
 * 原文件都是复制，绝不移动或改动。
 */
export async function exportOrderToDir(orderId: string, cadFiles: string[] = []): Promise<PurchaseExportResult> {
  const detail = getOrderDetail(orderId)
  const root = getSettings().purchaseExportDir
  try {
    await mkdir(root, { recursive: true })
  } catch {
    throw new AppError(`采购清单目录不可用：${root}，请到设置或确认窗前改一个目录`)
  }
  const dir = await createPackageDir(root, purchasePackageFolderName(detail.order))
  const towers = detail.order.towers.length > 1 ? detail.order.towers : null
  const files: string[] = []
  try {
    if (towers) {
      // 合并订单：每台塔型各生成一份独立 Excel，同目录保存合同/方案/CAD
      for (const tower of towers) {
        const name = `${safeFileName(tower.model)}-采购清单-${safeFileName(detail.order.code)}.xlsx`
        files.push(await exportOrderFile(orderId, path.join(dir, name), tower))
      }
    } else {
      const name = `${safeFileName(detail.order.model)}-采购清单-${safeFileName(detail.order.code)}.xlsx`
      files.push(await exportOrderFile(orderId, path.join(dir, name)))
    }
  } catch (error) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }

  const used = new Set<string>(files.map((file) => usedKey(path.basename(file))))
  const warnings: string[] = []
  let copiedSources = 0
  for (const source of detail.order.sourceFiles ?? []) {
    if (await copyIntoPackage(dir, source, used, warnings, '合同/方案')) copiedSources += 1
  }
  const seenCad = new Set<string>()
  let copiedCad = 0
  for (const cad of cadFiles) {
    if (seenCad.has(cad)) continue
    seenCad.add(cad)
    if (await copyIntoPackage(dir, cad, used, warnings, 'CAD')) copiedCad += 1
  }
  logger.info(
    `已打包采购单：${detail.order.code} → ${dir}（Excel ${files.length}，合同/方案 ${copiedSources}，CAD ${copiedCad}）`
  )
  return {
    file: files[0] ?? '',
    dir,
    copiedSources,
    copiedCad,
    warnings,
    files,
    excelCount: files.length
  }
}
