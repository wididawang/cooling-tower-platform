import { BrowserWindow, dialog, shell } from 'electron'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type {
  AnalysisCandidate,
  Material,
  MaterialCard,
  MaterialCardDeleted,
  MaterialExportResult,
  MaterialImportResult,
  PurchaseDeletedEntry,
  PurchaseGroup,
  PurchaseItem,
  PurchaseOrder,
  PurchaseOrderDetail,
  PurchaseUndoResult
} from '@shared/types'
import { checkDraftReady, generateDraft } from '@features/purchase/main/purchaseService'
import { exportOrderFile } from '@features/purchase/main/purchaseExport'
import { analyzeFiles } from '@features/purchase/main/purchaseAnalyze'
import {
  exportAllCards,
  exportCard,
  getMaterialExportDir,
  pickAndImport,
  pickMaterialExportDir
} from '@features/purchase/main/materialTransfer'
import { recordAnalysisRun } from '@features/purchase/main/purchaseRepo'
import {
  addItem,
  createMaterialCard,
  createOrder,
  copyMaterialCard,
  getOrderDetail,
  listMaterialCards,
  listDeletedMaterialCards,
  listMaterials,
  listMaterialModels,
  listDeleted,
  listOrders,
  moveItem,
  moveItemTo,
  purgeDeleted,
  purgeMaterialCard,
  redoDelete,
  clearUndo,
  renameMaterialCard,
  removeGroup,
  removeItem,
  removeMaterial,
  removeMaterialCard,
  removeOrder,
  restoreDeleted,
  restoreMaterialCard,
  saveGroupTemplate,
  setMaterialCardCategoryOrder,
  setMaterialCardKind,
  setOrderStatus,
  undoDelete,
  updateGroups,
  updateItem,
  updateMaterial,
  updateOrderMeta,
  upsertMaterial
} from '@features/purchase/main/purchaseRepo'
import { handle } from '@main/ipc/registerIpc'

const idSchema = z.string().trim().min(1, '缺少 ID').max(80)
const text = (max: number): z.ZodString => z.string().trim().min(1).max(max)

const materialQuerySchema = z
  .object({
    cardId: z.string().max(80).optional(),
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
  source: z.string().max(60).optional(),
  strict: z.boolean().optional()
})

const materialUpdateSchema = z.object({
  id: idSchema,
  category: z.string().trim().min(1).max(30).optional(),
  spec: z.string().trim().min(1).max(120).optional(),
  unit: z.string().max(10).optional(),
  qtyPerTower: z.number().min(0).max(100000).nullable().optional(),
  note: z.string().max(300).optional()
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
  handle(CHANNELS.material.update, materialUpdateSchema, (input): Material => updateMaterial(input))
  handle(CHANNELS.material.remove, idSchema, (id): void => removeMaterial(id))
  handle(CHANNELS.material.cards, z.undefined(), (): MaterialCard[] => listMaterialCards())
  handle(
    CHANNELS.material.createCard,
    z.object({
      towerModel: text(60),
      kind: z.enum(['open', 'closed']).optional(),
      note: z.string().max(300).optional()
    }),
    (input): MaterialCard => createMaterialCard(input)
  )
  handle(
    CHANNELS.material.copyCard,
    z.object({ fromModel: text(60), toModel: text(60) }),
    (input): MaterialCard => copyMaterialCard(input)
  )
  handle(
    CHANNELS.material.renameCard,
    z.object({ id: idSchema, towerModel: text(60) }),
    (input): MaterialCard => renameMaterialCard(input.id, input.towerModel)
  )
  handle(
    CHANNELS.material.setCardKind,
    z.object({ id: idSchema, kind: z.enum(['open', 'closed']) }),
    (input): MaterialCard => setMaterialCardKind(input.id, input.kind)
  )
  handle(
    CHANNELS.material.setCardCategoryOrder,
    z.object({ id: idSchema, order: z.array(text(40)).max(60) }),
    (input): MaterialCard => setMaterialCardCategoryOrder(input.id, input.order)
  )
  handle(CHANNELS.material.removeCard, idSchema, (id): void => removeMaterialCard(id))
  handle(CHANNELS.material.deletedCards, z.undefined(), (): MaterialCardDeleted[] => listDeletedMaterialCards())
  handle(CHANNELS.material.restoreCard, idSchema, (id): void => restoreMaterialCard(id))
  handle(CHANNELS.material.purgeCard, idSchema, (id): void => purgeMaterialCard(id))

  // 单台用料 Excel：每张卡一个文件，存到自定义目录；导入按文件名找同名卡
  handle(CHANNELS.material.exportDir, z.undefined(), (): string => getMaterialExportDir())
  handle(CHANNELS.material.pickExportDir, z.undefined(), (): Promise<string | null> => pickMaterialExportDir())
  handle(
    CHANNELS.material.exportCard,
    z.object({ towerModel: text(60) }),
    (input): Promise<MaterialExportResult> => exportCard(input.towerModel)
  )
  handle(CHANNELS.material.exportAll, z.undefined(), (): Promise<MaterialExportResult> => exportAllCards())
  handle(
    CHANNELS.material.importFiles,
    z.undefined(),
    (): Promise<MaterialImportResult | null> => pickAndImport()
  )

  handle(CHANNELS.purchase.list, z.undefined(), (): PurchaseOrder[] => listOrders())
  handle(CHANNELS.purchase.detail, idSchema, (id): PurchaseOrderDetail => getOrderDetail(id))
  handle(CHANNELS.purchase.create, z.object({
    model: text(60),
    customer: z.string().max(120).optional(),
    towerQty: z.number().int('台数只能填整数').min(1, '台数至少 1 台').max(1000).optional(),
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
      towerQty: z.number().int('台数只能填整数').min(1, '台数至少 1 台').max(1000).optional(),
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
    z.object({ orderId: idSchema }),
    (input): PurchaseUndoResult | null => undoDelete(input.orderId)
  )
  handle(
    CHANNELS.purchase.redoDelete,
    z.object({ orderId: idSchema }),
    (input): PurchaseUndoResult | null => redoDelete(input.orderId)
  )
  handle(CHANNELS.purchase.clearUndo, z.object({ orderId: idSchema }), (input): void => clearUndo(input.orderId))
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
  // 建单前预检：型号有没有卡、卡里有没有填数量，避免建出一张生成不了的空单
  handle(
    CHANNELS.purchase.checkDraft,
    z.object({ model: text(60) }),
    (input): { cardModel: string; rowCount: number } => checkDraftReady(input.model)
  )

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
