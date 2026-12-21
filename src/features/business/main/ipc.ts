import { z } from 'zod'
import { BrowserWindow, dialog } from 'electron'
import { readFileSync, writeFileSync } from 'fs'
import { CHANNELS } from '@shared/channels'
import { handle } from '@main/ipc/registerIpc'
import {
  getNotificationRules,
  getUnreadNotificationCount,
  listNotifications,
  listNotificationSyncLogs,
  saveNotificationRules,
  setNotificationMuted,
  setNotificationRead,
  snoozeNotification,
  syncNotifications
} from '@features/business/main/notificationsRepo'
import { listFavorites, listRecentViews, recordRecentView, toggleFavorite } from '@features/business/main/favoritesRepo'
import { listInboxAttachments, openInboxAttachment, pickInboxFiles } from '@features/business/main/inboxFiles'
import {
  createReservation,
  createStocktake,
  generateTaskFromMilestone,
  getRequirement,
  listAllWorkOrderEvents,
  listDeliverables,
  listEquipment,
  listInventorySafety,
  listKitProjects,
  listMilestones,
  listPurchaseTrackings,
  listQualityEvents,
  listQualityInspections,
  listQuotes,
  listRequirements,
  linkRequirementProject,
  listReservations,
  listStocktakes,
  listSuppliers,
  getEventActionStats,
  getWorkOrderEventStats,
  listWorkOrderEvents,
  listWorkOrders,
  receivePurchaseTracking,
  removeDeliverable,
  removeEquipment,
  removeMilestone,
  removePurchaseTracking,
  removeQualityInspection,
  removeQuote,
  removeRequirement,
  removeSupplier,
  removeWorkOrder,
  saveDeliverable,
  saveEquipment,
  saveMilestone,
  savePurchaseTracking,
  saveQualityInspection,
  saveQuote,
  saveRequirement,
  saveSupplier,
  saveWorkOrder,
  selectQuote,
  setInventorySafety,
  setQualityStatus,
  setRequirementStatus,
  setReservationStatus,
  setWorkOrderStatus
} from '@features/business/main/closureRepo'
import {
  buildReportSummary,
  exportReportExcel,
  listEquipmentInRange,
  listQualityInspectionsInRange,
  listWorkOrdersInRange
} from '@features/business/main/reportsRepo'
import { exportAfterSalesExcel, exportQualityExcel } from '@features/business/main/ledgerExport'
import { reportDetailSchema, reportFilterSchema } from '@features/business/main/reportSchemas'
import { printAfterSalesLedger, printQualityLedger } from '@features/business/main/ledgerPrintRepo'
import { addAlias, listModels, upsertModel } from '@features/models/main/modelRepo'
import { buildModelReferenceAudit, listMergeBatches, mergeModelsAudited, previewMergeModels, rollbackMergeBatch } from '@features/models/main/modelAudit'
import { backupNow } from '@features/settings/main/backupService'
import { buildDataQualityReport } from '@features/business/main/dataQualityRepo'
import {
  buildDocumentQualityReport,
  createDocumentVersion,
  indexDocumentFulltext,
  listDocumentVersions,
  reindexPendingDocuments,
  searchDocumentsFulltext,
  setDocumentLifecycle
} from '@features/documents/main/documentsV117Repo'
import {
  backfillModelLinks,
  exportModelCandidatesCsv,
  importModelMappingsCsv,
  listModelBackfillBatches,
  rollbackModelBatch,
  scanModelCandidates,
  scanProjectModelCandidates
} from '@features/models/main/modelGovernance'
import { generateTrackingsFromOrder, listPurchaseReceipts, listReceivingDiscrepancies, receiveTrackingToInventory, reverseReceiptToInventory } from '@features/business/main/purchaseReceivingRepo'
import { listArchivedRecords, pageArchivedRecords, restoreArchivedRecord, restoreEquipmentWithWorkOrders } from '@features/business/main/archiveRepo'
import { computeBomKit } from '@features/business/main/bomKitRepo'
import { getDashboardPrefs, saveDashboardPrefs } from '@features/business/main/prefsRepo'
import { createProject } from '@features/project/main/projectService'
import {
  askAssistant,
  askAssistantV2,
  listAssistantDrafts,
  removeAssistantDraft,
  saveAssistantDraft,
  setAssistantDraftStatus
} from '@features/business/main/assistantRepo'
import { registerProductionIpc } from '@features/production/main/productionIpc'

