import type { Result } from '@shared/result'
import type { TowerGroup } from '@shared/towerGroups'
import type { InventoryUse } from '@features/inventory/types'

/** 采购清单：订单、明细行、物料库、合同识别 */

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
  /** 按卡片 id 取这一张卡的行（改名、删卡都不影响这个关联） */
  cardId?: string
  keyword?: string
  towerModel?: string
  category?: string
}

/** 单台用料卡片：一个塔型一张卡，卡里是这套塔单台要用的物料 */
export interface MaterialCard {
  id: string
  towerModel: string
  /** 开式 / 闭式：由人指定，不再靠型号里有没有 KBL 猜 */
  kind: 'open' | 'closed'
  note: string | null
  itemCount: number
  /** 单台数量合计，只用于卡片上的一眼概览 */
  totalQtyPerTower: number
  /** 分类显示顺序，用户拖动分类后存这里；空数组按默认模板顺序 */
  categoryOrder: string[]
  createdAt: string
  updatedAt: string
}

export interface MaterialCardCreateInput {
  towerModel: string
  kind?: 'open' | 'closed'
  note?: string
}

export interface MaterialCardCopyInput {
  fromModel: string
  toModel: string
}

/** 回收站里的单台用料卡 */
export interface MaterialCardDeleted {
  id: string
  towerModel: string
  itemCount: number
  deletedAt: string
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
  /** 多塔型订单里这一行属于哪个塔型；单塔型订单为 null */
  towerModel: string | null
}

/** 一张订单里的一台/多台塔型：合并订单用它拆出每一份独立清单 */
export interface PurchaseTower {
  model: string
  qty: number
  /** 当前明细是按多少台生成的；undefined = 这个塔型还没生成过材料 */
  draftQty?: number
}

export interface PurchaseOrder {
  id: string
  code: string
  model: string
  customer: string | null
  projectId: string | null
  workspaceId: string | null
  towerQty: number
  /** 订单里的塔型清单；老单/单塔型也会补一条 {model, qty} */
  towers: PurchaseTower[]
  /** 生成当前草稿时用的台数；null = 这份明细不是按卡片生成的（或老数据） */
  draftTowerQty: number | null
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
  /** 关联的项目台账；null 表示不关联 */
  projectId?: string | null
  towerQty?: number
  /** 合并订单里改某台塔的台数：传完整的塔型数组，总台数由主进程重算 */
  towers?: PurchaseTower[]
  note?: string | null
  shipDate?: string | null
  shipAddress?: string | null
  contactPhone?: string | null
  orderDate?: string | null
}

/** 组件分组：key 不随改名变（明细行按 key 归属），name 是显示名 */
export interface PurchaseGroup {
  key: string
  name: string
  /** 组件级备注：一张订单里同一个组件一条，不写回单台用料卡 */
  note?: string | null
}

export interface PurchaseOrderDetail {
  order: PurchaseOrder
  items: PurchaseItem[]
  groups: PurchaseGroup[]
}

export interface PurchaseCreateInput {
  model: string
  customer?: string
  /** 关联的项目台账；不传就是临时清单 */
  projectId?: string | null
  towerQty?: number
  /** 多塔型合并订单：每台塔各自的型号和台数 */
  towers?: PurchaseTower[]
  note?: string
  /** 建单时识别过的合同/技术方案路径，方便以后追这单从哪来 */
  sourceFiles?: string[]
  /** 确认窗里的组件分组和组件备注；不传就沿用设置里的分组模板 */
  groups?: PurchaseGroup[]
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
  /** 界面上手动新增行时用：撞已有行就报错，不静默覆盖那一行的数量 */
  strict?: boolean
}

/** 改一行：只传要改的字段，行 id 不变 */
export interface MaterialUpdateInput {
  id: string
  category?: string
  spec?: string
  unit?: string
  qtyPerTower?: number | null
  note?: string
}

