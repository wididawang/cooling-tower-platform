import { mkdir, readdir, rename, rm, stat } from 'fs/promises'
import path from 'path'
import { shell } from 'electron'
import type ExcelJSType from 'exceljs'
import { loadExcelJs, EXCEL_BORDER } from '@features/purchase/main/excelBase'
import { listInventory } from '@features/inventory/main/inventoryRepo'
import { normalizeKey } from '@features/inventory/main/inventoryKey'
import { getSettings } from '@features/settings/main/settingsService'
import { AppError } from '@main/utils/result'
import { logger } from '@main/utils/logger'
import type { InventoryImportPreview, InventoryImportRow, InventoryItem } from '@features/inventory/types'

/** 库存材料表的列：顺序固定，导入时按表头文字找列 */
const HEADERS = ['材料名称', '规格', '单位', '库存数量', '备注', '更新时间']

const COLS = HEADERS.length

/** Windows 文件名不能带 \ / : * ? " < > |；库存材料固定文件名，这里只挡时间戳 */
function timestamp(): string {
  const now = new Date()
  const pad = (value: number, size = 2): string => String(value).padStart(size, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'object') {
    const extra = value as { richText?: { text?: string }[]; result?: unknown; text?: string }
    if (Array.isArray(extra.richText)) return extra.richText.map((item) => item.text ?? '').join('')
    if (extra.result !== undefined) return cellText(extra.result)
    if (typeof extra.text === 'string') return extra.text
  }
  return String(value)
}

/** 千分位、全角数字、带单位后缀都能读；读不出来给 null */
export function parseInventoryQty(raw: string): number | null {
  const text = raw
    .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\uFF0C,，\s]/g, '')
    .replace(/[。．]/g, '.')
    .trim()
  if (!text) return null
  const stripped = text.replace(/(件|张|台|套|个|根|米|块|组|只|支|桶|千克|公斤|kg)$/i, '')
  if (!stripped) return null
  const value = Number(stripped)
  if (!Number.isFinite(value) || value < 0) return null
  return value
}

function buildWorkbook(items: InventoryItem[]): import('exceljs').Workbook {
  const ExcelJS = loadExcelJs()
  const wb = new ExcelJS.Workbook()
  wb.creator = '科尔德冷却设备技术平台'
  const ws = wb.addWorksheet('库存材料', {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true }
  })
  ws.columns = [{ width: 24 }, { width: 28 }, { width: 8 }, { width: 12 }, { width: 30 }, { width: 18 }]

  ws.mergeCells('A1:F1')
  const title = ws.getCell('A1')
  title.value = '库存材料'
  title.font = { size: 16, bold: true }
  title.alignment = { horizontal: 'center', vertical: 'middle' }
  ws.getRow(1).height = 28

  const head = ws.getRow(2)
  HEADERS.forEach((text, index) => {
    const cell = head.getCell(index + 1)
    cell.value = text
    cell.font = { bold: true }
    cell.alignment = { horizontal: 'center', vertical: 'middle' }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F4F7' } }
    cell.border = EXCEL_BORDER
  })
  head.height = 22

  items.forEach((item, index) => {
    const line = ws.getRow(index + 3)
    line.getCell(1).value = item.name
    line.getCell(2).value = item.spec
    line.getCell(3).value = item.unit || ''
    line.getCell(4).value = item.qty
    line.getCell(5).value = item.note ?? ''
    line.getCell(6).value = item.updatedAt.replace('T', ' ').slice(0, 16)
    for (let col = 1; col <= COLS; col += 1) {
      const cell = line.getCell(col)
      cell.border = EXCEL_BORDER
      cell.alignment =
        col === 4
          ? { horizontal: 'right', vertical: 'middle' }
          : { vertical: 'middle', wrapText: true }
    }
  })

  return wb
}

async function writeAtomic(wb: ExcelJSType.Workbook, target: string): Promise<void> {
  const tmp = `${target}.tmp-${Date.now()}`
  try {
    await wb.xlsx.writeFile(tmp)
    await rename(tmp, target)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined)
    logger.error(`导出库存材料失败：${target}`, error)
    throw new AppError('导出失败：目标文件可能正被 Excel 打开，或被占用；关掉它再试一次')
  }
}

/** 本软件导出的库存文件名：库存材料-年月日-时分秒.xlsx；只认这种名字，别人的文件不动 */
const EXPORT_FILE_PATTERN = /^库存材料-\d{8}-\d{6}\.xlsx$/

