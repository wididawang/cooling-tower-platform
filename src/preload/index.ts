import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { CHANNELS } from '@shared/channels'
import type {
  Api,
  AiSettings,
  AiSettingsPatch,
  AiTestResult,
  AnalysisCandidate,
  AnalysisProgress,
  AppInfo,
  AppLogTail,
  Attachment,
  AttachmentAddInput,
  AttachmentCategory,
  AttachmentRevInput,
  BackupInfo,
  BackupInspect,
  BackupFilesRestoreResult,
  CadFileOption,
  CadImportForModelResult,
  DesignBuildResult,
  DesignElbowInput,
  DesignParsedRequirement,
  DesignProjectScan,
  LibraryProjectInput,
  LibraryProjectResult,
  LibraryTower,
  Drawing,
  DrawingInput,
  DrawingUpdateInput,
  DraftPreview,
  DraftRowInput,
  InventoryCreateInput,
  InventoryExportResult,
  InventoryImportPreview,
  InventoryImportRow,
  InventoryItem,
  InventoryMatch,
  InventoryMatchInputRow,
  InventoryMovement,
  InventoryOrderUsage,
  InventoryQuery,
  InventoryReturnResult,
  InventoryUpdateInput,
  InventoryUse,
  LibraryCategory,
  LibraryDirNode,
  LibraryExportResult,
  LibraryPage,
  LibraryQuery,
  LibraryScanResult,
  LibraryStats,
  Material,
  MaterialCard,
  MaterialCardCopyInput,
  MaterialCardCreateInput,
  MaterialCardDeleted,
  MaterialCleanupResult,
  MaterialExportResult,
  MaterialExportProgress,
  MaterialImportResult,
  CardMaterialImportInput,
  CardMaterialImportResult,
  MaterialOldExportsInput,
  MaterialOldExportsResult,
  MaterialQuery,
  MaterialUpdateInput,
  MaterialUpsertInput,
  CoolingProduct,
  CoolingProductDetail,
  CoolingProductImportPreview,
  CoolingProductImportResult,
  CoolingProductQuery,
  CoolingProductSaveInput,
  DocCategory,
  DocIndexCheckResult,
  DocLog,
  DocStatus,
  DuplicateDocumentGroup,
  ArchiveFilesResult,
  TechDocument,
  TechDocumentInput,
  TechDocumentPage,
  TechDocumentQuery,
  TechDocumentStats,
  DashboardOverview,
  GlobalSearchResult,
  ProductChangeLog,
  ProductImportBatch,
  ProductImportStrategy,
  ProductStatus,
  Project,
  ProjectInput,
  ProjectListQuery,
  ProjectRestoreResult,
  ProjectUpdateInput,
  PurchaseCreateInput,
  PurchaseDeletedEntry,
  PurchaseGroup,
  PurchaseItem,
  PurchaseItemInput,
  PurchaseItemPatch,
  OrderMaterialParseResult,
  PurchaseMetaPatch,
  PurchaseOrder,
  PurchaseOrderDetail,
  PurchaseExportResult,
  PurchaseStatus,
  PurchaseTower,
  PurchaseUndoResult,
  Result,
  RestoreStatus,
  Settings,
  SettingsPatch,
  StorageMigrationSummary,
  Workspace,
  CadImportResult,
  WorkspaceDetail,
  WorkspaceFilePage,
  WorkspaceQuery,
  CalendarEntry,
  InboxItem,
  InboxKind,
  Task,
  TaskEvent,
  TaskInput,
  TaskPatch,
  TaskQuery,
  TaskStatus,
  WorkcenterOverview,
  BusinessApi,
  EngineeringModel,
  ConfigSummary,
  ConfigDetail,
  ConfigCreateInput,
  ConfigUpdateInput,
  ConfigDuplicateInput,
  SpecInput,
  ConfigMaterialInput,
  ConfigMaterialPatch,
  MaterialImportPreview,
  MaterialImportInput,
  ConfigMaterialImportResult,
  SchemeBuildInput,
  SchemeResult,
  FileSetDetail,
  FileBindingInput,
  FilePickInput,
  OrderCreateInput,
  OrderListQuery,
  OrderSummary,
  OrderDetail,
  OrderDraftUpdateInput
} from '@shared/types'

function invoke<T>(channel: string, payload?: unknown): Promise<Result<T>> {
  return ipcRenderer.invoke(channel, payload) as Promise<Result<T>>
}

