import type { Result } from '@shared/result'

/** 设置：资料根目录、备份、应用信息 */

export interface AppInfo {
  version: string
  dbPath: string
  dataDir: string
  backupDir: string
  rootDir: string
  /** 当前唯一数据存储模式 */
  storageMode?: 'legacy' | 'portable' | 'custom'
  /** 最近一次成功备份的文件路径 */
  lastBackupPath?: string | null
}

/** 显式迁移数据位置的返回结果（迁移完成需重启生效） */
export interface StorageMigrationSummary {
  oldDbPath: string
  newDbPath: string
  newDataDir: string
  newBackupDir: string
  copiedProjects: number
  copiedCadFiles: number
  schemaVersion: number
  rowCounts: {
    projects: number
    purchaseOrders: number
    libraryFiles: number
    coolingProducts: number
  }
}

/** 塔型资料库 Skill 模板目录的只读探测结果 */
export interface TowerLibraryProbeResult {
  available: boolean
  url: string
  skillDir: string
  message: string
  /** data/towers.json 当前哈希（SHA-256）与 updatedAt，用于页面建立同步基线；读不到时为空串 */
  towersHash?: string
  towersUpdatedAt?: string
  /** data/towers.json 当前校验通过的完整数据；文件无法解析或结构不合法时缺少该字段 */
  towersData?: unknown
}

/** 塔型资料库写回入参：只有页面数据与文件基线哈希，不接受任何路径 */
export interface TowerLibrarySaveInput {
  data: unknown
  baseHash: string
}

/** 塔型资料库写回结果：成功带新哈希与备份位置；冲突带当前文件状态供页面明确选择 */
export type TowerLibrarySaveResult =
  | { code: 'saved'; hash: string; updatedAt: string; backupFile: string }
  | {
      code: 'conflict'
      message: string
      currentHash: string
      currentUpdatedAt: string
      currentData: unknown | null
    }

export interface BackupInfo {
  file: string
  sizeBytes: number
  createdAt: string
  /** 这次备份有没有把项目资料/CAD 一起复制进来 */
  includesFiles?: boolean
  /** 资料文件数量/体积；旧备份没有这两个字段 */
  fileCount?: number
  fileBytes?: number
  /** 资料目录复制失败时给界面看的提示；数据库备份本身仍然成功 */
  fileWarning?: string
  /** 资料备份目录；旧备份没有 */
  fileDir?: string
  /** 备份 manifest 版本：2 = 带数据库/文件 SHA-256 校验 */
  manifestVersion?: number
  /** 数据库快照 SHA-256（manifest v2） */
  databaseSha256?: string
  /** 本次备份同步到异盘目录的结果；未配置异盘目录时为 null */
  mirror?: BackupMirrorInfo | null
}

/** 备份同步到异盘的结果：失败只作提示，不影响本地备份本身 */
export interface BackupMirrorInfo {
  dir: string
  ok: boolean
  error?: string
  copiedFiles?: number
  copiedBytes?: number
  file?: string
}

/** 只读全量校验：数据库哈希 + manifest 里每个资料文件的存在性/大小/SHA-256 */
export interface BackupVerifyResult {
  file: string
  ok: boolean
  manifestVersion?: number
  databaseVerified: boolean
  checkedFiles: number
  checkedBytes: number
  failureCount: number
  failures: string[]
}

/** 备份里实际有多少业务数据：恢复前让用户看清会回到什么状态 */
export interface BackupSummary {
  cards: number
  materials: number
  orders: number
  /** 备份里项目资料/CAD 文件数量；旧备份为 0 */
  files: number
  fileBytes: number
}

export interface BackupInspect {
  file: string
  sizeBytes: number
  summary: BackupSummary
  /** manifest v2 数据库 SHA-256 校验通过 */
  hashVerified?: boolean
  manifestVersion?: number
}

/** 把备份里的项目资料复制到一个新目录，绝不覆盖现有业务文件 */
export interface BackupFilesRestoreResult {
  dir: string
  copied: number
  skipped: number
  warnings: string[]
}

/** 已安排、但还没生效的恢复任务：下次启动时替换数据库 */
export interface RestoreStatus {
  file: string
  sizeBytes?: number
  summary?: BackupSummary
  createdAt: string
  requestedAt: string
}

export interface Settings {
  backupKeep: number
  /** 异盘备份目录（必须与备份目录不在同一块盘）；空字符串 = 未启用 */
  offsiteBackupDir: string
}

/** 旧版本外部目录字段已停用；历史值保留在数据库设置表中，不再暴露给界面或业务读取 */
export type SettingsPatch = Partial<Settings>

