import path from 'path'
import { loadExcelJs } from '@features/purchase/main/excelBase'
import type {
  CoolingProduct,
  CoolingProductImportPreview,
  CoolingProductImportRow,
  CoolingProductSaveInput,
  ProductImportSheet,
  ProductImportStrategy
} from '@features/products/types'
import {
  getCoolingProduct,
  previewChangedFields
} from '@features/products/main/productRepo'
import { AppError } from '@main/utils/result'

function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'object') {
    const extra = value as { richText?: { text?: string }[]; result?: unknown; text?: string }
    if (Array.isArray(extra.richText)) return extra.richText.map((item) => item.text ?? '').join('').trim()
    if (extra.result !== undefined) return cellText(extra.result)
    if (typeof extra.text === 'string') return extra.text.trim()
  }
  return String(value).trim()
}

function numberOrNull(value: unknown): number | null {
  const text = cellText(value).replace(/[，,\s]/g, '').replace(/[。．]/g, '.')
  if (!text) return null
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : null
}

function textOrNull(value: unknown): string | null {
  const text = cellText(value)
  return text.length > 0 ? text : null
}

export function buildProductCode(modelLabel: string, tonnage: number): string {
  const modelSlug = modelLabel
    .toUpperCase()
    .replace(/#/g, '')
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `KLD-CCT-${modelSlug}-${Math.round(tonnage)}T`
}

function findHeaderRow(sheet: import('exceljs').Worksheet): number {
  const limit = Math.min(sheet.rowCount, 15)
  for (let rowNumber = 1; rowNumber <= limit; rowNumber += 1) {
    const row = sheet.getRow(rowNumber)
    const values = row.values as unknown[]
    const labels = values.map((value) => cellText(value).replace(/\s/g, ''))
    if (labels.some((value) => value.includes('塔型')) && labels.some((value) => value.includes('名义吨位'))) {
      return rowNumber
    }
  }
  return 0
}

function headerColumns(sheet: import('exceljs').Worksheet, headerRow: number): Map<string, number> {
  const columns = new Map<string, number>()
  const row = sheet.getRow(headerRow)
  for (let column = 1; column <= row.cellCount; column += 1) {
    const label = cellText(row.getCell(column).value).replace(/\s/g, '')
    if (label) columns.set(label, column)
  }
  return columns
}

/** 有些工作簿把“备注”等标题放在表头上方的分组行，而不是字段行。 */
function findLabelAboveHeader(sheet: import('exceljs').Worksheet, label: string, headerRow: number): number {
  const target = label.replace(/\s/g, '')
  for (let rowNumber = 1; rowNumber < headerRow; rowNumber += 1) {
    const row = sheet.getRow(rowNumber)
    for (let column = 1; column <= row.cellCount; column += 1) {
      if (cellText(row.getCell(column).value).replace(/\s/g, '').includes(target)) return column
    }
  }
  return 0
}

function findColumn(columns: Map<string, number>, includes: string[], exact?: string): number {
  if (exact && columns.has(exact)) return columns.get(exact) ?? 0
  for (const [label, column] of columns) {
    if (includes.every((part) => label.includes(part))) return column
  }
  return 0
}

async function readWorkbook(file: string): Promise<import('exceljs').Workbook> {
  const ExcelJS = loadExcelJs()
  const workbook = new ExcelJS.Workbook()
  try {
    await workbook.xlsx.readFile(file)
  } catch {
    throw new AppError('读取 Excel 失败，请确认文件未损坏、没有被其他程序锁定，并使用 .xlsx 格式')
  }
  return workbook
}

/** 列出工作簿里能识别出产品表头的工作表，供导入向导选择 */
export async function listProductImportSheets(file: string): Promise<ProductImportSheet[]> {
  const workbook = await readWorkbook(file)
  const sheets: ProductImportSheet[] = []
  for (const worksheet of workbook.worksheets) {
    const headerRow = findHeaderRow(worksheet)
    if (headerRow > 0) {
      sheets.push({ name: worksheet.name, headerRow, rowCount: Math.max(0, worksheet.rowCount - headerRow) })
    }
  }
  return sheets
}

export interface ParsedProductRow {
  rowNumber: number
  input: CoolingProductSaveInput
  sourceSheet: string
  sourceRow: number
  sourceFile: string
}

export interface ParsedProductSheet {
  fileName: string
  sheetName: string
  sheets: ProductImportSheet[]
  rows: ParsedProductRow[]
  invalidRows: { rowNumber: number; message: string }[]
  totalRows: number
}

/**
 * 解析一个工作表中的产品参数行。只读 Excel，不改写原文件；
 * 空单元格保持 null，不补 0、不带入模板默认值。
 */
export async function parseProductSheet(file: string, sheetName?: string): Promise<ParsedProductSheet> {
  const workbook = await readWorkbook(file)
  const sheets: ProductImportSheet[] = []
  for (const worksheet of workbook.worksheets) {
    const headerRow = findHeaderRow(worksheet)
    if (headerRow > 0) {
      sheets.push({ name: worksheet.name, headerRow, rowCount: Math.max(0, worksheet.rowCount - headerRow) })
    }
  }
  if (sheets.length === 0) {
    throw new AppError('没有找到产品参数工作表；需要包含「塔型」和「名义吨位」表头')
  }
  const targetName = sheetName?.trim()
  const chosen =
    (targetName ? sheets.find((item) => item.name === targetName) : undefined) ??
    sheets.find((item) => item.name === '典型产品参数') ??
    sheets[0]
  if (!chosen) throw new AppError('没有可导入的产品参数工作表')
  const sheet = workbook.getWorksheet(chosen.name)
  if (!sheet) throw new AppError(`找不到工作表：${chosen.name}`)
  const headerRow = findHeaderRow(sheet)
  if (!headerRow) throw new AppError('没有识别到产品参数表头，请检查 Excel 表头')
  const columns = headerColumns(sheet, headerRow)
  const col = {
    code: findColumn(columns, ['产品编号']),
    model: findColumn(columns, ['塔型']),
    category: findColumn(columns, ['产品类别']),
    series: findColumn(columns, ['产品系列']),
    productName: findColumn(columns, ['产品名称']),
    tonnage: findColumn(columns, ['名义吨位']),
    capacity: findColumn(columns, ['冷却量']),
    groups: findColumn(columns, ['冷却器组数']),
    diameter: findColumn(columns, ['管径']),
    longLength: findColumn(columns, ['长管长度']),
    shortLength: findColumn(columns, ['短管长度']),
    pipeCount: findColumn(columns, ['冷却器管数']),
    rowPipeCount: findColumn(columns, ['单排管数']),
    elbowSpec: findColumn(columns, ['弯头规格']),
    elbowCount: findColumn(columns, ['弯头数量']),
    longArea: findColumn(columns, ['长管散热面积']),
    shortArea: findColumn(columns, ['短管散热面积']),
    elbowArea: findColumn(columns, ['弯头散热面积']),
    totalArea: findColumn(columns, ['实际总散热面积']),
    areaPerTon: findColumn(columns, ['每吨实际散热面积']),
    formulaArea: findColumn(columns, ['公式计算散热面积']),
    outer: findColumn(columns, ['外形尺寸']),
    auxiliary: findColumn(columns, ['辅机尺寸']),
    pump: findColumn(columns, ['喷淋泵']),
    fan: findColumn(columns, ['风机']),
    filler: findColumn(columns, ['填料尺寸']),
    fillerQty: findColumn(columns, ['填料数量']),
    sprayHeads: findColumn(columns, ['喷淋头数量']),
    pvcSize: findColumn(columns, ['PVC板尺寸']),
    pvcQty: findColumn(columns, ['PVC板数量']),
    note: findColumn(columns, ['备注']) || findLabelAboveHeader(sheet, '备注', headerRow)
  }
  if (!col.model || !col.tonnage) throw new AppError('产品参数表至少需要「塔型」和「名义吨位」两列')

  const rows: ParsedProductRow[] = []
  const invalidRows: { rowNumber: number; message: string }[] = []
  const seenCodes = new Set<string>()
  let totalRows = 0
  const fileName = path.basename(file)
  for (let rowNumber = headerRow + 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber)
    const modelLabel = cellText(row.getCell(col.model).value)
    const tonnage = numberOrNull(row.getCell(col.tonnage).value)
    // 整行空（塔型和吨位都没有）当作表尾空行，不算错误
    if (!modelLabel && tonnage === null) continue
    totalRows += 1
    if (!modelLabel || tonnage === null || tonnage <= 0) {
      invalidRows.push({
        rowNumber,
        message: `第 ${rowNumber} 行缺少有效塔型或名义吨位，已跳过`
      })
      continue
    }
    const readText = (column: number): string | null => (column ? textOrNull(row.getCell(column).value) : null)
    const readNumber = (column: number): number | null => (column ? numberOrNull(row.getCell(column).value) : null)
    const category = readText(col.category) ?? '闭式横流塔'
    const series = readText(col.series) ?? category
    const codeFromSheet = readText(col.code)
    const code = codeFromSheet ?? buildProductCode(modelLabel, tonnage)
    if (seenCodes.has(code)) {
      invalidRows.push({ rowNumber, message: `第 ${rowNumber} 行产品编号重复（${code}），已跳过` })
      continue
    }
    seenCodes.add(code)
    const input: CoolingProductSaveInput = {
      productCode: code,
      modelLabel,
      category,
      series,
      productName: readText(col.productName) ?? `${category} ${modelLabel} ${Math.round(tonnage)}T`,
      nominalTonnage: tonnage,
      coolingCapacity: readText(col.capacity),
      coilGroupCount: readNumber(col.groups),
      coilDiameterMm: readNumber(col.diameter),
      longPipeLengthMm: readNumber(col.longLength),
      shortPipeLengthMm: readNumber(col.shortLength),
      coilPipeCount: readNumber(col.pipeCount),
      singleRowPipeCount: readNumber(col.rowPipeCount),
      elbowSpec: readText(col.elbowSpec),
      elbowCount: readNumber(col.elbowCount),
      longHeatAreaM2: readNumber(col.longArea),
      shortHeatAreaM2: readNumber(col.shortArea),
      elbowHeatAreaM2: readNumber(col.elbowArea),
      actualTotalHeatAreaM2: readNumber(col.totalArea),
      actualAreaPerTonM2: readNumber(col.areaPerTon),
      formulaHeatAreaM2: readNumber(col.formulaArea),
      outerDimensions: readText(col.outer),
      auxiliaryDimensions: readText(col.auxiliary),
      sprayPump: readText(col.pump),
      fan: readText(col.fan),
      fillerDimensions: readText(col.filler),
      fillerQuantity: readNumber(col.fillerQty),
      sprayHeadCount: readNumber(col.sprayHeads),
      pvcBoardDimensions: readText(col.pvcSize),
      pvcBoardQuantity: readNumber(col.pvcQty),
      note: readText(col.note)
    }
    rows.push({ rowNumber, input, sourceSheet: chosen.name, sourceRow: rowNumber, sourceFile: fileName })
  }
  return { fileName, sheetName: chosen.name, sheets, rows, invalidRows, totalRows }
}

