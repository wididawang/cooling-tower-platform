import { BrowserWindow, dialog } from 'electron'
import type { OpenDialogOptions } from 'electron'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type {
  InventoryImportPreview,
  InventoryItem,
  InventoryMatch,
  InventoryMovement,
  InventoryOrderUsage,
  InventoryReturnResult
} from '@features/inventory/types'
import {
  addInventoryItem,
  applyInventoryImport,
  cleanupInventoryExports,
  deleteInventoryItem,
  editInventoryItem,
  exportInventoryToDir,
  inventoryMovements,
  matchInventory,
  openInventoryExportDir,
  orderStockUsage,
  previewInventoryImport,
  queryInventory,
  returnOrderStock
} from '@features/inventory/main/inventoryService'
import { handle } from '@main/ipc/registerIpc'

const idSchema = z.string().trim().min(1, '缺少 ID').max(80)
const qtySchema = z.number().min(0, '数量不能是负数').max(1000000)

const itemSchema = z.object({
  name: z.string().trim().min(1, '材料名称不能为空').max(120),
  spec: z.string().trim().min(1, '材料规格不能为空').max(200),
  unit: z.string().max(10).optional(),
  qty: qtySchema,
  note: z.string().max(300).optional()
})

const patchSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(120).optional(),
  spec: z.string().trim().min(1).max(200).optional(),
  unit: z.string().max(10).optional(),
  qty: qtySchema.optional(),
  note: z.string().max(300).nullable().optional()
})

const matchRowSchema = z.object({
  key: z.string().max(40),
  name: z.string().max(120),
  spec: z.string().max(200),
  unit: z.string().max(20),
  qty: z.number().min(0).max(1000000)
})

const importRowSchema = z.object({
  name: z.string().trim().min(1, '材料名称不能为空').max(120),
  spec: z.string().trim().min(1, '材料规格不能为空').max(200),
  unit: z.string().max(10).optional().default(''),
  qty: z.number().min(0).max(1000000),
  note: z.string().max(300).nullable().optional(),
  action: z.enum(['create', 'update']),
  itemId: idSchema.optional()
})

export function registerInventoryIpc(): void {
  handle(CHANNELS.inventory.list, z.object({ keyword: z.string().max(120).optional() }).optional(), (query) =>
    queryInventory(query ?? {})
  )
  handle(CHANNELS.inventory.create, itemSchema, (input): InventoryItem => addInventoryItem(input), { syncNotification: true })
  handle(CHANNELS.inventory.update, patchSchema, (input): InventoryItem => editInventoryItem(input), { syncNotification: true })
  handle(CHANNELS.inventory.remove, idSchema, (id): void => deleteInventoryItem(id), { syncNotification: true })
  handle(CHANNELS.inventory.match, z.array(matchRowSchema).max(300), (rows): InventoryMatch[] =>
    matchInventory(rows)
  )
  handle(
    CHANNELS.inventory.movements,
    z.object({ itemId: idSchema.optional(), limit: z.number().int().min(1).max(500).optional() }).optional(),
    (input): InventoryMovement[] => inventoryMovements(input?.itemId, input?.limit)
  )
  handle(CHANNELS.inventory.orderUsage, idSchema, (orderId): InventoryOrderUsage[] => orderStockUsage(orderId))
  handle(CHANNELS.inventory.returnOrder, idSchema, (orderId): InventoryReturnResult => returnOrderStock(orderId), { syncNotification: true })
  handle(CHANNELS.inventory.exportExcel, z.undefined(), () => exportInventoryToDir())
  handle(CHANNELS.inventory.pickImportFile, z.undefined(), async (): Promise<string | null> => {
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options: OpenDialogOptions = {
      title: '选择库存材料 Excel',
      filters: [{ name: 'Excel 文件', extensions: ['xlsx'] }],
      properties: ['openFile']
    }
    const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return null
    return picked.filePaths[0] ?? null
  })
  handle(CHANNELS.inventory.importPreview, z.string().trim().min(1).max(400), (file): Promise<InventoryImportPreview> =>
    previewInventoryImport(file)
  )
  handle(CHANNELS.inventory.importApply, z.array(importRowSchema).max(1000), (rows) =>
    applyInventoryImport(rows.map((row) => ({ ...row, note: row.note ?? null }))), { syncNotification: true }
  )
  handle(CHANNELS.inventory.openExportDir, z.undefined(), (): Promise<void> => openInventoryExportDir())
  handle(CHANNELS.inventory.cleanupOldExports, z.string().trim().min(1).max(400), (keepFile) =>
    cleanupInventoryExports(keepFile), { syncNotification: true }
  )
}
