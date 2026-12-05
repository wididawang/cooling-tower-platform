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

/** 附件分类：决定文件落到项目哪个子目录 */
export type AttachmentCategory = 'contract' | 'scheme' | 'drawing3d' | 'cad' | 'excel' | 'photo' | 'other'

export interface Attachment {
  id: string
  projectId: string
  category: AttachmentCategory
  fileName: string
  /** 相对项目根目录的路径，换机器/换盘符后仍然有效 */
  relPath: string
  /** 由主进程按项目根目录拼出来的绝对路径，方便直接打开 */
  absPath: string
  ext: string | null
  sizeBytes: number | null
  sha256: string | null
  rev: string | null
  createdAt: string
  /** 归档时间，非空表示已从列表移除 */
  archivedAt: string | null
}

export interface AttachmentAddInput {
  projectId: string
  category: AttachmentCategory
}

export interface AttachmentRevInput {
  id: string
  rev: string | null
}

export interface Drawing {
  id: string
  projectId: string
  drawingNo: string
  name: string | null
  rev: string | null
  filePath: string | null
  createdAt: string
}

export interface DrawingInput {
  projectId: string
  drawingNo: string
  name?: string
  rev?: string
  filePath?: string
}

export interface DrawingPatch {
  name?: string | null
  rev?: string | null
  filePath?: string | null
}

export interface DrawingUpdateInput {
  id: string
  patch: DrawingPatch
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
    get: (id: string) => Promise<Result<Project>>
    create: (input: ProjectInput) => Promise<Result<Project>>
    update: (input: ProjectUpdateInput) => Promise<Result<Project>>
    remove: (id: string) => Promise<Result<void>>
  }
  attachment: {
    list: (projectId: string, category?: AttachmentCategory) => Promise<Result<Attachment[]>>
    add: (input: AttachmentAddInput) => Promise<Result<Attachment[]>>
    remove: (id: string) => Promise<Result<Attachment>>
    reveal: (id: string) => Promise<Result<void>>
    setRev: (input: AttachmentRevInput) => Promise<Result<Attachment>>
  }
  drawing: {
    list: (projectId: string) => Promise<Result<Drawing[]>>
    create: (input: DrawingInput) => Promise<Result<Drawing>>
    update: (input: DrawingUpdateInput) => Promise<Result<Drawing>>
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
