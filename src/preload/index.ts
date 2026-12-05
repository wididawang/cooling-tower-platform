import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { CHANNELS } from '@shared/channels'
import type {
  Api,
  AnalysisCandidate,
  AppInfo,
  Attachment,
  AttachmentAddInput,
  AttachmentCategory,
  AttachmentRevInput,
  BackupInfo,
  Drawing,
  DrawingInput,
  DrawingUpdateInput,
  LibraryCategory,
  LibraryDirNode,
  LibraryExportResult,
  LibraryPage,
  LibraryQuery,
  LibraryScanResult,
  LibraryStats,
  Material,
  MaterialQuery,
  MaterialUpsertInput,
  Project,
  ProjectInput,
  ProjectListQuery,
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
  PurchaseStatus,
  PurchaseUndoResult,
  Result,
  Settings,
  SettingsPatch,
  Workspace,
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
    openPath: (absPath: string) => invoke<void>(CHANNELS.app.openPath, absPath)
  },
  project: {
    list: (query?: ProjectListQuery) => invoke<Project[]>(CHANNELS.project.list, query),
    get: (id: string) => invoke<Project>(CHANNELS.project.get, id),
    create: (input: ProjectInput) => invoke<Project>(CHANNELS.project.create, input),
    update: (input: ProjectUpdateInput) => invoke<Project>(CHANNELS.project.update, input),
    remove: (id: string) => invoke<void>(CHANNELS.project.remove, id)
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
    pickLibraryRoot: () => invoke<string | null>(CHANNELS.settings.pickLibraryRoot)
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
    exportIndex: () => invoke<LibraryExportResult>(CHANNELS.library.exportIndex)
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
    remove: (id: string) => invoke<void>(CHANNELS.material.remove, id)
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
    moveItemTo: (id: string, targetId: string) =>
      invoke<void>(CHANNELS.purchase.moveItemTo, { id, targetId }),
    updateGroups: (orderId: string, groups: PurchaseGroup[]) =>
      invoke<PurchaseGroup[]>(CHANNELS.purchase.updateGroups, { orderId, groups }),
    removeGroup: (orderId: string, key: string) =>
      invoke<void>(CHANNELS.purchase.removeGroup, { orderId, key }),
    saveGroupTemplate: (groups: PurchaseGroup[]) =>
      invoke<PurchaseGroup[]>(CHANNELS.purchase.saveGroupTemplate, { groups }),
    undoDelete: () => invoke<PurchaseUndoResult | null>(CHANNELS.purchase.undoDelete),
    redoDelete: () => invoke<PurchaseUndoResult | null>(CHANNELS.purchase.redoDelete),
    listDeleted: () => invoke<PurchaseDeletedEntry[]>(CHANNELS.purchase.listDeleted),
    restoreDeleted: (kind: 'order' | 'item', id: string) =>
      invoke<void>(CHANNELS.purchase.restoreDeleted, { kind, id }),
    purgeDeleted: (kind: 'order' | 'item', id: string) =>
      invoke<void>(CHANNELS.purchase.purgeDeleted, { kind, id }),
    generateDraft: (id: string) => invoke<PurchaseOrderDetail>(CHANNELS.purchase.generateDraft, id),
    exportXlsx: (id: string) => invoke<string | null>(CHANNELS.purchase.exportXlsx, id),
    analyzeFiles: () => invoke<AnalysisCandidate | null>(CHANNELS.purchase.analyzeFiles)
  }
}

contextBridge.exposeInMainWorld('api', api)
