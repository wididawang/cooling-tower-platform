import { BrowserWindow, dialog, shell } from 'electron'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type {
  AnalysisCandidate,
  Material,
  PurchaseDeletedEntry,
  PurchaseGroup,
  PurchaseItem,
  PurchaseOrder,
  PurchaseOrderDetail,
  PurchaseUndoResult
} from '@shared/types'
import { generateDraft } from '@features/purchase/main/purchaseService'
import { exportOrderFile } from '@features/purchase/main/purchaseExport'
import { analyzeFiles } from '@features/purchase/main/purchaseAnalyze'
import { recordAnalysisRun } from '@features/purchase/main/purchaseRepo'
import {
  addItem,
  createOrder,
  getOrderDetail,
  listMaterials,
  listMaterialModels,
  listDeleted,
  listOrders,
  moveItem,
  moveItemTo,
  purgeDeleted,
  redoDelete,
  removeGroup,
  removeItem,
  removeMaterial,
  removeOrder,
  restoreDeleted,
  saveGroupTemplate,
  setOrderStatus,
  undoDelete,
  updateGroups,
  updateItem,
  updateOrderMeta,
  upsertMaterial
} from '@features/purchase/main/purchaseRepo'
import { handle } from '@main/ipc/registerIpc'

const idSchema = z.string().trim().min(1, '缺少 ID').max(80)
const text = (max: number): z.ZodString => z.string().trim().min(1).max(max)

const materialQuerySchema = z
  .object({
    keyword: z.string().max(120).optional(),
    towerModel: z.string().max(60).optional(),
    category: z.string().max(30).optional()
  })
  .optional()

const materialSchema = z.object({
  category: text(30),
  towerModel: text(60),
  spec: text(120),
  unit: z.string().max(10).optional(),
  qtyPerTower: z.number().min(0).max(100000).nullable().optional(),
  name: z.string().max(120).optional(),
  note: z.string().max(300).optional(),
  source: z.string().max(60).optional()
})

const statusSchema = z.enum(['draft', 'confirmed', 'history'])

const sourceSchema = z.enum(['template', 'history', 'library', 'contract', 'ai', 'manual'])

const itemSchema = z.object({
  orderId: idSchema,
  category: text(30),
  name: text(120),
  spec: text(120),
  unit: z.string().max(10).optional(),
  qty: z.number().min(0).max(1000000).optional(),
  sourceKind: sourceSchema.optional(),
  note: z.string().max(300).optional(),
  materialId: z.string().max(80).optional()
})

const itemPatchSchema = z.object({
  id: idSchema,
  category: z.string().trim().min(1).max(40).optional(),
  qty: z.number().min(0).max(1000000).optional(),
  spec: z.string().max(120).optional(),
  name: z.string().max(120).optional(),
  unit: z.string().max(10).nullable().optional(),
  note: z.string().max(300).nullable().optional(),
  conflict: z.string().max(300).nullable().optional(),
  sourceKind: sourceSchema.optional()
})

/** 导出前能一眼看出的问题：规格空、数量 0、组件没有明细；只提示，不拦着导出 */
function collectExportIssues(detail: PurchaseOrderDetail): string[] {
  const issues: string[] = []
  const nameOf = new Map(detail.groups.map((group) => [group.key, group.name]))
  for (const item of detail.items) {
    const group = nameOf.get(item.category) ?? item.category
    if (!item.spec.trim()) issues.push(`${group}：有一行规格为空（${item.name}）`)
    if (item.qty <= 0) issues.push(`${group}：${item.spec || item.name} 数量是 ${item.qty}`)
  }
  for (const group of detail.groups) {
    if (!detail.items.some((item) => item.category === group.key)) issues.push(`组件「${group.name}」没有明细`)
  }
  return issues
}

