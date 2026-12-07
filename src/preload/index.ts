import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { CHANNELS } from '@shared/channels'
import type {
  Api,
  AiSettings,
  AiSettingsPatch,
  AiTestResult,
  AnalysisCandidate,
  AppInfo,
  AppLogTail,
  Attachment,
  AttachmentAddInput,
  AttachmentCategory,
  AttachmentRevInput,
  BackupInfo,
  CadFileOption,
  BackupInspect,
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
  MaterialOldExportsInput,
  MaterialOldExportsResult,
  MaterialQuery,
  MaterialUpdateInput,
  MaterialUpsertInput,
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
  Workspace,
  CadImportResult,
  WorkspaceDetail,
  WorkspaceFilePage,
  WorkspaceQuery
} from '@shared/types'

function invoke<T>(channel: string, payload?: unknown): Promise<Result<T>> {
  return ipcRenderer.invoke(channel, payload) as Promise<Result<T>>
}

/** 只暴露白名单方法，渲染层拿不到 ipcRenderer 本体 */
const api: Api = {
  app: {
    info: () => invoke<AppInfo>(CHANNELS.app.info),
    backupNow: () => invoke<BackupInfo>(CHANNELS.app.backupNow),
    backupList: () => invoke<BackupInfo[]>(CHANNELS.app.backupList),
    restoreInspect: (file: string) => invoke<BackupInspect>(CHANNELS.app.restoreInspect, { file }),
    restoreSchedule: (file: string, createdAt?: string) =>
      invoke<RestoreStatus>(CHANNELS.app.restoreSchedule, { file, createdAt }),
    restoreCancel: () => invoke<void>(CHANNELS.app.restoreCancel),
    restoreStatus: () => invoke<RestoreStatus | null>(CHANNELS.app.restoreStatus),
    relaunch: () => invoke<void>(CHANNELS.app.relaunch),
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
    pickCadDir: () => invoke<string | null>(CHANNELS.settings.pickCadDir)
  },
  ai: {
    get: () => invoke<AiSettings>(CHANNELS.ai.get),
    set: (patch: AiSettingsPatch) => invoke<AiSettings>(CHANNELS.ai.set, patch),
    test: () => invoke<AiTestResult>(CHANNELS.ai.test)
  },
  library: {
    scan: () => invoke<LibraryScanResult>(CHANNELS.library.scan),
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
    importFiles: () => invoke<MaterialImportResult | null>(CHANNELS.material.importFiles)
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
    checkDraft: (model: string) =>
      invoke<{ cardModel: string; rowCount: number }>(CHANNELS.purchase.checkDraft, { model }),
    exportXlsx: (id: string) => invoke<string | null>(CHANNELS.purchase.exportXlsx, id),
    analyzeFiles: (online?: boolean) => invoke<AnalysisCandidate | null>(CHANNELS.purchase.analyzeFiles, online),
    analyzePaths: (paths: string[], online?: boolean) =>
      invoke<AnalysisCandidate>(CHANNELS.purchase.analyzePaths, { paths, online }),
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
    cadCandidates: (model: string) =>
      invoke<CadFileOption[]>(CHANNELS.purchase.cadCandidates, { model }),
    pickCadFiles: () => invoke<CadFileOption[]>(CHANNELS.purchase.pickCadFiles),
    openExportDir: () => invoke<{ dir: string }>(CHANNELS.purchase.openExportDir)
  }
}

contextBridge.exposeInMainWorld('api', api)
