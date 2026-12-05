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

export interface MaterialApi {
  list: (query?: MaterialQuery) => Promise<Result<Material[]>>
  models: () => Promise<Result<string[]>>
  upsert: (input: MaterialUpsertInput) => Promise<Result<Material>>
  remove: (id: string) => Promise<Result<void>>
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
  generateDraft: (id: string) => Promise<Result<PurchaseOrderDetail>>
  exportXlsx: (id: string) => Promise<Result<string | null>>
  analyzeFiles: () => Promise<Result<AnalysisCandidate | null>>
}
