import type { Result } from '@shared/result'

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
}

export interface PurchaseOrder {
  id: string
  code: string
  model: string
  customer: string | null
  projectId: string | null
  workspaceId: string | null
  towerQty: number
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
  towerQty?: number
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
}

export interface PurchaseOrderDetail {
  order: PurchaseOrder
  items: PurchaseItem[]
  groups: PurchaseGroup[]
}

export interface PurchaseCreateInput {
  model: string
  customer?: string
  towerQty?: number
  note?: string
  /** 建单时识别过的合同/技术方案路径，方便以后追这单从哪来 */
  sourceFiles?: string[]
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
  /** 文字从哪来：文字层、扫描件 OCR，还是没读到 */
  textSource?: 'text' | 'ocr' | 'none'
  /** 走了 OCR 时，实际读了几张图 */
  ocrPages?: number
  model: string | null
  towerQty: number | null
  circulation: string | null
  snippets: string[]
  warnings: string[]
  /** 这个文件里所有像型号的写法，按可信度排好，第一个就是 model */
  modelOptions: string[]
  /** 这个文件里所有像台数的数字，按可信度排好，第一个就是 towerQty */
  qtyOptions: number[]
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
}

/** 单台用料导出结果：文件写到哪个目录、写了哪些文件、共多少行 */
export interface MaterialExportResult {
  dir: string
  files: string[]
  rows: number
  /** 全部导出时写失败的文件（被 Excel 占用等），单个失败不影响其它文件 */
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
  pickExportDir: () => Promise<Result<string | null>>
  exportCard: (towerModel: string) => Promise<Result<MaterialExportResult>>
  exportAll: () => Promise<Result<MaterialExportResult>>
  importFiles: () => Promise<Result<MaterialImportResult | null>>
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
  generateDraft: (id: string) => Promise<Result<PurchaseOrderDetail>>
  checkDraft: (model: string) => Promise<Result<{ cardModel: string; rowCount: number }>>
  exportXlsx: (id: string) => Promise<Result<string | null>>
  analyzeFiles: () => Promise<Result<AnalysisCandidate | null>>
}
