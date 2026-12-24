import path from 'path'
import type ExcelJSType from 'exceljs'
import { AppError } from '@main/utils/result'
import { loadExcelJs } from '@main/utils/excelRuntime'
import { getLibraryFile } from '@features/library/main/libraryRepo'
import { assertStoredFileValid, readStoredFileBuffer } from '@features/library/main/libraryStorage'
import { normalizeCategory, qtyProblem, sanitizeUnit, unitOfCategory } from '@shared/categories'
import type { MaterialImportPreview, MaterialImportRow, MaterialImportSkippedRow } from '@features/engineering/types'

/**
 * 识别拖入的采购清单 / 订单配置表 Excel，转成单台用料行。
 * 参考格式：抬头「型号：KBL-250T」「数量：1台」+ 表头「序号 | 组件名称 | 型号规格 | 采购数量 | 单位 | 备注」。
 * 也兼容本软件导出的「分类 | 规格 | 单台数量 | 单位 | 备注」单台用料表。
 */

type Worksheet = ExcelJSType.Worksheet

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

interface HeaderPosition {
  row: number
  category: number
  spec: number
  qty: number
  unit: number
  note: number
}

/** 在前 15 行找表头：认「组件名称/分类」「型号规格/规格」「采购数量/单台数量/数量」「单位」「备注」 */
function findHeader(ws: Worksheet): HeaderPosition | null {
  const limit = Math.min(ws.rowCount, 15)
  for (let index = 1; index <= limit; index += 1) {
    const values = ws.getRow(index).values as unknown[]
    const found: HeaderPosition = { row: index, category: 0, spec: 0, qty: 0, unit: 0, note: 0 }
    for (let col = 1; col < values.length; col += 1) {
      const text = cellText(values[col]).replace(/\s/g, '')
      if (!text) continue
      // 抬头键值（型号： / 数量:）不是列标题
      if (/[:：]$/.test(text)) continue
      if (!found.category && (text.includes('组件') || text.includes('分类'))) found.category = col
      else if (!found.spec && (text.includes('型号规格') || text.includes('规格') || text === '型号')) found.spec = col
      else if (
        !found.qty &&
        (text.includes('采购数量') || text.includes('单台数量') || text.includes('单台用量') || text === '数量')
      )
        found.qty = col
      else if (!found.unit && text.includes('单位')) found.unit = col
      else if (!found.note && text.includes('备注')) found.note = col
    }
    if (found.spec > 0 && found.qty > 0) return found
  }
  return null
}

/** 抬头「型号：」「数量：」 */
function readHeaderMeta(ws: Worksheet, headerRow: number): { towerModel: string | null; headerQty: number | null } {
  const lastRow = Math.min(headerRow - 1, 12)
  const lastCol = Math.min(ws.columnCount, 12)
  let towerModel: string | null = null
  let headerQty: number | null = null
  for (let row = 1; row <= lastRow; row += 1) {
    const line = ws.getRow(row)
    for (let col = 1; col <= lastCol; col += 1) {
      const label = cellText(line.getCell(col).value).replace(/\s/g, '')
      const inline = label.match(/^(.*?)[：:](.*)$/)
      if (!inline) continue
      const key = inline[1] ?? ''
      const nextValue = (): string => {
        if (inline[2]) return inline[2]
        for (let offset = 1; offset <= 3; offset += 1) {
          const text = cellText(line.getCell(col + offset).value).trim()
          if (text) return text
        }
        return ''
      }
      if (towerModel === null && key.includes('型号')) {
        const value = nextValue()
        if (value) towerModel = value
      }
      if (headerQty === null && (key.includes('数量') || key.includes('台数'))) {
        const value = nextValue().replace(/\s/g, '')
        const match = value.match(/^(\d+(?:\.\d+)?)(?:台|套)?$/)
        if (match) {
          const qty = Number(match[1])
          if (Number.isInteger(qty) && qty > 0 && qty <= 1000) headerQty = qty
        }
      }
    }
  }
  return { towerModel, headerQty }
}

function parseNumber(raw: string): { value: number | null; invalid: boolean } {
  const text = raw
    .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\uFF0C,，\s]/g, '')
    .replace(/[。．]/g, '.')
    .trim()
  if (!text) return { value: null, invalid: false }
  const stripped = text.replace(/(台|件|张|套|个|根|米|块|组|只|支|片|桶|千克|公斤|kg)$/i, '')
  if (!stripped) return { value: null, invalid: false }
  const value = Number(stripped)
  if (Number.isFinite(value) && value >= 0) return { value, invalid: false }
  return { value: null, invalid: true }
}

/** 组件名清洗：去换行、去尾部括号说明（如「冷却器（单排24根）」→「冷却器」）、归一别名 */
function cleanCategory(raw: string): string {
  let text = raw.replace(/\s+/g, ' ').trim()
  for (let i = 0; i < 2; i += 1) {
    const next = text.replace(/[（(][^（）()]*[）)]\s*$/, '').trim()
    if (next === text) break
    text = next
  }
  return normalizeCategory(text).slice(0, 30)
}

function cleanLine(raw: string, max: number): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, max)
}

