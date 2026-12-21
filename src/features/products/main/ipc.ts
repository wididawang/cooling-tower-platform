import { BrowserWindow, dialog } from 'electron'
import type { OpenDialogOptions } from 'electron'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type {
  CoolingProduct,
  CoolingProductDetail,
  CoolingProductImportPreview,
  CoolingProductImportResult,
  CoolingProductQuery
} from '@features/products/types'
import {
  applyProductImportFromFile,
  getProductDetail,
  importBatches,
  listProductSeriesNames,
  listProducts,
  previewProductImport,
  productHistory,
  removeProduct,
  saveProduct,
  setProductStatus
} from '@features/products/main/productService'
import { handle } from '@main/ipc/registerIpc'

const numberOrNull = z.number().finite().nullable()
const textOrNull = z.string().max(1000).nullable()

const querySchema = z
  .object({
    keyword: z.string().max(160).optional(),
    series: z.string().max(80).optional(),
    status: z.enum(['active', 'disabled', 'all']).optional(),
    category: z.string().max(80).optional()
  })
  .optional()

const saveSchema = z.object({
  productCode: z.string().trim().min(1, '产品编号不能为空').max(80),
  modelLabel: z.string().trim().min(1, '塔型不能为空').max(80),
  category: z.string().trim().min(1).max(80),
  series: textOrNull,
  productName: textOrNull,
  nominalTonnage: z.number().finite().positive('名义吨位必须大于 0').max(100000),
  coolingCapacity: textOrNull,
  coilGroupCount: numberOrNull,
  coilDiameterMm: numberOrNull,
  longPipeLengthMm: numberOrNull,
  shortPipeLengthMm: numberOrNull,
  coilPipeCount: numberOrNull,
  singleRowPipeCount: numberOrNull,
  elbowSpec: textOrNull,
  elbowCount: numberOrNull,
  longHeatAreaM2: numberOrNull,
  shortHeatAreaM2: numberOrNull,
  elbowHeatAreaM2: numberOrNull,
  actualTotalHeatAreaM2: numberOrNull,
  actualAreaPerTonM2: numberOrNull,
  formulaHeatAreaM2: numberOrNull,
  outerDimensions: textOrNull,
  auxiliaryDimensions: textOrNull,
  sprayPump: textOrNull,
  fan: textOrNull,
  fillerDimensions: textOrNull,
  fillerQuantity: numberOrNull,
  sprayHeadCount: numberOrNull,
  pvcBoardDimensions: textOrNull,
  pvcBoardQuantity: numberOrNull,
  note: textOrNull
})

const strategySchema = z.enum(['upsert', 'create', 'update'])

export function registerProductIpc(): void {
  handle(CHANNELS.product.list, querySchema, (query): CoolingProduct[] => listProducts(query as CoolingProductQuery | undefined))

  handle(CHANNELS.product.detail, z.string().trim().min(1).max(80), (code): CoolingProductDetail => getProductDetail(code))

  handle(CHANNELS.product.series, z.undefined(), (): string[] => listProductSeriesNames())

  handle(CHANNELS.product.save, saveSchema, (input): CoolingProduct => saveProduct(input))

  handle(
    CHANNELS.product.setStatus,
    z.object({ productCode: z.string().trim().min(1).max(80), status: z.enum(['active', 'disabled']) }),
    (input): CoolingProduct => setProductStatus(input.productCode, input.status)
  )

  handle(CHANNELS.product.remove, z.string().trim().min(1).max(80), (code): void => removeProduct(code))

  handle(CHANNELS.product.history, z.string().trim().min(1).max(80), (code) => productHistory(code))

  handle(CHANNELS.product.pickImportFile, z.undefined(), async (): Promise<string | null> => {
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options: OpenDialogOptions = {
      title: '选择冷却设备产品参数 Excel（仅支持 .xlsx）',
      filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }],
      properties: ['openFile']
    }
    const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return null
    return picked.filePaths[0] ?? null
  })

  handle(
    CHANNELS.product.importPreview,
    z.object({
      file: z.string().trim().min(1).max(500),
      sheetName: z.string().trim().max(120).optional(),
      strategy: strategySchema.optional()
    }),
    (input): Promise<CoolingProductImportPreview> => previewProductImport(input.file, input.sheetName, input.strategy)
  )

  handle(
    CHANNELS.product.importApply,
    z.object({
      file: z.string().trim().min(1).max(500),
      sheetName: z.string().trim().min(1).max(120),
      strategy: strategySchema
    }),
    (input): Promise<CoolingProductImportResult> => applyProductImportFromFile(input)
  )

  handle(CHANNELS.product.importBatches, z.undefined(), () => importBatches())
}