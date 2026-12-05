import type { Result } from '@shared/result'

/** 设置：资料根目录、备份、应用信息 */

export interface AppInfo {
  version: string
  dbPath: string
  dataDir: string
  backupDir: string
  rootDir: string
}

export interface BackupInfo {
  file: string
  sizeBytes: number
  createdAt: string
}

export interface Settings {
  rootDir: string
  backupKeep: number
  /** 资料库索引的根目录，默认 G:\lc，文件始终留在原地 */
  libraryRoot: string
}

export type SettingsPatch = Partial<Settings>

export interface AppApi {
  info: () => Promise<Result<AppInfo>>
  backupNow: () => Promise<Result<BackupInfo>>
  backupList: () => Promise<Result<BackupInfo[]>>
  openPath: (absPath: string) => Promise<Result<void>>
}

export interface SettingsApi {
  get: () => Promise<Result<Settings>>
  set: (patch: SettingsPatch) => Promise<Result<Settings>>
  pickRootDir: () => Promise<Result<string | null>>
  pickLibraryRoot: () => Promise<Result<string | null>>
}