const businessApi: BusinessApi = {
  production: {
    revisions: (projectId) => invoke(CHANNELS.business.productionRevisions, projectId),
    saveRevision: (input) => invoke(CHANNELS.business.productionRevisionSave, input),
    confirmRevision: (id, confirmedBy) => invoke(CHANNELS.business.productionRevisionConfirm, { id, confirmedBy }),
    cloneRevision: (id, newRevisionNo) => invoke(CHANNELS.business.productionRevisionClone, { id, newRevisionNo }),
    parts: (revisionId) => invoke(CHANNELS.business.productionParts, revisionId),
    savePart: (input) => invoke(CHANNELS.business.productionPartSave, input),
    deletePart: (id) => invoke(CHANNELS.business.productionPartDelete, id),
    setPartReview: (id, status) => invoke(CHANNELS.business.productionPartReview, { id, status }),
    pickPartImportFile: () => invoke(CHANNELS.business.productionPartPickImport),
    previewPartImport: (filePath) => invoke(CHANNELS.business.productionPartPreviewImport, filePath),
    applyPartImport: (input) => invoke(CHANNELS.business.productionPartApplyImport, input),
    exportPartTemplate: () => invoke(CHANNELS.business.productionPartExportTemplate),
    batches: (projectId) => invoke(CHANNELS.business.productionBatches, projectId),
    batchDetail: (id) => invoke(CHANNELS.business.productionBatchDetail, id),
    createBatch: (input) => invoke(CHANNELS.business.productionBatchCreate, input),
    updateBatch: (input) => invoke(CHANNELS.business.productionBatchUpdate, input),
    cancelBatch: (id, reason) => invoke(CHANNELS.business.productionBatchCancel, { id, reason }),
    recordCuttingResult: (input) => invoke(CHANNELS.business.productionCuttingResult, input),
    registerCuttingFile: (input) => invoke(CHANNELS.business.productionCuttingFileRegister, input),
    checkCuttingFiles: (batchId) => invoke(CHANNELS.business.productionCuttingFileCheck, batchId),
    pickExternalFile: (kind) => invoke(CHANNELS.business.productionPickExternalFile, kind),
    templates: (projectId) => invoke(CHANNELS.business.productionAssemblyTemplates, projectId),
    saveTemplate: (input) => invoke(CHANNELS.business.productionAssemblyTemplateSave, input),
    createAssemblyRecord: (input) => invoke(CHANNELS.business.productionAssemblyCreate, input),
    updateAssemblyItem: (input) => invoke(CHANNELS.business.productionAssemblyItemUpdate, input),
    updateAssemblyRecord: (input) => invoke(CHANNELS.business.productionAssemblyUpdate, input),
    signOffAssembly: (id, signoffName) => invoke(CHANNELS.business.productionAssemblySignOff, { id, signoffName }),
    waiveAssembly: (input) => invoke(CHANNELS.business.productionAssemblyWaive, input),
    exportAssemblyExcel: (id) => invoke(CHANNELS.business.productionAssemblyExport, id),
    pickAssemblyEvidence: (projectId) => invoke(CHANNELS.business.productionAssemblyPickEvidence, projectId),
    assemblyRecords: (projectId) => invoke(CHANNELS.business.productionAssemblyList, projectId),
    timeline: (projectId) => invoke(CHANNELS.business.productionTimeline, projectId)
  },
  notifications: {
    sync: () => invoke(CHANNELS.business.notificationSync),
    list: (filter) => invoke(CHANNELS.business.notificationList, filter),
    setRead: (id, read) => invoke(CHANNELS.business.notificationRead, { id, read }),
    snooze: (id, hours) => invoke(CHANNELS.business.notificationSnooze, { id, hours }),
    mute: (id, muted) => invoke(CHANNELS.business.notificationMute, { id, muted }),
    rules: () => invoke(CHANNELS.business.notificationRulesGet),
    saveRules: (input) => invoke(CHANNELS.business.notificationRulesSave, input),
    unreadCount: () => invoke(CHANNELS.business.notificationUnreadCount),
    syncLogs: () => invoke(CHANNELS.business.notificationSyncLogs),
    onUpdated: (callback) => {
      const listener = (_event: unknown, count: number) => callback(count)
      ipcRenderer.on('notifications:updated', listener)
      return () => ipcRenderer.removeListener('notifications:updated', listener)
    }
  },
  favorites: {
    list: () => invoke(CHANNELS.business.favoritesList),
    toggle: (input) => invoke(CHANNELS.business.favoritesToggle, input),
    recent: (limit) => invoke(CHANNELS.business.recentList, limit),
    recordRecent: (input) => invoke(CHANNELS.business.recentRecord, input)
  },
  inbox: {
    pickFiles: () => invoke(CHANNELS.business.inboxPickFiles),
    attachments: (inboxId) => invoke(CHANNELS.business.inboxAttachments, inboxId),
    openAttachment: (attachmentId) => invoke(CHANNELS.business.inboxOpenAttachment, attachmentId)
  },
  milestones: {
    list: (projectId) => invoke(CHANNELS.business.milestoneList, projectId),
    save: (input) => invoke(CHANNELS.business.milestoneSave, input),
    remove: (id) => invoke(CHANNELS.business.milestoneRemove, id),
    generateTask: (id) => invoke(CHANNELS.business.milestoneGenerateTask, id),
    deliverables: (projectId) => invoke(CHANNELS.business.deliverableList, projectId),
    saveDeliverable: (input) => invoke(CHANNELS.business.deliverableSave, input),
    removeDeliverable: (id) => invoke(CHANNELS.business.deliverableRemove, id)
  },
  suppliers: {
    list: () => invoke(CHANNELS.business.supplierList),
    save: (input) => invoke(CHANNELS.business.supplierSave, input),
    remove: (id) => invoke(CHANNELS.business.supplierRemove, id),
    quotes: (filter) => invoke(CHANNELS.business.quoteList, filter),
    saveQuote: (input) => invoke(CHANNELS.business.quoteSave, input),
    selectQuote: (id, selected) => invoke(CHANNELS.business.quoteSelect, { id, selected }),
    removeQuote: (id) => invoke(CHANNELS.business.quoteRemove, id)
  },
  purchaseTracking: {
    list: () => invoke(CHANNELS.business.trackingList),
    save: (input) => invoke(CHANNELS.business.trackingSave, input),
    receive: (id, qty) => invoke(CHANNELS.business.trackingReceive, { id, qty }),
    remove: (id) => invoke(CHANNELS.business.trackingRemove, id)
  },
  inventory: {
    safetyList: () => invoke(CHANNELS.business.safetyList),
    setSafety: (input) => invoke(CHANNELS.business.safetySet, input),
    reservations: () => invoke(CHANNELS.business.reservationList),
    reserve: (input) => invoke(CHANNELS.business.reservationCreate, input),
    setReservationStatus: (id, status) => invoke(CHANNELS.business.reservationStatus, { id, status }),
    stocktakes: () => invoke(CHANNELS.business.stocktakeList),
    stocktake: (input) => invoke(CHANNELS.business.stocktakeCreate, input),
    kitProjects: () => invoke(CHANNELS.business.kitProjects),
    bomKit: (projectId) => invoke(CHANNELS.business.bomKit, projectId)
  },
  requirements: {
    list: () => invoke(CHANNELS.business.requirementList),
    save: (input) => invoke(CHANNELS.business.requirementSave, input),
    setStatus: (id, status) => invoke(CHANNELS.business.requirementStatus, { id, status }),
    remove: (id) => invoke(CHANNELS.business.requirementRemove, id),
    convertToProject: (input) => invoke(CHANNELS.business.requirementConvert, input)
  },
  quality: {
    list: () => invoke(CHANNELS.business.qualityList),
    save: (input) => invoke(CHANNELS.business.qualitySave, input),
    setStatus: (id, status, note) => invoke(CHANNELS.business.qualityStatus, { id, status, note }),
    events: (id) => invoke(CHANNELS.business.qualityEvents, id),
    remove: (id) => invoke(CHANNELS.business.qualityRemove, id),
    exportExcel: (filter) => invoke(CHANNELS.business.qualityExportExcel, filter),
    print: (filter) => invoke(CHANNELS.business.qualityPrint, filter)
  },
  afterSales: {
    equipmentList: () => invoke(CHANNELS.business.equipmentList),
    saveEquipment: (input) => invoke(CHANNELS.business.equipmentSave, input),
    removeEquipment: (id) => invoke(CHANNELS.business.equipmentRemove, id),
    orders: () => invoke(CHANNELS.business.workOrderList),
    saveOrder: (input) => invoke(CHANNELS.business.workOrderSave, input),
    setOrderStatus: (id, status, note) => invoke(CHANNELS.business.workOrderStatus, { id, status, note }),
    events: (id) => invoke(CHANNELS.business.workOrderEvents, id),
    stats: (filter) => invoke(CHANNELS.business.afterSalesStats, filter),
    eventActionStats: () => invoke(CHANNELS.business.eventActionStats),
    removeOrder: (id) => invoke(CHANNELS.business.workOrderRemove, id),
    exportExcel: (filter) => invoke(CHANNELS.business.afterSalesExportExcel, filter),
    print: (filter) => invoke(CHANNELS.business.afterSalesPrint, filter)
  },
    archive: {
      list: (entityType) => invoke(CHANNELS.business.archiveList, entityType),
      page: (query) => invoke(CHANNELS.business.archivePage, query),
      restore: (entityType, id) => invoke(CHANNELS.business.archiveRestore, { entityType, id }),
      restoreEquipment: (equipmentId) => invoke(CHANNELS.business.archiveRestoreEquipment, equipmentId)
    },
    prefs: {
      dashboard: () => invoke(CHANNELS.business.prefsGet),
      saveDashboard: (input) => invoke(CHANNELS.business.prefsSave, input)
    },
    purchaseReceiving: {
      fromOrder: (orderId) => invoke(CHANNELS.business.trackingFromOrder, orderId),
      receiveToInventory: (input) => invoke(CHANNELS.business.trackingReceiveToInventory, input),
      receipts: (trackingId) => invoke(CHANNELS.business.receiptList, trackingId),
      receiptDiscrepancies: () => invoke(CHANNELS.business.receiptDiscrepancies),
      reverse: (input) => invoke(CHANNELS.business.receiptReverse, input)
    },
    models: {
      list: (includeMerged) => invoke(CHANNELS.business.modelsList, includeMerged),
      upsert: (input) => invoke(CHANNELS.business.modelsUpsert, input),
      addAlias: (modelId, alias) => invoke(CHANNELS.business.modelsAddAlias, { modelId, alias }),
      merge: (fromId, toId, backup) => invoke(CHANNELS.business.modelsMerge, { fromId, toId, backup }),
      mergePreview: (fromId, toId) => invoke(CHANNELS.business.modelsMergePreview, { fromId, toId }),
      mergeBatches: () => invoke(CHANNELS.business.modelsMergeBatches),
      rollbackMerge: (batchId) => invoke(CHANNELS.business.modelsRollbackMerge, { batchId }),
      referenceAudit: () => invoke(CHANNELS.business.modelsReferenceAudit),
      projectCandidates: () => invoke(CHANNELS.business.modelsProjectCandidates),
      scan: () => invoke(CHANNELS.business.modelsScan),
      backfill: (decisions) => invoke(CHANNELS.business.modelsBackfill, { decisions }),
      batches: () => invoke(CHANNELS.business.modelsBatches),
      rollbackBatch: (batchId) => invoke(CHANNELS.business.modelsRollbackBatch, { batchId }),
      exportCsv: () => invoke(CHANNELS.business.modelsExportCsv),
      importCsv: () => invoke(CHANNELS.business.modelsImportCsv)
    },
  reports: {
    summary: (filter) => invoke(CHANNELS.business.reportSummary, filter),
    dataQuality: () => invoke(CHANNELS.business.reportDataQuality),
    detail: (query) => invoke(CHANNELS.business.reportDetail, query),
    exportExcel: (filter) => invoke(CHANNELS.business.reportExportExcel, filter)
  },
  documentsV117: {
    versions: (docId) => invoke(CHANNELS.business.documentsVersionHistory, docId),
    createVersion: (input) => invoke(CHANNELS.business.documentsCreateVersion, input),
    setLifecycle: (input) => invoke(CHANNELS.business.documentsSetLifecycle, input),
    searchFulltext: (input) => invoke(CHANNELS.business.documentsSearchFulltext, input),
    indexPending: (limit) => invoke(CHANNELS.business.documentsIndexPending, limit == null ? undefined : { limit }),
    indexOne: (docId) => invoke(CHANNELS.business.documentsIndexOne, docId),
    quality: () => invoke(CHANNELS.business.documentsQuality)
  },
  assistant: {
    ask: (question) => invoke(CHANNELS.business.assistantAsk, { question }),
    askV2: (question) => invoke(CHANNELS.business.assistantAskV2, { question }),
    drafts: () => invoke(CHANNELS.business.assistantDrafts),
    saveDraft: (input) => invoke(CHANNELS.business.assistantSaveDraft, input),
    setDraftStatus: (id, status) => invoke(CHANNELS.business.assistantDraftStatus, { id, status }),
    removeDraft: (id) => invoke(CHANNELS.business.assistantDraftRemove, id)
  }
}

