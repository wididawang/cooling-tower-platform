import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { CHANNELS } from '@shared/channels'
import type {
  Api,
  AppInfo,
  AppLogTail,
  AuditStatus,
  BackupFilesRestoreResult,
  BackupInfo,
  BackupInspect,
  BackupVerifyResult,
  ConfigCreateInput,
  ConfigDetail,
  ConfigDuplicateInput,
  ConfigMaterialImportResult,
  ConfigMaterialInput,
  ConfigMaterialPatch,
  ConfigSummary,
  ConfigUpdateInput,
  EngineeringModel,
  FileSetDetail,
  GlobalSearchResult,
  DeleteFolderResult,
  ConfigurationBoundFolder,
  ConfigurationLibraryContext,
  ConfigurationLibraryTextResult,
  LibraryFile,
  LibraryFilePreview,
  LibraryFileVersion,
  LibraryFolder,
  LibraryFolderImportPlan,
  LibraryFolderSummary,
  LibraryImportJob,
  LibraryImportJobCreateResult,
  LibraryImportJobDetail,
  LibraryImportResult,
  LibraryOrphanCleanupResult,
  LibraryListFilesInput,
  LibraryParseEvent,
  LibrarySearchFilesInput,
  LibrarySearchIndexRebuildResult,
  LibrarySearchInput,
  LibrarySearchResult,
  MaterialImportInput,
  MaterialImportPreview,
  OrderCreateInput,
  OrderDetail,
  OrderDraftUpdateInput,
  OrderLibraryContext,
  OrderListQuery,
  OrderSummary,
  RestoreStatus,
  SchemeBuildInput,
  SchemeResult,
  Settings,
  SettingsPatch,
  SpecInput,
  StorageMigrationSummary,
  TowerLibraryProbeResult,
  TowerLibrarySaveInput,
  TowerLibrarySaveResult,
  WallpaperDownloadResult,
  WallpaperSearchResult
} from '@shared/types'

function invoke<T>(channel: string, payload?: unknown): Promise<import('@shared/types').Result<T>> {
  return ipcRenderer.invoke(channel, payload) as Promise<import('@shared/types').Result<T>>
}

