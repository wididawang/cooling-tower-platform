import path from 'path'
import { logger } from '@main/utils/logger'
import {
  applyProductImport,
  getCoolingProductDetail,
  listCoolingProducts,
  listImportBatches,
  listProductChangeLogs,
  listProductSeries,
  removeCoolingProduct,
  saveCoolingProduct,
  setCoolingProductStatus
} from '@features/products/main/productRepo'
import { parseProductSheet, previewCoolingProductExcel } from '@features/products/main/productExcel'
import { createVerifiedImportBackup } from '@features/products/main/productImportBackup'
import type {
  CoolingProduct,
  CoolingProductDetail,
  CoolingProductImportPreview,
  CoolingProductImportResult,
  CoolingProductQuery,
  CoolingProductSaveInput,
  ProductChangeLog,
  ProductImportBatch,
  ProductImportStrategy,
  ProductStatus
} from '@features/products/types'
import { AppError } from '@main/utils/result'

/** 可注入的备份提供者：生产环境为在线备份 + 校验，测试可注入失败/成功的替身 */
export interface ProductImportBackupProvider {
  createBackup(): Promise<string>
}

let backupProviderOverride: ProductImportBackupProvider | null = null

export function setProductImportBackupProvider(provider: ProductImportBackupProvider | null): void {
  backupProviderOverride = provider
}

export function listProducts(query?: CoolingProductQuery | string): CoolingProduct[] {
  return listCoolingProducts(query)
}

export function getProductDetail(productCode: string): CoolingProductDetail {
  return getCoolingProductDetail(productCode)
}

export function listProductSeriesNames(): string[] {
  return listProductSeries()
}

export function saveProduct(input: CoolingProductSaveInput): CoolingProduct {
  return saveCoolingProduct(input)
}

export function setProductStatus(productCode: string, status: ProductStatus): CoolingProduct {
  return setCoolingProductStatus(productCode, status)
}

export function removeProduct(productCode: string): void {
  removeCoolingProduct(productCode)
}

export function productHistory(productCode: string): ProductChangeLog[] {
  return listProductChangeLogs(productCode)
}

export function previewProductImport(
  file: string,
  sheetName?: string,
  strategy?: ProductImportStrategy
): Promise<CoolingProductImportPreview> {
  return previewCoolingProductExcel(file, sheetName, strategy ?? 'upsert')
}

export function importBatches(): ProductImportBatch[] {
  return listImportBatches()
}

/**
 * 用户在预览页点确认后：重新读取同一工作表并事务写入，防止界面数据被改写。
 * TASK-03：备份必须先成功并通过完整性校验，否则抛错中止，绝不继续调用 applyProductImport。
 * 不再存在 VITEST 环境变量绕过逻辑。
 */
export async function applyProductImportFromFile(
  input: {
    file: string
    sheetName: string
    strategy: ProductImportStrategy
  },
  options?: { backupProvider?: ProductImportBackupProvider }
): Promise<CoolingProductImportResult> {
  const parsed = await parseProductSheet(input.file, input.sheetName)
  if (parsed.rows.length === 0) throw new AppError('工作表中没有可导入的产品记录')

  const provider = options?.backupProvider ?? backupProviderOverride ?? { createBackup: createVerifiedImportBackup }
  const backupFile = await provider.createBackup()
  if (typeof backupFile !== 'string' || backupFile.trim().length === 0) {
    throw new AppError('产品导入前备份未成功，已取消导入，原数据没有改动')
  }

  // 备份通过校验后才允许进入写入事务
  const outcome = applyProductImport(
    parsed.rows.map((row) => ({ ...row.input, rowNumber: row.rowNumber })),
    {
      fileName: parsed.fileName,
      filePath: path.resolve(input.file),
      sheetName: parsed.sheetName,
      strategy: input.strategy,
      totalRows: parsed.totalRows,
      skipped: 0,
      errors: parsed.invalidRows.length,
      operator: '本机用户',
      backupFile
    }
  )
  logger.info(
    `产品 Excel 导入完成：${parsed.fileName} / ${parsed.sheetName}（${input.strategy}）新增 ${outcome.created}，更新 ${outcome.updated}，跳过 ${outcome.skipped}，错误 ${outcome.errors}`
  )
  return { ...outcome, backupFile }
}