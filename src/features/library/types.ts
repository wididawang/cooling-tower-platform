import type { Result } from '@shared/result'

/**
 * 独立资料库模块类型。
 * 文件元数据存 SQLite，文件内容存受管存储目录 library/files/...，两者分开管理。
 */

/** 解析任务状态：pending 等待解析 / processing 正在解析 / completed 完成 / failed 失败 / unsupported 格式暂不支持 */
export type LibraryFileContentStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'unsupported'

export interface LibraryFolder {
  id: string
  parentId: string | null
  name: string
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface LibraryFolderSummary extends LibraryFolder {
  /** 当前文件夹直属的有效文件数量（不含子文件夹） */
  directFileCount: number
  /** 当前文件夹及全部子文件夹的有效文件总数（用于删除提示与目录树角标） */
  totalFileCount: number
}

export interface LibraryFile {
  id: string
  folderId: string
  name: string
  extension: string | null
  mimeType: string | null
  fileSize: number
  checksum: string
  storageKey: string
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  /** 当前版本的解析状态（来自 library_file_contents 关联查询） */
  parseStatus: LibraryFileContentStatus
  parseError: string | null
}

export interface LibraryFileVersion {
  id: string
  fileId: string
  versionNumber: number
  checksum: string
  storageKey: string
  fileSize: number
  createdAt: string
}

export interface LibraryFileContentState {
  fileId: string
  fileVersionId: string | null
  versionNumber: number
  checksum: string
  status: LibraryFileContentStatus
  parser: string | null
  derivedKey: string | null
  charCount: number | null
  errorMessage: string | null
  attemptCount: number
  startedAt: string | null
  completedAt: string | null
  parsedAt: string | null
  updatedAt: string
}

export interface LibraryParseEvent {
  fileId: string
  status: LibraryFileContentStatus
  error: string | null
  versionNumber?: number
}

/**
 * 项目关联资料库文件夹。
 * projectId 当前实际存的是 tower_configurations.id（工程资料库里的配置 ID），
 * 不是独立 projects 表的主键。
 */
export interface ProjectLibraryBinding {
  id: string
  projectId: string
  folderId: string
  includeSubfolders: boolean
  createdAt: string
}

/** 配置关联的资料库文件夹（含当前目录树路径与有效资料数量；目录被软删除时 folderDeleted=true 且数量为 0） */
export interface ConfigurationBoundFolder {
  id: string
  configurationId: string
  folderId: string
  includeSubfolders: boolean
  createdAt: string
  folderName: string
  folderPath: string
  folderDeleted: boolean
  activeFileCount: number
}

/** 配置关联范围内可供业务读取的有效资料（不包含受管存储绝对路径或 storage_key） */
export interface ConfigurationLibraryFile {
  fileId: string
  name: string
  extension: string | null
  mimeType: string | null
  fileSize: number
  versionId: string
  versionNumber: number
  checksum: string
  folderId: string
  folderName: string
  folderPath: string
  parseStatus: LibraryFileContentStatus
  parseError: string | null
  /** 当前版本已成功解析且存在派生文本引用；实际读取必须调用统一安全读取接口 */
  contentAvailable: boolean
}

export interface ConfigurationLibrarySkippedFile {
  fileId: string
  name: string
  folderId: string
  reason: 'storage_missing' | 'storage_size_mismatch'
  message: string
}

export interface ConfigurationLibraryContext {
  configurationId: string
  bindings: ConfigurationBoundFolder[]
  files: ConfigurationLibraryFile[]
  skippedFiles: ConfigurationLibrarySkippedFile[]
}

export interface ConfigurationLibraryTextResult {
  configurationId: string
  fileId: string
  name: string
  versionNumber: number
  checksum: string
  status: LibraryFileContentStatus
  text: string | null
  message: string | null
}

export type LibraryUsageBusinessType = 'scheme' | 'order'

/** 业务使用资料时的版本快照（只记录引用，不复制解析正文；不依赖资料后续版本或当前关联状态） */
export interface LibraryFileUsageSnapshot {
  configurationId: string
  fileId: string
  fileVersionId: string
  versionNumber: number
  fileName: string
  folderId: string | null
  folderPath: string | null
  fileSize: number
  checksum: string
  parseStatus: LibraryFileContentStatus
  /** 本次业务是否实际读取并使用了当前版本的解析文本（仅 completed 且读取成功时为 true） */
  contentUsed: boolean
  usedAt: string
}

export interface LibraryFileUsageRef extends LibraryFileUsageSnapshot {
  id: string
  businessType: LibraryUsageBusinessType
  businessId: string
}

export interface SchemeGenerationRecord {
  id: string
  configurationId: string
  revisionId: string | null
  towerQty: number
  customerName: string | null
  note: string | null
  generatedAt: string
  refs: LibraryFileUsageRef[]
}

/** 受管存储中落盘的一个文件版本（导入/新版本的返回结果） */
export interface StoredLibraryFile {
  fileId: string
  versionNumber: number
  fileName: string
  extension: string
  mimeType: string
  fileSize: number
  checksum: string
  storageKey: string
  storagePath: string
}

export interface DeleteFolderResult {
  deletedFolderIds: string[]
  deletedFileCount: number
}

export interface RegisterLibraryFileInput {
  fileId: string
  folderId: string
  name: string
  extension: string | null
  mimeType: string | null
  fileSize: number
  checksum: string
  storageKey: string
}

export interface RegisterLibraryFileResult {
  file: LibraryFile
  version: LibraryFileVersion
  content: LibraryFileContentState
}

export interface AddLibraryFileVersionInput {
  fileId: string
  versionNumber: number
  checksum: string
  storageKey: string
  fileSize: number
}

export interface LibraryListFilesInput {
  /** null / 空表示查看全部资料（“全部资料”根视图） */
  folderId?: string | null
}

export interface LibrarySearchFilesInput {
  /** null / 空表示在全部资料范围搜索；传 folderId 则限定在当前文件夹 */
  folderId?: string | null
  keyword?: string
  /** 'all' / null / 空表示不限类型；'__none__' 表示无扩展名；其余按扩展名精确匹配 */
  extension?: string | null
}

/** 第 9.2 阶段：资料库统一检索（名称 / 文件夹 / 元数据 / 正文） */
export type LibrarySearchScope = 'folder' | 'subtree' | 'all'
export type LibrarySearchSort = 'name' | 'updated' | 'created' | 'size'
export type LibrarySearchOrder = 'asc' | 'desc'
export type LibrarySearchMatchSource = 'name' | 'folder' | 'metadata' | 'content'

export interface LibrarySearchInput {
  /** 当前文件夹 ID；为空表示不限定文件夹（全部资料） */
  folderId?: string | null
  /** 搜索范围：当前文件夹 / 当前文件夹及子文件夹 / 全部资料库；为空时按 folderId 推导 */
  scope?: LibrarySearchScope
  /** browse 普通浏览；recent 最近添加（按创建时间倒序，跨全部资料） */
  view?: 'browse' | 'recent'
  keyword?: string
  /** 'all' / null / 空表示不限类型；'__none__' 表示无扩展名；其余按扩展名精确匹配 */
  extension?: string | null
  sort?: LibrarySearchSort
  order?: LibrarySearchOrder
  page?: number
  pageSize?: number
}

export interface LibrarySearchItem {
  file: LibraryFile
  folderId: string
  folderName: string
  /** 从根到所在文件夹的路径，如「冷却塔产品资料 / 方形冷却塔」 */
  folderPath: string
  /** 命中来源：文件名 / 文件夹 / 元数据（扩展名、MIME）/ 正文 */
  matchSources: LibrarySearchMatchSource[]
  /** 正文命中时的上下文摘要（没有正文命中为 null） */
  snippet: string | null
  /** 当前有效版本号（来自当前版本解析状态记录） */
  versionNumber: number
}

export interface LibrarySearchStats {
  total: number
  completed: number
  pending: number
  processing: number
  failed: number
  unsupported: number
}

export interface LibrarySearchFacet {
  extension: string | null
  count: number
}

export interface LibrarySearchResult {
  items: LibrarySearchItem[]
  total: number
  page: number
  pageSize: number
  keyword: string
  scope: LibrarySearchScope
  view: 'browse' | 'recent'
  /** 当前范围内（未按关键词/类型过滤）的解析状态统计，用于区分“未解析”与“没有匹配内容” */
  stats: LibrarySearchStats
  /** 当前范围内各扩展名的文件数量（未按关键词/类型过滤） */
  facets: LibrarySearchFacet[]
  /** 全文索引异常时回退为名称/文件夹匹配，并给出提示 */
  indexDegraded: boolean
  indexMessage: string | null
}

export interface LibrarySearchIndexRebuildResult {
  indexed: number
  failed: number
}

/** 整夹导入扫描结果（主进程扫描磁盘后返回给界面，界面逐项调用现有受管导入流程） */
export interface LibraryFolderImportFile {
  relativePath: string
  parentRelativePath: string
  name: string
  size: number
}

export interface LibraryFolderImportSkipped {
  relativePath: string
  reason: string
}

export interface LibraryFolderImportPlan {
  rootPath: string
  rootName: string
  /** 子文件夹相对路径（不含根自身），按层级由浅到深排序 */
  folders: string[]
  files: LibraryFolderImportFile[]
  skipped: LibraryFolderImportSkipped[]
  totalFiles: number
  totalFolders: number
}

export type LibraryImportJobStatus = 'pending' | 'running' | 'paused' | 'completed' | 'cancelled'

/** 批量导入任务台账（第 11 阶段）：一次整夹导入一条记录，支持断点续跑、失败重试与内容重复标记 */
export interface LibraryImportJob {
  id: string
  sourceRoot: string
  rootName: string
  targetParentId: string | null
  rootFolderId: string | null
  status: LibraryImportJobStatus
  totalFiles: number
  totalFolders: number
  /** 已成功导入的文件数（不含失败、跳过、未完成） */
  importedCount: number
  /** 已导入的文件中内容（SHA-256）与已有文件重复的数量（只标记不跳过） */
  duplicateCount: number
  failedCount: number
  pendingCount: number
  /** 扫描阶段跳过的条目数（符号链接/读不到等，不计入 totalFiles） */
  skippedCount: number
  lastError: string | null
  createdAt: string
  updatedAt: string
  startedAt: string | null
  finishedAt: string | null
}

export interface LibraryImportJobCreateResult {
  job: LibraryImportJob
  /** true = 该来源目录已有未完成/同目标的任务，直接复用，没有新建 */
  reused: boolean
}

export interface LibraryImportJobFailedItem {
  relativePath: string
  errorMessage: string | null
}

export interface LibraryImportJobDetail {
  job: LibraryImportJob
  failedItems: LibraryImportJobFailedItem[]
}

/** 第 11B 前置修复：安全孤儿文件清理结果（按明确候选清单逐项复核后处理，不做批量扫描删除） */
export interface LibraryOrphanCleanupResult {
  dryRun: boolean
  /** 通过全部安全检查、可清理的候选（dryRun 时只报告不删除） */
  candidates: string[]
  removed: string[]
  kept: Array<{ key: string; reason: string }>
}

export interface LibraryImportDuplicate {
  fileId: string
  name: string
  folderId: string
}

export interface LibraryImportResult {
  fileName: string
  finalName: string
  renamed: boolean
  file: LibraryFile
  /** 内容相同（SHA-256 相同）的已有有效文件，仅提示可能重复，不覆盖也不删除 */
  duplicateOf: LibraryImportDuplicate[]
}

export type LibraryPreviewType = 'text' | 'image' | 'pending' | 'processing' | 'failed' | 'unsupported'

export interface LibraryFilePreview {
  fileId: string
  name: string
  extension: string | null
  mimeType: string | null
  previewType: LibraryPreviewType
  parseStatus: LibraryFileContentStatus
  content: string | null
  truncated: boolean
  dataUrl: string | null
  message: string | null
}

export interface LibraryApi {
  listFolders: () => Promise<Result<LibraryFolderSummary[]>>
  createFolder: (input: { name: string; parentId?: string | null }) => Promise<Result<LibraryFolder>>
  renameFolder: (input: { folderId: string; name: string }) => Promise<Result<LibraryFolder>>
  moveFolder: (input: { folderId: string; parentId: string | null }) => Promise<Result<LibraryFolder>>
  deleteFolder: (input: { folderId: string; confirmNonEmpty?: boolean }) => Promise<Result<DeleteFolderResult>>
  listFiles: (input?: LibraryListFilesInput) => Promise<Result<LibraryFile[]>>
  searchFiles: (input?: LibrarySearchFilesInput) => Promise<Result<LibraryFile[]>>
  /** 第 9.2 阶段统一检索：文件名、文件夹、元数据与已解析正文（分页、范围、类型、排序） */
  searchLibrary: (input?: LibrarySearchInput) => Promise<Result<LibrarySearchResult>>
  /** 主进程弹文件夹选择框并递归扫描，返回导入计划；取消返回 null */
  pickImportFolder: () => Promise<Result<LibraryFolderImportPlan | null>>
  /** 第 11 阶段：整夹导入任务（主进程后台跑，支持断点续跑、失败重试；已存在同源任务时复用） */
  createImportJob: (input: { sourceRoot: string; targetParentId: string | null }) => Promise<
    Result<LibraryImportJobCreateResult>
  >
  listImportJobs: (input?: { limit?: number }) => Promise<Result<LibraryImportJob[]>>
  getImportJobDetail: (jobId: string) => Promise<Result<LibraryImportJobDetail>>
  startImportJob: (jobId: string) => Promise<Result<LibraryImportJob>>
  pauseImportJob: (jobId: string) => Promise<Result<LibraryImportJob>>
  retryFailedImportItems: (jobId: string) => Promise<Result<LibraryImportJob>>
  onImportJobUpdated: (callback: (job: LibraryImportJob) => void) => () => void
  /** 从原始数据重建全文检索索引（索引损坏或缺失时使用） */
  rebuildSearchIndex: () => Promise<Result<LibrarySearchIndexRebuildResult>>
  /** 按明确列出的候选安全清理孤儿受管副本（默认只检查不删除，confirm=true 才删除） */
  cleanupOrphanFiles: (input: { keys: string[]; confirm: boolean }) => Promise<Result<LibraryOrphanCleanupResult>>
  /** 恢复已软删除的资料记录（原文件夹必须仍然有效且无同名冲突） */
  restoreFile: (fileId: string) => Promise<Result<LibraryFile>>
  /** 主进程弹文件选择框（支持多选），返回用户选中的源路径；不移动原文件 */
  pickImportFiles: () => Promise<Result<string[]>>
  /** 拖拽文件时由 preload 用 webUtils 取真实路径 */
  pathsFromDrop: (files: unknown[]) => string[]
  importFile: (input: { folderId: string; sourcePath: string }) => Promise<Result<LibraryImportResult>>
  renameFile: (input: { fileId: string; name: string }) => Promise<Result<LibraryFile>>
  moveFile: (input: { fileId: string; folderId: string }) => Promise<Result<LibraryFile>>
  copyFile: (input: { fileId: string; folderId: string }) => Promise<Result<LibraryFile>>
  deleteFile: (input: { fileId: string }) => Promise<Result<LibraryFile>>
  downloadFile: (fileId: string) => Promise<Result<string | null>>
  openWithSystem: (fileId: string) => Promise<Result<void>>
  getPreview: (fileId: string) => Promise<Result<LibraryFilePreview>>
  listVersions: (fileId: string) => Promise<Result<LibraryFileVersion[]>>
  retryParse: (fileId: string) => Promise<Result<LibraryFile>>
  /** 主进程弹文件选择框，把选中文件作为该资料的新版本存入 */
  addVersion: (fileId: string) => Promise<Result<LibraryFile | null>>
  onParseUpdated: (callback: (event: LibraryParseEvent) => void) => () => void
  /** 工程配置（tower_configurations.id）关联资料库文件夹及统一资料读取接口 */
  listConfigurationBindings: (configurationId: string) => Promise<Result<ConfigurationBoundFolder[]>>
  configurationLibraryContext: (configurationId: string) => Promise<Result<ConfigurationLibraryContext>>
  addConfigurationBinding: (input: {
    configurationId: string
    folderId: string
    includeSubfolders?: boolean
  }) => Promise<Result<ConfigurationBoundFolder[]>>
  removeConfigurationBinding: (input: {
    configurationId: string
    folderId: string
  }) => Promise<Result<ConfigurationBoundFolder[]>>
  updateConfigurationBinding: (input: {
    configurationId: string
    folderId: string
    includeSubfolders: boolean
  }) => Promise<Result<ConfigurationBoundFolder[]>>
  saveConfigurationBindings: (input: {
    configurationId: string
    folderIds: string[]
    includeSubfolders?: boolean
    includeSubfoldersByFolder?: Record<string, boolean>
  }) => Promise<Result<ConfigurationBoundFolder[]>>
  readConfigurationFileText: (input: {
    configurationId: string
    fileId: string
  }) => Promise<Result<ConfigurationLibraryTextResult>>
}