const api: Api = {
  app: {
    info: () => invoke<AppInfo>(CHANNELS.app.info),
    towerLibraryStatus: () => invoke<TowerLibraryProbeResult>(CHANNELS.app.towerLibraryStatus),
    openSkillCadFile: (fileName: string) => invoke<void>(CHANNELS.app.openSkillCadFile, { fileName }),
    copySkillCadPath: (fileName: string) => invoke<string>(CHANNELS.app.copySkillCadPath, { fileName }),
    saveTowerLibraryData: (input: TowerLibrarySaveInput) =>
      invoke<TowerLibrarySaveResult>(CHANNELS.app.saveTowerLibraryData, input),
    auditStatus: () => invoke<AuditStatus>(CHANNELS.app.auditStatus),
    onAuditStatusChanged: (callback: (status: AuditStatus) => void) => {
      const listener = (_event: unknown, status: AuditStatus): void => callback(status)
      ipcRenderer.on(CHANNELS.app.auditStatusChanged, listener)
      return () => ipcRenderer.removeListener(CHANNELS.app.auditStatusChanged, listener)
    },
    backupNow: () => invoke<BackupInfo>(CHANNELS.app.backupNow),
    backupList: () => invoke<BackupInfo[]>(CHANNELS.app.backupList),
    backupVerify: (file: string) => invoke<BackupVerifyResult>(CHANNELS.app.backupVerify, { file }),
    pickOffsiteBackupDir: () => invoke<string | null>(CHANNELS.app.pickOffsiteBackupDir),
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
  settings: {
    get: () => invoke<Settings>(CHANNELS.settings.get),
    set: (patch: SettingsPatch) => invoke<Settings>(CHANNELS.settings.set, { patch })
  },
  wallpaper: {
    search: (input?: { query?: string; page?: number }) =>
      invoke<WallpaperSearchResult>(CHANNELS.wallpaper.search, input ?? {}),
    download: (input: { id: string; url: string }) =>
      invoke<WallpaperDownloadResult>(CHANNELS.wallpaper.download, input)
  },
  search: {
    global: (keyword: string) => invoke<GlobalSearchResult>(CHANNELS.search.global, keyword)
  },
  library: {
    listFolders: () => invoke<LibraryFolderSummary[]>(CHANNELS.library.listFolders),
    createFolder: (input: { name: string; parentId?: string | null }) =>
      invoke<LibraryFolder>(CHANNELS.library.createFolder, input),
    renameFolder: (input: { folderId: string; name: string }) =>
      invoke<LibraryFolder>(CHANNELS.library.renameFolder, input),
    moveFolder: (input: { folderId: string; parentId: string | null }) =>
      invoke<LibraryFolder>(CHANNELS.library.moveFolder, input),
    deleteFolder: (input: { folderId: string; confirmNonEmpty?: boolean }) =>
      invoke<DeleteFolderResult>(CHANNELS.library.deleteFolder, input),
    listFiles: (input?: LibraryListFilesInput) => invoke<LibraryFile[]>(CHANNELS.library.listFiles, input ?? {}),
    searchFiles: (input?: LibrarySearchFilesInput) =>
      invoke<LibraryFile[]>(CHANNELS.library.searchFiles, input ?? {}),
    searchLibrary: (input?: LibrarySearchInput) =>
      invoke<LibrarySearchResult>(CHANNELS.library.searchLibrary, input ?? {}),
    pickImportFolder: () => invoke<LibraryFolderImportPlan | null>(CHANNELS.library.pickImportFolder),
    createImportJob: (input: { sourceRoot: string; targetParentId: string | null }) =>
      invoke<LibraryImportJobCreateResult>(CHANNELS.library.createImportJob, input),
    listImportJobs: (input?: { limit?: number }) =>
      invoke<LibraryImportJob[]>(CHANNELS.library.listImportJobs, input ?? {}),
    getImportJobDetail: (jobId: string) =>
      invoke<LibraryImportJobDetail>(CHANNELS.library.getImportJobDetail, { jobId }),
    startImportJob: (jobId: string) => invoke<LibraryImportJob>(CHANNELS.library.startImportJob, { jobId }),
    pauseImportJob: (jobId: string) => invoke<LibraryImportJob>(CHANNELS.library.pauseImportJob, { jobId }),
    retryFailedImportItems: (jobId: string) =>
      invoke<LibraryImportJob>(CHANNELS.library.retryFailedImportItems, { jobId }),
    onImportJobUpdated: (callback: (job: LibraryImportJob) => void) => {
      const listener = (_event: unknown, job: LibraryImportJob): void => callback(job)
      ipcRenderer.on(CHANNELS.library.importJobUpdated, listener)
      return () => ipcRenderer.removeListener(CHANNELS.library.importJobUpdated, listener)
    },
    rebuildSearchIndex: () => invoke<LibrarySearchIndexRebuildResult>(CHANNELS.library.rebuildSearchIndex),
    cleanupOrphanFiles: (input: { keys: string[]; confirm: boolean }) =>
      invoke<LibraryOrphanCleanupResult>(CHANNELS.library.cleanupOrphanFiles, input),
    restoreFile: (fileId: string) => invoke<LibraryFile>(CHANNELS.library.restoreFile, { fileId }),
    pickImportFiles: () => invoke<string[]>(CHANNELS.library.pickImportFiles),
    pathsFromDrop: (files: unknown[]) =>
      files
        .map((file) => {
          try {
            return webUtils.getPathForFile(file as File)
          } catch {
            return ''
          }
        })
        .filter((item) => item.length > 0),
    importFile: (input: { folderId: string; sourcePath: string }) =>
      invoke<LibraryImportResult>(CHANNELS.library.importFile, input),
    renameFile: (input: { fileId: string; name: string }) => invoke<LibraryFile>(CHANNELS.library.renameFile, input),
    moveFile: (input: { fileId: string; folderId: string }) => invoke<LibraryFile>(CHANNELS.library.moveFile, input),
    copyFile: (input: { fileId: string; folderId: string }) => invoke<LibraryFile>(CHANNELS.library.copyFile, input),
    deleteFile: (input: { fileId: string }) => invoke<LibraryFile>(CHANNELS.library.deleteFile, input),
    downloadFile: (fileId: string) => invoke<string | null>(CHANNELS.library.downloadFile, fileId),
    openWithSystem: (fileId: string) => invoke<void>(CHANNELS.library.openWithSystem, fileId),
    getPreview: (fileId: string) => invoke<LibraryFilePreview>(CHANNELS.library.getPreview, fileId),
    listVersions: (fileId: string) => invoke<LibraryFileVersion[]>(CHANNELS.library.listVersions, fileId),
    retryParse: (fileId: string) => invoke<LibraryFile>(CHANNELS.library.retryParse, fileId),
    addVersion: (fileId: string) => invoke<LibraryFile | null>(CHANNELS.library.addVersion, fileId),
    onParseUpdated: (callback: (event: LibraryParseEvent) => void) => {
      const listener = (_event: unknown, payload: LibraryParseEvent): void => callback(payload)
      ipcRenderer.on(CHANNELS.library.parseUpdated, listener)
      return () => ipcRenderer.removeListener(CHANNELS.library.parseUpdated, listener)
    },
    listConfigurationBindings: (configurationId: string) =>
      invoke<ConfigurationBoundFolder[]>(CHANNELS.library.listConfigurationBindings, configurationId),
    configurationLibraryContext: (configurationId: string) =>
      invoke<ConfigurationLibraryContext>(CHANNELS.library.configurationLibraryContext, configurationId),
    addConfigurationBinding: (input: {
      configurationId: string
      folderId: string
      includeSubfolders?: boolean
    }) => invoke<ConfigurationBoundFolder[]>(CHANNELS.library.addConfigurationBinding, input),
    removeConfigurationBinding: (input: { configurationId: string; folderId: string }) =>
      invoke<ConfigurationBoundFolder[]>(CHANNELS.library.removeConfigurationBinding, input),
    updateConfigurationBinding: (input: {
      configurationId: string
      folderId: string
      includeSubfolders: boolean
    }) => invoke<ConfigurationBoundFolder[]>(CHANNELS.library.updateConfigurationBinding, input),
    saveConfigurationBindings: (input: {
      configurationId: string
      folderIds: string[]
      includeSubfolders?: boolean
      includeSubfoldersByFolder?: Record<string, boolean>
    }) => invoke<ConfigurationBoundFolder[]>(CHANNELS.library.saveConfigurationBindings, input),
    readConfigurationFileText: (input: { configurationId: string; fileId: string }) =>
      invoke<ConfigurationLibraryTextResult>(CHANNELS.library.readConfigurationFileText, input)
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
    parseMaterialImport: (input: { fileName: string; bytes: Uint8Array }) =>
      invoke<MaterialImportPreview>(CHANNELS.engineering.parseMaterialImport, input),
    importMaterials: (input: MaterialImportInput) =>
      invoke<ConfigMaterialImportResult>(CHANNELS.engineering.importMaterials, input),
    confirmBlankQty: (input: { configurationId: string }) =>
      invoke<ConfigDetail>(CHANNELS.engineering.confirmBlankQty, input),
    reorderMaterials: (input: { configurationId: string; orderedIds: string[] }) =>
      invoke<ConfigDetail>(CHANNELS.engineering.reorderMaterials, input),
    fileSet: (configId: string) => invoke<FileSetDetail>(CHANNELS.engineering.fileSet, configId)
  },
  selector: {
    buildScheme: (input: SchemeBuildInput) => invoke<SchemeResult>(CHANNELS.selector.buildScheme, input),
    generateScheme: (input: SchemeBuildInput) => invoke<SchemeResult>(CHANNELS.selector.generateScheme, input)
  },
  orders: {
    create: (input: OrderCreateInput) => invoke<OrderDetail>(CHANNELS.orders.create, input),
    list: (query?: OrderListQuery) => invoke<OrderSummary[]>(CHANNELS.orders.list, query),
    detail: (orderId: string) => invoke<OrderDetail>(CHANNELS.orders.detail, orderId),
    libraryContext: (orderId: string) => invoke<OrderLibraryContext>(CHANNELS.orders.libraryContext, orderId),
    updateDraft: (input: OrderDraftUpdateInput) => invoke<OrderDetail>(CHANNELS.orders.updateDraft, input),
    confirm: (orderId: string) => invoke<OrderDetail>(CHANNELS.orders.confirm, orderId),
    cancel: (orderId: string) => invoke<OrderDetail>(CHANNELS.orders.cancel, orderId),
    duplicate: (orderId: string) => invoke<OrderDetail>(CHANNELS.orders.duplicate, orderId),
    exportExcel: (orderId: string) => invoke<string | null>(CHANNELS.orders.exportExcel, orderId)
  }
}

contextBridge.exposeInMainWorld('api', api)