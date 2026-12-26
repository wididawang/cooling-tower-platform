import type { Result } from '@shared/result'
import type { ModelMaterial } from '@features/engineering/types'
import type { ModelLibraryFile } from '@features/library/types'
import type {
  CalculationStep,
  ProcurementRow,
  SchemeAdjustments,
  SchemeIssue,
  UnitTotal
} from '@features/selector/types'

/** V4.0 P4 客户订单：保存时冻结快照，历史订单只读；客户订单编号已取消，不设编号 */

export type OrderStatus = 'draft' | 'confirmed' | 'cancelled'

export interface OrderModelSnapshot {
  modelCode: string
  productCategory: string | null
}

export interface OrderCalculationSnapshot {
  base: {
    rows: ProcurementRow[]
    steps: CalculationStep[]
    totalsByUnit: UnitTotal[]
    issues: SchemeIssue[]
  }
  adjustments: SchemeAdjustments
  final: {
    rows: ProcurementRow[]
    steps: CalculationStep[]
    totalsByUnit: UnitTotal[]
    issues: SchemeIssue[]
  }
}

export interface OrderSummary {
  id: string
  customerName: string
  note: string | null
  status: OrderStatus
  towerQty: number
  modelId: string | null
  modelCode: string | null
  rowCount: number
  errorCount: number
  createdAt: string
  updatedAt: string
  confirmedAt: string | null
  cancelledAt: string | null
}

export interface OrderDetail {
  order: OrderSummary
  snapshotId: string
  model: OrderModelSnapshot
  rawMaterials: ModelMaterial[]
  calculation: OrderCalculationSnapshot
  /** 保存时冻结的图纸/资料清单（order_file_snapshots），资料库之后变化不影响历史订单 */
  libraryFiles: ModelLibraryFile[]
  /** 保存时冻结的异常（单台用料 / 计算 / 图纸匹配） */
  issues: SchemeIssue[]
  snapshotCreatedAt: string
}

export interface OrderCreateInput {
  customerName: string
  note?: string
  modelId: string
  towerQty: number
  adjustments?: SchemeAdjustments
  /** true = 保存并确认（有错误级异常时不允许） */
  confirm?: boolean
}

export interface OrderDraftUpdateInput {
  orderId: string
  adjustments: SchemeAdjustments
}

export interface OrderListQuery {
  keyword?: string
  modelCode?: string
  status?: OrderStatus | 'all'
  /** YYYY-MM-DD，按创建日期筛选 */
  from?: string
  to?: string
}

/** 订单文件夹生成结果（五件套快照目录） */
export interface OrderFolderExportResult {
  folderPath: string
  /** 目录版本 v<n>，重复生成递增不覆盖 */
  version: number
  /** 03-CAD图纸 内实际复制成功的图纸数 */
  drawingCount: number
  /** 异常与待确认条数（04 文件） */
  issueCount: number
  /** 生成时新增的异常明细（缺图/冻结版本取不到等），与 04 文件一致 */
  extraIssues: string[]
}

export interface OrdersApi {
  create: (input: OrderCreateInput) => Promise<Result<OrderDetail>>
  list: (query?: OrderListQuery) => Promise<Result<OrderSummary[]>>
  detail: (orderId: string) => Promise<Result<OrderDetail>>
  updateDraft: (input: OrderDraftUpdateInput) => Promise<Result<OrderDetail>>
  confirm: (orderId: string) => Promise<Result<OrderDetail>>
  cancel: (orderId: string) => Promise<Result<OrderDetail>>
  duplicate: (orderId: string) => Promise<Result<OrderDetail>>
  exportExcel: (orderId: string) => Promise<Result<string | null>>
  /** 生成订单文件夹（采购清单/计算过程/CAD图纸/异常/快照五件套），取消选择目录返回 null */
  exportFolder: (orderId: string) => Promise<Result<OrderFolderExportResult | null>>
}