/** 导出全部库存材料到设置里的「库存材料库」，文件名带时间戳，不覆盖上一份 */
export async function exportInventoryToDir(): Promise<{ file: string; dir: string; previousFiles: string[] }> {
  const items = listInventory()
  if (items.length === 0) throw new AppError('仓库里还没有材料，先存一件再导出')
  const dir = getSettings().inventoryExportDir
  try {
    await mkdir(dir, { recursive: true })
  } catch {
    throw new AppError(`库存材料目录不可用：${dir}，请去设置里换一个目录`)
  }
  const file = path.join(dir, `库存材料-${timestamp()}.xlsx`)
  const wb = buildWorkbook([...items].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')))
  await writeAtomic(wb, file)
  logger.info(`已导出库存材料：${file}（${items.length} 种）`)

  // 顺带查一下目录里之前导出的版本，交给界面问用户要不要删，不在这里动文件
  let previousFiles: string[] = []
  try {
    const entries = await readdir(dir)
    previousFiles = entries
      .filter((name) => EXPORT_FILE_PATTERN.test(name) && name !== path.basename(file))
      .sort()
  } catch {
    // 读不了目录不影响导出本身
  }
  return { file, dir, previousFiles }
}

/**
 * 删掉之前导出的库存 Excel，只留最新的一份。
 * 必须先由用户确认（界面弹窗）才会调到这里；只删本软件命名的文件，目录里别的文件不碰。
 */
export async function cleanupInventoryExports(keepFile: string): Promise<{ deleted: number }> {
  const dir = getSettings().inventoryExportDir
  const keep = path.resolve(keepFile)
  const isInside = path.dirname(keep).toLowerCase() === path.resolve(dir).toLowerCase()
  if (!isInside || !EXPORT_FILE_PATTERN.test(path.basename(keep))) {
    throw new AppError('只能清理库存材料库目录里本软件导出的文件')
  }
  let deleted = 0
  try {
    const entries = await readdir(path.resolve(dir))
    for (const name of entries) {
      if (!EXPORT_FILE_PATTERN.test(name)) continue
      if (name === path.basename(keep)) continue
      await rm(path.join(path.resolve(dir), name), { force: true })
      deleted += 1
    }
  } catch (error) {
    logger.error(`清理旧库存材料 Excel 失败：${dir}`, error)
    throw new AppError('清理旧文件失败：文件可能正被 Excel 打开，关掉再试一次')
  }
  logger.info(`已清理旧库存材料 Excel：删除 ${deleted} 个，保留 ${path.basename(keep)}`)
  return { deleted }
}

/** 在资源管理器里打开库存 Excel 保存目录：目录不存在就先建出来 */
export async function openInventoryExportDir(): Promise<void> {
  const dir = getSettings().inventoryExportDir
  try {
    await mkdir(dir, { recursive: true })
    await stat(dir)
  } catch {
    throw new AppError(`目录打不开：${dir}，请去设置里换一个目录`)
  }
  const failure = await shell.openPath(dir)
  if (failure.length > 0) throw new AppError(`打开失败：${failure}`)
}

interface HeaderPosition {
  row: number
  name: number
  spec: number
  unit: number
  qtyCols: number[]
  note: number
  /** 非标准表格里，名称由「填料尺寸」这类表头推出来，塔型等前缀需并进规格 */
  namePrefix: number
  loose: boolean
}

const NAME_WORDS = ['名称', '品名', '物料', '材料', '产品']
const SPEC_WORDS = ['规格', '型号', '尺寸']
const QTY_WORDS = ['数量', '库存量', '库存数', '结存']
const SERIAL_WORDS = ['序号', '编号', 'NO', 'No', 'no']

function isSerialLabel(text: string): boolean {
  return SERIAL_WORDS.some((word) => text === word || text.startsWith(word))
}

function cleanMaterialLabel(label: string): string {
  return label.replace(/^(材料|物料|产品)?/, '').replace(/(尺寸|规格|型号|明细|清单|数量|表)$/g, '').trim()
}

/** 标准库存表：表头明确写了名称、规格、数量；前 20 行找 */
function findHeader(ws: ExcelJSType.Worksheet): HeaderPosition | null {
  const limit = Math.min(ws.rowCount, 20)
  for (let index = 1; index <= limit; index += 1) {
    const values = ws.getRow(index).values as unknown[]
    const found: HeaderPosition = {
      row: index, name: 0, spec: 0, unit: 0, qtyCols: [], note: 0, namePrefix: 0, loose: false
    }
    for (let col = 1; col < values.length; col += 1) {
      const text = cellText(values[col]).replace(/\s/g, '')
      if (!text) continue
      if (!found.name && NAME_WORDS.some((word) => text.includes(word))) found.name = col
      if (!found.spec && SPEC_WORDS.some((word) => text.includes(word))) found.spec = col
      if (!found.unit && text.includes('单位')) found.unit = col
      if (QTY_WORDS.some((word) => text.includes(word))) found.qtyCols.push(col)
      if (!found.note && text.includes('备注')) found.note = col
    }
    if (found.name > 0 && found.spec > 0 && found.qtyCols.length > 0) return found
  }
  return null
}

/**
 * 非标准表头也要能读：例如「塔型 | 填料尺寸 | A面数量 | B面数量」。
 * 规则：第一列文字当名称或前缀，第二列当规格；所有数量列合计。
 * 名称能从「填料尺寸」里推出来时用「填料」，塔型并进规格，例如「KBL-100T 915*1030」。
 */
function findLooseHeader(ws: ExcelJSType.Worksheet): HeaderPosition | null {
  const limit = Math.min(ws.rowCount, 20)
  for (let index = 1; index <= limit; index += 1) {
    const values = ws.getRow(index).values as unknown[]
    const labels: { col: number; text: string }[] = []
    const namedQtyCols: number[] = []
    for (let col = 1; col < values.length && col <= 20; col += 1) {
      const text = cellText(values[col]).replace(/\s/g, '')
      if (!text) continue
      labels.push({ col, text })
      if (QTY_WORDS.some((word) => text.includes(word))) namedQtyCols.push(col)
    }
    const textCols = labels.filter((item) => !namedQtyCols.includes(item.col) && !isSerialLabel(item.text))
    if (textCols.length < 1) continue
    // 表头没写「数量」时，看下面数据哪几列是数字；优先带「面 / 数 / 量 / 库存」的列
    let qtyCols = namedQtyCols
    if (qtyCols.length === 0) {
      const numericCols: number[] = []
      for (const item of labels) {
        if (item.col === textCols[0].col || item.col === textCols[1]?.col) continue
        let numbers = 0
        const end = Math.min(ws.rowCount, index + 10)
        for (let row = index + 1; row <= end; row += 1) {
          if (parseInventoryQty(cellText(ws.getRow(row).getCell(item.col).value)) !== null) numbers += 1
        }
        if (numbers >= 2) numericCols.push(item.col)
      }
      if (numericCols.length > 0) {
        const strong = numericCols.filter((col) => {
          const label = labels.find((item) => item.col === col)?.text ?? ''
          return /面|数|量|库存|结存/.test(label)
        })
        qtyCols = strong.length > 0 ? strong : [numericCols[0]]
      }
    }
    if (qtyCols.length === 0) continue
    const nameLabel = textCols[0]
    const specLabel = textCols[1]
    // 「塔型 / 填料尺寸」：塔型不是材料名，填料才是；塔型放进规格区分型号
    const inferredMaterial =
      specLabel &&
      /(塔型|机型|型号|类型)/.test(nameLabel.text) &&
      /(尺寸|规格|型号)/.test(specLabel.text)
        ? cleanMaterialLabel(specLabel.text)
        : ''
    return {
      row: index,
      name: nameLabel.col,
      spec: specLabel?.col ?? 0,
      unit: 0,
      qtyCols,
      note: labels.find((item) => item.text.includes('备注'))?.col ?? 0,
      namePrefix: inferredMaterial ? nameLabel.col : 0,
      loose: true
    }
  }
  return null
}

/**
 * 读 Excel → 和现有库存比一遍，给出「新增 / 更新」计划。
 * 表里同一个「名称 + 规格」出现多次时只认第一行，后面的跳过并提示，避免自己覆盖自己。
 */
export async function previewInventoryImport(file: string): Promise<InventoryImportPreview> {
  const ExcelJS = loadExcelJs()
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.readFile(file)
  } catch {
    throw new AppError(`打不开「${path.basename(file)}」，可能不是 Excel 文件或正被占用`)
  }
  let parsed: { rows: InventoryImportRow[]; warnings: string[]; skipped: number } | null = null
  for (const ws of wb.worksheets) {
    const header = findHeader(ws) ?? findLooseHeader(ws)
    if (!header) continue
    const warnings: string[] = []
    const rows: InventoryImportRow[] = []
    const seen = new Set<string>()
    const existing = listInventory()
    const byKey = new Map(existing.map((item) => [normalizeKey(item.name, item.spec), item]))
    let skipped = 0
    const headerRow = ws.getRow(header.row)
    const nameLabel = cellText(headerRow.getCell(header.name).value).replace(/\s/g, '').trim()
    const specLabel = header.spec > 0 ? cellText(headerRow.getCell(header.spec).value).replace(/\s/g, '').trim() : ''
    const material = header.namePrefix > 0 ? cleanMaterialLabel(specLabel) : ''
    const qtyLabels = new Map(
      header.qtyCols.map((col) => [col, cellText(headerRow.getCell(col).value).replace(/\s/g, '').trim()])
    )
    // 填料常按 A 面 / B 面分两列报数量：它们不是“合计”，要拆成两个独立规格
    const sideQtyCols = header.qtyCols.filter((col) => /[AB]面/.test(qtyLabels.get(col) ?? ''))
    const splitSides = sideQtyCols.length >= 2 ? sideQtyCols : []
    if (header.loose) {
      warnings.push(
        `第 ${header.row} 行不是标准「名称 / 规格 / 库存数量」表头，已按「${nameLabel} + ${specLabel}」自动识别；名称和规格可在预览里改`
      )
    }
    if (splitSides.length > 0) {
      warnings.push('检测到 A 面 / B 面数量列，已按两个独立规格拆分，数量分别取对应列，备注留空')
    }
    for (let index = header.row + 1; index <= ws.rowCount; index += 1) {
      const line = ws.getRow(index)
      const rawName = cellText(line.getCell(header.name).value).trim()
      const rawSpec = header.spec > 0 ? cellText(line.getCell(header.spec).value).trim() : ''
      if (!rawName && !rawSpec) continue
      const name = material || rawName
      const spec = header.namePrefix > 0 ? [rawName, rawSpec].filter(Boolean).join(' ') : rawSpec
      if (!name) {
        skipped += 1
        warnings.push(`第 ${index} 行缺材料名称，跳过`)
        continue
      }
      if (!spec && splitSides.length === 0) {
        warnings.push(`第 ${index} 行「${name}」缺规格，导入前请在预览里补上`)
      }
      const first = cellText(line.getCell(1).value).trim()
      if (first.includes('合计') || first.includes('总计') || name.includes('合计')) continue
      if (splitSides.length > 0) {
        for (const col of splitSides) {
          const qty = parseInventoryQty(cellText(line.getCell(col).value))
          if (qty === null) {
            warnings.push(`第 ${index} 行「${name} ${spec}」的 ${qtyLabels.get(col)} 读不出来，跳过这一面`)
            continue
          }
          const side = (qtyLabels.get(col) ?? '').replace(/(数量|库存量|库存数|结存)$/g, '').trim()
          const sideSpec = [spec, side].filter(Boolean).join(' ')
          const key = normalizeKey(name, sideSpec)
          if (seen.has(key)) {
            skipped += 1
            warnings.push(`第 ${index} 行「${name} ${sideSpec}」在表里重复出现，只认第一行`)
            continue
          }
          seen.add(key)
          const hit = byKey.get(key)
          rows.push({
            name,
            spec: sideSpec,
            unit: (header.unit > 0 ? cellText(line.getCell(header.unit).value) : '').trim(),
            qty,
            note: null,
            action: hit ? 'update' : 'create',
            itemId: hit?.id
          })
        }
        continue
      }
      const qtyValues = header.qtyCols
        .map((col) => parseInventoryQty(cellText(line.getCell(col).value)))
        .filter((value): value is number => value !== null)
      if (qtyValues.length === 0) {
        skipped += 1
        warnings.push(`第 ${index} 行「${name} ${spec}」的库存数量读不出来，跳过`)
        continue
      }
      const qty = qtyValues.reduce((total, value) => total + value, 0)
      if (header.qtyCols.length > 1 && qtyValues.length < header.qtyCols.length) {
        warnings.push(`第 ${index} 行有数量列没读出来，已按其余 ${qtyValues.length} 列合计`)
      }
      const note = (header.note > 0 ? cellText(line.getCell(header.note).value) : '').trim()
      const key = normalizeKey(name, spec)
      if (seen.has(key)) {
        skipped += 1
        warnings.push(`第 ${index} 行「${name} ${spec}」在表里重复出现，只认第一行`)
        continue
      }
      seen.add(key)
      const hit = byKey.get(key)
      rows.push({
        name,
        spec,
        unit: (header.unit > 0 ? cellText(line.getCell(header.unit).value) : '').trim(),
        qty,
        note: note || null,
        action: hit ? 'update' : 'create',
        itemId: hit?.id
      })
    }
    parsed = { rows, warnings, skipped }
    break
  }
  if (!parsed) throw new AppError(`「${path.basename(file)}」里没找到可识别的表头，不像是库存材料表`)
  if (parsed.rows.length === 0) throw new AppError('这张表里没有可导入的材料行')
  return {
    file,
    rows: parsed.rows,
    creates: parsed.rows.filter((row) => row.action === 'create').length,
    updates: parsed.rows.filter((row) => row.action === 'update').length,
    skipped: parsed.skipped,
    warnings: parsed.warnings
  }
}
