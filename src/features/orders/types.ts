import type { Result } from '@shared/result'
import type { ConfigMaterial, ConfigRevisionInfo, ConfigSpec } from '@features/engineering/types'
import type {
  ConfigurationBoundFolder,
  ConfigurationLibraryFile,
  ConfigurationLibrarySkippedFile,
  LibraryFileUsageRef
} from '@features/library/types'
import type {
  CalculationStep,
  ProcurementRow,
  SchemeAdjustments,
  SchemeEngineeringFiles,
  SchemeIssue,
  UnitTotal
} from '@features/selector/types'

/** V4.0 P4 客户订单：保存时冻结快照，历史订单只读；客户订单编号已取消，不设编号 */

export type OrderStatus = 'draft' | 'confirmed' | 'cancelled'

export interface OrderConfigSnapshot {
  modelCode: string
  configurationCode: string
  configurationName: string
  productCategory: string | null
  status: string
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

export interface OrderFileSnapshot {
  id: string
  fileType: string
  originalDirectory: string | null
  originalFilePath: string | null
  fileName: string | null
  revision: string | null
  fileExistsAtOrderTime: boolean
  createdAt: string
}

export interface OrderFileCheck extends OrderFileSnapshot {
  /** 历史订单外部文件快照不再访问磁盘，固定 false（仅为兼容旧字段保留） */
  existsNow: boolean
  /** 第 10 阶段：历史外部路径仅作不可执行归档展示，不再检查/打开 */
  archived: boolean
}

export interface OrderSummary {
  id: string
  customerName: string
  note: string | null
  status: OrderStatus
  towerQty: number
  configurationId: string | null
  revisionId: string | null
  modelCode: string | null
  configurationCode: string | null
  configurationName: string | null
  revisionCode: string | null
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
  configuration: OrderConfigSnapshot
  revision: ConfigRevisionInfo | null
  specs: ConfigSpec[]
  rawMaterials: ConfigMaterial[]
  calculation: OrderCalculationSnapshot
  engineering: SchemeEngineeringFiles
  files: OrderFileCheck[]
  /** 保存时冻结的异常（计算/配置 + 工程文件 + 关联资料，按快照判定） */
  issues: SchemeIssue[]
  /** 保存订单时冻结的配置关联资料引用快照（只记录版本/校验值/状态，不复制解析正文） */
  libraryRefs: LibraryFileUsageRef[]
  libraryVersion: string
  snapshotCreatedAt: string
}

/** 订单当前关联配置的实时资料范围（订单 → 当前配置ID → 配置关联资料库文件夹 → 有效文件） */
export interface OrderLibraryContext {
  orderId: string
  configurationId: string | null
  bindings: ConfigurationBoundFolder[]
  files: ConfigurationLibraryFile[]
  skippedFiles: ConfigurationLibrarySkippedFile[]
  message: string | null
}

export interface OrderCreateInput {
  customerName: string
  note?: string
  configurationId: string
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
  libraryContext: (orderId: string) => Promise<Result<OrderLibraryContext>>
  updateDraft: (input: OrderDraftUpdateInput) => Promise<Result<OrderDetail>>
  confirm: (orderId: string) => Promise<Result<OrderDetail>>
  cancel: (orderId: string) => Promise<Result<OrderDetail>>
  duplicate: (orderId: string) => Promise<Result<OrderDetail>>
  exportExcel: (orderId: string) => Promise<Result<string | null>>
}