function parseSheet(
  ws: Worksheet,
  header: HeaderPosition,
  headerQty: number | null
): { rows: MaterialImportRow[]; skipped: MaterialImportSkippedRow[] } {
  const rows: MaterialImportRow[] = []
  const skipped: MaterialImportSkippedRow[] = []
  const compactSpec = (text: string): string => text.replace(/\s/g, '')
  for (let index = header.row + 1; index <= ws.rowCount; index += 1) {
    const line = ws.getRow(index)
    const first = cellText(line.getCell(1).value).trim()
    const rawCategory = header.category > 0 ? cellText(line.getCell(header.category).value) : ''
    const rawSpec = cellText(line.getCell(header.spec).value)
    const rawUnit = header.unit > 0 ? cellText(line.getCell(header.unit).value) : ''
    const rawNote = header.note > 0 ? cellText(line.getCell(header.note).value) : ''
    const rawQty = cellText(line.getCell(header.qty).value)
    // 合计行 / 收尾行（下单日期、签字等）不是物料
    if (/合计|总计/.test(first) || /合计|总计/.test(rawCategory) || /合计|总计/.test(rawSpec)) continue
    if (/^(下单日期|日期|签字|制表|审核)[:：]?/.test(first.replace(/\s/g, ''))) continue
    if (!rawCategory.trim() && !rawSpec.trim()) continue

    if (!rawSpec.trim()) {
      skipped.push({
        line: index,
        reason: '没有型号规格，成不了物料行，需要手动补',
        summary: [rawCategory.replace(/\s+/g, ' ').trim(), rawNote.replace(/\s+/g, ' ').trim()].filter(Boolean).join(' / ')
      })
      continue
    }

    const category = cleanCategory(rawCategory) || '未分类'
    const spec = cleanLine(rawSpec, 120)
    const unit = sanitizeUnit(rawUnit, unitOfCategory(category) || '件')
    const note = rawNote.replace(/\r/g, '').trim() || null

    let qtyPerTower: number | null = null
    let warn: string | null = null
    const parsed = parseNumber(rawQty)
    const noteText = (note ?? '').replace(/\s/g, '')
    if (parsed.invalid) {
      warn = `原表数量「${rawQty.trim()}」读不出来，已留空，请补单台用量`
    } else if (parsed.value === null) {
      warn = /库存/.test(noteText) ? '原表没填数量（备注提到库存），请补单台用量' : '原表没填数量，请补单台用量'
    } else if (/使用库存/.test(noteText)) {
      warn = '备注写了使用库存，采购数量不等于单台用量，已留空，请核对后补'
    } else if (/减去库存/.test(noteText) && noteText.includes(compactSpec(spec))) {
      warn = `备注说这个规格已减去库存（原值 ${parsed.value}），已留空，请核对后补`
    } else {
      let qty = parsed.value
      if (headerQty !== null && headerQty > 1) {
        const converted = Math.round((qty / headerQty) * 1000) / 1000
        if (Math.abs(converted * headerQty - qty) > 0.0005) {
          warn = `采购数量 ${qty} 按 ${headerQty} 台折算得 ${converted}，除不尽请核对`
        }
        qty = converted
      }
      const problem = qtyProblem(unit, qty)
      if (problem) {
        warn = `${problem}，已留空，请核对后补`
      } else {
        qtyPerTower = qty
        if (/减去库存/.test(noteText)) warn = '同组其他规格备注提到已减去库存，数量按原表带入，请核对'
        else if (/暂定/.test(spec)) warn = '规格写的是「暂定」，请核对'
      }
    }

    rows.push({ line: index, category, spec, unit, qtyPerTower, note, warn })
  }
  return { rows, skipped }
}

/** 从内存中的 Excel 工作簿解析单台用料行（不接触原始外部路径） */
export async function parseMaterialImportBuffer(fileName: string, buffer: Buffer): Promise<MaterialImportPreview> {
  const baseName = path.basename(fileName)
  const ext = path.extname(baseName).toLowerCase()
  if (ext !== '.xlsx' && ext !== '.xlsm') {
    throw new AppError(`「${baseName}」不是 xlsx 文件，请拖 .xlsx 格式的采购清单`)
  }
  const ExcelJS = loadExcelJs()
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.load(buffer as unknown as ExcelJSType.Buffer)
  } catch {
    throw new AppError(`打不开「${baseName}」，可能不是 Excel 文件或文件损坏`)
  }
  for (const ws of wb.worksheets) {
    const header = findHeader(ws)
    if (!header) continue
    const meta = readHeaderMeta(ws, header.row)
    const warnings: string[] = []
    if (meta.headerQty !== null && meta.headerQty > 1) {
      warnings.push(`文件抬头写的是 ${meta.headerQty} 台，采购数量已按台数折算成单台用量`)
    }
    const parsed = parseSheet(ws, header, meta.headerQty)
    if (parsed.rows.length > 0 || parsed.skipped.length > 0) {
      return {
        fileName: baseName,
        towerModel: meta.towerModel,
        headerQty: meta.headerQty,
        rows: parsed.rows,
        skipped: parsed.skipped,
        warnings
      }
    }
  }
  throw new AppError(`「${baseName}」里没找到「组件名称/型号规格/采购数量」这类表头，不像是采购清单或订单配置表`)
}

/** 从内置资料库受管文件读取 Excel（校验大小与 SHA-256 后才解析） */
export async function parseMaterialImportFromLibrary(
  fileId: string,
  rootDir: string
): Promise<MaterialImportPreview> {
  const file = getLibraryFile(fileId)
  const ext = path.extname(file.name).toLowerCase()
  if (ext !== '.xlsx' && ext !== '.xlsm') {
    throw new AppError(`「${file.name}」不是 xlsx 文件，请拖 .xlsx 格式的采购清单`)
  }
  await assertStoredFileValid(
    file.storageKey,
    { fileSize: file.fileSize, checksum: file.checksum },
    rootDir
  )
  const buffer = await readStoredFileBuffer(file.storageKey, rootDir)
  const preview = await parseMaterialImportBuffer(file.name, buffer)
  return { ...preview, libraryFileId: file.id, libraryFolderName: '采购清单导入' }
}