export interface PurchaseItemPatch {
  id: string
  category?: string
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
  /** 多塔型订单里这行挂到哪个塔型；单塔型不填 */
  towerModel?: string | null
  /** 这行数据的依据，如「资料库 KBL-400T 单台 12 × 2 台」 */
  evidence?: string
  /** 与历史订单数量不一致时的说明，只提示不改数 */
  conflict?: string
}

/** 在线模型对一份合同/技术方案的结构化结论；只作辅助，不替代人工核对 */
export interface AiDocumentInsight {
  docType: string
  projectName: string | null
  customer: string | null
  contractNo: string | null
  summary: string
  keyTerms: string[]
  risks: string[]
  confidence: number
}

export interface AnalysisFileResult {
  path: string
  name: string
  ext: string
  charCount: number
  /** 文字从哪来：文字层、扫描件 OCR，还是没读到 */
  textSource?: 'text' | 'ocr' | 'none'
  /** 走了 OCR 时，实际读了几张图 */
  ocrPages?: number
  model: string | null
  towerQty: number | null
  /** 本机从合同里认出的甲方/买方单位名称，识别不到就是 null */
  customer?: string | null
  /** 本机从合同里认出的合同编号，识别不到就是 null */
  contractNo?: string | null
  circulation: string | null
  snippets: string[]
  warnings: string[]
  /** 这个文件里所有像型号的写法，按可信度排好，第一个就是 model */
  modelOptions: string[]
  /** 这个文件里所有像台数的数字，按可信度排好，第一个就是 towerQty */
  qtyOptions: number[]
  /** 一份技术方案里识别出的多个塔型；单塔型时为空 */
  towers?: PurchaseTower[]
  /** 按闭式塔 / 开式塔 / 其他分好的型号组，建项目时直接生成窗口 */
  towerGroups?: TowerGroup[]
  /** 联网识别结果；本机识别或调用失败时没有这个字段 */
  online?: AiDocumentInsight
}

export interface AnalysisCandidate {
  model: string | null
  towerQty: number
  circulation: string | null
  files: AnalysisFileResult[]
  notes: string[]
  /** 全部文件汇总后的型号候选，前几个够点选 */
  modelOptions: string[]
  qtyOptions: number[]
  /** 识别到的多个塔型：>=2 时确认窗按塔型分页；单塔型为空 */
  towers: PurchaseTower[]
  /** 按闭式塔 / 开式塔 / 其他分好的型号组；没有分组时界面按型号前缀兜底 */
  towerGroups?: TowerGroup[]
  /** 在线结果里最常见的客户/合同号，建单时可预填 */
  customer: string | null
  projectName: string | null
  contractNo: string | null
  /** 实际走通在线模型的文件数 */
  onlineFiles: number
  /** 配置表里按组件带出的备注，key 已按 normalizeCategory 归一，可直接填进「组件备注」 */
  groupNotes?: Record<string, string>
}

/** 合同 / 技术方案识别进度：主进程逐文件、逐阶段推给界面 */
export interface AnalysisProgress {
  /** 0–100；到 100 表示识别结束 */
  percent: number
  /** 当前阶段文案，如「正在读取 1/2：合同.pdf」 */
  label: string
  fileName?: string
  index?: number
  total?: number
}

/** 建单预览里的一行：和保存后写进库的行同一套算法，只是还没落库 */
export interface DraftPreviewRow {
  category: string
  name: string
  spec: string
  unit: string
  qty: number
  /** 这行怎么算出来的，如「单台用量 12 × 2 台」 */
  evidence: string
  note: string | null
  materialId: string | null
}

/** 客户拖入 Excel 材料表解析出的一行；perTower 是单台用量，导入时再 × 台数 */
export interface OrderMaterialRow {
  category: string
  name: string
  spec: string
  unit: string
  /** 单台用量；读不出来为 null，留给人在弹窗里补 */
  perTower: number | null
  note: string | null
}

/** 材料表解析结果：文件名 + 明细行 + 需要人看一眼的地方 */
export interface OrderMaterialParseResult {
  fileName: string
  rows: OrderMaterialRow[]
  warnings: string[]
}

