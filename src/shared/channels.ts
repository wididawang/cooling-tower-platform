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
    remove: 'project:remove'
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
    pickMaterialDir: 'settings:pickMaterialDir'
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
    exportIndex: 'library:exportIndex'
  },
  workspace: {
    list: 'workspace:list',
    detail: 'workspace:detail',
    create: 'workspace:create',
    rename: 'workspace:rename',
    remove: 'workspace:remove',
    addPaths: 'workspace:addPaths',
    pickAndAdd: 'workspace:pickAndAdd',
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
    pickExportDir: 'material:pick-export-dir',
    exportCard: 'material:export-card',
    exportAll: 'material:export-all',
    exportProgress: 'material:export-progress',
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
    generateDraft: 'purchase:generateDraft',
    checkDraft: 'purchase:checkDraft',
    exportXlsx: 'purchase:exportXlsx',
    analyzeFiles: 'purchase:analyzeFiles'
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
