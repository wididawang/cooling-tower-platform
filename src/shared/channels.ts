export const CHANNELS = {
  app: {
    info: 'app:info',
    backupNow: 'app:backupNow',
    backupList: 'app:backupList',
    openPath: 'app:openPath'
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
    pickLibraryRoot: 'settings:pickLibraryRoot'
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
    remove: 'material:remove'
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
    listDeleted: 'purchase:listDeleted',
    restoreDeleted: 'purchase:restoreDeleted',
    purgeDeleted: 'purchase:purgeDeleted',
    generateDraft: 'purchase:generateDraft',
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
