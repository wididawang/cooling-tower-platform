export const CHANNELS = {
  app: {
    info: 'app:info',
    /** 只读探测塔型资料库 Skill 模板目录与关键文件是否就绪 */
    towerLibraryStatus: 'app:towerLibraryStatus',
    /** 用系统默认程序打开 Skill 的 CAD 图纸（仅限 templates/cad/*.dwg，父页面校验后调用） */
    openSkillCadFile: 'app:openSkillCadFile',
    /** 把 Skill 的 CAD 图纸绝对路径写入系统剪贴板（仅限 templates/cad/*.dwg） */
    copySkillCadPath: 'app:copySkillCadPath',
    /** 把塔型资料库数据写回 Skill 固定文件（只写 data/towers.json 与 templates/data/towers-data.js，页面不传路径） */
    saveTowerLibraryData: 'app:saveTowerLibraryData',
    backupNow: 'app:backupNow',
    backupList: 'app:backupList',
    /** 只读全量校验一份备份（数据库 + manifest 里每个资料文件） */
    backupVerify: 'app:backupVerify',
    /** 选择异盘备份目录 */
    pickOffsiteBackupDir: 'app:pickOffsiteBackupDir',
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
    /** 查询审计降级状态与补写队列情况 */
    auditStatus: 'app:auditStatus',
    /** 主进程通知渲染层：审计状态发生变化（降级 / 恢复），只做非阻断提示 */
    auditStatusChanged: 'app:auditStatusChanged',
    /** 主进程要关窗时先问渲染层：还有没落库的编辑就先存一遍 */
    beforeClose: 'app:before-close',
    flushDone: 'app:flush-done'
  },
  settings: {
    get: 'settings:get',
    set: 'settings:set'
  },
  wallpaper: {
    search: 'wallpaper:search',
    download: 'wallpaper:download'
  },
  search: {
    global: 'search:global'
  },
  library: {
    listFolders: 'library:list-folders',
    createFolder: 'library:create-folder',
    renameFolder: 'library:rename-folder',
    moveFolder: 'library:move-folder',
    deleteFolder: 'library:delete-folder',
    listFiles: 'library:list-files',
    searchFiles: 'library:search-files',
    pickImportFiles: 'library:pick-import-files',
    pickImportFolder: 'library:pick-import-folder',
    /** 第 11 阶段：批量导入任务（主进程后台串行执行，持久化、可续跑/重试） */
    createImportJob: 'library:create-import-job',
    listImportJobs: 'library:list-import-jobs',
    getImportJobDetail: 'library:get-import-job-detail',
    startImportJob: 'library:start-import-job',
    pauseImportJob: 'library:pause-import-job',
    retryFailedImportItems: 'library:retry-failed-import-items',
    importJobUpdated: 'library:import-job-updated',
    searchLibrary: 'library:search-library',
    rebuildSearchIndex: 'library:rebuild-search-index',
    /** 第 11B 前置修复：按明确列出的候选安全清理无数据库引用、无 Pending 登记的孤儿受管副本 */
    cleanupOrphanFiles: 'library:cleanup-orphan-files',
    restoreFile: 'library:restore-file',
    importFile: 'library:import-file',
    renameFile: 'library:rename-file',
    moveFile: 'library:move-file',
    copyFile: 'library:copy-file',
    deleteFile: 'library:delete-file',
    downloadFile: 'library:download-file',
    openWithSystem: 'library:open-with-system',
    getPreview: 'library:get-preview',
    listVersions: 'library:list-versions',
    retryParse: 'library:retry-parse',
    addVersion: 'library:add-version',
    parseUpdated: 'library:parse-updated',
    listConfigurationBindings: 'library:list-configuration-bindings',
    configurationLibraryContext: 'library:configuration-library-context',
    addConfigurationBinding: 'library:add-configuration-binding',
    removeConfigurationBinding: 'library:remove-configuration-binding',
    updateConfigurationBinding: 'library:update-configuration-binding',
    saveConfigurationBindings: 'library:save-configuration-bindings',
    readConfigurationFileText: 'library:read-configuration-file-text'
  },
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
    fileSet: 'engineering:file-set'
  },
  selector: {
    buildScheme: 'selector:build-scheme',
    generateScheme: 'selector:generate-scheme'
  },
  orders: {
    create: 'orders:create',
    list: 'orders:list',
    detail: 'orders:detail',
    libraryContext: 'orders:library-context',
    updateDraft: 'orders:update-draft',
    confirm: 'orders:confirm',
    cancel: 'orders:cancel',
    duplicate: 'orders:duplicate',
    exportExcel: 'orders:export-excel'
  }
} as const

export type SearchChannel = (typeof CHANNELS.search)[keyof typeof CHANNELS.search]