function toImportRow(
  parsed: ParsedProductRow,
  action: 'create' | 'update',
  changedFields: string[],
  existingSource: { sourceFile: string | null; sourceSheet: string | null },
  updatedBy: string | null
): CoolingProductImportRow {
  const { input } = parsed
  return {
    productCode: input.productCode,
    modelLabel: input.modelLabel,
    category: input.category,
    series: input.series,
    productName: input.productName,
    status: 'active',
    nominalTonnage: input.nominalTonnage,
    coolingCapacity: input.coolingCapacity,
    coilGroupCount: input.coilGroupCount,
    coilDiameterMm: input.coilDiameterMm,
    longPipeLengthMm: input.longPipeLengthMm,
    shortPipeLengthMm: input.shortPipeLengthMm,
    coilPipeCount: input.coilPipeCount,
    singleRowPipeCount: input.singleRowPipeCount,
    elbowSpec: input.elbowSpec,
    elbowCount: input.elbowCount,
    longHeatAreaM2: input.longHeatAreaM2,
    shortHeatAreaM2: input.shortHeatAreaM2,
    elbowHeatAreaM2: input.elbowHeatAreaM2,
    actualTotalHeatAreaM2: input.actualTotalHeatAreaM2,
    actualAreaPerTonM2: input.actualAreaPerTonM2,
    formulaHeatAreaM2: input.formulaHeatAreaM2,
    outerDimensions: input.outerDimensions,
    auxiliaryDimensions: input.auxiliaryDimensions,
    sprayPump: input.sprayPump,
    fan: input.fan,
    fillerDimensions: input.fillerDimensions,
    fillerQuantity: input.fillerQuantity,
    sprayHeadCount: input.sprayHeadCount,
    pvcBoardDimensions: input.pvcBoardDimensions,
    pvcBoardQuantity: input.pvcBoardQuantity,
    note: input.note,
    sourceFile: action === 'create' ? parsed.sourceFile : (existingSource.sourceFile ?? parsed.sourceFile),
    sourceSheet: action === 'create' ? parsed.sourceSheet : (existingSource.sourceSheet ?? parsed.sourceSheet),
    sourceRow: parsed.sourceRow,
    updatedBy,
    action,
    rowNumber: parsed.rowNumber,
    changedFields,
    skipReason: null
  }
}