/** 用户确认清单前看到的预览：组件分组、逐行数量、命中的单台用料卡 */
export interface DraftPreview {
  model: string
  towerQty: number
  /** 实际贡献数据的卡片型号（型号写法不一致时能看出用的是哪张卡） */
  cardModel: string
  groups: PurchaseGroup[]
  rows: DraftPreviewRow[]
  /** 没有单台数量、这次不采购的行数，界面上说明一句免得以为漏了 */
  skippedRows: number
}

/** 用户在确认窗里改过的行：只写进这张订单，不回写单台用料卡 */
export interface DraftRowInput {
  category: string
  /** 名称可不填，主进程会用组件名兜底 */
  name?: string
  spec: string
  unit: string
  qty: number
  /** 合并订单里这一行属于哪个塔型；单塔型不填 */
  towerModel?: string
  note?: string
  /** 这行的来历：单台用料算出来的原样证据，或「本单手工调整」 */
  evidence?: string
}

/** 单台用料导出结果：文件写到哪个目录、写了哪些文件、共多少行 */
export interface MaterialExportResult {
  dir: string
  files: string[]
  rows: number
  /** 全部导出时写失败的文件（被 Excel 占用等），单个失败不影响其它文件 */
  failed: { file: string; reason: string }[]
}

/** 导出后查旧文件：keepFiles 是本次刚写的文件，models 为 null 表示全量导出 */
export interface MaterialOldExportsInput {
  keepFiles: string[]
  models: string[] | null
}

/** 保存目录里之前导出的单台用料 Excel */
export interface MaterialOldExportsResult {
  dir: string
  files: string[]
}

/** 删除旧导出的结果：被 Excel 占用等原因删不掉的单独列出来 */
export interface MaterialCleanupResult {
  deleted: number
  failed: { file: string; reason: string }[]
}

/** 导入时一张卡的结果 */
export interface MaterialImportCard {
  towerModel: string
  rows: number
  /** 库里原来没有这张卡，这次新建的 */
  created: boolean
}

export interface MaterialImportResult {
  importedFiles: number
  cards: MaterialImportCard[]
  skipped: { file: string; reason: string }[]
  /** 能导入但需要人看一眼的：数量读不出、重复行被跳过等 */
  warnings: string[]
}

/** 全部导出时的进度：界面用来显示「正在导出 3/18」 */
export interface MaterialExportProgress {
  done: number
  total: number
  towerModel: string
}

/** 拖入采购清单 Excel 识别后写入某张用料卡片 */
export interface CardMaterialImportRow {
  category: string
  spec: string
  unit: string
  qtyPerTower: number | null
  note?: string | null
}

export interface CardMaterialImportInput {
  cardId: string
  mode: 'append' | 'replace'
  sourceName?: string
  rows: CardMaterialImportRow[]
}

export interface CardMaterialImportResult {
  added: number
  skippedExisting: number
  removed: number
}

