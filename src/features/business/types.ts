import type { Result } from '@shared/result'
import type { ProductionApi } from '@features/production/types'
import type { ReportDetailKind, ReportMetric } from '@shared/ledgerFilter'
import type { WorkOrderEventStats } from '@shared/workOrderStats'
import type { ModelCandidateGroup } from '@features/models/main/modelGovernance'
import type { ModelMergeBatchRecord, ModelMergePreview, ModelReferenceAudit } from '@features/models/main/modelAudit'
import type { DocumentQualityReport, DocumentVersionRecord } from '@features/documents/main/documentsV117Repo'
import type { ReportDataQuality } from '@features/business/main/dataQualityRepo'

export type { ReportDetailKind, ReportMetric } from '@shared/ledgerFilter'

/** 报表下钻入参：kind 与 metric 必须配套（metric 缺省表示该 kind 区间内全部记录） */
export interface ReportDetailQuery {
  kind: ReportDetailKind
  metric?: ReportMetric
  from?: string | null
  to?: string | null
  /** 报表统计时间（ISO），用于固定“今天”边界，避免跨午夜卡片与明细不一致 */
  now?: string
}

/** 报表导出只支持质量/工单两类明细；设备档案明细只读展示，不可导出 */
export type ReportExportKind = 'quality' | 'workorder'

/** 报表汇总/导出筛选：带 kind + metric 时对应明细页按该卡片指标过滤 */
export interface ReportFilter {
  from?: string | null
  to?: string | null
  kind?: ReportExportKind
  metric?: ReportMetric
  /** 导出统计时间（ISO），用于固定“今天”边界；缺省按调用时刻 */
  now?: string
}

/** P5/P6 日常工作中心补全与业务闭环 MVP 的共享类型 */

export type NotificationKind = 'task' | 'purchase' | 'inventory' | 'quality' | 'service' | 'milestone' | 'system'

export interface NotificationItem {
  id: string
  kind: NotificationKind
  title: string
  body: string | null
  sourceModule: string | null
  sourceRef: string | null
  route: string | null
  dedupeKey: string
  isRead: boolean
  muted: boolean
  snoozedUntil: string | null
  invalid: boolean
  createdAt: string
  updatedAt: string
}

export interface NotificationRules {
  enabled: boolean
  taskOverdue: boolean
  purchaseDue: boolean
  lowStock: boolean
  quality: boolean
  service: boolean
  milestone: boolean
  /** 审批待办（按任务标题含“审批”筛选未完成任务） */
  approvalTodo?: boolean
  /** 默认每日汇总一次（成功后当天不再重复生成） */
  dailyDigest?: boolean
  /** 默认周末不推送 */
  weekendMute?: boolean
  advanceDays: number
  snoozeHours: number
}
export interface NotificationSyncLogRecord {
  id: number
  startedAt: string
  finishedAt: string | null
  status: 'success' | 'failed'
  createdCount: number
  totalCount: number
  error: string | null
  durationMs: number | null
  createdAt: string
}

export interface NotificationSyncResult {
  created: number
  total: number
}

export interface FavoriteItem {
  id: string
  entityType: string
  entityId: string
  title: string
  route: string
  createdAt: string
}

export interface RecentViewItem {
  id: string
  entityType: string
  entityId: string
  title: string
  route: string
  viewedAt: string
}

export type MilestoneStatus = 'planned' | 'in_progress' | 'done' | 'blocked'

