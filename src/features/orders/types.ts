import type { Result } from '@shared/result'
import type { ModelMaterial } from '@features/engineering/types'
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
  /** 保存时冻结的异常（单台用料 / 计算） */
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

export interface OrdersApi {
  create: (input: OrderCreateInput) => Promise<Result<OrderDetail>>
  list: (query?: OrderListQuery) => Promise<Result<OrderSummary[]>>
  detail: (orderId: string) => Promise<Result<OrderDetail>>
  updateDraft: (input: OrderDraftUpdateInput) => Promise<Result<OrderDetail>>
  confirm: (orderId: string) => Promise<Result<OrderDetail>>
  cancel: (orderId: string) => Promise<Result<OrderDetail>>
  duplicate: (orderId: string) => Promise<Result<OrderDetail>>
  exportExcel: (orderId: string) => Promise<Result<string | null>>
}