/** 运行日志尾部：设置页「运行日志」里直接看，出问题时方便把最后几行发给维护的人 */
export interface AppLogTail {
  dir: string
  /** 最近一天的日志文件名，没有日志时为空串 */
  file: string
  lines: string[]
}

/** 审计记录写入状态：业务结果与审计结果分开表达，界面只做非阻断提示 */
export interface AuditStatus {
  state: 'normal' | 'degraded'
  pendingCount: number
  lastError: string | null
  degradedSince: string | null
  lastReplayAt: string | null
  lastReplayResult: { replayed: number; failed: number } | null
}

export interface AppApi {
  info: () => Promise<Result<AppInfo>>
  /** 检查塔型资料库 Skill 模板目录与关键文件是否可用（只读） */
  towerLibraryStatus: () => Promise<Result<TowerLibraryProbeResult>>
  /** 用系统默认程序打开 Skill 的 CAD 图纸；只接受 templates/cad/ 下真实存在的 .dwg 文件名 */
  openSkillCadFile: (fileName: string) => Promise<Result<void>>
  /** 把 Skill 的 CAD 图纸绝对路径写入剪贴板；只接受 templates/cad/ 下真实存在的 .dwg 文件名 */
  copySkillCadPath: (fileName: string) => Promise<Result<string>>
  /** 把塔型资料库数据写回 Skill 固定文件；只接受数据与基线哈希，路径由主进程固定 */
  saveTowerLibraryData: (input: TowerLibrarySaveInput) => Promise<Result<TowerLibrarySaveResult>>
  /** 查询审计状态（降级时可重复查询，不依赖一次性事件） */
  auditStatus: () => Promise<Result<AuditStatus>>
  /** 订阅审计状态变化（降级 / 恢复），返回取消监听函数 */
  onAuditStatusChanged: (callback: (status: AuditStatus) => void) => () => void
  backupNow: () => Promise<Result<BackupInfo>>
  backupList: () => Promise<Result<BackupInfo[]>>
  /** 只读全量校验一份备份（数据库 + manifest 里所有资料文件） */
  backupVerify: (file: string) => Promise<Result<BackupVerifyResult>>
  /** 选择异盘备份目录；取消返回 null */
  pickOffsiteBackupDir: () => Promise<Result<string | null>>
  /** 只检查备份内容，不安排恢复 */
  restoreInspect: (file: string) => Promise<Result<BackupInspect>>
  /** 把备份里的项目资料复制到用户新选的目录；取消返回 null */
  restoreFiles: (file: string) => Promise<Result<BackupFilesRestoreResult | null>>
  /** 安排下次启动时从该备份恢复（当前不会立刻改动数据） */
  restoreSchedule: (file: string, createdAt?: string) => Promise<Result<RestoreStatus>>
  restoreCancel: () => Promise<Result<void>>
  restoreStatus: () => Promise<Result<RestoreStatus | null>>
  /** 重启应用，让已安排的恢复生效 */
  relaunch: () => Promise<Result<void>>
  /** 选择目标文件夹并显式迁移数据位置；取消返回 null */
  migrateStorage: () => Promise<Result<StorageMigrationSummary | null>>
  openPath: (absPath: string) => Promise<Result<void>>
  /** 读最近 200 行运行日志（跨今天和昨天两个文件） */
  logTail: (lines?: number) => Promise<Result<AppLogTail>>
  /** 关窗前的落库请求，返回取消监听的函数 */
  onBeforeClose: (callback: () => void) => () => void
  /** 落库完成，告诉主进程可以关窗了 */
  flushDone: () => void
}

export interface SettingsApi {
  get: () => Promise<Result<Settings>>
  set: (patch: SettingsPatch) => Promise<Result<Settings>>
}

/** 在线壁纸（免费公开 API：Wallhaven，仅 SFW 安全内容） */
export interface WallpaperSearchInput {
  query?: string
  page?: number
}

export interface WallpaperItem {
  id: string
  thumbUrl: string
  fullUrl: string
  resolution: string
  category: string
}

export interface WallpaperSearchResult {
  items: WallpaperItem[]
  page: number
  lastPage: number
  total: number
}

export interface WallpaperDownloadInput {
  id: string
  url: string
}

export interface WallpaperDownloadResult {
  id: string
  localPath: string
  /** 原图 data URL，渲染层压缩后作为桌面背景保存 */
  dataUrl: string
  bytes: number
}

export interface WallpaperApi {
  search: (input?: WallpaperSearchInput) => Promise<Result<WallpaperSearchResult>>
  download: (input: WallpaperDownloadInput) => Promise<Result<WallpaperDownloadResult>>
}