const id = z.string().min(1).max(120)
const optText = (max: number) => z.string().max(max).nullable().optional()
const optDate = z.string().max(40).nullable().optional()
const notificationRulesSchema = z.object({
  enabled: z.boolean().optional(),
  taskOverdue: z.boolean().optional(),
  purchaseDue: z.boolean().optional(),
  lowStock: z.boolean().optional(),
  quality: z.boolean().optional(),
  service: z.boolean().optional(),
  milestone: z.boolean().optional(),
  approvalTodo: z.boolean().optional(),
  dailyDigest: z.boolean().optional(),
  weekendMute: z.boolean().optional(),
  advanceDays: z.number().int().min(0).max(60).optional(),
  snoozeHours: z.number().int().min(1).max(720).optional()
})

const milestoneSchema = z.object({
  id: id.optional(),
  projectId: id,
  title: z.string().trim().min(1).max(200),
  dueDate: optDate,
  status: z.enum(['planned', 'in_progress', 'done', 'blocked']).optional(),
  progress: z.number().int().min(0).max(100).optional(),
  riskNote: optText(1000)
})

const deliverableSchema = z.object({
  id: id.optional(),
  projectId: id,
  title: z.string().trim().min(1).max(200),
  status: z.enum(['pending', 'ready', 'delivered']).optional(),
  note: optText(1000)
})

const supplierSchema = z.object({
  id: id.optional(),
  name: z.string().trim().min(1).max(120),
  contact: optText(80),
  phone: optText(60),
  note: optText(1000)
})

const quoteSchema = z.object({
  id: id.optional(),
  supplierId: id,
  projectId: optText(120),
  materialName: z.string().trim().min(1).max(200),
  spec: optText(200),
  qty: z.number().min(0).max(1_000_000_000).optional(),
  unit: optText(40),
  unitPrice: z.number().min(0).max(1_000_000_000).nullable().optional(),
  leadDays: z.number().int().min(0).max(36500).nullable().optional(),
  validUntil: optDate,
  note: optText(1000)
})

const trackingSchema = z.object({
  id: id.optional(),
  purchaseOrderId: optText(120),
  supplierId: optText(120),
  projectId: optText(120),
  poNo: optText(120),
  materialName: z.string().trim().min(1).max(200),
  spec: optText(200),
  orderedQty: z.number().positive().max(1_000_000_000),
  receivedQty: z.number().min(0).max(1_000_000_000).optional(),
  unit: optText(40),
  unitPrice: z.number().min(0).max(1_000_000_000).nullable().optional(),
  expectedDate: optDate,
  status: z.enum(['pending', 'partial', 'received', 'delayed', 'cancelled']).optional(),
  note: optText(1000)
})

const reservationSchema = z.object({
  itemId: id,
  projectId: optText(120),
  qty: z.number().positive().max(1_000_000_000),
  note: optText(1000)
})

const requirementSchema = z.object({
  id: id.optional(),
  customerName: z.string().trim().min(1).max(160),
  projectId: optText(120),
  title: z.string().trim().min(1).max(200),
  requirementText: optText(4000),
  pendingParams: optText(2000),
  technicalNote: optText(2000),
  status: z.enum(['pending', 'reviewing', 'confirmed', 'rejected']).optional()
})

const qualitySchema = z.object({
  id: id.optional(),
  projectId: optText(120),
  title: z.string().trim().min(1).max(200),
  standardNote: optText(1000),
  plannedDate: optDate,
  measuredValue: optText(1000),
  resultNote: optText(2000),
  status: z.enum(['planned', 'in_progress', 'failed', 'rectifying', 'rechecking', 'closed']).optional()
})

const equipmentSchema = z.object({
  id: id.optional(),
  customerName: z.string().trim().min(1).max(160),
  projectId: optText(120),
  productCode: optText(120),
  serialNo: optText(120),
  installedAt: optDate,
  note: optText(1000)
})

const workOrderSchema = z.object({
  id: id.optional(),
  equipmentId: id,
  title: z.string().trim().min(1).max(200),
  issue: optText(2000),
  status: z.enum(['open', 'in_progress', 'reviewing', 'closed']).optional(),
  technician: optText(80),
  partsNote: optText(1000),
  resolution: optText(2000),
  scheduledDate: optDate,
  revisitDue: optDate,
  revisitNote: optText(1000)
})