/** 只暴露白名单方法，渲染层拿不到 ipcRenderer 本体 */
const api: Api = {
  app: {
    info: () => invoke<AppInfo>(CHANNELS.app.info),
    backupNow: () => invoke<BackupInfo>(CHANNELS.app.backupNow),
    backupList: () => invoke<BackupInfo[]>(CHANNELS.app.backupList),
    restoreInspect: (file: string) => invoke<BackupInspect>(CHANNELS.app.restoreInspect, { file }),
    restoreFiles: (file: string) => invoke<BackupFilesRestoreResult | null>(CHANNELS.app.restoreFiles, { file }),
    restoreSchedule: (file: string, createdAt?: string) =>
      invoke<RestoreStatus>(CHANNELS.app.restoreSchedule, { file, createdAt }),
    restoreCancel: () => invoke<void>(CHANNELS.app.restoreCancel),
    restoreStatus: () => invoke<RestoreStatus | null>(CHANNELS.app.restoreStatus),
    relaunch: () => invoke<void>(CHANNELS.app.relaunch),
    migrateStorage: () => invoke<StorageMigrationSummary | null>(CHANNELS.app.migrateStorage),
    openPath: (absPath: string) => invoke<void>(CHANNELS.app.openPath, absPath),
    logTail: (lines?: number) => invoke<AppLogTail>(CHANNELS.app.logTail, { lines }),
    /** 关窗前的落库请求：回调里把在编辑的行存完，再调 flushDone */
    onBeforeClose: (callback: () => void) => {
      const listener = (): void => callback()
      ipcRenderer.on(CHANNELS.app.beforeClose, listener)
      return () => ipcRenderer.removeListener(CHANNELS.app.beforeClose, listener)
    },
    flushDone: () => ipcRenderer.send(CHANNELS.app.flushDone)
  },
  project: {
    list: (query?: ProjectListQuery) => invoke<Project[]>(CHANNELS.project.list, query),
    get: (id: string) => invoke<Project>(CHANNELS.project.get, id),
    create: (input: ProjectInput) => invoke<Project>(CHANNELS.project.create, input),
    update: (input: ProjectUpdateInput) => invoke<Project>(CHANNELS.project.update, input),
    remove: (id: string) => invoke<void>(CHANNELS.project.remove, id),
    listDeleted: () => invoke<Project[]>(CHANNELS.project.listDeleted),
    restore: (id: string) => invoke<ProjectRestoreResult>(CHANNELS.project.restore, id)
  },
  attachment: {
    list: (projectId: string, category?: AttachmentCategory) =>
      invoke<Attachment[]>(CHANNELS.attachment.list, { projectId, category }),
    add: (input: AttachmentAddInput) => invoke<Attachment[]>(CHANNELS.attachment.add, input),
    remove: (id: string) => invoke<Attachment>(CHANNELS.attachment.remove, id),
    reveal: (id: string) => invoke<void>(CHANNELS.attachment.reveal, id),
    setRev: (input: AttachmentRevInput) => invoke<Attachment>(CHANNELS.attachment.setRev, input)
  },
  drawing: {
    list: (projectId: string) => invoke<Drawing[]>(CHANNELS.drawing.list, projectId),
    create: (input: DrawingInput) => invoke<Drawing>(CHANNELS.drawing.create, input),
    update: (input: DrawingUpdateInput) => invoke<Drawing>(CHANNELS.drawing.update, input),
    remove: (id: string) => invoke<void>(CHANNELS.drawing.remove, id)
  },
  settings: {
    get: () => invoke<Settings>(CHANNELS.settings.get),
    set: (patch: SettingsPatch) => invoke<Settings>(CHANNELS.settings.set, { patch }),
    pickRootDir: () => invoke<string | null>(CHANNELS.settings.pickRootDir),
    pickLibraryRoot: () => invoke<string | null>(CHANNELS.settings.pickLibraryRoot),
    pickMaterialDir: () => invoke<string | null>(CHANNELS.settings.pickMaterialDir),
    pickPurchaseDir: () => invoke<string | null>(CHANNELS.settings.pickPurchaseDir),
    pickInventoryDir: () => invoke<string | null>(CHANNELS.settings.pickInventoryDir),
    pickCadDir: () => invoke<string | null>(CHANNELS.settings.pickCadDir),
    pickInventorDir: () => invoke<string | null>(CHANNELS.settings.pickInventorDir)
  },
  ai: {
    get: () => invoke<AiSettings>(CHANNELS.ai.get),
    set: (patch: AiSettingsPatch) => invoke<AiSettings>(CHANNELS.ai.set, patch),
    test: () => invoke<AiTestResult>(CHANNELS.ai.test)
  },
  product: {
    list: (query?: CoolingProductQuery | string) => invoke<CoolingProduct[]>(CHANNELS.product.list, query ?? {}),
    detail: (productCode: string) =>
      invoke<CoolingProductDetail>(CHANNELS.product.detail, productCode),
    series: () => invoke<string[]>(CHANNELS.product.series),
    save: (input: CoolingProductSaveInput) => invoke<CoolingProduct>(CHANNELS.product.save, input),
    setStatus: (productCode: string, status: ProductStatus) =>
      invoke<CoolingProduct>(CHANNELS.product.setStatus, { productCode, status }),
    remove: (productCode: string) => invoke<void>(CHANNELS.product.remove, productCode),
    history: (productCode: string) => invoke<ProductChangeLog[]>(CHANNELS.product.history, productCode),
    pickImportFile: () => invoke<string | null>(CHANNELS.product.pickImportFile),
    importPreview: (file: string, sheetName?: string, strategy?: ProductImportStrategy) =>
      invoke<CoolingProductImportPreview>(CHANNELS.product.importPreview, { file, sheetName, strategy }),
    importApply: (input: { file: string; sheetName: string; strategy: ProductImportStrategy }) =>
      invoke<CoolingProductImportResult>(CHANNELS.product.importApply, input),
    importBatches: () => invoke<ProductImportBatch[]>(CHANNELS.product.importBatches)
  },
  documents: {
    list: (query?: TechDocumentQuery) => invoke<TechDocumentPage>(CHANNELS.documents.list, query),
    detail: (id: number) => invoke<TechDocument>(CHANNELS.documents.detail, id),
    stats: () => invoke<TechDocumentStats>(CHANNELS.documents.stats),
    categories: () => invoke<DocCategory[]>(CHANNELS.documents.categories),
    addCategory: (name: string) => invoke<DocCategory[]>(CHANNELS.documents.addCategory, name),
    save: (input: TechDocumentInput) => invoke<TechDocument>(CHANNELS.documents.save, input),
    setStatus: (id: number, status: DocStatus) =>
      invoke<TechDocument>(CHANNELS.documents.setStatus, { id, status }),
    removeIndex: (id: number) => invoke<void>(CHANNELS.documents.removeIndex, id),
    restoreIndex: (id: number) => invoke<TechDocument>(CHANNELS.documents.restoreIndex, id),
    purge: (id: number) => invoke<void>(CHANNELS.documents.purge, id),
    duplicates: () => invoke<DuplicateDocumentGroup[]>(CHANNELS.documents.duplicates),
    trash: (id: number) => invoke<void>(CHANNELS.documents.trash, id),
    checkIndex: () => invoke<DocIndexCheckResult>(CHANNELS.documents.checkIndex),
    open: (id: number) => invoke<void>(CHANNELS.documents.open, id),
    reveal: (id: number) => invoke<void>(CHANNELS.documents.reveal, id),
    pickFiles: () => invoke<string[]>(CHANNELS.documents.pickFiles),
    pickFolder: () => invoke<string | null>(CHANNELS.documents.pickFolder),
    archiveFiles: (paths: string[], category?: string) =>
      invoke<ArchiveFilesResult>(CHANNELS.documents.archiveFiles, { paths, category }),
    archiveFolder: (dir: string, category?: string) =>
      invoke<ArchiveFilesResult>(CHANNELS.documents.archiveFolder, { dir, category }),
    logs: (id: number) => invoke<DocLog[]>(CHANNELS.documents.logs, id)
  },
  dashboard: {
    overview: () => invoke<DashboardOverview>(CHANNELS.dashboard.overview)
  },
  search: {
    global: (keyword: string) => invoke<GlobalSearchResult>(CHANNELS.search.global, keyword)
  },
  library: {
    scan: (options?: { allowPartial?: boolean }) => invoke<LibraryScanResult>(CHANNELS.library.scan, options),
    cancelScan: () => invoke<boolean>(CHANNELS.library.cancelScan),
    stats: () => invoke<LibraryStats>(CHANNELS.library.stats),
    query: (query: LibraryQuery) => invoke<LibraryPage>(CHANNELS.library.query, query),
    tree: (parent: string) => invoke<LibraryDirNode[]>(CHANNELS.library.tree, parent),
    setCategory: (filePath: string, category: LibraryCategory) =>
      invoke<LibraryStats>(CHANNELS.library.setCategory, { path: filePath, category }),
    setDirCategory: (dir: string, category: LibraryCategory) =>
      invoke<number>(CHANNELS.library.setDirCategory, { dir, category }),
    reveal: (filePath: string) => invoke<void>(CHANNELS.library.reveal, filePath),
    open: (filePath: string) => invoke<void>(CHANNELS.library.open, filePath),
    exportIndex: () => invoke<LibraryExportResult>(CHANNELS.library.exportIndex),
    roots: () => invoke<string[]>(CHANNELS.library.roots),
    pickRoot: () => invoke<string | null>(CHANNELS.library.pickRoot),
    addRoot: (dirPath: string) => invoke<string[]>(CHANNELS.library.addRoot, dirPath),
    removeRoot: (dirPath: string) => invoke<string[]>(CHANNELS.library.removeRoot, dirPath)
  },
  workspace: {
    list: () => invoke<Workspace[]>(CHANNELS.workspace.list),
    detail: (id: string) => invoke<WorkspaceDetail>(CHANNELS.workspace.detail, id),
    create: (name?: string) => invoke<Workspace>(CHANNELS.workspace.create, name),
    rename: (id: string, patch: { name?: string; note?: string | null }) =>
      invoke<Workspace>(CHANNELS.workspace.rename, { id, patch }),
    remove: (id: string) => invoke<void>(CHANNELS.workspace.remove, id),
    addPaths: (workspaceId: string, paths: string[]) =>
      invoke<WorkspaceDetail>(CHANNELS.workspace.addPaths, { workspaceId, paths }),
    pickAndAdd: (workspaceId: string, mode: 'file' | 'directory') =>
      invoke<WorkspaceDetail | null>(CHANNELS.workspace.pickAndAdd, { workspaceId, mode }),
    importCadFiles: (workspaceId: string, paths: string[]) =>
      invoke<CadImportResult>(CHANNELS.workspace.importCadFiles, { workspaceId, paths }),
    pickCad: (workspaceId: string) => invoke<CadImportResult | null>(CHANNELS.workspace.pickCad, { workspaceId }),
    removeRoot: (workspaceId: string, rootPath: string) =>
      invoke<WorkspaceDetail>(CHANNELS.workspace.removeRoot, { workspaceId, rootPath }),
    rescan: (workspaceId: string) => invoke<WorkspaceDetail>(CHANNELS.workspace.rescan, workspaceId),
    query: (query: WorkspaceQuery) => invoke<WorkspaceFilePage>(CHANNELS.workspace.query, query),
    open: (id: number) => invoke<void>(CHANNELS.workspace.open, id),
    reveal: (id: number) => invoke<void>(CHANNELS.workspace.reveal, id),
    pathsFromDrop: (files: File[]) => {
      try {
        return files.map((file) => webUtils.getPathForFile(file)).filter((item) => item.length > 0)
      } catch {
        return []
      }
    }
  },
  material: {
    list: (query?: MaterialQuery) => invoke<Material[]>(CHANNELS.material.list, query),
    models: () => invoke<string[]>(CHANNELS.material.models),
    upsert: (input: MaterialUpsertInput) => invoke<Material>(CHANNELS.material.upsert, input),
    update: (input: MaterialUpdateInput) => invoke<Material>(CHANNELS.material.update, input),
    remove: (id: string) => invoke<void>(CHANNELS.material.remove, id),
    cards: () => invoke<MaterialCard[]>(CHANNELS.material.cards),
    createCard: (input: MaterialCardCreateInput) => invoke<MaterialCard>(CHANNELS.material.createCard, input),
    copyCard: (input: MaterialCardCopyInput) => invoke<MaterialCard>(CHANNELS.material.copyCard, input),
    renameCard: (id: string, towerModel: string) =>
      invoke<MaterialCard>(CHANNELS.material.renameCard, { id, towerModel }),
    setCardKind: (id: string, kind: 'open' | 'closed') =>
      invoke<MaterialCard>(CHANNELS.material.setCardKind, { id, kind }),
    setCardCategoryOrder: (id: string, order: string[]) =>
      invoke<MaterialCard>(CHANNELS.material.setCardCategoryOrder, { id, order }),
    removeCard: (id: string) => invoke<void>(CHANNELS.material.removeCard, id),
    deletedCards: () => invoke<MaterialCardDeleted[]>(CHANNELS.material.deletedCards),
    restoreCard: (id: string) => invoke<void>(CHANNELS.material.restoreCard, id),
    purgeCard: (id: string) => invoke<void>(CHANNELS.material.purgeCard, id),
    exportDir: () => invoke<string>(CHANNELS.material.exportDir),
    openExportDir: () => invoke<void>(CHANNELS.material.openExportDir),
    pickExportDir: () => invoke<string | null>(CHANNELS.material.pickExportDir),
    exportCard: (towerModel: string) => invoke<MaterialExportResult>(CHANNELS.material.exportCard, { towerModel }),
    exportAll: () => invoke<MaterialExportResult>(CHANNELS.material.exportAll),
    oldExports: (input: MaterialOldExportsInput) =>
      invoke<MaterialOldExportsResult>(CHANNELS.material.oldExports, input),
    cleanupOldExports: (input: { keepFiles: string[]; files: string[] }) =>
      invoke<MaterialCleanupResult>(CHANNELS.material.cleanupOldExports, input),
    onExportProgress: (callback: (progress: MaterialExportProgress) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, progress: MaterialExportProgress): void => callback(progress)
      ipcRenderer.on(CHANNELS.material.exportProgress, listener)
      return () => ipcRenderer.removeListener(CHANNELS.material.exportProgress, listener)
    },
    importFiles: () => invoke<MaterialImportResult | null>(CHANNELS.material.importFiles),
    importCardMaterials: (input: CardMaterialImportInput) =>
      invoke<CardMaterialImportResult>(CHANNELS.material.importCardMaterials, input)
  },
  engineering: {
    models: () => invoke<EngineeringModel[]>(CHANNELS.engineering.models),
    createModel: (input: { modelCode: string; note?: string }) =>
      invoke<EngineeringModel>(CHANNELS.engineering.createModel, input),
    removeModel: (modelId: string) => invoke<void>(CHANNELS.engineering.removeModel, modelId),
    configs: (modelId?: string) =>
      invoke<ConfigSummary[]>(CHANNELS.engineering.configs, modelId ? { modelId } : undefined),
    configDetail: (configId: string) => invoke<ConfigDetail>(CHANNELS.engineering.configDetail, configId),
    createConfig: (input: ConfigCreateInput) => invoke<ConfigDetail>(CHANNELS.engineering.createConfig, input),
    duplicateConfig: (input: ConfigDuplicateInput) =>
      invoke<ConfigDetail>(CHANNELS.engineering.duplicateConfig, input),
    updateConfig: (input: ConfigUpdateInput) => invoke<ConfigDetail>(CHANNELS.engineering.updateConfig, input),
    removeConfig: (configId: string) => invoke<void>(CHANNELS.engineering.removeConfig, configId),
    saveSpec: (input: SpecInput) => invoke<ConfigDetail>(CHANNELS.engineering.saveSpec, input),
    removeSpec: (input: { id: string; configurationId: string }) =>
      invoke<ConfigDetail>(CHANNELS.engineering.removeSpec, input),
    addMaterial: (input: ConfigMaterialInput) => invoke<ConfigDetail>(CHANNELS.engineering.addMaterial, input),
    updateMaterial: (input: ConfigMaterialPatch) =>
      invoke<ConfigDetail>(CHANNELS.engineering.updateMaterial, input),
    removeMaterial: (input: { id: string; configurationId: string }) =>
      invoke<ConfigDetail>(CHANNELS.engineering.removeMaterial, input),
    parseMaterialImport: (file: string) =>
      invoke<MaterialImportPreview>(CHANNELS.engineering.parseMaterialImport, { file }),
    importMaterials: (input: MaterialImportInput) =>
      invoke<ConfigMaterialImportResult>(CHANNELS.engineering.importMaterials, input),
    confirmBlankQty: (input: { configurationId: string }) =>
      invoke<ConfigDetail>(CHANNELS.engineering.confirmBlankQty, input),
    reorderMaterials: (input: { configurationId: string; orderedIds: string[] }) =>
      invoke<ConfigDetail>(CHANNELS.engineering.reorderMaterials, input),
    fileSet: (configId: string) => invoke<FileSetDetail>(CHANNELS.engineering.fileSet, configId),
    saveFileBinding: (input: FileBindingInput) => invoke<FileSetDetail>(CHANNELS.engineering.saveFileBinding, input),
    scanFileSet: (input: { configurationId: string }) =>
      invoke<FileSetDetail>(CHANNELS.engineering.scanFileSet, input),
    checkFileSet: (configurationId: string) => invoke<FileSetDetail>(CHANNELS.engineering.checkFileSet, configurationId),
    pickDir: (input: FilePickInput) => invoke<string | null>(CHANNELS.engineering.pickDir, input),
    pickFile: (input: FilePickInput) => invoke<string | null>(CHANNELS.engineering.pickFile, input),
    openFile: (absPath: string) => invoke<void>(CHANNELS.engineering.openFile, absPath),
    openFolder: (absPath: string) => invoke<void>(CHANNELS.engineering.openFolder, absPath)
  },
  selector: {
    buildScheme: (input: SchemeBuildInput) => invoke<SchemeResult>(CHANNELS.selector.buildScheme, input)
  },
  orders: {
    create: (input: OrderCreateInput) => invoke<OrderDetail>(CHANNELS.orders.create, input),
    list: (query?: OrderListQuery) => invoke<OrderSummary[]>(CHANNELS.orders.list, query),
    detail: (orderId: string) => invoke<OrderDetail>(CHANNELS.orders.detail, orderId),
    updateDraft: (input: OrderDraftUpdateInput) => invoke<OrderDetail>(CHANNELS.orders.updateDraft, input),
    confirm: (orderId: string) => invoke<OrderDetail>(CHANNELS.orders.confirm, orderId),
    cancel: (orderId: string) => invoke<OrderDetail>(CHANNELS.orders.cancel, orderId),
    duplicate: (orderId: string) => invoke<OrderDetail>(CHANNELS.orders.duplicate, orderId),
    exportExcel: (orderId: string) => invoke<string | null>(CHANNELS.orders.exportExcel, orderId)
  },
  inventory: {
    list: (query?: InventoryQuery) => invoke<InventoryItem[]>(CHANNELS.inventory.list, query),
    create: (input: InventoryCreateInput) => invoke<InventoryItem>(CHANNELS.inventory.create, input),
    update: (input: InventoryUpdateInput) => invoke<InventoryItem>(CHANNELS.inventory.update, input),
    remove: (id: string) => invoke<void>(CHANNELS.inventory.remove, id),
    match: (rows: InventoryMatchInputRow[]) => invoke<InventoryMatch[]>(CHANNELS.inventory.match, rows),
    movements: (itemId?: string, limit?: number) =>
      invoke<InventoryMovement[]>(CHANNELS.inventory.movements, { itemId, limit }),
    orderUsage: (orderId: string) => invoke<InventoryOrderUsage[]>(CHANNELS.inventory.orderUsage, orderId),
    returnOrder: (orderId: string) => invoke<InventoryReturnResult>(CHANNELS.inventory.returnOrder, orderId),
    exportExcel: () => invoke<InventoryExportResult>(CHANNELS.inventory.exportExcel),
    cleanupOldExports: (keepFile: string) =>
      invoke<{ deleted: number }>(CHANNELS.inventory.cleanupOldExports, keepFile),
    pickImportFile: () => invoke<string | null>(CHANNELS.inventory.pickImportFile),
    importPreview: (file: string) => invoke<InventoryImportPreview>(CHANNELS.inventory.importPreview, file),
    importApply: (rows: InventoryImportRow[]) =>
      invoke<{ created: number; updated: number }>(CHANNELS.inventory.importApply, rows),
    openExportDir: () => invoke<void>(CHANNELS.inventory.openExportDir)
  },
  purchase: {
    list: () => invoke<PurchaseOrder[]>(CHANNELS.purchase.list),
    detail: (id: string) => invoke<PurchaseOrderDetail>(CHANNELS.purchase.detail, id),
    create: (input: PurchaseCreateInput) => invoke<PurchaseOrderDetail>(CHANNELS.purchase.create, input),
    remove: (id: string) => invoke<void>(CHANNELS.purchase.remove, id),
    setStatus: (id: string, status: PurchaseStatus) =>
      invoke<PurchaseOrder>(CHANNELS.purchase.setStatus, { id, status }),
    updateMeta: (patch: PurchaseMetaPatch) => invoke<PurchaseOrder>(CHANNELS.purchase.updateMeta, patch),
    addItem: (input: PurchaseItemInput) => invoke<PurchaseItem>(CHANNELS.purchase.addItem, input),
    updateItem: (patch: PurchaseItemPatch) => invoke<PurchaseItem>(CHANNELS.purchase.updateItem, patch),
    removeItem: (id: string) => invoke<void>(CHANNELS.purchase.removeItem, id),
    moveItem: (id: string, dir: 'up' | 'down') => invoke<void>(CHANNELS.purchase.moveItem, { id, dir }),
    moveItemTo: (id: string, targetId: string) => invoke<void>(CHANNELS.purchase.moveItemTo, { id, targetId }),
    updateGroups: (orderId: string, groups: PurchaseGroup[]) =>
      invoke<PurchaseGroup[]>(CHANNELS.purchase.updateGroups, { orderId, groups }),
    removeGroup: (orderId: string, key: string) => invoke<void>(CHANNELS.purchase.removeGroup, { orderId, key }),
    saveGroupTemplate: (groups: PurchaseGroup[]) =>
      invoke<PurchaseGroup[]>(CHANNELS.purchase.saveGroupTemplate, { groups }),
    undoDelete: (orderId: string) => invoke<PurchaseUndoResult | null>(CHANNELS.purchase.undoDelete, { orderId }),
    redoDelete: (orderId: string) => invoke<PurchaseUndoResult | null>(CHANNELS.purchase.redoDelete, { orderId }),
    clearUndo: (orderId: string) => invoke<void>(CHANNELS.purchase.clearUndo, { orderId }),
    listDeleted: () => invoke<PurchaseDeletedEntry[]>(CHANNELS.purchase.listDeleted),
    restoreDeleted: (kind: 'order' | 'item', id: string) =>
      invoke<void>(CHANNELS.purchase.restoreDeleted, { kind, id }),
    purgeDeleted: (kind: 'order' | 'item', id: string) => invoke<void>(CHANNELS.purchase.purgeDeleted, { kind, id }),
    purgeAllDeleted: () => invoke<{ orders: number; items: number }>(CHANNELS.purchase.purgeAllDeleted),
    generateDraft: (id: string, plan?: { rows?: DraftRowInput[]; inventoryUse?: InventoryUse[] }) =>
      invoke<PurchaseOrderDetail>(CHANNELS.purchase.generateDraft, { id, plan }),
    generateTowerDraft: (id: string, towerModel: string) =>
      invoke<PurchaseOrderDetail>(CHANNELS.purchase.generateTowerDraft, { id, towerModel }),
    checkDraft: (model: string) =>
      invoke<{ cardModel: string; rowCount: number }>(CHANNELS.purchase.checkDraft, { model }),
    exportXlsx: (id: string) => invoke<string | null>(CHANNELS.purchase.exportXlsx, id),
    analyzeFiles: (online?: boolean) => invoke<AnalysisCandidate | null>(CHANNELS.purchase.analyzeFiles, online),
    analyzePaths: (paths: string[], online?: boolean) =>
      invoke<AnalysisCandidate>(CHANNELS.purchase.analyzePaths, { paths, online }),
    onAnalyzeProgress: (callback: (progress: AnalysisProgress) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, progress: AnalysisProgress): void => callback(progress)
      ipcRenderer.on(CHANNELS.purchase.analyzeProgress, listener)
      return () => ipcRenderer.removeListener(CHANNELS.purchase.analyzeProgress, listener)
    },
    pathsFromDrop: (files: File[]) => {
      // 渲染层拿不到 file.path，必须用 webUtils 换真实路径（只读，不动文件）
      try {
        return files.map((file) => webUtils.getPathForFile(file)).filter((item) => item.length > 0)
      } catch {
        return []
      }
    },
    previewDraft: (model: string, towerQty: number) =>
      invoke<DraftPreview>(CHANNELS.purchase.previewDraft, { model, towerQty }),
    createFromPreview: (input: PurchaseCreateInput & { rows?: DraftRowInput[]; inventoryUse?: InventoryUse[] }) =>
      invoke<PurchaseOrderDetail>(CHANNELS.purchase.createFromPreview, input),
    createMultiFromPreview: (input: PurchaseCreateInput & { towers: PurchaseTower[]; rows: DraftRowInput[] }) =>
      invoke<PurchaseOrderDetail>(CHANNELS.purchase.createMultiFromPreview, input),
    exportToDir: (id: string, cadFiles?: string[]) =>
      invoke<PurchaseExportResult>(CHANNELS.purchase.exportToDir, { id, cadFiles }),
    cadCandidates: (model: string) => invoke<CadFileOption[]>(CHANNELS.purchase.cadCandidates, { model }),
    importCadForModel: (model: string, paths: string[]) =>
      invoke<CadImportForModelResult>(CHANNELS.purchase.importCadForModel, { model, paths }),
    pickCadFiles: () => invoke<CadFileOption[]>(CHANNELS.purchase.pickCadFiles),
    openExportDir: () => invoke<{ dir: string }>(CHANNELS.purchase.openExportDir),
    readMaterialExcel: (file: string) => invoke<OrderMaterialParseResult>(CHANNELS.purchase.readMaterialExcel, { file })
  },
  design: {
    buildElbow: (input: DesignElbowInput) => invoke<DesignBuildResult>(CHANNELS.design.buildElbow, input),
    scanProject: (dir?: string) => invoke<DesignProjectScan>(CHANNELS.design.scanProject, { dir }),
    pickProjectDir: () => invoke<string | null>(CHANNELS.design.pickProjectDir),
    pickRequirementFiles: () => invoke<string[]>(CHANNELS.design.pickRequirementFiles),
    importRequirement: (paths: string[]) => invoke<DesignParsedRequirement>(CHANNELS.design.importRequirement, paths),
    openPath: (absPath: string) => invoke<void>(CHANNELS.design.openPath, absPath),
    listLibraryTowers: () => invoke<LibraryTower[]>(CHANNELS.design.listLibraryTowers),
    generateLibraryProject: (input: LibraryProjectInput) =>
      invoke<LibraryProjectResult>(CHANNELS.design.generateLibraryProject, input),
    pickLibraryOutDir: () => invoke<string | null>(CHANNELS.design.pickLibraryOutDir)
  },
  workcenter: {
    overview: () => invoke<WorkcenterOverview>(CHANNELS.workcenter.overview),
    tasks: (query?: TaskQuery) => invoke<Task[]>(CHANNELS.workcenter.tasks, query),
    taskDetail: (id: string) => invoke<Task>(CHANNELS.workcenter.taskDetail, id),
    taskCreate: (input: TaskInput) => invoke<Task>(CHANNELS.workcenter.taskCreate, input),
    taskUpdate: (patch: TaskPatch) => invoke<Task>(CHANNELS.workcenter.taskUpdate, patch),
    taskSetStatus: (id: string, status: TaskStatus) =>
      invoke<Task>(CHANNELS.workcenter.taskSetStatus, { id, status }),
    taskSnooze: (id: string, days?: number) =>
      invoke<Task>(CHANNELS.workcenter.taskSnooze, { id, days }),
    taskRemove: (id: string) => invoke<void>(CHANNELS.workcenter.taskRemove, id),
    taskEvents: (taskId: string) => invoke<TaskEvent[]>(CHANNELS.workcenter.taskEvents, taskId),
    inbox: (status: 'inbox' | 'converted' | 'archived' | 'all' = 'inbox') =>
      invoke<InboxItem[]>(CHANNELS.workcenter.inbox, status),
    inboxCapture: (content: string, kind?: InboxKind) =>
      invoke<InboxItem>(CHANNELS.workcenter.inboxCapture, { content, kind }),
    inboxConvert: (id: string, input?: Partial<TaskInput>) =>
      invoke<Task>(CHANNELS.workcenter.inboxConvert, { id, input }),
    inboxArchive: (id: string) => invoke<InboxItem>(CHANNELS.workcenter.inboxArchive, id),
    inboxRestore: (id: string) => invoke<InboxItem>(CHANNELS.workcenter.inboxRestore, id),
    inboxRemove: (id: string) => invoke<void>(CHANNELS.workcenter.inboxRemove, id),
    calendar: (from: string, to: string) => invoke<CalendarEntry[]>(CHANNELS.workcenter.calendar, { from, to })
  },
  business: businessApi
}

contextBridge.exposeInMainWorld('api', api)
