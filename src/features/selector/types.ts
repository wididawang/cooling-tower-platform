import type { Result } from '@shared/result'
import type { ModelMaterial } from '@features/engineering/types'
import type { ModelLibraryFile } from '@features/library/types'

/** 智能选型引擎：型号 → 单台用料 → 采购清单计算（纯函数）+ 异常检测 + 人工调整 */

export interface SchemeBuildInput {
  modelId: string
  towerQty: number
  customerName?: string
  note?: string
}

export type SchemeIssueSource = 'model' | 'calculation' | 'library'

export interface SchemeIssue {
  level: 'error' | 'warn'
  code: string
  message: string
  source: SchemeIssueSource
  rowId?: string
}

/** 一条采购清单行的来源（哪条单台用料） */
export interface ProcurementSource {
  materialId: string
  category: string
  name: string
  spec: string
  unit: string
  qtyPerTower: number | null
  /** 单台用料备注（使用库存/制做尺寸等工程说明），随行带到采购清单与订单文件夹 */
  note?: string | null
}

export type MergeBasis = 'single' | 'material_code' | 'same_attrs_no_code'

export interface ProcurementRow {
  rowId: string
  category: string
  name: string
  spec: string
  unit: string
  /** 库里目前没有物料编码（口径：先不动），恒为 null */
  materialCode: string | null
  /** 单台用量合计（合并行 = 各行单台用量之和）；缺失为 null，不当成 0 */
  perTowerQty: number | null
  towerQty: number
  /** 总需求 = 单台用量 × 设备数量（保留 3 位小数）；无法计算时为 null */
  qty: number | null
  sources: ProcurementSource[]
  merged: boolean
  mergeBasis: MergeBasis
  origin: 'model' | 'manual'
  /** 人工改过数量 */
  edited: boolean
  note: string | null
}

/** 手工添加的一行物料 */
export interface ManualMaterialInput {
  id: string
  category: string
  name?: string
  spec: string
  unit: string
  qty: number
  note?: string
}

/** 人工调整：改数量 / 删除行 / 手动添加（订单快照里一起保存） */
export interface SchemeAdjustments {
  qtyEdits: Record<string, number>
  removedRowIds: string[]
  addedRows: ManualMaterialInput[]
}

export interface CalculationStep {
  rowId: string
  /** 公式文本，例如「6 × 5 台 = 30」 */
  formula: string
  /** 来源说明，例如「冷却器 6×L-100」 */
  detail: string
}

export interface UnitTotal {
  unit: string
  qty: number
}

/** 方案生成时按型号从资料库匹配到的 CAD / Inventor 文件（只读引用，不绑定配置） */
export interface SchemeLibrarySnapshot {
  generatedAt: string
  files: ModelLibraryFile[]
}

export interface SchemeResult {
  customer: { name: string; note: string | null }
  towerQty: number
  model: {
    id: string
    modelCode: string
    productCategory: string | null
  }
  rawMaterials: ModelMaterial[]
  /** 纯计算结果（未套人工调整） */
  rows: ProcurementRow[]
  steps: CalculationStep[]
  totalsByUnit: UnitTotal[]
  issues: SchemeIssue[]
  /** 按型号从资料库匹配到的文件（CAD 图纸等），选型结果只引用它，不自动改计算参数 */
  library: SchemeLibrarySnapshot
  generatedAt: string
}

export interface SelectorApi {
  /** 预览/初始化/刷新：只读取计算，不写方案历史 */
  buildScheme: (input: SchemeBuildInput) => Promise<Result<SchemeResult>>
  /** 用户主动生成正式方案 */
  generateScheme: (input: SchemeBuildInput) => Promise<Result<SchemeResult>>
}