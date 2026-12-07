import type { Result } from '@shared/result'

/** 库存材料：仓库里剩下的材料数量，采购清单创建时可选用并扣减 */

export interface InventoryItem {
  id: string
  name: string
  spec: string
  unit: string
  qty: number
  note: string | null
  createdAt: string
  updatedAt: string
}

export interface InventoryQuery {
  keyword?: string
}

export interface InventoryCreateInput {
  name: string
  spec: string
  unit?: string
  qty: number
  note?: string
}

export interface InventoryUpdateInput {
  id: string
  name?: string
  spec?: string
  unit?: string
  qty?: number
  note?: string | null
}

/** 建采购清单时拿材料行来问库存：key 由界面生成，只用于把结果对回行 */
export interface InventoryMatchInputRow {
  key: string
  name: string
  spec: string
  unit: string
  qty: number
}

/** 命中的一条：仓库里有多少、本单需要多少、最多能用多少 */
export interface InventoryMatch {
  key: string
  itemId: string
  name: string
  spec: string
  needQty: number
  needUnit: string
  stockQty: number
  stockUnit: string
  maxUse: number
}

/** 用户确认后要扣减的库存：itemId + 本次使用数量 */
export interface InventoryUse {
  itemId: string
  qty: number
}

export type InventoryMovementKind = 'initial' | 'in' | 'out' | 'return' | 'adjust'

/** 库存流水：数量变化前后都记，出库会带上是哪张采购单 */
export interface InventoryMovement {
  id: string
  itemId: string
  itemName: string
  itemSpec: string
  unit: string
  kind: InventoryMovementKind
  /** 变化量：入库/退回为正，出库为负，手工调整按增减 */
  qty: number
  beforeQty: number
  afterQty: number
  orderId: string | null
  orderCode: string | null
  note: string | null
  createdAt: string
}

/** 一张采购单实际用掉、还没退回的库存 */
export interface InventoryOrderUsage {
  itemId: string
  name: string
  spec: string
  unit: string
  qty: number
}

export interface InventoryReturnResult {
  returned: number
  items: InventoryOrderUsage[]
}

/** 从 Excel 读出来的一行：action 决定是新增还是覆盖已有材料 */
export interface InventoryImportRow {
  name: string
  spec: string
  unit: string
  qty: number
  note: string | null
  action: 'create' | 'update'
  /** update 时指向仓库里的那一条 */
  itemId?: string
}

export interface InventoryImportPreview {
  file: string
  rows: InventoryImportRow[]
  creates: number
  updates: number
  skipped: number
  warnings: string[]
}

/** 导出结果：previousFiles 是目录里之前导出的旧版本，等用户确认后才清理 */
export interface InventoryExportResult {
  file: string
  dir: string
  previousFiles: string[]
}

export interface InventoryApi {
  list: (query?: InventoryQuery) => Promise<Result<InventoryItem[]>>
  create: (input: InventoryCreateInput) => Promise<Result<InventoryItem>>
  update: (input: InventoryUpdateInput) => Promise<Result<InventoryItem>>
  remove: (id: string) => Promise<Result<void>>
  /** 建采购清单时读取一次：只读库存，不扣减 */
  match: (rows: InventoryMatchInputRow[]) => Promise<Result<InventoryMatch[]>>
  /** 某条库存的变动历史；不传 itemId 就返回全仓最近流水 */
  movements: (itemId?: string, limit?: number) => Promise<Result<InventoryMovement[]>>
  /** 这张采购单用掉、还没退回的库存 */
  orderUsage: (orderId: string) => Promise<Result<InventoryOrderUsage[]>>
  /** 把这张单用掉的库存退回仓库（重复点不会重复退） */
  returnOrder: (orderId: string) => Promise<Result<InventoryReturnResult>>
  /** 导出库存材料 Excel 到设置里的保存目录；previousFiles 是旧版本，等用户确认再清理 */
  exportExcel: () => Promise<Result<InventoryExportResult>>
  /** 用户确认后，删掉除 keepFile 外的旧导出版本 */
  cleanupOldExports: (keepFile: string) => Promise<Result<{ deleted: number }>>
  /** 选一个 .xlsx 准备导入 */
  pickImportFile: () => Promise<Result<string | null>>
  /** 先读一遍 Excel，返回会新增/更新哪些，等用户确认 */
  importPreview: (file: string) => Promise<Result<InventoryImportPreview>>
  /** 用户确认后真正写入 */
  importApply: (rows: InventoryImportRow[]) => Promise<Result<{ created: number; updated: number }>>
  /** 在资源管理器里打开 Excel 保存目录（目录不存在会先建出来） */
  openExportDir: () => Promise<Result<void>>
}
