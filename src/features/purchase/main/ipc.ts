import { BrowserWindow, dialog, shell } from 'electron'
import { mkdirSync, readdirSync, statSync } from 'fs'
import path from 'path'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type {
  AnalysisCandidate,
  AnalysisProgress,
  CardMaterialImportResult,
  DraftPreview,
  Material,
  MaterialCard,
  MaterialCardDeleted,
  MaterialCleanupResult,
  MaterialExportResult,
  MaterialImportResult,
  MaterialOldExportsResult,
  PurchaseDeletedEntry,
  PurchaseGroup,
  PurchaseItem,
  PurchaseOrder,
  PurchaseOrderDetail,
  PurchaseExportResult,
  PurchaseUndoResult
} from '@shared/types'
import type { OrderMaterialParseResult } from '@features/purchase/types'
import {
  checkDraftReady,
  createMultiOrderFromPreview,
  createOrderFromPreview,
  generateDraft,
  generateTowerDraft,
  previewDraft
} from '@features/purchase/main/purchaseService'
import { exportOrderFile, exportOrderToDir } from '@features/purchase/main/purchaseExport'
import { importCadForModel, listCadCandidates, pickCadFiles } from '@features/purchase/main/purchaseCad'
import { analyzeFiles } from '@features/purchase/main/purchaseAnalyze'
import { readOrderMaterialSheet } from '@features/purchase/main/materialExcel'
import {
  cleanupOldMaterialExports,
  exportAllCards,
  exportCard,
  getMaterialExportDir,
  listOldMaterialExports,
  openMaterialExportDir,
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
  importCardMaterials,
  listMaterialCards,
  listDeletedMaterialCards,
  listMaterials,
  listMaterialModels,
  listDeleted,
  listOrders,
  moveItem,
  moveItemTo,
  purgeDeleted,
  purgeAllDeleted,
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
import { AppError } from '@main/utils/result'
import { getSettings } from '@features/settings/main/settingsService'

const idSchema = z.string().trim().min(1, '缺少 ID').max(80)
const text = (max: number): z.ZodString => z.string().trim().min(1).max(max)
const groupSchema = z.object({
  key: text(60),
  name: text(60),
  note: z.string().trim().max(500).nullable().optional()
})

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

/** 多塔型订单导出前的硬拦截：某个塔型的材料还是按旧台数算的，就不许出文件 */
function collectTowerExportBlockers(detail: PurchaseOrderDetail): string[] {
  if (detail.order.towers.length <= 1) return []
  const blockers: string[] = []
  for (const tower of detail.order.towers) {
    const items = detail.items.filter((item) => item.towerModel === tower.model)
    if (items.length === 0) {
      blockers.push(`塔型「${tower.model}」还没有材料行`)
      continue
    }
    if (tower.draftQty === undefined) {
      blockers.push(`塔型「${tower.model}」还没有按单台用料生成过材料，台数 ${tower.qty} 台`)
      continue
    }
    if (tower.draftQty !== tower.qty) {
      blockers.push(`塔型「${tower.model}」台数已改成 ${tower.qty} 台，材料还是按 ${tower.draftQty} 台算的`)
    }
  }
  return blockers
}

/** 能识别的合同 / 技术方案后缀：和选择文件框保持一套 */
const CONTRACT_EXTS = new Set(['.pdf', '.doc', '.docx', '.xlsx', '.xlsm', '.txt', '.jpg', '.jpeg', '.png', '.bmp'])
const MAX_ANALYZE_FILES = 20

/**
 * 拖进来的可能是一个文件夹（里面装着合同和技术方案），展开成文件列表。
 * 只读一层，不递归翻整个盘；读不了的目录直接跳过，不让整次识别失败。
 */
function expandContractPaths(paths: string[]): string[] {
  const files: string[] = []
  for (const raw of paths) {
    const value = raw.trim()
    if (!value) continue
    const isDir = (() => {
      try {
        return statSync(value).isDirectory()
      } catch {
        return false
      }
    })()
    if (!isDir) {
      files.push(value)
      continue
    }
    try {
      for (const name of readdirSync(value)) {
        if (!CONTRACT_EXTS.has(path.extname(name).toLowerCase())) continue
        files.push(path.join(value, name))
      }
    } catch {
      // 目录读不了（无权限 / 已被移走）就当没拖这一项
    }
  }
  return files.slice(0, MAX_ANALYZE_FILES)
}

/**
 * 识别进度只发给当前窗口；窗口已关 / 已销毁时静默丢弃，绝不能因为发进度把识别弄失败。
 */
function sendAnalysisProgress(progress: AnalysisProgress): void {
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  try {
    if (window && !window.isDestroyed()) window.webContents.send(CHANNELS.purchase.analyzeProgress, progress)
  } catch {
    /* 忽略 */
  }
}

export function registerPurchaseIpc(): void {
  handle(CHANNELS.material.list, materialQuerySchema, (query): Material[] => listMaterials(query ?? {}))
  handle(CHANNELS.material.models, z.undefined(), (): string[] => listMaterialModels())
  handle(CHANNELS.material.upsert, materialSchema, (input): Material => upsertMaterial(input))
  handle(CHANNELS.material.update, materialUpdateSchema, (input): Material => updateMaterial(input))
  handle(CHANNELS.material.remove, idSchema, (id): void => removeMaterial(id))
  handle(
    CHANNELS.material.importCardMaterials,
    z.object({
      cardId: idSchema,
      mode: z.enum(['append', 'replace']),
      sourceName: z.string().trim().max(80).optional(),
      rows: z
        .array(
          z.object({
            category: text(30),
            spec: text(120),
            unit: text(10),
            qtyPerTower: z.number().min(0).max(1000000).nullable(),
            note: z.string().max(300).nullable().optional()
          })
        )
        .min(1, '没有可导入的物料行')
        .max(500, '一次最多导入 500 行')
    }),
    (input): CardMaterialImportResult => importCardMaterials(input)
  )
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
  handle(CHANNELS.material.copyCard, z.object({ fromModel: text(60), toModel: text(60) }), (input): MaterialCard =>
    copyMaterialCard(input)
  )
  handle(CHANNELS.material.renameCard, z.object({ id: idSchema, towerModel: text(60) }), (input): MaterialCard =>
    renameMaterialCard(input.id, input.towerModel)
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
  handle(CHANNELS.material.openExportDir, z.undefined(), (): Promise<void> => openMaterialExportDir())
  handle(CHANNELS.material.pickExportDir, z.undefined(), (): Promise<string | null> => pickMaterialExportDir())
  handle(CHANNELS.material.exportCard, z.object({ towerModel: text(60) }), (input): Promise<MaterialExportResult> =>
    exportCard(input.towerModel)
  )
  handle(CHANNELS.material.exportAll, z.undefined(), (): Promise<MaterialExportResult> => exportAllCards())
  handle(
    CHANNELS.material.oldExports,
    z.object({
      keepFiles: z.array(z.string().min(1).max(500)).max(100),
      models: z.array(text(60)).max(100).nullable()
    }),
    (input): Promise<MaterialOldExportsResult> => listOldMaterialExports(input)
  )
  handle(
    CHANNELS.material.cleanupOldExports,
    z.object({
      keepFiles: z.array(z.string().min(1).max(500)).max(100),
      files: z.array(z.string().min(1).max(260)).max(100)
    }),
    (input): Promise<MaterialCleanupResult> => cleanupOldMaterialExports(input.keepFiles, input.files)
  )
  handle(CHANNELS.material.importFiles, z.undefined(), (): Promise<MaterialImportResult | null> => pickAndImport())

  handle(CHANNELS.purchase.list, z.undefined(), (): PurchaseOrder[] => listOrders())
  handle(CHANNELS.purchase.detail, idSchema, (id): PurchaseOrderDetail => getOrderDetail(id))
  handle(
    CHANNELS.purchase.create,
    z.object({
      model: text(60),
      customer: z.string().max(120).optional(),
      projectId: z.string().max(80).nullable().optional(),
      towerQty: z.number().int('台数只能填整数').min(1, '台数至少 1 台').max(1000).optional(),
      note: z.string().max(300).optional(),
      sourceFiles: z.array(z.string().min(1).max(500)).max(20).optional()
    }),
    (input): PurchaseOrderDetail => createOrder(input), { syncNotification: true }
  )
  handle(CHANNELS.purchase.remove, idSchema, (id): void => removeOrder(id), { syncNotification: true })
  handle(CHANNELS.purchase.setStatus, z.object({ id: idSchema, status: statusSchema }), (input): PurchaseOrder =>
    setOrderStatus(input.id, input.status), { syncNotification: true }
  )
  handle(
    CHANNELS.purchase.updateMeta,
    z.object({
      id: idSchema,
      model: z.string().trim().min(1, '型号不能为空').max(40).optional(),
      customer: z.string().max(120).nullable().optional(),
      projectId: z.string().max(80).nullable().optional(),
      towerQty: z.number().int('台数只能填整数').min(1, '台数至少 1 台').max(1000).optional(),
      towers: z
        .array(z.object({ model: text(60), qty: z.number().int().min(1).max(1000) }))
        .min(2)
        .max(20)
        .optional(),
      note: z.string().max(500).nullable().optional(),
      shipDate: z.string().max(40).nullable().optional(),
      shipAddress: z.string().max(200).nullable().optional(),
      contactPhone: z.string().max(60).nullable().optional(),
      orderDate: z.string().max(40).nullable().optional()
    }),
    (patch): PurchaseOrder => updateOrderMeta(patch), { syncNotification: true }
  )
  handle(CHANNELS.purchase.addItem, itemSchema, (input): PurchaseItem => addItem(input), { syncNotification: true })
  handle(CHANNELS.purchase.updateItem, itemPatchSchema, (patch): PurchaseItem => updateItem(patch), { syncNotification: true })
  handle(CHANNELS.purchase.removeItem, idSchema, (id): void => removeItem(id), { syncNotification: true })
  handle(CHANNELS.purchase.moveItem, z.object({ id: idSchema, dir: z.enum(['up', 'down']) }), (input): void =>
    moveItem(input.id, input.dir), { syncNotification: true }
  )
  handle(CHANNELS.purchase.moveItemTo, z.object({ id: idSchema, targetId: idSchema }), (input): void =>
    moveItemTo(input.id, input.targetId), { syncNotification: true }
  )
  handle(
    CHANNELS.purchase.saveGroupTemplate,
    z.object({
      groups: z
        .array(z.object({ key: text(40), name: text(20), note: z.string().trim().max(500).nullable().optional() }))
        .min(1)
        .max(40)
    }),
    (input): PurchaseGroup[] => saveGroupTemplate(input.groups), { syncNotification: true }
  )
  handle(
    CHANNELS.purchase.updateGroups,
    z.object({
      orderId: idSchema,
      groups: z
        .array(z.object({ key: text(40), name: text(20), note: z.string().trim().max(500).nullable().optional() }))
        .min(1)
        .max(40)
    }),
    (input): PurchaseGroup[] => updateGroups(input.orderId, input.groups), { syncNotification: true }
  )
  handle(CHANNELS.purchase.removeGroup, z.object({ orderId: idSchema, key: text(40) }), (input): void =>
    removeGroup(input.orderId, input.key), { syncNotification: true }
  )
  handle(CHANNELS.purchase.undoDelete, z.object({ orderId: idSchema }), (input): PurchaseUndoResult | null =>
    undoDelete(input.orderId), { syncNotification: true }
  )
  handle(CHANNELS.purchase.redoDelete, z.object({ orderId: idSchema }), (input): PurchaseUndoResult | null =>
    redoDelete(input.orderId), { syncNotification: true }
  )
  handle(CHANNELS.purchase.clearUndo, z.object({ orderId: idSchema }), (input): void => clearUndo(input.orderId), { syncNotification: true })
  handle(CHANNELS.purchase.listDeleted, z.undefined(), (): PurchaseDeletedEntry[] => listDeleted())
  handle(CHANNELS.purchase.restoreDeleted, z.object({ kind: z.enum(['order', 'item']), id: idSchema }), (input): void =>
    restoreDeleted(input.kind, input.id), { syncNotification: true }
  )
  handle(CHANNELS.purchase.purgeDeleted, z.object({ kind: z.enum(['order', 'item']), id: idSchema }), (input): void =>
    purgeDeleted(input.kind, input.id), { syncNotification: true }
  )
  handle(CHANNELS.purchase.purgeAllDeleted, z.undefined(), (): { orders: number; items: number } => purgeAllDeleted(), { syncNotification: true })
  handle(
    CHANNELS.purchase.generateDraft,
    z.object({
      id: idSchema,
      plan: z
        .object({
          rows: z
            .array(
              z.object({
                category: z.string().trim().max(40),
                name: z.string().max(120).optional(),
                spec: z.string().max(200),
                unit: z.string().max(20),
                qty: z.number().min(0).max(1000000),
                note: z.string().max(120).optional(),
                evidence: z.string().max(200).optional()
              })
            )
            .max(300)
            .optional(),
          inventoryUse: z
            .array(z.object({ itemId: idSchema, qty: z.number().min(0.001, '使用数量要大于 0').max(1000000) }))
            .max(100)
            .optional()
        })
        .optional()
    }),
    (input): PurchaseOrderDetail => generateDraft(input.id, input.plan), { syncNotification: true }
  )
  handle(
    CHANNELS.purchase.generateTowerDraft,
    z.object({ id: idSchema, towerModel: text(60) }),
    (input): PurchaseOrderDetail => generateTowerDraft(input.id, input.towerModel), { syncNotification: true }
  )
  // 建单前预检：型号有没有卡、卡里有没有填数量，避免建出一张生成不了的空单
  handle(
    CHANNELS.purchase.checkDraft,
    z.object({ model: text(60) }),
    (input): { cardModel: string; rowCount: number } => checkDraftReady(input.model)
  )

  // 选合同/技术方案，按规则识别型号与台数；勾了联网识别就走在线模型，失败保留本机结果
  handle(CHANNELS.purchase.analyzeFiles, z.boolean().optional(), async (online): Promise<AnalysisCandidate | null> => {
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
    try {
      sendAnalysisProgress({ percent: 0, label: '正在准备识别…' })
      const candidate = await analyzeFiles(picked.filePaths, { online, onProgress: sendAnalysisProgress })
      recordAnalysisRun(picked.filePaths.join(';'), candidate.model, candidate.notes.join('；'))
      return candidate
    } finally {
      sendAnalysisProgress({ percent: 100, label: '识别结束' })
    }
  })

  // 拖入的文件路径直接识别；拖进文件夹时展开成里面的合同 / 技术方案
  handle(
    CHANNELS.purchase.analyzePaths,
    z.object({
      paths: z.array(z.string().trim().min(1).max(500)).min(1, '没有拿到文件路径').max(200),
      online: z.boolean().optional()
    }),
    async (input): Promise<AnalysisCandidate> => {
      sendAnalysisProgress({ percent: 0, label: '正在准备识别…' })
      const expanded = expandContractPaths(input.paths)
      if (expanded.length === 0) {
        sendAnalysisProgress({ percent: 100, label: '没有可识别的文件' })
        throw new AppError('拖进来的文件夹里没有能识别的合同 / 技术方案')
      }
      try {
        const candidate = await analyzeFiles(expanded, { online: input.online, onProgress: sendAnalysisProgress })
        recordAnalysisRun(expanded.join(';'), candidate.model, candidate.notes.join('；'))
        return candidate
      } finally {
        sendAnalysisProgress({ percent: 100, label: '识别结束' })
      }
    }
  )

  // 建单前试算：界面把它铺成清单确认窗口，这一步不写库
  handle(
    CHANNELS.purchase.previewDraft,
    z.object({ model: text(60), towerQty: z.number().int('台数只能填整数').min(1, '台数至少 1 台').max(1000) }),
    (input): DraftPreview => previewDraft(input.model, input.towerQty)
  )

  // 用户确认清单后一次性建单 + 写明细；带 rows 就按确认窗里手改后的行存（只影响本单）
  handle(
    CHANNELS.purchase.createFromPreview,
    z.object({
      model: text(60),
      customer: z.string().max(120).optional(),
      projectId: z.string().max(80).nullable().optional(),
      towerQty: z.number().int('台数只能填整数').min(1, '台数至少 1 台').max(1000),
      note: z.string().max(300).optional(),
      sourceFiles: z.array(z.string().min(1).max(500)).max(20).optional(),
      rows: z
        .array(
          z.object({
            category: z.string().trim().max(40),
            name: z.string().max(120).optional(),
            spec: z.string().max(200),
            unit: z.string().max(20),
            qty: z.number().min(0.001, '数量要大于 0').max(1000000),
            note: z.string().max(120).optional(),
            evidence: z.string().max(200).optional()
          })
        )
        .max(300)
        .optional(),
      inventoryUse: z
        .array(z.object({ itemId: idSchema, qty: z.number().min(0.001, '使用数量要大于 0').max(1000000) }))
        .max(100)
        .optional(),
      groups: z.array(groupSchema).max(40).optional()
    }),
    (input): PurchaseOrderDetail => createOrderFromPreview(input), { syncNotification: true }
  )

  // 多塔型合并订单：一张单号，明细按 towerModel 分开；导出时每台塔各一份 Excel
  handle(
    CHANNELS.purchase.createMultiFromPreview,
    z.object({
      model: text(120),
      customer: z.string().max(120).optional(),
      projectId: z.string().max(80).nullable().optional(),
      towerQty: z.number().int().min(1).max(1000),
      towers: z
        .array(z.object({ model: text(60), qty: z.number().int().min(1).max(1000) }))
        .min(2)
        .max(20),
      note: z.string().max(300).optional(),
      sourceFiles: z.array(z.string().min(1).max(500)).max(20).optional(),
      rows: z
        .array(
          z.object({
            category: z.string().trim().max(40),
            name: z.string().max(120).optional(),
            spec: z.string().max(200),
            unit: z.string().max(20),
            qty: z.number().min(0.001, '数量要大于 0').max(1000000),
            towerModel: text(60),
            note: z.string().max(120).optional(),
            evidence: z.string().max(200).optional()
          })
        )
        .min(1)
        .max(600),
      groups: z.array(groupSchema).max(40).optional()
    }),
    (input): PurchaseOrderDetail => createMultiOrderFromPreview(input), { syncNotification: true }
  )

  // 存到设置里的采购清单目录：建「塔型+单位+台数+日期」子文件夹，放 Excel、合同/方案、选中 CAD
  handle(
    CHANNELS.purchase.exportToDir,
    z.object({
      id: idSchema,
      cadFiles: z.array(z.string().max(4096)).max(50).optional()
    }),
    async (input): Promise<PurchaseExportResult> => {
      const blockers = collectTowerExportBlockers(getOrderDetail(input.id))
      if (blockers.length > 0) {
        throw new AppError(`导出已拦下：\n${blockers.join('\n')}\n请到对应塔型页签点「按当前台数重算」后再导出`)
      }
      const saved = await exportOrderToDir(input.id, input.cadFiles ?? [])
      void shell.openPath(saved.dir)
      return saved
    }
  )

  // 按塔型调「冷却塔项目文件 → CAD 图纸」里登记的文件，给确认窗弹选择用
  handle(CHANNELS.purchase.cadCandidates, z.object({ model: z.string().max(80) }), (input) =>
    listCadCandidates(input.model)
  )

  // 确认窗直接拖入 CAD：识别 dwg/dxf 后复制入库并登记到当前塔型卡片
  handle(
    CHANNELS.purchase.importCadForModel,
    z.object({
      model: z.string().trim().min(1, '缺少塔型').max(80),
      paths: z.array(z.string().trim().min(1).max(500)).min(1).max(100)
    }),
    (input) => importCadForModel(input.model, input.paths), { syncNotification: true }
  )

  // 卡片里没有时手动挑 CAD，返回绝对路径给确认窗
  handle(CHANNELS.purchase.pickCadFiles, z.undefined(), () => pickCadFiles())

  // 读客户拖入的 Excel 材料表：放宽表头识别，返回单台用量行 + 警告
  handle(
    CHANNELS.purchase.readMaterialExcel,
    z.object({ file: z.string().trim().min(1, '缺少文件路径').max(500) }),
    (input): Promise<OrderMaterialParseResult> => readOrderMaterialSheet(input.file)
  )

  // 只打开保存目录；目录删了会自动重建，避免按钮点了没反应
  handle(CHANNELS.purchase.openExportDir, z.undefined(), async (): Promise<{ dir: string }> => {
    const dir = getSettings().purchaseExportDir
    mkdirSync(dir, { recursive: true })
    const error = await shell.openPath(dir)
    if (error) throw new AppError(`打不开采购清单目录：${error}`)
    return { dir }
  })

  // 按模板导出 xlsx：先检查空规格/零数量/空组件，再让用户选保存位置，导完直接打开
  handle(CHANNELS.purchase.exportXlsx, idSchema, async (id): Promise<string | null> => {
    const detail = getOrderDetail(id)
    const blockers = collectTowerExportBlockers(detail)
    if (blockers.length > 0) {
      throw new AppError(`导出已拦下：\n${blockers.join('\n')}\n请到对应塔型页签点「按当前台数重算」后再导出`)
    }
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
    if (detail.order.towers.length > 1) {
      // 合并订单：每台塔一份独立 Excel，放在用户选的同一个文件夹里
      const pickedDir = await dialog.showOpenDialog(window, {
        title: '选择塔型 Excel 保存文件夹',
        properties: ['openDirectory', 'createDirectory']
      })
      if (pickedDir.canceled || !pickedDir.filePaths[0]) return null
      const dir = pickedDir.filePaths[0]
      for (const tower of detail.order.towers) {
        const name = `${tower.model.replace(/[\\/:*?"<>|]/g, '_')}-配置表-${detail.order.code}.xlsx`
        await exportOrderFile(id, path.join(dir, name), tower)
      }
      void shell.openPath(dir)
      return dir
    }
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
