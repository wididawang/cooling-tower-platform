import type { Result } from '@shared/result'

/**
 * 待审核通道（0049）：豆包整理数据进门闸门。
 * 豆包 JSON 先校验、落暂存（pending），看差异报告拍板后 approve 才进 materials。
 */

export type MaterialImportStatus = 'pending' | 'approved' | 'rejected' | 'applied'

export interface MaterialImportBatch {
  id: string
  /** 数据来源，如 doubao */
  source: string
  modelCode: string
  modelId: string | null
  /** open 开式 / closed 闭式，可空 */
  towerKind: string | null
  status: MaterialImportStatus
  note: string | null
  rowCount: number
  createdAt: string
  reviewedAt: string | null
  reviewedBy: string | null
  appliedAt: string | null
}

export interface MaterialImportStagingRow {
  id: string
  batchId: string
  rowNo: number
  category: string
  name: string | null
  spec: string
  /** 单台用量；留空为 null 且 qtyBlank=true */
  qtyPerTower: number | null
  qtyBlank: boolean
  unit: string
  note: string | null
  /** 来源引用：来源文件 + 页码/位置 */
  sourceRef: string
  confidence: string | null
  rawJson: string
}

export interface MaterialImportBatchDetail {
  batch: MaterialImportBatch
  rows: MaterialImportStagingRow[]
}

/** 导入结果：校验失败整批拒绝并给出错误清单，不落任何暂存行 */
export type MaterialImportCreateResult = { ok: true; batch: MaterialImportBatch } | { ok: false; errors: string[] }

export interface MaterialImportDiffRow {
  category: string
  spec: string
  /** 现行值（新增行为 null） */
  before: { unit: string; qtyPerTower: number | null; qtyBlankConfirmed: boolean; note: string | null } | null
  /** 暂存值（删除行为 null） */
  after: { unit: string; qtyPerTower: number | null; qtyBlank: boolean; note: string | null; sourceRef: string } | null
  /** 修改行具体变了哪些字段，如 ['单台用量 4 → 6'] */
  changes: string[]
}

export interface MaterialImportDiff {
  batchId: string
  modelCode: string
  /** 该型号现行用料卡是否存在；不存在时全部为新增 */
  hasCurrentCard: boolean
  added: MaterialImportDiffRow[]
  modified: MaterialImportDiffRow[]
  removed: MaterialImportDiffRow[]
  unchanged: MaterialImportDiffRow[]
  /** 留空待确认行数（approve 时需审核人确认才写 qty_blank_confirmed） */
  qtyBlankCount: number
  markdown: string
}

export interface MaterialImportApproveInput {
  batchId: string
  operator: string
  note?: string
  /** 审核人确认「留空用量就留空」：true 时留空行写 qty_blank_confirmed=1 */
  confirmQtyBlank?: boolean
}

export interface MaterialImportRejectInput {
  batchId: string
  operator: string
  note?: string
}

export interface MaterialImportApplyResult {
  batch: MaterialImportBatch
  addedCount: number
  modifiedCount: number
  removedCount: number
  unchangedCount: number
}

export interface MaterialImportApi {
  /** 导入豆包 JSON（对象）：校验失败返回错误清单，成功落暂存 pending */
  createBatch: (input: unknown) => Promise<Result<MaterialImportCreateResult>>
  listBatches: (status?: MaterialImportStatus) => Promise<Result<MaterialImportBatch[]>>
  batchDetail: (batchId: string) => Promise<Result<MaterialImportBatchDetail>>
  /** 差异报告：暂存 vs 现行用料卡（新增/修改/删除/不变 + Markdown） */
  diff: (batchId: string) => Promise<Result<MaterialImportDiff>>
  /** 审核通过并入库：同事务全量替换该型号用料卡 + 写 audit_events */
  approve: (input: MaterialImportApproveInput) => Promise<Result<MaterialImportApplyResult>>
  /** 审核拒绝：只改状态 + audit 留痕，不入库 */
  reject: (input: MaterialImportRejectInput) => Promise<Result<MaterialImportBatch>>
}
