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

/** 资料库分类：闭式塔 / 开式塔 / 还没归类的 */
export type LibraryCategory = 'closed' | 'open' | 'other'

/** 项目文件窗口里的文件类型 */
export type FileKind =
  | 'inventor'
  | 'cad'
  | 'sheet'
  | 'doc'
  | 'pdf'
  | 'image'
  | 'model3d'
  | 'archive'
  | 'other'

export interface Workspace {
  id: string
  name: string
  note: string | null
  createdAt: string
  updatedAt: string
  fileCount: number
  byKind: Record<FileKind, number>
}

export interface WorkspaceFile {
  id: number
  workspaceId: string
  workspaceName: string
  path: string
  dir: string
  name: string
  ext: string | null
  sizeBytes: number
  modifiedAt: string
  kind: FileKind
}

export interface WorkspaceRoot {
  id: string
  path: string
  isDir: boolean
  addedAt: string
}

export interface WorkspaceQuery {
  workspaceId?: string
  keyword?: string
  kind?: FileKind
  page?: number
  pageSize?: number
}

export interface WorkspaceFilePage {
  items: WorkspaceFile[]
  total: number
  page: number
  pageSize: number
}

export interface WorkspaceDetail {
  workspace: Workspace
  roots: WorkspaceRoot[]
}

/** 资料库里的一个文件，指向 G:\lc 里的真实位置，不做复制 */
export interface LibraryFile {
  path: string
  dir: string
  name: string
  ext: string | null
  sizeBytes: number
  modifiedAt: string
  category: LibraryCategory
  /** manual 表示人工指定过，重新扫描不会被自动规则覆盖 */
  categorySource: 'auto' | 'manual'
}

export interface LibraryQuery {
  keyword?: string
  category?: LibraryCategory
  /** 只看某个目录下（含子目录）的文件 */
  dir?: string
  ext?: string
  /** 一次查一组扩展名，比如“三维图纸”一组 */
  exts?: string[]
  page?: number
  pageSize?: number
}

export interface LibraryPage {
  items: LibraryFile[]
  total: number
  page: number
  pageSize: number
}

/** 目录树节点，totalFiles 含子目录 */
export interface LibraryDirNode {
  path: string
  name: string
  directFiles: number
  totalFiles: number
  totalBytes: number
}

export interface LibraryStats {
  totalFiles: number
  totalBytes: number
  byCategory: Record<LibraryCategory, number>
  lastScanAt: string | null
  scanning: boolean
  scanned: number
  currentDir: string
}

export interface LibraryScanResult {
  totalFiles: number
  totalBytes: number
  byCategory: Record<LibraryCategory, number>
  elapsedMs: number
}

export interface LibraryExportResult {
  jsonPath: string
  csvPath: string
  totalFiles: number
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
  /** 资料库索引的根目录，默认 G:\lc，文件始终留在原地 */
  libraryRoot: string
}

export type SettingsPatch = Partial<Settings>

export type PurchaseStatus = 'draft' | 'confirmed' | 'history'
export type ItemSource = 'template' | 'history' | 'library' | 'contract' | 'ai' | 'manual'

export interface Material {
  id: string
  category: string
  towerModel: string
  name: string
  spec: string
  unit: string
  qtyPerTower: number | null
  note: string | null
  source: string | null
  createdAt: string
  updatedAt: string
}

export interface MaterialQuery {
  keyword?: string
  towerModel?: string
  category?: string
}

export interface PurchaseItem {
  id: string
  orderId: string
  seq: number
  category: string
  name: string
  spec: string
  unit: string | null
  qty: number
  sourceKind: ItemSource
  evidence: string | null
  conflict: string | null
  note: string | null
  materialId: string | null
}

export interface PurchaseOrder {
  id: string
  code: string
  model: string
  customer: string | null
  projectId: string | null
  workspaceId: string | null
  towerQty: number
  status: PurchaseStatus
  sourceFiles: string[]
  note: string | null
  shipDate: string | null
  shipAddress: string | null
  contactPhone: string | null
  orderDate: string | null
  createdAt: string
  updatedAt: string
  itemCount: number
}

export interface PurchaseMetaPatch {
  id: string
  model?: string
  customer?: string | null
  towerQty?: number
  note?: string | null
  shipDate?: string | null
  shipAddress?: string | null
  contactPhone?: string | null
  orderDate?: string | null
}

export interface PurchaseOrderDetail {
  order: PurchaseOrder
  items: PurchaseItem[]
}