const citationSchema = z.object({
  group: z.enum(['project', 'product', 'document', 'library', 'task', 'quality', 'requirement']),
  label: z.string().max(40),
  title: z.string().max(300),
  subtitle: z.string().max(300),
  route: z.string().max(300)
})

export function registerBusinessIpc(): void {
  registerProductionIpc()
  // 通知与偏好
  handle(CHANNELS.business.notificationSync, z.undefined(), () => syncNotifications())
  handle(CHANNELS.business.notificationSyncLogs, z.undefined(), () => listNotificationSyncLogs())
  handle(
    CHANNELS.business.notificationList,
    z.object({ status: z.enum(['all', 'unread', 'muted', 'invalid']).optional(), limit: z.number().int().min(1).max(500).optional() }).optional(),
    (filter) => listNotifications(filter ?? {})
  )
  handle(CHANNELS.business.notificationRead, z.object({ id, read: z.boolean() }), (input) => setNotificationRead(input.id, input.read))
  handle(CHANNELS.business.notificationSnooze, z.object({ id, hours: z.number().min(1).max(720) }), (input) => snoozeNotification(input.id, input.hours))
  handle(CHANNELS.business.notificationMute, z.object({ id, muted: z.boolean() }), (input) => setNotificationMuted(input.id, input.muted))
  handle(CHANNELS.business.notificationRulesGet, z.undefined(), () => getNotificationRules())
  handle(CHANNELS.business.notificationRulesSave, notificationRulesSchema, (input) => saveNotificationRules(input))
  handle(CHANNELS.business.notificationUnreadCount, z.undefined(), () => getUnreadNotificationCount())
  handle(CHANNELS.business.favoritesList, z.undefined(), () => listFavorites())
  handle(
    CHANNELS.business.favoritesToggle,
    z.object({ entityType: z.string().min(1).max(40), entityId: id, title: z.string().min(1).max(300), route: z.string().min(1).max(300) }),
    (input) => toggleFavorite(input)
  )
  handle(CHANNELS.business.recentList, z.number().int().min(1).max(50).optional(), (limit) => listRecentViews(limit ?? 12))
  handle(
    CHANNELS.business.recentRecord,
    z.object({ entityType: z.string().min(1).max(40), entityId: id, title: z.string().min(1).max(300), route: z.string().min(1).max(300) }),
    (input) => recordRecentView(input)
  )
  handle(CHANNELS.business.inboxPickFiles, z.undefined(), () => pickInboxFiles())
  handle(CHANNELS.business.inboxAttachments, id, (inboxId) => listInboxAttachments(inboxId))
  handle(CHANNELS.business.inboxOpenAttachment, id, (attachmentId) => openInboxAttachment(attachmentId))

  // 里程碑与交付
  handle(CHANNELS.business.milestoneList, z.string().max(120).optional(), (projectId) => listMilestones(projectId))
  handle(CHANNELS.business.milestoneSave, milestoneSchema, (input) => saveMilestone(input), { syncNotification: true })
  handle(CHANNELS.business.milestoneRemove, id, (milestoneId) => removeMilestone(milestoneId), { syncNotification: true })
  handle(CHANNELS.business.milestoneGenerateTask, id, (milestoneId) => generateTaskFromMilestone(milestoneId), { syncNotification: true })
  handle(CHANNELS.business.deliverableList, id, (projectId) => listDeliverables(projectId))
  handle(CHANNELS.business.deliverableSave, deliverableSchema, (input) => saveDeliverable(input), { syncNotification: true })
  handle(CHANNELS.business.deliverableRemove, id, (deliverableId) => removeDeliverable(deliverableId), { syncNotification: true })

  // 供应商与采购跟踪
  handle(CHANNELS.business.supplierList, z.undefined(), () => listSuppliers())
  handle(CHANNELS.business.supplierSave, supplierSchema, (input) => saveSupplier(input), { syncNotification: true })
  handle(CHANNELS.business.supplierRemove, id, (supplierId) => removeSupplier(supplierId), { syncNotification: true })
  handle(
    CHANNELS.business.quoteList,
    z.object({ supplierId: z.string().max(120).optional(), projectId: z.string().max(120).optional() }).optional(),
    (filter) => listQuotes(filter ?? {})
  )
  handle(CHANNELS.business.quoteSave, quoteSchema, (input) => saveQuote(input), { syncNotification: true })
  handle(CHANNELS.business.quoteSelect, z.object({ id, selected: z.boolean() }), (input) => selectQuote(input.id, input.selected), { syncNotification: true })
  handle(CHANNELS.business.quoteRemove, id, (quoteId) => removeQuote(quoteId), { syncNotification: true })
  handle(CHANNELS.business.trackingList, z.undefined(), () => listPurchaseTrackings())
  handle(CHANNELS.business.trackingSave, trackingSchema, (input) => savePurchaseTracking(input), { syncNotification: true })
  handle(CHANNELS.business.trackingReceive, z.object({ id, qty: z.number().positive().max(1_000_000_000) }), (input) =>
    receivePurchaseTracking(input.id, input.qty), { syncNotification: true }
  )
  handle(CHANNELS.business.trackingRemove, id, (trackingId) => removePurchaseTracking(trackingId), { syncNotification: true })
  handle(CHANNELS.business.trackingFromOrder, id, (orderId) => generateTrackingsFromOrder(orderId), { syncNotification: true })
  handle(
    CHANNELS.business.trackingReceiveToInventory,
    z.object({
      trackingId: id,
      qty: z.number().positive().max(1_000_000_000),
      inventoryItemId: id,
      receiptNo: optText(80),
      receivedAt: optDate,
      note: optText(1000),
      idempotencyKey: optText(120),
      conversion: z.object({ inventoryQty: z.number().positive().max(1_000_000_000), note: z.string().trim().min(1).max(500) }).nullable().optional()
    }),
    (input) => receiveTrackingToInventory(input), { syncNotification: true }
  )
  handle(CHANNELS.business.receiptList, z.string().max(120).optional(), (trackingId) => listPurchaseReceipts(trackingId))
  handle(CHANNELS.business.receiptDiscrepancies, z.undefined(), () => listReceivingDiscrepancies())
  handle(CHANNELS.business.receiptReverse, z.object({ receiptId: id, reason: optText(500), qty: z.number().positive().max(1_000_000_000).nullable().optional() }), (input) => reverseReceiptToInventory(input), { syncNotification: true })
  handle(CHANNELS.business.archiveList, z.string().max(60).optional(), (entityType) => listArchivedRecords(entityType))
  handle(
    CHANNELS.business.archivePage,
    z
      .object({
        entityType: z.string().max(60).optional(),
        keyword: z.string().max(120).optional(),
        page: z.number().int().min(1).max(100000).optional(),
        pageSize: z.number().int().min(10).max(200).optional()
      })
      .optional(),
    (query) => pageArchivedRecords(query ?? {})
  )
  handle(CHANNELS.business.archiveRestore, z.object({ entityType: z.string().min(1).max(60), id }), (input) => restoreArchivedRecord(input.entityType, input.id), { syncNotification: true })
  handle(CHANNELS.business.archiveRestoreEquipment, id, (equipmentId) => restoreEquipmentWithWorkOrders(equipmentId), { syncNotification: true })
  handle(CHANNELS.business.prefsGet, z.undefined(), () => getDashboardPrefs())
  handle(
    CHANNELS.business.prefsSave,
    z.object({
      preset: z.string().max(40).optional(),
      hidden: z.record(z.boolean()).optional()
    }),
    (input) => saveDashboardPrefs(input), { syncNotification: true }
  )

  // 库存安全、预留、盘点、齐套
  handle(CHANNELS.business.safetyList, z.undefined(), () => listInventorySafety())
  handle(CHANNELS.business.safetySet, z.object({ itemId: id, safetyQty: z.number().min(0).max(1_000_000_000), location: optText(120) }), (input) =>
    setInventorySafety(input), { syncNotification: true }
  )
  handle(CHANNELS.business.reservationList, z.undefined(), () => listReservations())
  handle(CHANNELS.business.reservationCreate, reservationSchema, (input) => createReservation(input), { syncNotification: true })
  handle(CHANNELS.business.reservationStatus, z.object({ id, status: z.enum(['active', 'released', 'fulfilled']) }), (input) =>
    setReservationStatus(input.id, input.status), { syncNotification: true }
  )
  handle(CHANNELS.business.stocktakeList, z.undefined(), () => listStocktakes())
  handle(CHANNELS.business.stocktakeCreate, z.object({ itemId: id, countedQty: z.number().min(0).max(1_000_000_000), note: optText(1000) }), (input) =>
    createStocktake(input), { syncNotification: true }
  )
  handle(CHANNELS.business.kitProjects, z.undefined(), () => listKitProjects())
  handle(CHANNELS.business.bomKit, id, (projectId) => computeBomKit(projectId))

  // 客户需求
  handle(CHANNELS.business.requirementList, z.undefined(), () => listRequirements())
  handle(CHANNELS.business.requirementSave, requirementSchema, (input) => saveRequirement(input), { syncNotification: true })
  handle(CHANNELS.business.requirementStatus, z.object({ id, status: z.enum(['pending', 'reviewing', 'confirmed', 'rejected']) }), (input) =>
    setRequirementStatus(input.id, input.status), { syncNotification: true }
  )
  handle(CHANNELS.business.requirementRemove, id, (requirementId) => removeRequirement(requirementId), { syncNotification: true })
  handle(
    CHANNELS.business.requirementConvert,
    z.object({
      requirementId: id,
      code: z.string().trim().min(1).max(60),
      name: z.string().trim().min(1).max(120),
      customer: optText(120),
      towerType: optText(200)
    }),
    async (input) => {
      const requirement = getRequirement(input.requirementId)
      const project = await createProject({
        code: input.code,
        name: input.name,
        customer: input.customer ?? undefined,
        towerType: input.towerType ?? undefined,
        status: '设计中',
        remark: `由客户需求「${requirement.title}」转项目`
      })
      linkRequirementProject(input.requirementId, project.id)
      return { id: project.id, code: project.code, name: project.name }
    }, { syncNotification: true }
  )

  // 质量检验
  const dateRangeSchema = z
    .object({
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()
    })
    .optional()
  const qualityFilterSchema = z
    .object({
      projectId: z.string().trim().max(80).optional(),
      status: z.enum(['all', 'planned', 'in_progress', 'failed', 'rectifying', 'rechecking', 'closed']).optional(),
      keyword: z.string().max(120).optional(),
      dateRange: dateRangeSchema
    })
    .optional()
  const workOrderFilterSchema = z
    .object({
      equipmentId: z.string().trim().max(80).optional(),
      equipmentKeyword: z.string().trim().max(120).optional(),
      status: z.enum(['all', 'open', 'in_progress', 'reviewing', 'closed']).optional(),
      keyword: z.string().max(120).optional(),
      dateRange: dateRangeSchema
    })
    .optional()
  handle(CHANNELS.business.qualityList, z.undefined(), () => listQualityInspections())
  handle(CHANNELS.business.qualitySave, qualitySchema, (input) => saveQualityInspection(input), { syncNotification: true })
  handle(
    CHANNELS.business.qualityStatus,
    z.object({ id, status: z.enum(['planned', 'in_progress', 'failed', 'rectifying', 'rechecking', 'closed']), note: optText(1000) }),
    (input) => setQualityStatus(input.id, input.status, input.note), { syncNotification: true }
  )
  handle(CHANNELS.business.qualityEvents, id, (inspectionId) => listQualityEvents(inspectionId))
  handle(CHANNELS.business.qualityRemove, id, (inspectionId) => removeQualityInspection(inspectionId), { syncNotification: true })
  handle(CHANNELS.business.qualityExportExcel, qualityFilterSchema, (filter) => exportQualityExcel(new Date(), filter ?? {}))
  handle(CHANNELS.business.qualityPrint, qualityFilterSchema, (filter) => printQualityLedger(new Date(), filter ?? {}))

  // 售后设备与工单
  handle(CHANNELS.business.equipmentList, z.undefined(), () => listEquipment())
  handle(CHANNELS.business.equipmentSave, equipmentSchema, (input) => saveEquipment(input), { syncNotification: true })
  handle(CHANNELS.business.equipmentRemove, id, (equipmentId) => removeEquipment(equipmentId), { syncNotification: true })
  handle(CHANNELS.business.workOrderList, z.undefined(), () => listWorkOrders())
  handle(CHANNELS.business.workOrderSave, workOrderSchema, (input) => saveWorkOrder(input), { syncNotification: true })
  handle(
    CHANNELS.business.workOrderStatus,
    z.object({ id, status: z.enum(['open', 'in_progress', 'reviewing', 'closed']), note: optText(1000) }),
    (input) => setWorkOrderStatus(input.id, input.status, input.note), { syncNotification: true }
  )
  // 不传工单 id 时返回全部工单事件（保留兼容）；页面统计走 afterSalesStats 聚合接口
  handle(CHANNELS.business.workOrderEvents, z.string().optional(), (orderId) => (orderId ? listWorkOrderEvents(orderId) : listAllWorkOrderEvents()))
  handle(CHANNELS.business.afterSalesStats, workOrderFilterSchema, (filter) => getWorkOrderEventStats(filter ?? {}))
  // 只读诊断：返回动作计数并对已关闭工单的未知动作打 warn，不写库、不参与通知同步
  handle(CHANNELS.business.eventActionStats, z.undefined(), () => getEventActionStats())
  handle(CHANNELS.business.workOrderRemove, id, (orderId) => removeWorkOrder(orderId), { syncNotification: true })
  handle(CHANNELS.business.afterSalesExportExcel, workOrderFilterSchema, (filter) => exportAfterSalesExcel(new Date(), filter ?? {}))
  handle(CHANNELS.business.afterSalesPrint, workOrderFilterSchema, (filter) => printAfterSalesLedger(new Date(), filter ?? {}))

  // 型号主数据
  handle(CHANNELS.business.modelsList, z.boolean().optional(), (includeMerged) => listModels(includeMerged ?? false))
  handle(CHANNELS.business.modelsUpsert, z.object({ modelCode: z.string().trim().min(1).max(120), note: optText(500) }), (input) => upsertModel(input))
  handle(CHANNELS.business.modelsAddAlias, z.object({ modelId: id, alias: z.string().trim().min(1).max(120) }), (input) => { addAlias(input.modelId, input.alias) })
  handle(
    CHANNELS.business.modelsMerge,
    z.object({ fromId: id, toId: id, backup: z.boolean().optional() }),
    async (input) => {
      if (input.backup !== false) await backupNow()
      mergeModelsAudited(input.fromId, input.toId)
    }
  )
  handle(CHANNELS.business.modelsMergePreview, z.object({ fromId: id, toId: id }), (input) => previewMergeModels(input.fromId, input.toId))
  handle(CHANNELS.business.modelsMergeBatches, z.undefined(), () => listMergeBatches())
  handle(CHANNELS.business.modelsRollbackMerge, z.object({ batchId: id }), (input) => rollbackMergeBatch(input.batchId))
  handle(CHANNELS.business.modelsReferenceAudit, z.undefined(), () => buildModelReferenceAudit())
  handle(CHANNELS.business.modelsProjectCandidates, z.undefined(), () => scanProjectModelCandidates())
  handle(CHANNELS.business.modelsScan, z.undefined(), () => scanModelCandidates())
  handle(
    CHANNELS.business.modelsBackfill,
    z.object({
      decisions: z.array(z.object({ rawText: z.string().trim().min(1).max(120), modelId: optText(120), createModelCode: optText(120) })).min(1).max(2000)
    }),
    (input) => backfillModelLinks(input.decisions)
  )
  handle(CHANNELS.business.modelsBatches, z.undefined(), () => listModelBackfillBatches())
  handle(CHANNELS.business.modelsRollbackBatch, z.object({ batchId: id }), (input) => rollbackModelBatch(input.batchId))
  handle(CHANNELS.business.modelsExportCsv, z.undefined(), async () => {
    const win = BrowserWindow.getFocusedWindow()
    const saveOptions = {
      title: '导出型号候选映射表',
      defaultPath: `型号候选映射表_${new Date().toISOString().slice(0, 10)}.csv`,
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    }
    const picked = win ? await dialog.showSaveDialog(win, saveOptions) : await dialog.showSaveDialog(saveOptions)
    if (picked.canceled || !picked.filePath) return { file: null, canceled: true }
    writeFileSync(picked.filePath, exportModelCandidatesCsv(), 'utf8')
    return { file: picked.filePath }
  })
  handle(CHANNELS.business.modelsImportCsv, z.undefined(), async () => {
    const win = BrowserWindow.getFocusedWindow()
    const openOptions = {
      title: '导入型号映射表',
      properties: ['openFile' as const],
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    }
    const picked = win ? await dialog.showOpenDialog(win, openOptions) : await dialog.showOpenDialog(openOptions)
    if (picked.canceled || picked.filePaths.length === 0) return { canceled: true, result: null }
    return { canceled: false, result: importModelMappingsCsv(readFileSync(picked.filePaths[0], 'utf8')) }
  })

  // 报表与助手
  handle(CHANNELS.business.reportSummary, reportFilterSchema, (filter) => buildReportSummary(new Date(), filter ?? {}))
  handle(CHANNELS.business.reportDataQuality, z.undefined(), () => buildDataQualityReport())
  handle(CHANNELS.business.reportExportExcel, reportFilterSchema, (filter) => {
    const parsed = filter?.now ? new Date(filter.now) : new Date()
    return exportReportExcel(Number.isFinite(parsed.getTime()) ? parsed : new Date(), filter ?? {})
  })
  handle(CHANNELS.business.reportDetail, reportDetailSchema, (input) => {
    if (input.kind === 'quality') return listQualityInspectionsInRange(input.from, input.to, input.metric)
    if (input.kind === 'equipment') return listEquipmentInRange(input.from, input.to)
    const parsedNow = input.now ? new Date(input.now) : new Date()
    const now = Number.isFinite(parsedNow.getTime()) ? parsedNow : new Date()
    return listWorkOrdersInRange(input.from, input.to, input.metric, now)
  })
  handle(CHANNELS.business.assistantAsk, z.object({ question: z.string().trim().min(1).max(500) }), (input) => askAssistant(input.question))
  handle(CHANNELS.business.assistantAskV2, z.object({ question: z.string().trim().min(1).max(500) }), (input) => askAssistantV2(input.question))
  handle(CHANNELS.business.assistantDrafts, z.undefined(), () => listAssistantDrafts())
  handle(
    CHANNELS.business.assistantSaveDraft,
    z.object({ question: z.string().min(1).max(500), answer: z.string().min(1).max(20000), citations: z.array(citationSchema).max(50) }),
    (input) => saveAssistantDraft(input as Parameters<typeof saveAssistantDraft>[0])
  )
  handle(CHANNELS.business.assistantDraftStatus, z.object({ id, status: z.enum(['draft', 'adopted', 'discarded']) }), (input) =>
    setAssistantDraftStatus(input.id, input.status)
  )
  handle(CHANNELS.business.assistantDraftRemove, id, (draftId) => removeAssistantDraft(draftId))

  // 技术资料 V1.17：版本历史、状态、全文索引与质量报告
  handle(CHANNELS.business.documentsVersionHistory, z.number().int().positive(), (docId) => listDocumentVersions(docId))
  handle(
    CHANNELS.business.documentsCreateVersion,
    z.object({
      sourceId: z.number().int().positive(),
      filePath: z.string().trim().min(1).max(600),
      version: z.string().trim().min(1).max(20),
      effectiveDate: z.string().max(40).nullable().optional(),
      note: z.string().max(1000).nullable().optional()
    }),
    (input) => createDocumentVersion(input.sourceId, input)
  )
  handle(
    CHANNELS.business.documentsSetLifecycle,
    z.object({ id: z.number().int().positive(), status: z.enum(['draft', 'effective', 'void', 'superseded']), note: z.string().max(500).nullable().optional() }),
    (input) => setDocumentLifecycle(input.id, input.status, input.note)
  )
  handle(CHANNELS.business.documentsSearchFulltext, z.object({ query: z.string().trim().min(1).max(200), limit: z.number().int().min(1).max(200).optional() }), (input) => searchDocumentsFulltext(input.query, input.limit))
  handle(CHANNELS.business.documentsIndexPending, z.object({ limit: z.number().int().min(1).max(200).optional() }).optional(), (input) => reindexPendingDocuments(input?.limit))
  handle(CHANNELS.business.documentsIndexOne, z.number().int().positive(), (docId) => indexDocumentFulltext(docId))
  handle(CHANNELS.business.documentsQuality, z.undefined(), () => buildDocumentQualityReport())
}