import { BrowserWindow, dialog, shell } from 'electron'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import { handle } from '@main/ipc/registerIpc'
import { validateTowerQty } from '@features/selector/domain/calculation'
import type { OrderDetail, OrderFolderExportResult, OrderSummary } from '@features/orders/types'
import {
  cancelOrder,
  confirmOrder,
  createOrder,
  duplicateOrder,
  getOrderDetail,
  listOrders,
  updateDraftOrder
} from '@features/orders/main/orderService'
import { defaultOrderExcelName, exportCustomerOrderExcel } from '@features/orders/main/orderExport'
import { exportOrderFolder } from '@features/orders/main/orderFolderExport'
import { smokeExportPath } from '@main/utils/smokeExport'
import { withAuditAsync, withAuditSync } from '@main/utils/auditLog'

const idSchema = z.string().trim().min(1, '缺少订单 ID').max(80)
const manualRowSchema = z.object({
  id: z.string().trim().min(1).max(80),
  category: z.string().trim().max(30),
  name: z.string().trim().max(120).optional(),
  spec: z.string().trim().max(120),
  unit: z.string().trim().max(10),
  qty: z.number().max(100000000),
  note: z.string().trim().max(200).optional()
})
const adjustmentsSchema = z.object({
  qtyEdits: z.record(z.string().max(80), z.number().max(100000000)).default({}),
  removedRowIds: z.array(z.string().max(80)).max(2000).default([]),
  addedRows: z.array(manualRowSchema).max(500).default([])
})

/** V4.0 P4 客户订单：保存快照、查询、草稿修改、确认、取消、复制为新订单、Excel 导出（打印不做） */
export function registerOrdersIpc(): void {
  handle(
    CHANNELS.orders.create,
    z.object({
      customerName: z.string().trim().min(1, '客户名称不能为空').max(80),
      note: z.string().trim().max(300).optional(),
      modelId: z.string().trim().min(1, '缺少型号').max(80),
      towerQty: z
        .number()
        .int()
        .refine((value) => validateTowerQty(value) === null, '设备数量需为 1~9999 的整数'),
      adjustments: adjustmentsSchema.optional(),
      confirm: z.boolean().optional()
    }),
    (input): Promise<OrderDetail> =>
      withAuditAsync(
        {
          operation: 'order.create',
          objectType: 'customer_order',
          businessId: input.modelId,
          detail: { customerName: input.customerName, towerQty: input.towerQty, confirm: input.confirm === true }
        },
        () =>
          createOrder({
            customerName: input.customerName,
            note: input.note,
            modelId: input.modelId,
            towerQty: input.towerQty,
            adjustments: input.adjustments,
            confirm: input.confirm
          }),
        (detail) => ({ objectId: detail.order.id, detail: { status: detail.order.status, rowCount: detail.order.rowCount } })
      )
  )

  handle(
    CHANNELS.orders.list,
    z
      .object({
        keyword: z.string().trim().max(80).optional(),
        modelCode: z.string().trim().max(60).optional(),
        status: z.enum(['draft', 'confirmed', 'cancelled', 'all']).optional(),
        from: z.string().trim().max(10).optional(),
        to: z.string().trim().max(10).optional()
      })
      .optional(),
    (input): OrderSummary[] => listOrders(input ?? {})
  )

  handle(CHANNELS.orders.detail, idSchema, (orderId): OrderDetail => getOrderDetail(orderId))

  handle(
    CHANNELS.orders.updateDraft,
    z.object({ orderId: idSchema, adjustments: adjustmentsSchema }),
    (input): OrderDetail =>
      withAuditSync(
        { operation: 'order.update-draft', objectType: 'customer_order', objectId: input.orderId },
        () => updateDraftOrder(input)
      )
  )

  handle(CHANNELS.orders.confirm, idSchema, (orderId): OrderDetail =>
    withAuditSync({ operation: 'order.confirm', objectType: 'customer_order', objectId: orderId }, () => confirmOrder(orderId))
  )

  handle(CHANNELS.orders.cancel, idSchema, (orderId): OrderDetail =>
    withAuditSync({ operation: 'order.cancel', objectType: 'customer_order', objectId: orderId }, () => cancelOrder(orderId))
  )

  handle(
    CHANNELS.orders.duplicate,
    idSchema,
    (orderId): Promise<OrderDetail> =>
      withAuditAsync(
        { operation: 'order.duplicate', objectType: 'customer_order', objectId: orderId },
        () => duplicateOrder(orderId),
        (detail) => ({ detail: { newOrderId: detail.order.id } })
      )
  )

  handle(CHANNELS.orders.exportExcel, idSchema, async (orderId): Promise<string | null> => {
    const detail = getOrderDetail(orderId)
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const defaultPath = defaultOrderExcelName(detail)
    // 冒烟构建可用 KELDE_SMOKE_EXPORT_DIR 跳过原生保存框；正式构建恒为 null
    const smokeTarget = smokeExportPath(defaultPath)
    if (smokeTarget) {
      return exportCustomerOrderExcel(orderId, smokeTarget)
    }
    const options = {
      title: '导出客户订单 Excel',
      defaultPath,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    }
    const picked = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return null
    const target = picked.filePath.toLowerCase().endsWith('.xlsx') ? picked.filePath : `${picked.filePath}.xlsx`
    const saved = await exportCustomerOrderExcel(orderId, target)
    void shell.showItemInFolder(saved)
    return saved
  })

  handle(CHANNELS.orders.exportFolder, idSchema, async (orderId): Promise<OrderFolderExportResult | null> => {
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = {
      title: '选择订单文件夹输出目录（会在其中新建 <客户>-<塔型>-<台数>台-<日期>-v<n>）',
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
    }
    const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return null
    const outputRoot = picked.filePaths[0]
    const result = await withAuditAsync(
      { operation: 'order.export-folder', objectType: 'customer_order', objectId: orderId, detail: { outputRoot } },
      () => exportOrderFolder(orderId, outputRoot),
      (exported) => ({
        detail: { folderPath: exported.folderPath, version: exported.version, issueCount: exported.issueCount }
      })
    )
    void shell.showItemInFolder(result.folderPath)
    return result
  })
}