export interface PurchaseCreateInput {
  model: string
  customer?: string
  towerQty?: number
  note?: string
}

export interface MaterialUpsertInput {
  category: string
  towerModel: string
  spec: string
  unit?: string
  qtyPerTower?: number | null
  name?: string
  note?: string
  source?: string
}

export interface PurchaseItemPatch {
  id: string
  qty?: number
  spec?: string
  name?: string
  unit?: string | null
  note?: string | null
  conflict?: string | null
  sourceKind?: ItemSource
}

export interface PurchaseItemInput {
  orderId: string
  category: string
  name: string
  spec: string
  unit?: string
  qty?: number
  sourceKind?: ItemSource
  note?: string
  materialId?: string
  /** 这行数据的依据，如「资料库 KBL-400T 单台 12 × 2 台」 */
  evidence?: string
  /** 与历史订单数量不一致时的说明，只提示不改数 */
  conflict?: string
}

export interface AnalysisFileResult {
  path: string
  name: string
  ext: string
  charCount: number
  model: string | null
  towerQty: number | null
  circulation: string | null
  snippets: string[]
  warnings: string[]
}

export interface AnalysisCandidate {
  model: string | null
  towerQty: number
  circulation: string | null
  files: AnalysisFileResult[]
  notes: string[]
}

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
    pickLibraryRoot: () => Promise<Result<string | null>>
  }
  library: {
    scan: () => Promise<Result<LibraryScanResult>>
    stats: () => Promise<Result<LibraryStats>>
    query: (query: LibraryQuery) => Promise<Result<LibraryPage>>
    tree: (parent: string) => Promise<Result<LibraryDirNode[]>>
    setCategory: (filePath: string, category: LibraryCategory) => Promise<Result<LibraryStats>>
    setDirCategory: (dirPath: string, category: LibraryCategory) => Promise<Result<number>>
    reveal: (filePath: string) => Promise<Result<void>>
    open: (filePath: string) => Promise<Result<void>>
    exportIndex: () => Promise<Result<LibraryExportResult>>
  }
  workspace: {
    list: () => Promise<Result<Workspace[]>>
    detail: (id: string) => Promise<Result<WorkspaceDetail>>
    create: (name?: string) => Promise<Result<Workspace>>
    rename: (id: string, patch: { name?: string; note?: string | null }) => Promise<Result<Workspace>>
    remove: (id: string) => Promise<Result<void>>
    addPaths: (workspaceId: string, paths: string[]) => Promise<Result<WorkspaceDetail>>
    pickAndAdd: (workspaceId: string, mode: 'file' | 'directory') => Promise<Result<WorkspaceDetail | null>>
    removeRoot: (workspaceId: string, rootPath: string) => Promise<Result<WorkspaceDetail>>
    rescan: (workspaceId: string) => Promise<Result<WorkspaceDetail>>
    query: (query: WorkspaceQuery) => Promise<Result<WorkspaceFilePage>>
    open: (id: number) => Promise<Result<void>>
    reveal: (id: number) => Promise<Result<void>>
    pathsFromDrop: (files: File[]) => string[]
  }
  material: {
    list: (query?: MaterialQuery) => Promise<Result<Material[]>>
    models: () => Promise<Result<string[]>>
    upsert: (input: MaterialUpsertInput) => Promise<Result<Material>>
    remove: (id: string) => Promise<Result<void>>
  }
  purchase: {
    list: () => Promise<Result<PurchaseOrder[]>>
    detail: (id: string) => Promise<Result<PurchaseOrderDetail>>
    create: (input: PurchaseCreateInput) => Promise<Result<PurchaseOrderDetail>>
    remove: (id: string) => Promise<Result<void>>
    setStatus: (id: string, status: PurchaseStatus) => Promise<Result<PurchaseOrder>>
    updateMeta: (patch: PurchaseMetaPatch) => Promise<Result<PurchaseOrder>>
    addItem: (input: PurchaseItemInput) => Promise<Result<PurchaseItem>>
    updateItem: (patch: PurchaseItemPatch) => Promise<Result<PurchaseItem>>
    removeItem: (id: string) => Promise<Result<void>>
    generateDraft: (id: string) => Promise<Result<PurchaseOrderDetail>>
    exportXlsx: (id: string) => Promise<Result<string | null>>
    analyzeFiles: () => Promise<Result<AnalysisCandidate | null>>
  }
}

declare global {
  interface Window {
    api: Api
  }
}
