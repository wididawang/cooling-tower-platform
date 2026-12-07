import path from 'path'
import { rename, rm } from 'fs/promises'
import type ExcelJSType from 'exceljs'
import { AppError } from '@main/utils/result'
import { qtyProblem, sanitizeUnit, unitOfCategory } from '@features/purchase/main/categories'
import { EXCEL_BORDER, loadExcelJs } from '@features/purchase/main/excelBase'

/** 表头固定五列：顺序和界面一致（分类 / 规格 / 单台数量 / 单位 / 备注） */
const SHEET_HEADERS = ['分类', '规格', '单台数量', '单位', '备注']

const TITLE_SUFFIX = '单台用料'

/** 工作簿 subject 里记的导出时间前缀 */
const EXPORTED_AT_PREFIX = '导出于 '

/** 一行单台用料；导入导出都用这个结构 */
export interface MaterialSheetRow {
  category: string
  spec: string
  qtyPerTower: number | null
  unit: string
  note: string | null
}

/**
 * 塔型归一：忽略大小写、空格、横线、全角、括号、井号。
 * 文件名 KBL-500T.xlsx 和卡片 kbl 500t 也要能对上。
 */
export function normalizeModelKey(model: string): string {
  // 只留中文/字母/数字：大小写、空格、横线、全角括号、井号都不参与比对
  return model.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').toUpperCase()
}

const WINDOWS_RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i

/**
 * Windows 文件名不能带 \ / : * ? " < > |，塔型里有就换下划线。
 * 另外按 Windows 的几条规定收尾：结尾的点和空格会被系统吃掉、CON 这类设备名不能当文件名、过长会报路径错误。
 */
export function safeFileName(model: string): string {
  let cleaned = model
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
  if (cleaned.length > 80) cleaned = cleaned.slice(0, 80).trim()
  if (!cleaned) return '未命名塔型'
  if (WINDOWS_RESERVED.test(cleaned)) return `_${cleaned}`
  return cleaned
}

/** 从文件名反推塔型：KBL-500T单台用料.xlsx / KBL-500T(单台用料).xlsx 都还原成 KBL-500T */
export function modelFromFileName(file: string): string {
  let name = path.basename(file, path.extname(file)).trim()
  for (const suffix of ['(单台用料)', '（单台用料）', '-单台用料', '_单台用料', ` ${TITLE_SUFFIX}`, TITLE_SUFFIX]) {
    if (name.endsWith(suffix)) {
      name = name.slice(0, name.length - suffix.length).trim()
      break
    }
  }
  return name
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'object') {
    const extra = value as { richText?: { text?: string }[]; result?: unknown; text?: string }
    if (Array.isArray(extra.richText)) {
      return extra.richText.map((item) => item.text ?? '').join('')
    }
    if (extra.result !== undefined) return cellText(extra.result)
    if (typeof extra.text === 'string') return extra.text
  }
  return String(value)
}

/** 先把全角数字、千分位、单位后缀清掉，再当数字读 */
function parseQty(raw: string): { value: number | null; invalid: boolean } {
  const text = raw
    .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\uFF0C,，\s]/g, '')
    .replace(/[。．]/g, '.')
    .trim()
  if (!text) return { value: null, invalid: false }
  const stripped = text.replace(/(台|件|张|套|个|根|米|块|组|只|支|桶|千克|公斤|kg)$/i, '')
  // 格子里只写了「件」「台」这种单位、没有数字：当空数量，不要当成 0 导进去
  if (!stripped) return { value: null, invalid: false }
  const value = Number(stripped)
  if (Number.isFinite(value) && value >= 0) return { value, invalid: false }
  return { value: null, invalid: true }
}