export interface MaterialApi {
  list: (query?: MaterialQuery) => Promise<Result<Material[]>>
  models: () => Promise<Result<string[]>>
  upsert: (input: MaterialUpsertInput) => Promise<Result<Material>>
  update: (input: MaterialUpdateInput) => Promise<Result<Material>>
  remove: (id: string) => Promise<Result<void>>
  /** 单台用料卡片：列表 / 新建 / 复制 / 改名 / 改开闭式 / 删除（进回收站） */
  cards: () => Promise<Result<MaterialCard[]>>
  createCard: (input: MaterialCardCreateInput) => Promise<Result<MaterialCard>>
  copyCard: (input: MaterialCardCopyInput) => Promise<Result<MaterialCard>>
  renameCard: (id: string, towerModel: string) => Promise<Result<MaterialCard>>
  setCardKind: (id: string, kind: 'open' | 'closed') => Promise<Result<MaterialCard>>
  setCardCategoryOrder: (id: string, order: string[]) => Promise<Result<MaterialCard>>
  removeCard: (id: string) => Promise<Result<void>>
  /** 回收站：超 30 天自动清掉 */
  deletedCards: () => Promise<Result<MaterialCardDeleted[]>>
  restoreCard: (id: string) => Promise<Result<void>>
  purgeCard: (id: string) => Promise<Result<void>>
  /** 单台用料 Excel：每张卡一个文件，存在自定义目录里 */
  exportDir: () => Promise<Result<string>>
  /** 在资源管理器里打开设置里的单台用料保存目录 */
  openExportDir: () => Promise<Result<void>>
  pickExportDir: () => Promise<Result<string | null>>
  exportCard: (towerModel: string) => Promise<Result<MaterialExportResult>>
  exportAll: () => Promise<Result<MaterialExportResult>>
  /** 导出后查目录里同一张卡（或全量导出时整个目录）的旧文件，交给用户确认要不要删 */
  oldExports: (input: MaterialOldExportsInput) => Promise<Result<MaterialOldExportsResult>>
  /** 用户确认后只删这批旧文件，本次刚导出的 keepFiles 不动 */
  cleanupOldExports: (input: { keepFiles: string[]; files: string[] }) => Promise<Result<MaterialCleanupResult>>
  importFiles: () => Promise<Result<MaterialImportResult | null>>
  /** 拖入采购清单识别后，把物料行批量写进指定卡片（追加或清空覆盖） */
  importCardMaterials: (input: CardMaterialImportInput) => Promise<Result<CardMaterialImportResult>>
  /** 全部导出进度（主进程逐卡推） */
  onExportProgress: (callback: (progress: MaterialExportProgress) => void) => () => void
}

export interface PurchaseUndoResult {
  orderId: string
  label: string
  remaining: number
}

export interface PurchaseDeletedEntry {
  kind: 'order' | 'item'
  id: string
  label: string
  detail: string
  deletedAt: string
}

/** 「冷却塔项目文件」里某张塔型卡下登记的 CAD 图纸，供采购导出时选择 */
export interface CadFileOption {
  id: string
  workspaceName: string
  name: string
  path: string
  ext: string | null
  sizeBytes: number
  modifiedAt: string
}

/** 采购确认窗拖入 CAD：识别后复制进图纸库，并登记到当前塔型卡片 */
export interface CadImportForModelResult {
  files: CadFileOption[]
  imported: number
  skipped: string[]
  workspaceId: string
  workspaceName: string
  createdCard: boolean
}

/** 一张采购单的完整导出结果：Excel + 原合同/方案 + 选中的 CAD，放在同一个新建文件夹里 */
export interface PurchaseExportResult {
  /** 第一份 Excel 的路径（单塔型订单就是唯一一份） */
  file: string
  /** 本次实际写出的全部 Excel；多塔型合并订单每台塔一份 */
  files?: string[]
  excelCount?: number
  dir: string
  copiedSources: number
  copiedCad: number
  warnings: string[]
}

