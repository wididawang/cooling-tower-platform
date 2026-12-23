export const CHANNELS = {
  app: {
    info: 'app:info',
    backupNow: 'app:backupNow',
    backupList: 'app:backupList',
    /** 只检查某个备份里有多少数据，不安排恢复 */
    restoreInspect: 'app:restoreInspect',
    /** 把备份里的项目资料复制到新目录，不覆盖现有文件 */
    restoreFiles: 'app:restoreFiles',
    /** 安排下次启动时从某个备份恢复 */
    restoreSchedule: 'app:restoreSchedule',
    /** 取消待执行的恢复 */
    restoreCancel: 'app:restoreCancel',
    /** 查询是否有待执行的恢复 */
    restoreStatus: 'app:restoreStatus',
    /** 重启应用（让待恢复生效） */
    relaunch: 'app:relaunch',
    /** 显式迁移数据存储位置（选择目标文件夹 -> staging 复制校验 -> 重启生效） */
    migrateStorage: 'app:migrateStorage',
    openPath: 'app:openPath',
    /** 设置页看运行日志尾部 */
    logTail: 'app:logTail',
    /** 主进程要关窗时先问渲染层：还有没落库的编辑就先存一遍 */
    beforeClose: 'app:before-close',
    flushDone: 'app:flush-done'
  },
  project: {
    list: 'project:list',
    get: 'project:get',
    create: 'project:create',
    update: 'project:update',
    remove: 'project:remove',
    /** 最近删除列表 */
    listDeleted: 'project:listDeleted',
    /** 从最近删除恢复 */
    restore: 'project:restore'
  },
  attachment: {
    list: 'attachment:list',
    add: 'attachment:add',
    remove: 'attachment:remove',
    reveal: 'attachment:reveal',
    setRev: 'attachment:setRev'
  },
  drawing: {
    list: 'drawing:list',
    create: 'drawing:create',
    update: 'drawing:update',
    remove: 'drawing:remove'
  },
  settings: {
    get: 'settings:get',
    set: 'settings:set',
    pickRootDir: 'settings:pickRootDir',
    pickLibraryRoot: 'settings:pickLibraryRoot',
    pickMaterialDir: 'settings:pickMaterialDir',
    pickPurchaseDir: 'settings:pickPurchaseDir',
    pickInventoryDir: 'settings:pickInventoryDir',
    pickCadDir: 'settings:pickCadDir',
    pickInventorDir: 'settings:pick-inventor-dir'
  },
  ai: {
    get: 'ai:get',
    set: 'ai:set',
    test: 'ai:test'
  },
  product: {
    list: 'product:list',
    detail: 'product:detail',
    series: 'product:series',
    save: 'product:save',
    setStatus: 'product:setStatus',
    remove: 'product:remove',
    history: 'product:history',
    pickImportFile: 'product:pick-import-file',
    importPreview: 'product:import-preview',
    importApply: 'product:import-apply',
    importBatches: 'product:import-batches'
  },
  documents: {
    list: 'documents:list',
    detail: 'documents:detail',
    stats: 'documents:stats',
    categories: 'documents:categories',
    addCategory: 'documents:add-category',
    save: 'documents:save',
    setStatus: 'documents:set-status',
    removeIndex: 'documents:remove-index',
    restoreIndex: 'documents:restore-index',
    purge: 'documents:purge',
    duplicates: 'documents:duplicates',
    trash: 'documents:trash',
    checkIndex: 'documents:check-index',
    open: 'documents:open',
    reveal: 'documents:reveal',
    pickFiles: 'documents:pick-files',
    pickFolder: 'documents:pick-folder',
    archiveFiles: 'documents:archive-files',
    archiveFolder: 'documents:archive-folder',
    logs: 'documents:logs'
  },
  dashboard: {
    overview: 'dashboard:overview'
  },
  search: {
    global: 'search:global'
  },
  library: {
    scan: 'library:scan',
    /** 取消正在进行的资料库索引扫描（保留旧索引） */
    cancelScan: 'library:cancelScan',
    stats: 'library:stats',
    query: 'library:query',
    tree: 'library:tree',
    setCategory: 'library:setCategory',
    setDirCategory: 'library:setDirCategory',
    reveal: 'library:reveal',
    open: 'library:open',
    exportIndex: 'library:exportIndex',
    roots: 'library:roots',
    pickRoot: 'library:pickRoot',
    addRoot: 'library:addRoot',
    removeRoot: 'library:removeRoot'
  },
  workspace: {
    list: 'workspace:list',
    detail: 'workspace:detail',
    create: 'workspace:create',
    rename: 'workspace:rename',
    remove: 'workspace:remove',
    addPaths: 'workspace:addPaths',
    pickAndAdd: 'workspace:pickAndAdd',
    importCadFiles: 'workspace:importCadFiles',
    pickCad: 'workspace:pickCad',
    removeRoot: 'workspace:removeRoot',
    rescan: 'workspace:rescan',
    query: 'workspace:query',
    open: 'workspace:open',
    reveal: 'workspace:reveal'
  },
  material: {
    list: 'material:list',
    models: 'material:models',
    upsert: 'material:upsert',
    update: 'material:update',
    remove: 'material:remove',
    cards: 'material:cards',
    createCard: 'material:create-card',
    copyCard: 'material:copy-card',
    renameCard: 'material:rename-card',
    setCardKind: 'material:set-card-kind',
    setCardCategoryOrder: 'material:set-card-category-order',
    removeCard: 'material:remove-card',
    deletedCards: 'material:deleted-cards',
    restoreCard: 'material:restore-card',
    purgeCard: 'material:purge-card',
    exportDir: 'material:export-dir',
    openExportDir: 'material:open-export-dir',
    pickExportDir: 'material:pick-export-dir',
    exportCard: 'material:export-card',
    exportAll: 'material:export-all',
    exportProgress: 'material:export-progress',
    oldExports: 'material:old-exports',
    cleanupOldExports: 'material:cleanup-old-exports',
    importFiles: 'material:import-files',
    importCardMaterials: 'material:import-card-materials'
  },
  /** V4.0 工程资料库：塔型配置、规格参数、按配置的单台用料、配置版本 */
  engineering: {
    models: 'engineering:models',
    createModel: 'engineering:create-model',
    removeModel: 'engineering:remove-model',
    configs: 'engineering:configs',
    configDetail: 'engineering:config-detail',
    createConfig: 'engineering:create-config',
    duplicateConfig: 'engineering:duplicate-config',
    updateConfig: 'engineering:update-config',
    removeConfig: 'engineering:remove-config',
    saveSpec: 'engineering:save-spec',
    removeSpec: 'engineering:remove-spec',
    addMaterial: 'engineering:add-material',
    updateMaterial: 'engineering:update-material',
    removeMaterial: 'engineering:remove-material',
    parseMaterialImport: 'engineering:parse-material-import',
    importMaterials: 'engineering:import-materials',
    confirmBlankQty: 'engineering:confirm-blank-qty',
    reorderMaterials: 'engineering:reorder-materials',
    fileSet: 'engineering:file-set',
    saveFileBinding: 'engineering:save-file-binding',
    scanFileSet: 'engineering:scan-file-set',
    checkFileSet: 'engineering:check-file-set',
    pickDir: 'engineering:pick-dir',
    pickFile: 'engineering:pick-file',
    openFile: 'engineering:open-file',
    openFolder: 'engineering:open-folder'
  },
  selector: {
    buildScheme: 'selector:build-scheme'
  },
  orders: {
    create: 'orders:create',
    list: 'orders:list',
    detail: 'orders:detail',
    updateDraft: 'orders:update-draft',
    confirm: 'orders:confirm',
    cancel: 'orders:cancel',
    duplicate: 'orders:duplicate',
    exportExcel: 'orders:export-excel'
  },
  purchase: {
    list: 'purchase:list',
    detail: 'purchase:detail',
    create: 'purchase:create',
    remove: 'purchase:remove',
    setStatus: 'purchase:setStatus',
    updateMeta: 'purchase:updateMeta',
    addItem: 'purchase:addItem',
    updateItem: 'purchase:updateItem',
    removeItem: 'purchase:removeItem',
    moveItem: 'purchase:moveItem',
    moveItemTo: 'purchase:moveItemTo',
    updateGroups: 'purchase:updateGroups',
    removeGroup: 'purchase:removeGroup',
    saveGroupTemplate: 'purchase:saveGroupTemplate',
    undoDelete: 'purchase:undoDelete',
    redoDelete: 'purchase:redoDelete',
    clearUndo: 'purchase:clearUndo',
    listDeleted: 'purchase:listDeleted',
    restoreDeleted: 'purchase:restoreDeleted',
    purgeDeleted: 'purchase:purgeDeleted',
    purgeAllDeleted: 'purchase:purgeAllDeleted',
    generateDraft: 'purchase:generateDraft',
    generateTowerDraft: 'purchase:generateTowerDraft',
    checkDraft: 'purchase:checkDraft',
    exportXlsx: 'purchase:exportXlsx',
    analyzeFiles: 'purchase:analyzeFiles',
    /** 拖入的合同 / 技术方案：直接给路径就识别，不再弹文件选择框 */
    analyzePaths: 'purchase:analyzePaths',
    /** 识别时主进程逐文件、逐阶段推进度 */
    analyzeProgress: 'purchase:analyzeProgress',
    /** 建单前按「单台用量 × 台数」先算一遍，只给界面看，不写库 */
    previewDraft: 'purchase:previewDraft',
    /** 用户确认清单后一次性建单 + 写明细 */
    createFromPreview: 'purchase:createFromPreview',
    createMultiFromPreview: 'purchase:createMultiFromPreview',
    /** 存到设置里的采购清单目录：Excel + 原合同/方案 + 选中 CAD 子文件夹 */
    exportToDir: 'purchase:exportToDir',
    /** 按塔型找「冷却塔项目文件 → CAD 图纸」里已登记的 CAD */
    cadCandidates: 'purchase:cadCandidates',
    /** 确认窗拖入 CAD：识别后登记到当前塔型卡片 */
    importCadForModel: 'purchase:importCadForModel',
    /** 手动挑 CAD 图纸 */
    pickCadFiles: 'purchase:pickCadFiles',
    /** 打开设置里的采购清单目录 */
    openExportDir: 'purchase:openExportDir',
    /** 读客户拖入的 Excel 材料表：放宽表头识别，返回单台用量行 + 警告 */
    readMaterialExcel: 'purchase:read-material-excel'
  },
  inventory: {
    list: 'inventory:list',
    create: 'inventory:create',
    update: 'inventory:update',
    remove: 'inventory:remove',
    /** 建采购清单时读一次库存，只读不扣减 */
    match: 'inventory:match',
    movements: 'inventory:movements',
    orderUsage: 'inventory:order-usage',
    returnOrder: 'inventory:return-order',
    /** 库存材料表导出 Excel（写到设置里的库存材料库） */
    exportExcel: 'inventory:export-excel',
    /** 选一个库存材料 Excel 准备导入 */
    pickImportFile: 'inventory:pick-import-file',
    /** 先读一遍 Excel，列出会新增/更新哪些，等用户确认 */
    importPreview: 'inventory:import-preview',
    /** 用户确认后导入 */
    importApply: 'inventory:import-apply',
    /** 在资源管理器里打开库存 Excel 保存目录 */
    openExportDir: 'inventory:open-export-dir',
    /** 用户确认后清理旧导出版本，只留最新 */
    cleanupOldExports: 'inventory:cleanup-old-exports'
  },
  design: {
    /** 调 Inventor 内核生成承插弯头 .ipt */
    buildElbow: 'design:build-elbow',
    /** 扫项目文件夹，返回真实的 .iam/.ipt 清单 */
    scanProject: 'design:scan-project',
    /** 选一个项目文件夹 */
    pickProjectDir: 'design:pick-project-dir',
    /** 选需求材料（图片 / 表格 / 文本） */
    pickRequirementFiles: 'design:pick-requirement-files',
    /** 读材料抽参数，只回填不落库 */
    importRequirement: 'design:import-requirement',
    /** 用系统默认程序打开文件（.ipt 会拉起 Inventor） */
    openPath: 'design:open-path',
    /** 列零件库里可用的塔型 */
    listLibraryTowers: 'design:list-library-towers',
    /** 按塔型 + 台数生成项目结构并出零件需求清单 */
    generateLibraryProject: 'design:generate-library-project',
    /** 选项目输出目录 */
    pickLibraryOutDir: 'design:pick-library-out-dir'
  },
  workcenter: {
    overview: 'workcenter:overview',
    tasks: 'workcenter:tasks',
    taskDetail: 'workcenter:task-detail',
    taskCreate: 'workcenter:task-create',
    taskUpdate: 'workcenter:task-update',
    taskSetStatus: 'workcenter:task-set-status',
    taskSnooze: 'workcenter:task-snooze',
    taskRemove: 'workcenter:task-remove',
    taskEvents: 'workcenter:task-events',
    inbox: 'workcenter:inbox',
    inboxCapture: 'workcenter:inbox-capture',
    inboxConvert: 'workcenter:inbox-convert',
    inboxArchive: 'workcenter:inbox-archive',
    inboxRestore: 'workcenter:inbox-restore',
    inboxRemove: 'workcenter:inbox-remove',
    calendar: 'workcenter:calendar'
  },
  business: {
    notificationSync: 'business:notification-sync',
    notificationList: 'business:notification-list',
    notificationRead: 'business:notification-read',
    notificationSnooze: 'business:notification-snooze',
    notificationMute: 'business:notification-mute',
    notificationRulesGet: 'business:notification-rules-get',
    notificationRulesSave: 'business:notification-rules-save',
    notificationUnreadCount: 'business:notification-unread-count',
    favoritesList: 'business:favorites-list',
    favoritesToggle: 'business:favorites-toggle',
    recentList: 'business:recent-list',
    recentRecord: 'business:recent-record',
    inboxPickFiles: 'business:inbox-pick-files',
    inboxAttachments: 'business:inbox-attachments',
    inboxOpenAttachment: 'business:inbox-open-attachment',
    milestoneList: 'business:milestone-list',
    milestoneSave: 'business:milestone-save',
    milestoneRemove: 'business:milestone-remove',
    milestoneGenerateTask: 'business:milestone-generate-task',
    deliverableList: 'business:deliverable-list',
    deliverableSave: 'business:deliverable-save',
    deliverableRemove: 'business:deliverable-remove',
    supplierList: 'business:supplier-list',
    supplierSave: 'business:supplier-save',
    supplierRemove: 'business:supplier-remove',
    quoteList: 'business:quote-list',
    quoteSave: 'business:quote-save',
    quoteSelect: 'business:quote-select',
    quoteRemove: 'business:quote-remove',
    trackingList: 'business:tracking-list',
    trackingSave: 'business:tracking-save',
    trackingReceive: 'business:tracking-receive',
    trackingRemove: 'business:tracking-remove',
    trackingFromOrder: 'business:tracking-from-order',
    trackingReceiveToInventory: 'business:tracking-receive-to-inventory',
    receiptList: 'business:receipt-list',
    receiptDiscrepancies: 'business:receipt-discrepancies',
    receiptReverse: 'business:receipt-reverse',
    archiveList: 'business:archive-list',
    archivePage: 'business:archive-page',
    archiveRestore: 'business:archive-restore',
    archiveRestoreEquipment: 'business:archive-restore-equipment',
    prefsGet: 'business:prefs-get',
    prefsSave: 'business:prefs-save',
    safetyList: 'business:safety-list',
    safetySet: 'business:safety-set',
    reservationList: 'business:reservation-list',
    reservationCreate: 'business:reservation-create',
    reservationStatus: 'business:reservation-status',
    stocktakeList: 'business:stocktake-list',
    stocktakeCreate: 'business:stocktake-create',
    kitProjects: 'business:kit-projects',
    bomKit: 'business:bom-kit',
    requirementList: 'business:requirement-list',
    requirementSave: 'business:requirement-save',
    requirementStatus: 'business:requirement-status',
    requirementRemove: 'business:requirement-remove',
    requirementConvert: 'business:requirement-convert',
    qualityList: 'business:quality-list',
    qualitySave: 'business:quality-save',
    qualityStatus: 'business:quality-status',
    qualityEvents: 'business:quality-events',
    qualityRemove: 'business:quality-remove',
    qualityExportExcel: 'business:quality-export-excel',
    qualityPrint: 'business:quality-print',
    equipmentList: 'business:equipment-list',
    equipmentSave: 'business:equipment-save',
    equipmentRemove: 'business:equipment-remove',
    workOrderList: 'business:work-order-list',
    workOrderSave: 'business:work-order-save',
    workOrderStatus: 'business:work-order-status',
    workOrderEvents: 'business:work-order-events',
    workOrderRemove: 'business:work-order-remove',
    afterSalesExportExcel: 'business:after-sales-export-excel',
    afterSalesPrint: 'business:after-sales-print',
    afterSalesStats: 'business:after-sales-stats',
    eventActionStats: 'business:event-action-stats',
    reportSummary: 'business:report-summary',
    reportDetail: 'business:report-detail',
    reportExportExcel: 'business:report-export-excel',
    assistantAsk: 'business:assistant-ask',
    assistantDrafts: 'business:assistant-drafts',
    assistantSaveDraft: 'business:assistant-save-draft',
    assistantDraftStatus: 'business:assistant-draft-status',
    assistantDraftRemove: 'business:assistant-draft-remove',
    modelsList: 'business:models-list',
    modelsUpsert: 'business:models-upsert',
    modelsAddAlias: 'business:models-add-alias',
    modelsMerge: 'business:models-merge',
    modelsScan: 'business:models-scan',
    modelsBackfill: 'business:models-backfill',
    modelsExportCsv: 'business:models-export-csv',
    modelsImportCsv: 'business:models-import-csv',
    modelsBatches: 'business:models-batches',
    modelsRollbackBatch: 'business:models-rollback-batch',
    modelsMergePreview: 'business:models-merge-preview',
    modelsMergeBatches: 'business:models-merge-batches',
    modelsRollbackMerge: 'business:models-rollback-merge',
    modelsReferenceAudit: 'business:models-reference-audit',
    modelsProjectCandidates: 'business:models-project-candidates',
    productionRevisions: 'business:production-revisions',
    productionRevisionSave: 'business:production-revision-save',
    productionRevisionConfirm: 'business:production-revision-confirm',
    productionRevisionClone: 'business:production-revision-clone',
    productionParts: 'business:production-parts',
    productionPartSave: 'business:production-part-save',
    productionPartDelete: 'business:production-part-delete',
    productionPartReview: 'business:production-part-review',
    productionPartPickImport: 'business:production-part-pick-import',
    productionPartPreviewImport: 'business:production-part-preview-import',
    productionPartApplyImport: 'business:production-part-apply-import',
    productionPartExportTemplate: 'business:production-part-export-template',
    productionBatches: 'business:production-batches',
    productionBatchDetail: 'business:production-batch-detail',
    productionBatchCreate: 'business:production-batch-create',
    productionBatchUpdate: 'business:production-batch-update',
    productionBatchCancel: 'business:production-batch-cancel',
    productionCuttingResult: 'business:production-cutting-result',
    productionCuttingFileRegister: 'business:production-cutting-file-register',
    productionCuttingFileCheck: 'business:production-cutting-file-check',
    productionPickExternalFile: 'business:production-pick-external-file',
    productionAssemblyTemplates: 'business:production-assembly-templates',
    productionAssemblyTemplateSave: 'business:production-assembly-template-save',
    productionAssemblyList: 'business:production-assembly-list',
    productionAssemblyCreate: 'business:production-assembly-create',
    productionAssemblyUpdate: 'business:production-assembly-update',
    productionAssemblyItemUpdate: 'business:production-assembly-item-update',
    productionAssemblySignOff: 'business:production-assembly-sign-off',
    productionAssemblyWaive: 'business:production-assembly-waive',
    productionAssemblyExport: 'business:production-assembly-export',
    productionAssemblyPickEvidence: 'business:production-assembly-pick-evidence',
    productionTimeline: 'business:production-timeline',
    reportDataQuality: 'business:report-data-quality',
    notificationSyncLogs: 'business:notification-sync-logs',
    documentsVersionHistory: 'business:documents-version-history',
    documentsSearchFulltext: 'business:documents-search-fulltext',
    documentsIndexPending: 'business:documents-index-pending',
    documentsQuality: 'business:documents-quality',
    documentsCreateVersion: 'business:documents-create-version',
    documentsSetLifecycle: 'business:documents-set-lifecycle',
    documentsIndexOne: 'business:documents-index-one',
    assistantAskV2: 'business:assistant-ask-v2'
  }
} as const