export function registerPurchaseIpc(): void {
  handle(CHANNELS.material.list, materialQuerySchema, (query): Material[] => listMaterials(query ?? {}))
  handle(CHANNELS.material.models, z.undefined(), (): string[] => listMaterialModels())
  handle(CHANNELS.material.upsert, materialSchema, (input): Material => upsertMaterial(input))
  handle(CHANNELS.material.remove, idSchema, (id): void => removeMaterial(id))

  handle(CHANNELS.purchase.list, z.undefined(), (): PurchaseOrder[] => listOrders())
  handle(CHANNELS.purchase.detail, idSchema, (id): PurchaseOrderDetail => getOrderDetail(id))
  handle(CHANNELS.purchase.create, z.object({
    model: text(60),
    customer: z.string().max(120).optional(),
    towerQty: z.number().min(0).max(1000).optional(),
    note: z.string().max(300).optional(),
    sourceFiles: z.array(z.string().min(1).max(500)).max(20).optional()
  }), (input): PurchaseOrderDetail => createOrder(input))
  handle(CHANNELS.purchase.remove, idSchema, (id): void => removeOrder(id))
  handle(CHANNELS.purchase.setStatus, z.object({ id: idSchema, status: statusSchema }), (input): PurchaseOrder =>
    setOrderStatus(input.id, input.status)
  )
  handle(
    CHANNELS.purchase.updateMeta,
    z.object({
      id: idSchema,
      model: z.string().trim().min(1, '型号不能为空').max(40).optional(),
      customer: z.string().max(120).nullable().optional(),
      towerQty: z.number().min(0).max(1000).optional(),
      note: z.string().max(500).nullable().optional(),
      shipDate: z.string().max(40).nullable().optional(),
      shipAddress: z.string().max(200).nullable().optional(),
      contactPhone: z.string().max(60).nullable().optional(),
      orderDate: z.string().max(40).nullable().optional()
    }),
    (patch): PurchaseOrder => updateOrderMeta(patch)
  )
  handle(CHANNELS.purchase.addItem, itemSchema, (input): PurchaseItem => addItem(input))
  handle(CHANNELS.purchase.updateItem, itemPatchSchema, (patch): PurchaseItem => updateItem(patch))
  handle(CHANNELS.purchase.removeItem, idSchema, (id): void => removeItem(id))
  handle(
    CHANNELS.purchase.moveItem,
    z.object({ id: idSchema, dir: z.enum(['up', 'down']) }),
    (input): void => moveItem(input.id, input.dir)
  )
  handle(
    CHANNELS.purchase.moveItemTo,
    z.object({ id: idSchema, targetId: idSchema }),
    (input): void => moveItemTo(input.id, input.targetId)
  )
  handle(
    CHANNELS.purchase.saveGroupTemplate,
    z.object({ groups: z.array(z.object({ key: text(40), name: text(20) })).min(1).max(40) }),
    (input): PurchaseGroup[] => saveGroupTemplate(input.groups)
  )
  handle(
    CHANNELS.purchase.updateGroups,
    z.object({
      orderId: idSchema,
      groups: z.array(z.object({ key: text(40), name: text(20) })).min(1).max(40)
    }),
    (input): PurchaseGroup[] => updateGroups(input.orderId, input.groups)
  )
  handle(
    CHANNELS.purchase.removeGroup,
    z.object({ orderId: idSchema, key: text(40) }),
    (input): void => removeGroup(input.orderId, input.key)
  )
  handle(
    CHANNELS.purchase.undoDelete,
    z.undefined(),
    (): PurchaseUndoResult | null => undoDelete()
  )
  handle(
    CHANNELS.purchase.redoDelete,
    z.undefined(),
    (): PurchaseUndoResult | null => redoDelete()
  )
  handle(CHANNELS.purchase.listDeleted, z.undefined(), (): PurchaseDeletedEntry[] => listDeleted())
  handle(
    CHANNELS.purchase.restoreDeleted,
    z.object({ kind: z.enum(['order', 'item']), id: idSchema }),
    (input): void => restoreDeleted(input.kind, input.id)
  )
  handle(
    CHANNELS.purchase.purgeDeleted,
    z.object({ kind: z.enum(['order', 'item']), id: idSchema }),
    (input): void => purgeDeleted(input.kind, input.id)
  )
  handle(CHANNELS.purchase.generateDraft, idSchema, (id): PurchaseOrderDetail => generateDraft(id))

  // 选合同/技术方案，按规则识别型号与台数（离线，不调外部模型）
  handle(CHANNELS.purchase.analyzeFiles, z.undefined(), async (): Promise<AnalysisCandidate | null> => {
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const picked = await dialog.showOpenDialog(window, {
      title: '选择合同或技术方案',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '合同 / 技术方案', extensions: ['pdf', 'doc', 'docx', 'xlsx', 'xlsm', 'txt', 'jpg', 'jpeg', 'png'] },
        { name: '全部文件', extensions: ['*'] }
      ]
    })
    if (picked.canceled || picked.filePaths.length === 0) return null
    const candidate = await analyzeFiles(picked.filePaths)
    recordAnalysisRun(picked.filePaths.join(';'), candidate.model, candidate.notes.join('；'))
    return candidate
  })

  // 按模板导出 xlsx：先检查空规格/零数量/空组件，再让用户选保存位置，导完直接打开
  handle(CHANNELS.purchase.exportXlsx, idSchema, async (id): Promise<string | null> => {
    const detail = getOrderDetail(id)
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const issues = collectExportIssues(detail)
    if (issues.length > 0) {
      const shown = issues.slice(0, 12).join('\n') + (issues.length > 12 ? `\n…等 ${issues.length} 项` : '')
      const answer = await dialog.showMessageBox(window, {
        type: 'warning',
        title: '导出前检查',
        message: `这张单有 ${issues.length} 处需要确认`,
        detail: shown,
        buttons: ['返回修改', '仍然导出'],
        defaultId: 0,
        cancelId: 0
      })
      if (answer.response === 0) return null
    }
    const defaultName = `${detail.order.model.replace(/[\\/:*?"<>|]/g, '_')}-配置表-${detail.order.code}.xlsx`
    const picked = await dialog.showSaveDialog(window, {
      title: '导出采购配置表',
      defaultPath: defaultName,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    })
    if (picked.canceled || !picked.filePath) return null
    const saved = await exportOrderFile(id, picked.filePath)
    void shell.openPath(saved)
    return saved
  })
}
