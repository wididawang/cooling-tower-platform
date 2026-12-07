export const CHANNELS = {
  app: {
    info: 'app:info',
    backupNow: 'app:backupNow',
    backupList: 'app:backupList',
    /** 只检查某个备份里有多少数据，不安排恢复 */
    restoreInspect: 'app:restoreInspect',
    /** 安排下次启动时从某个备份恢复 */
    restoreSchedule: 'app:restoreSchedule',
    /** 取消待执行的恢复 */
    restoreCancel: 'app:restoreCancel',
    /** 查询是否有待执行的恢复 */
    restoreStatus: 'app:restoreStatus',
    /** 重启应用（让待恢复生效） */
    relaunch: 'app:relaunch',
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
    pickCadDir: 'settings:pickCadDir'
  },
  ai: {
    get: 'ai:get',
    set: 'ai:set',
    test: 'ai:test'
  },
  library: {
    scan: 'library:scan',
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
    importFiles: 'material:import-files'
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
    checkDraft: 'purchase:checkDraft',
    exportXlsx: 'purchase:exportXlsx',
    analyzeFiles: 'purchase:analyzeFiles',
    /** 拖入的合同 / 技术方案：直接给路径就识别，不再弹文件选择框 */
    analyzePaths: 'purchase:analyzePaths',
    /** 建单前按「单台用量 × 台数」先算一遍，只给界面看，不写库 */
    previewDraft: 'purchase:previewDraft',
    /** 用户确认清单后一次性建单 + 写明细 */
    createFromPreview: 'purchase:createFromPreview',
    createMultiFromPreview: 'purchase:createMultiFromPreview',
    /** 存到设置里的采购清单目录：Excel + 原合同/方案 + 选中 CAD 子文件夹 */
    exportToDir: 'purchase:exportToDir',
    /** 按塔型找「冷却塔项目文件 → CAD 图纸」里已登记的 CAD */
    cadCandidates: 'purchase:cadCandidates',
    /** 手动挑 CAD 图纸 */
    pickCadFiles: 'purchase:pickCadFiles',
    /** 打开设置里的采购清单目录 */
    openExportDir: 'purchase:openExportDir'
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
  }
} as const

export type AppChannel = (typeof CHANNELS.app)[keyof typeof CHANNELS.app]
export type ProjectChannel = (typeof CHANNELS.project)[keyof typeof CHANNELS.project]
export type AttachmentChannel = (typeof CHANNELS.attachment)[keyof typeof CHANNELS.attachment]
export type DrawingChannel = (typeof CHANNELS.drawing)[keyof typeof CHANNELS.drawing]
export type SettingsChannel = (typeof CHANNELS.settings)[keyof typeof CHANNELS.settings]
export type LibraryChannel = (typeof CHANNELS.library)[keyof typeof CHANNELS.library]
export type WorkspaceChannel = (typeof CHANNELS.workspace)[keyof typeof CHANNELS.workspace]
export type MaterialChannel = (typeof CHANNELS.material)[keyof typeof CHANNELS.material]
export type PurchaseChannel = (typeof CHANNELS.purchase)[keyof typeof CHANNELS.purchase]