export type AppChannel = (typeof CHANNELS.app)[keyof typeof CHANNELS.app]
export type ProjectChannel = (typeof CHANNELS.project)[keyof typeof CHANNELS.project]
export type AttachmentChannel = (typeof CHANNELS.attachment)[keyof typeof CHANNELS.attachment]
export type DrawingChannel = (typeof CHANNELS.drawing)[keyof typeof CHANNELS.drawing]
export type SettingsChannel = (typeof CHANNELS.settings)[keyof typeof CHANNELS.settings]
export type LibraryChannel = (typeof CHANNELS.library)[keyof typeof CHANNELS.library]
export type ProductChannel = (typeof CHANNELS.product)[keyof typeof CHANNELS.product]
export type DocumentsChannel = (typeof CHANNELS.documents)[keyof typeof CHANNELS.documents]
export type DashboardChannel = (typeof CHANNELS.dashboard)[keyof typeof CHANNELS.dashboard]
export type SearchChannel = (typeof CHANNELS.search)[keyof typeof CHANNELS.search]
export type WorkspaceChannel = (typeof CHANNELS.workspace)[keyof typeof CHANNELS.workspace]
export type MaterialChannel = (typeof CHANNELS.material)[keyof typeof CHANNELS.material]
export type PurchaseChannel = (typeof CHANNELS.purchase)[keyof typeof CHANNELS.purchase]
export type DesignChannel = (typeof CHANNELS.design)[keyof typeof CHANNELS.design]
