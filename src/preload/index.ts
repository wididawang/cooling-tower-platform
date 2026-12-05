import { contextBridge, ipcRenderer } from 'electron'
import { CHANNELS } from '../shared/channels'
import type {
  Api,
  AppInfo,
  BackupInfo,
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
    create: (input: ProjectInput) => invoke<Project>(CHANNELS.project.create, input),
    update: (input: ProjectUpdateInput) => invoke<Project>(CHANNELS.project.update, input),
    remove: (id: string) => invoke<void>(CHANNELS.project.remove, id)
  },
  settings: {
    get: () => invoke<Settings>(CHANNELS.settings.get),
    set: (patch: SettingsPatch) => invoke<Settings>(CHANNELS.settings.set, { patch }),
    pickRootDir: () => invoke<string | null>(CHANNELS.settings.pickRootDir)
  }
}

contextBridge.exposeInMainWorld('api', api)