/** 写一张卡的 Excel：标题行 + 表头 + 明细 + 单台合计 */
export async function writeCardWorkbook(
  targetPath: string,
  towerModel: string,
  rows: MaterialSheetRow[]
): Promise<void> {
  const ExcelJS = loadExcelJs()
  const wb = new ExcelJS.Workbook()
  // 塔型同时写进工作簿属性：文件名被改乱时还能靠它找回同名卡
  wb.title = towerModel
  wb.creator = '科尔德冷却设备技术平台'
  // 导出时间也存一份，导入时能和卡片的最后修改时间比新旧
  wb.subject = `${EXPORTED_AT_PREFIX}${new Date().toISOString()}`
  const ws = wb.addWorksheet(TITLE_SUFFIX, {
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true }
  })
  ws.columns = [{ width: 16 }, { width: 30 }, { width: 11 }, { width: 8 }, { width: 36 }]

  ws.mergeCells('A1:E1')
  const title = ws.getCell('A1')
  title.value = `${towerModel} ${TITLE_SUFFIX}`
  title.font = { size: 14, bold: true }
  title.alignment = { horizontal: 'center', vertical: 'middle' }
  ws.getRow(1).height = 26

  const head = ws.getRow(2)
  SHEET_HEADERS.forEach((text, index) => {
    const cell = head.getCell(index + 1)
    cell.value = text
    cell.font = { bold: true }
    cell.alignment = { horizontal: 'center', vertical: 'middle' }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F4F7' } }
    cell.border = EXCEL_BORDER
  })
  head.height = 22

  rows.forEach((row, index) => {
    const line = ws.getRow(index + 3)
    line.getCell(1).value = row.category
    line.getCell(2).value = row.spec
    line.getCell(3).value = row.qtyPerTower ?? ''
    line.getCell(4).value = row.unit
    line.getCell(5).value = row.note ?? ''
    for (let col = 1; col <= 5; col += 1) {
      const cell = line.getCell(col)
      cell.border = EXCEL_BORDER
      cell.alignment =
        col === 3
          ? { horizontal: 'right', vertical: 'middle' }
          : { vertical: 'middle', wrapText: true }
    }
  })

  // 合计按单位分开写：件、张、台混着加出来的数字没有意义
  const byUnit = new Map<string, number>()
  for (const row of rows) {
    const unit = row.unit || '件'
    byUnit.set(unit, (byUnit.get(unit) ?? 0) + (row.qtyPerTower ?? 0))
  }
  let sumIndex = rows.length + 3
  for (const [unit, total] of byUnit) {
    // 合计行只写在 A/C 两列：不合并，免得读回时把「单台合计」当成规格
    const sumLabel = ws.getCell(sumIndex, 1)
    sumLabel.value = `单台合计（${unit}）`
    sumLabel.font = { bold: true }
    sumLabel.alignment = { horizontal: 'center', vertical: 'middle' }
    const sumValue = ws.getCell(sumIndex, 3)
    sumValue.value = total
    sumValue.font = { bold: true }
    sumValue.alignment = { horizontal: 'right', vertical: 'middle' }
    for (let col = 1; col <= 5; col += 1) ws.getCell(sumIndex, col).border = EXCEL_BORDER
    sumIndex += 1
  }

  await writeAtomic(wb, targetPath)
}

/**
 * 先写临时文件再改名：写到一半断电/被杀，旧文件仍然完整。
 * 直接覆盖原文件的话，一次失败就把上一版 Excel 变成半截。
 */
async function writeAtomic(wb: ExcelJSType.Workbook, targetPath: string): Promise<void> {
  const tmp = `${targetPath}.${process.pid.toString(36)}${Date.now().toString(36)}.tmp.xlsx`
  try {
    await wb.xlsx.writeFile(tmp)
    await rename(tmp, targetPath)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw error
  }
}

interface HeaderPosition {
  row: number
  category: number
  spec: number
  qty: number
  unit: number
  note: number
}