/**
 * 预览 Excel 导入：按工作表、策略计算新增/更新/跳过/错误数量。
 * 更新行会列出将发生变化的字段；空白单元格不会覆盖数据库已有值。
 */
export async function previewCoolingProductExcel(
  file: string,
  sheetName?: string,
  strategy: ProductImportStrategy = 'upsert'
): Promise<CoolingProductImportPreview> {
  const parsed = await parseProductSheet(file, sheetName)
  const warnings: string[] = parsed.invalidRows.map((item) => item.message)
  const rows: CoolingProductImportRow[] = []
  let creates = 0
  let updates = 0
  let skipped = 0
  for (const row of parsed.rows) {
    const existing: CoolingProduct | null = getCoolingProduct(row.input.productCode)
    let action: 'create' | 'update' | null = existing ? 'update' : 'create'
    if (action === 'create' && strategy === 'update') action = null
    if (action === 'update' && strategy === 'create') action = null
    if (!action) {
      skipped += 1
      warnings.push(
        existing
          ? `第 ${row.rowNumber} 行 ${row.input.productCode} 已存在，仅新增策略下跳过`
          : `第 ${row.rowNumber} 行 ${row.input.productCode} 不存在，仅更新策略下跳过`
      )
      continue
    }
    const changedFields = existing ? previewChangedFields(existing, row.input) : []
    if (action === 'create') creates += 1
    else updates += 1
    rows.push(
      toImportRow(
        row,
        action,
        changedFields,
        { sourceFile: existing?.sourceFile ?? null, sourceSheet: existing?.sourceSheet ?? null },
        existing?.updatedBy ?? null
      )
    )
  }
  return {
    file: parsed.fileName,
    filePath: path.resolve(file),
    sheets: parsed.sheets,
    sheetName: parsed.sheetName,
    strategy,
    rows,
    creates,
    updates,
    skipped,
    errors: parsed.invalidRows.length,
    warnings: [...new Set(warnings)]
  }
}