export interface PurchaseApi {
  list: () => Promise<Result<PurchaseOrder[]>>
  detail: (id: string) => Promise<Result<PurchaseOrderDetail>>
  create: (input: PurchaseCreateInput) => Promise<Result<PurchaseOrderDetail>>
  remove: (id: string) => Promise<Result<void>>
  setStatus: (id: string, status: PurchaseStatus) => Promise<Result<PurchaseOrder>>
  updateMeta: (patch: PurchaseMetaPatch) => Promise<Result<PurchaseOrder>>
  addItem: (input: PurchaseItemInput) => Promise<Result<PurchaseItem>>
  updateItem: (patch: PurchaseItemPatch) => Promise<Result<PurchaseItem>>
  removeItem: (id: string) => Promise<Result<void>>
  moveItem: (id: string, dir: 'up' | 'down') => Promise<Result<void>>
  moveItemTo: (id: string, targetId: string) => Promise<Result<void>>
  updateGroups: (orderId: string, groups: PurchaseGroup[]) => Promise<Result<PurchaseGroup[]>>
  removeGroup: (orderId: string, key: string) => Promise<Result<void>>
  saveGroupTemplate: (groups: PurchaseGroup[]) => Promise<Result<PurchaseGroup[]>>
  undoDelete: (orderId: string) => Promise<Result<PurchaseUndoResult | null>>
  redoDelete: (orderId: string) => Promise<Result<PurchaseUndoResult | null>>
  clearUndo: (orderId: string) => Promise<Result<void>>
  listDeleted: () => Promise<Result<PurchaseDeletedEntry[]>>
  restoreDeleted: (kind: 'order' | 'item', id: string) => Promise<Result<void>>
  purgeDeleted: (kind: 'order' | 'item', id: string) => Promise<Result<void>>
  purgeAllDeleted: () => Promise<Result<{ orders: number; items: number }>>
  generateDraft: (
    id: string,
    plan?: { rows?: DraftRowInput[]; inventoryUse?: InventoryUse[] }
  ) => Promise<Result<PurchaseOrderDetail>>
  /** 多塔型订单里只重算某一台塔：按该塔型单台用料 × 它自己的台数 */
  generateTowerDraft: (id: string, towerModel: string) => Promise<Result<PurchaseOrderDetail>>
  checkDraft: (model: string) => Promise<Result<{ cardModel: string; rowCount: number }>>
  exportXlsx: (id: string) => Promise<Result<string | null>>
  analyzeFiles: (online?: boolean) => Promise<Result<AnalysisCandidate | null>>
  /** 拖入的文件路径直接识别（不弹选择框）；拖文件夹时由主进程展开 */
  analyzePaths: (paths: string[], online?: boolean) => Promise<Result<AnalysisCandidate>>
  /** 合同 / 技术方案识别进度（主进程逐文件、逐阶段推） */
  onAnalyzeProgress: (callback: (progress: AnalysisProgress) => void) => () => void
  /** 拖放取真实路径：Electron 渲染层拿不到 file.path，统一走 webUtils */
  pathsFromDrop: (files: File[]) => string[]
  /** 建单前试算：型号对应哪张卡、每行数量多少；不写库 */
  previewDraft: (model: string, towerQty: number) => Promise<Result<DraftPreview>>
  /** 用户确认预览后建单 + 写明细；带 rows 就按 rows 存（只影响本单），不带才按单台用料算 */
  createFromPreview: (
    input: PurchaseCreateInput & { rows?: DraftRowInput[]; inventoryUse?: InventoryUse[] }
  ) => Promise<Result<PurchaseOrderDetail>>
  /** 多塔型合并成一张订单：一张单号，明细按 towerModel 分开，导出时每台塔各一份 Excel */
  createMultiFromPreview: (
    input: PurchaseCreateInput & { towers: PurchaseTower[]; rows: DraftRowInput[] }
  ) => Promise<Result<PurchaseOrderDetail>>
  /** 存到设置里的采购清单目录：Excel + 原合同/方案 + 选中 CAD 放进新建子文件夹，并自动打开目录 */
  exportToDir: (id: string, cadFiles?: string[]) => Promise<Result<PurchaseExportResult>>
  /** 按塔型找「冷却塔项目文件 → CAD 图纸」里已登记的 CAD */
  cadCandidates: (model: string) => Promise<Result<CadFileOption[]>>
  /** 确认窗直接拖入 CAD：复制进图纸库并登记到塔型卡片，返回更新后的候选 */
  importCadForModel: (model: string, paths: string[]) => Promise<Result<CadImportForModelResult>>
  /** 卡片里没有时，手动从磁盘挑 CAD 图纸 */
  pickCadFiles: () => Promise<Result<CadFileOption[]>>
  /** 打开设置里的采购清单目录（不存在会自动创建） */
  openExportDir: () => Promise<Result<{ dir: string }>>
  /** 读客户拖入的 Excel 材料表：放宽表头识别，返回单台用量行 + 警告 */
  readMaterialExcel: (file: string) => Promise<Result<OrderMaterialParseResult>>
}
