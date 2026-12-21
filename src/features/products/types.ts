import type { Result } from '@shared/result'

/** 产品档案状态：在用 / 停用（停用只隐藏操作，不删历史参数） */
export type ProductStatus = 'active' | 'disabled'

/** 冷却塔产品档案：规格数值与原始文本分开保存，避免单位/空白项在导入时丢失。 */
export interface CoolingProduct {
  productCode: string
  modelLabel: string
  category: string
  /** 产品系列，例如 闭式横流塔 / 开式冷却塔；可按系列筛选 */
  series: string | null
  /** 显示名称，例如 闭式横流塔 10# 100T */
  productName: string | null
  status: ProductStatus
  nominalTonnage: number
  coolingCapacity: string | null
  coilGroupCount: number | null
  coilDiameterMm: number | null
  longPipeLengthMm: number | null
  shortPipeLengthMm: number | null
  coilPipeCount: number | null
  singleRowPipeCount: number | null
  elbowSpec: string | null
  elbowCount: number | null
  longHeatAreaM2: number | null
  shortHeatAreaM2: number | null
  elbowHeatAreaM2: number | null
  actualTotalHeatAreaM2: number | null
  actualAreaPerTonM2: number | null
  formulaHeatAreaM2: number | null
  outerDimensions: string | null
  auxiliaryDimensions: string | null
  sprayPump: string | null
  fan: string | null
  fillerDimensions: string | null
  fillerQuantity: number | null
  sprayHeadCount: number | null
  pvcBoardDimensions: string | null
  pvcBoardQuantity: number | null
  note: string | null
  sourceFile: string | null
  sourceSheet: string | null
  sourceRow: number | null
  updatedBy: string | null
  createdAt: string
  updatedAt: string
}

/** 产品查询条件：关键字 / 系列 / 状态 / 类别，可任意组合 */
export interface CoolingProductQuery {
  keyword?: string
  series?: string
  status?: ProductStatus | 'all'
  category?: string
}

/** 手工新增 / 编辑产品的入参（可空字段统一为 null） */
export interface CoolingProductSaveInput {
  productCode: string
  modelLabel: string
  category: string
  series: string | null
  productName: string | null
  nominalTonnage: number
  coolingCapacity: string | null
  coilGroupCount: number | null
  coilDiameterMm: number | null
  longPipeLengthMm: number | null
  shortPipeLengthMm: number | null
  coilPipeCount: number | null
  singleRowPipeCount: number | null
  elbowSpec: string | null
  elbowCount: number | null
  longHeatAreaM2: number | null
  shortHeatAreaM2: number | null
  elbowHeatAreaM2: number | null
  actualTotalHeatAreaM2: number | null
  actualAreaPerTonM2: number | null
  formulaHeatAreaM2: number | null
  outerDimensions: string | null
  auxiliaryDimensions: string | null
  sprayPump: string | null
  fan: string | null
  fillerDimensions: string | null
  fillerQuantity: number | null
  sprayHeadCount: number | null
  pvcBoardDimensions: string | null
  pvcBoardQuantity: number | null
  note: string | null
}

export interface ProductChangeLog {
  id: number
  productCode: string
  action: string
  fieldLabel: string | null
  oldValue: string | null
  newValue: string | null
  source: string
  operator: string | null
  createdAt: string
}

/** 产品详情页「关联文档」精简条目 */
export interface ProductLinkedDocument {
  id: number
  docCode: string | null
  title: string
  category: string
  version: string | null
  status: string
  fileExt: string | null
  filePath: string
  updatedAt: string
}

export interface CoolingProductDetail {
  product: CoolingProduct
  logs: ProductChangeLog[]
  documents: ProductLinkedDocument[]
}

/** Excel 导入策略：新增并更新（默认）/ 仅新增 / 仅更新 */
export type ProductImportStrategy = 'upsert' | 'create' | 'update'

export interface ProductImportSheet {
  name: string
  headerRow: number
  rowCount: number
}

/** Excel 预览行，用户确认后才会写入数据库。 */
export interface CoolingProductImportRow extends Omit<CoolingProduct, 'createdAt' | 'updatedAt'> {
  action: 'create' | 'update'
  rowNumber: number
  /** 更新时会变化的字段中文名（空数组表示与现有数据一致） */
  changedFields: string[]
  /** 该行被跳过的原因（例如“已存在，仅新增策略跳过”），仅提示用 */
  skipReason: string | null
}

export interface CoolingProductImportPreview {
  file: string
  filePath: string
  sheets: ProductImportSheet[]
  sheetName: string
  strategy: ProductImportStrategy
  rows: CoolingProductImportRow[]
  creates: number
  updates: number
  skipped: number
  errors: number
  warnings: string[]
}

export interface CoolingProductImportResult {
  created: number
  updated: number
  skipped: number
  errors: number
  batchId: number
  backupFile: string | null
}

export interface ProductImportBatch {
  id: number
  fileName: string
  filePath: string
  sheetName: string
  strategy: ProductImportStrategy
  totalRows: number
  createdCount: number
  updatedCount: number
  skippedCount: number
  errorCount: number
  operator: string | null
  backupFile: string | null
  createdAt: string
}

export interface CoolingProductApi {
  list: (query?: CoolingProductQuery) => Promise<Result<CoolingProduct[]>>
  detail: (productCode: string) => Promise<Result<CoolingProductDetail>>
  series: () => Promise<Result<string[]>>
  save: (input: CoolingProductSaveInput) => Promise<Result<CoolingProduct>>
  setStatus: (productCode: string, status: ProductStatus) => Promise<Result<CoolingProduct>>
  remove: (productCode: string) => Promise<Result<void>>
  history: (productCode: string) => Promise<Result<ProductChangeLog[]>>
  pickImportFile: () => Promise<Result<string | null>>
  importPreview: (
    file: string,
    sheetName?: string,
    strategy?: ProductImportStrategy
  ) => Promise<Result<CoolingProductImportPreview>>
  importApply: (input: {
    file: string
    sheetName: string
    strategy: ProductImportStrategy
  }) => Promise<Result<CoolingProductImportResult>>
  importBatches: () => Promise<Result<ProductImportBatch[]>>
}