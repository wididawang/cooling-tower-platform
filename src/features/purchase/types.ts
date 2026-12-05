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

export interface MaterialApi {
  list: (query?: MaterialQuery) => Promise<Result<Material[]>>
  models: () => Promise<Result<string[]>>
  upsert: (input: MaterialUpsertInput) => Promise<Result<Material>>
  remove: (id: string) => Promise<Result<void>>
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
  undoDelete: () => Promise<Result<PurchaseUndoResult | null>>
  redoDelete: () => Promise<Result<PurchaseUndoResult | null>>
  listDeleted: () => Promise<Result<PurchaseDeletedEntry[]>>
  restoreDeleted: (kind: 'order' | 'item', id: string) => Promise<Result<void>>
  purgeDeleted: (kind: 'order' | 'item', id: string) => Promise<Result<void>>
  generateDraft: (id: string) => Promise<Result<PurchaseOrderDetail>>
  exportXlsx: (id: string) => Promise<Result<string | null>>
  analyzeFiles: () => Promise<Result<AnalysisCandidate | null>>
}
