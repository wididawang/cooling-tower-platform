import { contextBridge, ipcRenderer } from 'electron'
import { CHANNELS } from '../shared/channels'
import type {
  Api,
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
  Project,
  ProjectInput,
  ProjectListQuery,
  ProjectUpdateInput,
  Result,
  Settings,
  SettingsPatch
} from '../shared/types'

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
  }
}

contextBridge.exposeInMainWorld('api', api)
