export type ProjectStatus = '设计中' | '切割中' | '组装中' | '已交付' | '已暂停'

export type Result<T> = { ok: true; data: T } | { ok: false; error: string }

export interface Project {
  id: string
  code: string
  name: string
  customer: string | null
  contractNo: string | null
  towerType: string | null
  status: ProjectStatus
  rootDir: string | null
  remark: string | null
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface ProjectInput {
  code: string
  name: string
  customer?: string
  contractNo?: string
  towerType?: string
  status?: ProjectStatus
  remark?: string
}

/** 编辑时允许修改的字段，项目编号不在其中（编号涉及目录，后期单独做迁移） */
export interface ProjectPatch {
  name?: string
  customer?: string | null
  contractNo?: string | null
  towerType?: string | null
  status?: ProjectStatus
  remark?: string | null
}

export interface ProjectUpdateInput {
  id: string
  patch: ProjectPatch
}

export interface ProjectListQuery {
  keyword?: string
  status?: ProjectStatus
}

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
}

export type SettingsPatch = Partial<Settings>

export interface Api {
  app: {
    info: () => Promise<Result<AppInfo>>
    backupNow: () => Promise<Result<BackupInfo>>
    backupList: () => Promise<Result<BackupInfo[]>>
    openPath: (absPath: string) => Promise<Result<void>>
  }
  project: {
    list: (query?: ProjectListQuery) => Promise<Result<Project[]>>
    create: (input: ProjectInput) => Promise<Result<Project>>
    update: (input: ProjectUpdateInput) => Promise<Result<Project>>
    remove: (id: string) => Promise<Result<void>>
  }
  settings: {
    get: () => Promise<Result<Settings>>
    set: (patch: SettingsPatch) => Promise<Result<Settings>>
    pickRootDir: () => Promise<Result<string | null>>
  }
}

declare global {
  interface Window {
    api: Api
  }
}