/** 在前 8 行里找表头；只认「规格 + 数量」这两列，缺一列就当不是单台用料表 */
function findHeader(ws: ExcelJSType.Worksheet): HeaderPosition | null {
  const limit = Math.min(ws.rowCount, 8)
  for (let index = 1; index <= limit; index += 1) {
    const values = ws.getRow(index).values as unknown[]
    const found: HeaderPosition = { row: index, category: 0, spec: 0, qty: 0, unit: 0, note: 0 }
    for (let col = 1; col < values.length; col += 1) {
      const text = cellText(values[col]).replace(/\s/g, '')
      if (!text) continue
      if (!found.category && (text.includes('分类') || text.includes('组件'))) found.category = col
      if (!found.spec && text.includes('规格')) found.spec = col
      if (!found.qty && (text.includes('单台数量') || text.includes('单台用量') || text.includes('数量')))
        found.qty = col
      if (!found.unit && text.includes('单位')) found.unit = col
      if (!found.note && text.includes('备注')) found.note = col
    }
    if (found.spec > 0 && found.qty > 0) return found
  }
  return null
}

function parseSheet(ws: ExcelJSType.Worksheet): { rows: MaterialSheetRow[]; warnings: string[] } | null {
  const header = findHeader(ws)
  if (!header) return null
  const rows: MaterialSheetRow[] = []
  const warnings: string[] = []
  for (let index = header.row + 1; index <= ws.rowCount; index += 1) {
    const line = ws.getRow(index)
    const first = cellText(line.getCell(1).value).trim()
    const categoryText = header.category > 0 ? cellText(line.getCell(header.category).value).trim() : ''
    // 合计/总计行不是物料，跳过（用户自己加的这种行也要认出来）
    if (first.includes('合计') || first.includes('总计') || categoryText.includes('合计')) continue
    const spec = cellText(line.getCell(header.spec).value).trim()
    if (!spec || spec.includes('合计') || spec.includes('总计')) continue
    const unit = sanitizeUnit(
      header.unit > 0 ? cellText(line.getCell(header.unit).value) : '',
      unitOfCategory(categoryText) || '件'
    )
    const note = header.note > 0 ? cellText(line.getCell(header.note).value).trim() : ''
    const name = categoryText || '未分类'
    const rawQty = cellText(line.getCell(header.qty).value)
    const qty = parseQty(rawQty)
    if (qty.invalid) {
      warnings.push(`第 ${index} 行「${name} ${spec}」的数量「${rawQty.trim()}」读不出来，会按空数量导入`)
    }
    // 1.5 件这类「数和单位对不上」的照样先抱出来，宁可空着让人补，也不把不合规的数写进卡里
    const unitIssue = qty.value === null ? null : qtyProblem(unit, qty.value)
    if (unitIssue) {
      warnings.push(`第 ${index} 行「${name} ${spec}」${unitIssue}，会按空数量导入`)
    }
    rows.push({
      category: name,
      spec,
      qtyPerTower: unitIssue ? null : qty.value,
      unit,
      note: note || null
    })
  }
  return rows.length > 0 ? { rows, warnings } : null
}

/** 读一个 Excel：返回工作簿里记的塔型 + 明细行 + 需要人看一眼的地方 */
export async function readCardWorkbook(
  file: string
): Promise<{ title: string; rows: MaterialSheetRow[]; warnings: string[]; exportedAt: string | null }> {
  const ExcelJS = loadExcelJs()
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.readFile(file)
  } catch {
    throw new AppError(`打不开「${path.basename(file)}」，可能不是 Excel 文件或正被占用`)
  }
  const title = (wb.title ?? '').trim()
  const subject = (wb.subject ?? '').trim()
  const exportedAt = subject.startsWith(EXPORTED_AT_PREFIX)
    ? subject.slice(EXPORTED_AT_PREFIX.length).trim() || null
    : null
  for (const ws of wb.worksheets) {
    const parsed = parseSheet(ws)
    if (parsed) return { title, rows: parsed.rows, warnings: parsed.warnings, exportedAt }
  }
  throw new AppError(`「${path.basename(file)}」里没找到「规格 / 单台数量」表头，不像是单台用料表`)
}