export interface ProjectMilestone {
  id: string
  projectId: string
  projectCode: string | null
  projectName: string | null
  title: string
  dueDate: string | null
  status: MilestoneStatus
  progress: number
  riskNote: string | null
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface ProjectDeliverable {
  id: string
  projectId: string
  title: string
  status: 'pending' | 'ready' | 'delivered'
  note: string | null
  createdAt: string
  updatedAt: string
}

export interface Supplier {
  id: string
  name: string
  contact: string | null
  phone: string | null
  note: string | null
  createdAt: string
  updatedAt: string
}

export interface SupplierQuote {
  id: string
  supplierId: string
  supplierName: string
  projectId: string | null
  materialName: string
  spec: string | null
  qty: number
  unit: string | null
  unitPrice: number | null
  leadDays: number | null
  validUntil: string | null
  isSelected: boolean
  note: string | null
  /** 仅当数量和单价都填写时计算，空值保持 null，不补 0 */
  totalPrice: number | null
  createdAt: string
  updatedAt: string
}

export interface PurchaseTracking {
  id: string
  purchaseOrderId: string | null
  supplierId: string | null
  supplierName: string | null
  projectId: string | null
  poNo: string | null
  materialName: string
  spec: string | null
  orderedQty: number
  receivedQty: number
  unit: string | null
  unitPrice: number | null
  expectedDate: string | null
  status: 'pending' | 'partial' | 'received' | 'delayed' | 'cancelled'
  note: string | null
  createdAt: string
  updatedAt: string
}

export interface InventorySafetyRow {
  itemId: string
  name: string
  spec: string
  unit: string
  qty: number
  safetyQty: number | null
  location: string | null
  reservedQty: number
  availableQty: number
  inTransitQty: number
  lowStock: boolean
  availableLow: boolean
  updatedAt: string | null
}

export interface InventoryReservation {
  id: string
  itemId: string
  itemName: string
  itemSpec: string
  unit: string
  projectId: string | null
  projectCode: string | null
  projectName: string | null
  qty: number
  status: 'active' | 'released' | 'fulfilled'
  note: string | null
  createdAt: string
  updatedAt: string
}

export interface InventoryStocktake {
  id: string
  itemId: string
  itemName: string
  itemSpec: string
  unit: string
  systemQty: number
  countedQty: number
  diffQty: number
  note: string | null
  createdAt: string
}

export interface KitProjectRow {
  projectId: string
  projectCode: string | null
  projectName: string | null
  reservedCount: number
  shortageCount: number
}

/** 真实 BOM 齐套的一行材料 */
export interface BomKitLine {
  name: string
  spec: string
  unit: string
  /** 按塔型台数算出的需求 */
  required: number
  /** 需求怎么来的：型号×台数：单台用量 */
  requiredDetail: string
  stock: number
  reservedOwn: number
  reservedOthers: number
  /** 可用量 = 库存 - 别的项目预留 + 本项目预留 */
  available: number
  /** 现存可用 = 库存 - 本项目预留 - 其他项目预留（不低于 0） */
  stockAvailable: number
  /** 已分配 = 本项目预留 + 其他项目预留 */
  allocated: number
  /** 待检数量（当前无独立质检冻结库存，默认 0） */
  pendingInspection: number
  /** 在途数量：未取消、未收完的采购跟踪待收数量 */
  inTransit: number
  shortage: number
}

export interface BomKitResult {
  projectId: string
  projectCode: string
  projectName: string
  models: { model: string; qty: number }[]
  /** 材料库里没有单台用料的塔型 */
  missingModels: string[]
  lineCount: number
  shortageLines: number
  lines: BomKitLine[]
}

/** 首页工作台偏好，存 settings 表 */
export interface DashboardPrefs {
  preset: string
  hidden: Record<string, boolean>
}

export type RequirementStatus = 'pending' | 'reviewing' | 'confirmed' | 'rejected'

export interface CustomerRequirement {
  id: string
  customerName: string
  projectId: string | null
  projectCode: string | null
  projectName: string | null
  title: string
  requirementText: string | null
  pendingParams: string | null
  technicalNote: string | null
  status: RequirementStatus
  createdAt: string
  updatedAt: string
}

export type QualityStatus = 'planned' | 'in_progress' | 'failed' | 'rectifying' | 'rechecking' | 'closed'

export interface QualityInspection {
  id: string
  projectId: string | null
  projectCode: string | null
  projectName: string | null
  title: string
  standardNote: string | null
  plannedDate: string | null
  measuredValue: string | null
  resultNote: string | null
  status: QualityStatus
  createdAt: string
  updatedAt: string
}

export interface QualityEvent {
  id: number
  inspectionId: string
  action: string
  note: string | null
  createdAt: string
}

export interface AfterSalesEquipment {
  id: string
  customerName: string
  projectId: string | null
  projectCode: string | null
  projectName: string | null
  productCode: string | null
  serialNo: string | null
  installedAt: string | null
  note: string | null
  createdAt: string
  updatedAt: string
}

export type WorkOrderStatus = 'open' | 'in_progress' | 'reviewing' | 'closed'

export interface AfterSalesWorkOrder {
  id: string
  equipmentId: string
  equipmentLabel: string
  title: string
  issue: string | null
  status: WorkOrderStatus
  technician: string | null
  partsNote: string | null
  resolution: string | null
  scheduledDate: string | null
  revisitDue: string | null
  revisitNote: string | null
  createdAt: string
  updatedAt: string
}

/** 只读动作诊断：after_sales_events 全量 action 计数 + 已关闭工单里未识别的动作计数 */
export interface EventActionStatsResult {
  actions: { action: string; count: number }[]
  closedUnknownActions: { action: string; count: number }[]
}

export interface AfterSalesEvent {
  id: number
  workOrderId: string
  action: string
  note: string | null
  createdAt: string
}

export interface AssistantCitation {
  group: 'project' | 'product' | 'document' | 'library' | 'task' | 'quality' | 'requirement'
  label: string
  title: string
  subtitle: string
  route: string
  /** V1.17 引用元数据：来源类型、记录 ID、版本/路径/更新时间，支持界面展示与跳转 */
  sourceType?: string
  recordId?: string
  version?: string | null
  path?: string | null
  updatedAt?: string | null
}

export interface AssistantAskResult {
  question: string
  answer: string
  citations: AssistantCitation[]
  /** 本地检索没有命中时诚实提示，不编造答案 */
  found: boolean
  provider: 'local-retrieval' | 'online-model'
  /** 草稿拟写计划：对象/字段、修改前后、引用依据、缺失信息与风险提示 */
  draftPlan?: {
    target: string
    field: string
    before: string
    after: string
    basis: string[]
    missing: string[]
    risks: string[]
  }
  /** 检索内容已按不可信资料隔离（防提示注入） */
  untrustedContentIsolated?: boolean
}

export interface AssistantDraft {
  id: string
  question: string
  answer: string
  citations: AssistantCitation[]
  status: 'draft' | 'adopted' | 'discarded'
  createdAt: string
  updatedAt: string
}

export interface ReportSummary {
  generatedAt: string
  period?: { from: string | null; to: string | null }
  projects: { total: number; byStatus: { status: string; count: number }[] }
  purchase: { total: number; trackingTotal: number; trackingPending: number; trackingReceived: number }
  inventory: { itemCount: number; lowStockCount: number; reservedActive: number; stocktakeCount: number }
  quality: { total: number; openCount: number; failedCount: number; closedCount: number }
  afterSales: { equipmentCount: number; openOrders: number; revisitDue: number }
  tasks: { open: number; overdue: number; done: number }
  milestones: { total: number; done: number; blocked: number }
  requirements: { total: number; pending: number; confirmed: number }
  suppliers: { total: number; quotes: number; trackings: number }
}

export interface ArchivedRecord {
  entityType: string
  typeLabel: string
  id: string
  title: string
  archivedAt: string
  /** 售后工单：所属设备 id */
  equipmentId?: string | null
  /** 售后工单：所属设备是否仍在归档（或不存在），为 true 时不能单独恢复该工单 */
  equipmentArchived?: boolean
  /** 售后设备：名下归档工单数，批量恢复确认框展示 */
  archivedWorkOrderCount?: number
}

export interface RestoreEquipmentOutcome {
  equipmentId: string
  restoredWorkOrderIds: string[]
}

export interface ArchiveTypeCount {
  entityType: string
  typeLabel: string
  count: number
}

export interface ArchivePageQuery {
  entityType?: string
  keyword?: string
  page?: number
  pageSize?: number
}

export interface ArchivePageResult {
  items: ArchivedRecord[]
  total: number
  page: number
  pageSize: number
  /** 各类归档的记录数，用来画筛选下拉 */
  typeCounts: ArchiveTypeCount[]
}
export interface ModelMasterRecord {
  id: string
  modelCode: string
  normKey: string
  status: 'active' | 'merged' | 'retired'
  mergedInto: string | null
  note: string | null
  aliases: string[]
}
export interface ModelCandidate {
  normKey: string
  rawTexts: string[]
  occurrences: number
  sources: { table: string; label: string; count: number }[]
  suggestedModelId: string | null
  suggestedModelCode: string | null
  reason: 'alias' | 'same_norm_new' | 'unresolved'
}
export interface ModelBackfillOutcome {
  batchId: string
  createdModels: string[]
  updatedRows: number
  skipped: { rawText: string; reason: string }[]
}
export interface PurchaseReceiptRecord {
  id: string
  receiptNo: string
  trackingId: string
  qty: number
  receivedAt: string
  note: string | null
  createdAt: string
  status: 'posted' | 'reversed'
  reversedAt: string | null
  reversedBy: string | null
  reversalReason: string | null
  inventoryItemId: string | null
  inventoryItemName: string | null
  reversedQty: number
}
export interface ReceivingDiscrepancyRecord {
  trackingId: string
  poNo: string | null
  materialName: string
  spec: string | null
  unit: string | null
  orderedQty: number
  receivedQty: number
  reversedQty: number
  pendingQty: number
  status: string
  expectedDate: string | null
}
export interface ReceiveToInventoryOutcome {
  receipt: PurchaseReceiptRecord
  trackingReceivedQty: number
  trackingStatus: string
  idempotent?: boolean
  inventoryQty: number
}
export interface LedgerDateRange {
  /** 本地日期 YYYY-MM-DD，含当天 */
  from?: string | null
  to?: string | null
}

export interface QualityLedgerFilter {
  projectId?: string
  status?: 'all' | QualityStatus
  keyword?: string
  dateRange?: LedgerDateRange
}

export interface AfterSalesLedgerFilter {
  equipmentId?: string
  equipmentKeyword?: string
  status?: 'all' | WorkOrderStatus
  keyword?: string
  dateRange?: LedgerDateRange
}

export interface BusinessApi {
  production: ProductionApi
  notifications: {
    sync: () => Promise<Result<NotificationSyncResult>>
    list: (filter?: { status?: 'all' | 'unread' | 'muted' | 'invalid'; limit?: number }) => Promise<Result<NotificationItem[]>>
    setRead: (id: string, read: boolean) => Promise<Result<NotificationItem>>
    snooze: (id: string, hours: number) => Promise<Result<NotificationItem>>
    mute: (id: string, muted: boolean) => Promise<Result<NotificationItem>>
    rules: () => Promise<Result<NotificationRules>>
    saveRules: (input: Partial<NotificationRules>) => Promise<Result<NotificationRules>>
    unreadCount: () => Promise<Result<number>>
    syncLogs: () => Promise<Result<NotificationSyncLogRecord[]>>
    onUpdated: (callback: (count: number) => void) => () => void
  }
  favorites: {
    list: () => Promise<Result<FavoriteItem[]>>
    toggle: (input: { entityType: string; entityId: string; title: string; route: string }) => Promise<Result<{ active: boolean }>>
    recent: (limit?: number) => Promise<Result<RecentViewItem[]>>
    recordRecent: (input: { entityType: string; entityId: string; title: string; route: string }) => Promise<Result<void>>
  }
  inbox: {
    pickFiles: () => Promise<Result<{ added: number; items: unknown[] } | null>>
    attachments: (inboxId: string) => Promise<Result<{ id: string; fileName: string; sizeBytes: number; relPath: string }[]>>
    openAttachment: (id: string) => Promise<Result<void>>
  }
  milestones: {
    list: (projectId?: string) => Promise<Result<ProjectMilestone[]>>
    save: (input: Partial<ProjectMilestone> & { projectId: string; title: string; id?: string }) => Promise<Result<ProjectMilestone>>
    remove: (id: string) => Promise<Result<void>>
    generateTask: (id: string) => Promise<Result<{ taskId: string }>>
    deliverables: (projectId: string) => Promise<Result<ProjectDeliverable[]>>
    saveDeliverable: (input: { id?: string; projectId: string; title: string; status?: string; note?: string | null }) => Promise<Result<ProjectDeliverable>>
    removeDeliverable: (id: string) => Promise<Result<void>>
  }
  suppliers: {
    list: () => Promise<Result<Supplier[]>>
    save: (input: { id?: string; name: string; contact?: string | null; phone?: string | null; note?: string | null }) => Promise<Result<Supplier>>
    remove: (id: string) => Promise<Result<void>>
    quotes: (filter?: { supplierId?: string; projectId?: string }) => Promise<Result<SupplierQuote[]>>
    saveQuote: (input: {
      id?: string
      supplierId: string
      projectId?: string | null
      materialName: string
      spec?: string | null
      qty?: number
      unit?: string | null
      unitPrice?: number | null
      leadDays?: number | null
      validUntil?: string | null
      note?: string | null
    }) => Promise<Result<SupplierQuote>>
    selectQuote: (id: string, selected: boolean) => Promise<Result<SupplierQuote>>
    removeQuote: (id: string) => Promise<Result<void>>
  }
  purchaseTracking: {
    list: () => Promise<Result<PurchaseTracking[]>>
    save: (input: {
      id?: string
      purchaseOrderId?: string | null
      supplierId?: string | null
      projectId?: string | null
      poNo?: string | null
      materialName: string
      spec?: string | null
      orderedQty: number
      receivedQty?: number
      unit?: string | null
      unitPrice?: number | null
      expectedDate?: string | null
      status?: string
      note?: string | null
    }) => Promise<Result<PurchaseTracking>>
    receive: (id: string, qty: number) => Promise<Result<PurchaseTracking>>
    remove: (id: string) => Promise<Result<void>>
  }
  inventory: {
    safetyList: () => Promise<Result<InventorySafetyRow[]>>
    setSafety: (input: { itemId: string; safetyQty: number; location?: string | null }) => Promise<Result<InventorySafetyRow>>
    reservations: () => Promise<Result<InventoryReservation[]>>
    reserve: (input: { itemId: string; projectId?: string | null; qty: number; note?: string | null }) => Promise<Result<InventoryReservation>>
    setReservationStatus: (id: string, status: 'active' | 'released' | 'fulfilled') => Promise<Result<InventoryReservation>>
    stocktakes: () => Promise<Result<InventoryStocktake[]>>
    stocktake: (input: { itemId: string; countedQty: number; note?: string | null }) => Promise<Result<InventoryStocktake>>
    kitProjects: () => Promise<Result<KitProjectRow[]>>
    bomKit: (projectId: string) => Promise<Result<BomKitResult>>
  }
  requirements: {
    list: () => Promise<Result<CustomerRequirement[]>>
    save: (input: {
      id?: string
      customerName: string
      projectId?: string | null
      title: string
      requirementText?: string | null
      pendingParams?: string | null
      technicalNote?: string | null
      status?: string
    }) => Promise<Result<CustomerRequirement>>
    setStatus: (id: string, status: RequirementStatus) => Promise<Result<CustomerRequirement>>
    remove: (id: string) => Promise<Result<void>>
    convertToProject: (input: {
      requirementId: string
      code: string
      name: string
      customer?: string | null
      towerType?: string | null
    }) => Promise<Result<{ id: string; code: string; name: string }>>
  }
  quality: {
    list: () => Promise<Result<QualityInspection[]>>
    save: (input: {
      id?: string
      projectId?: string | null
      title: string
      standardNote?: string | null
      plannedDate?: string | null
      measuredValue?: string | null
      resultNote?: string | null
      status?: QualityStatus
    }) => Promise<Result<QualityInspection>>
    setStatus: (id: string, status: QualityStatus, note?: string | null) => Promise<Result<QualityInspection>>
    events: (id: string) => Promise<Result<QualityEvent[]>>
    remove: (id: string) => Promise<Result<void>>
    exportExcel: (filter?: QualityLedgerFilter) => Promise<Result<{ file: string | null; canceled?: boolean }>>
    print: (filter?: QualityLedgerFilter) => Promise<Result<{ printed: boolean; canceled?: boolean; message?: string }>>
  }
  afterSales: {
    equipmentList: () => Promise<Result<AfterSalesEquipment[]>>
    saveEquipment: (input: {
      id?: string
      customerName: string
      projectId?: string | null
      productCode?: string | null
      serialNo?: string | null
      installedAt?: string | null
      note?: string | null
    }) => Promise<Result<AfterSalesEquipment>>
    removeEquipment: (id: string) => Promise<Result<void>>
    orders: () => Promise<Result<AfterSalesWorkOrder[]>>
    saveOrder: (input: {
      id?: string
      equipmentId: string
      title: string
      issue?: string | null
      status?: WorkOrderStatus
      technician?: string | null
      partsNote?: string | null
      resolution?: string | null
      scheduledDate?: string | null
      revisitDue?: string | null
      revisitNote?: string | null
    }) => Promise<Result<AfterSalesWorkOrder>>
    setOrderStatus: (id: string, status: WorkOrderStatus, note?: string | null) => Promise<Result<AfterSalesWorkOrder>>
    events: (id: string) => Promise<Result<AfterSalesEvent[]>>
    /** 事件口径统计聚合（主进程计算）：按当前筛选返回，不再向前端传全量事件 */
    stats: (filter?: AfterSalesLedgerFilter) => Promise<Result<WorkOrderEventStats>>
    /** 只读诊断：事件动作全量计数与已关闭工单未知动作 */
    eventActionStats: () => Promise<Result<EventActionStatsResult>>
    removeOrder: (id: string) => Promise<Result<void>>
    exportExcel: (filter?: AfterSalesLedgerFilter) => Promise<Result<{ file: string | null; canceled?: boolean }>>
    print: (filter?: AfterSalesLedgerFilter) => Promise<Result<{ printed: boolean; canceled?: boolean; message?: string }>>
  }
  archive: {
    list: (entityType?: string) => Promise<Result<ArchivedRecord[]>>
    page: (query?: ArchivePageQuery) => Promise<Result<ArchivePageResult>>
    restore: (entityType: string, id: string) => Promise<Result<void>>
    /** 一键恢复售后设备及其名下全部归档工单 */
    restoreEquipment: (equipmentId: string) => Promise<Result<RestoreEquipmentOutcome>>
  }
  prefs: {
    dashboard: () => Promise<Result<DashboardPrefs>>
    saveDashboard: (input: { preset?: string; hidden?: Record<string, boolean> }) => Promise<Result<DashboardPrefs>>
  }
  purchaseReceiving: {
    fromOrder: (orderId: string) => Promise<Result<{ created: number; existing: number }>>
    receiveToInventory: (input: { trackingId: string; qty: number; inventoryItemId: string; receiptNo?: string | null; receivedAt?: string | null; note?: string | null; idempotencyKey?: string | null; conversion?: { inventoryQty: number; note: string } | null }) => Promise<Result<ReceiveToInventoryOutcome>>
    receipts: (trackingId?: string) => Promise<Result<PurchaseReceiptRecord[]>>
    receiptDiscrepancies: () => Promise<Result<ReceivingDiscrepancyRecord[]>>
    reverse: (input: { receiptId: string; reason?: string | null; qty?: number | null }) => Promise<Result<{ receiptId: string; reversedQty: number; trackingReceivedQty: number; trackingStatus: string; inventoryQty: number }>>
  }
  models: {
    list: (includeMerged?: boolean) => Promise<Result<ModelMasterRecord[]>>
    upsert: (input: { modelCode: string; note?: string | null }) => Promise<Result<ModelMasterRecord>>
    addAlias: (modelId: string, alias: string) => Promise<Result<void>>
    merge: (fromId: string, toId: string, backup?: boolean) => Promise<Result<ModelMergeBatchRecord>>
    mergePreview: (fromId: string, toId: string) => Promise<Result<ModelMergePreview>>
    mergeBatches: () => Promise<Result<ModelMergeBatchRecord[]>>
    rollbackMerge: (batchId: string) => Promise<Result<{ restoredRows: number; restoredAliases: number; skipped: number; modelRestored: boolean }>>
    referenceAudit: () => Promise<Result<ModelReferenceAudit>>
    projectCandidates: () => Promise<Result<ModelCandidateGroup[]>>
    scan: () => Promise<Result<ModelCandidateGroup[]>>
    backfill: (decisions: { rawText: string; modelId?: string | null; createModelCode?: string | null }[]) => Promise<Result<ModelBackfillOutcome>>
    batches: () => Promise<Result<ModelBackfillBatchRecord[]>>
    rollbackBatch: (batchId: string) => Promise<Result<{ restored: number; skipped: number }>>
    exportCsv: () => Promise<Result<{ file: string | null; canceled?: boolean }>>
    importCsv: () => Promise<Result<{ canceled: boolean; result: ModelBackfillOutcome | null }>>
  }
  reports: {
    summary: (filter?: { from?: string | null; to?: string | null }) => Promise<Result<ReportSummary>>
    dataQuality: () => Promise<Result<ReportDataQuality>>
    detail: (query: ReportDetailQuery) => Promise<Result<QualityInspection[] | AfterSalesWorkOrder[] | AfterSalesEquipment[]>>
    exportExcel: (filter?: ReportFilter) => Promise<Result<{ file: string | null; canceled?: boolean }>>
  }
  documentsV117: {
    versions: (docId: number) => Promise<Result<DocumentVersionRecord[]>>
    createVersion: (input: { sourceId: number; filePath: string; version: string; effectiveDate?: string | null; note?: string | null }) => Promise<Result<DocumentVersionRecord>>
    setLifecycle: (input: { id: number; status: 'draft' | 'effective' | 'void' | 'superseded'; note?: string | null }) => Promise<Result<DocumentVersionRecord>>
    searchFulltext: (input: { query: string; limit?: number }) => Promise<Result<DocumentVersionRecord[]>>
    indexPending: (limit?: number) => Promise<Result<{ processed: number; failed: number; pending: number }>>
    indexOne: (docId: number) => Promise<Result<DocumentVersionRecord>>
    quality: () => Promise<Result<DocumentQualityReport>>
  }
  assistant: {
    ask: (question: string) => Promise<Result<AssistantAskResult>>
    askV2: (question: string) => Promise<Result<AssistantAskResult>>
    drafts: () => Promise<Result<AssistantDraft[]>>
    saveDraft: (input: { question: string; answer: string; citations: AssistantCitation[] }) => Promise<Result<AssistantDraft>>
    setDraftStatus: (id: string, status: 'draft' | 'adopted' | 'discarded') => Promise<Result<AssistantDraft>>
    removeDraft: (id: string) => Promise<Result<void>>
  }
}

export interface ModelBackfillBatchRecord {
  id: string
  operator: string | null
  createdAt: string
  rolledBackAt: string | null
  note: string | null
  itemCount: number
}
