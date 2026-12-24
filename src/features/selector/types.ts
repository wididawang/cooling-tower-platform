import type { Result } from '@shared/result'
import type { ConfigMaterial, ConfigRevisionInfo, ConfigSpec } from '@features/engineering/types'
import type { ConfigurationLibraryContext, LibraryFileUsageSnapshot } from '@features/library/types'

/** V4.0 智能选型引擎：配置 → 单台用料 → 采购清单计算（纯函数）+ 异常检测 + 人工调整 */

export interface SchemeBuildInput {
  configurationId: string
  towerQty: number
  customerName?: string
  note?: string
}

export type SchemeIssueSource = 'config' | 'calculation' | 'file' | 'library'

export interface SchemeIssue {
  level: 'error' | 'warn'
  code: string
  message: string
  source: SchemeIssueSource
  rowId?: string
}

/** 一条采购清单行的来源（哪个配置版本、哪条单台用料） */
export interface ProcurementSource {
  materialId: string
  configurationId: string
  configurationCode: string
  configurationName: string
  revisionCode: string
  category: string
  name: string
  spec: string
  unit: string
  qtyPerTower: number | null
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
  origin: 'config' | 'manual'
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

/** 人工调整：改数量 / 删除行 / 手动添加（P4 订单快照里一起保存） */
export interface SchemeAdjustments {
  qtyEdits: Record<string, number>
  removedRowIds: string[]
  addedRows: ManualMaterialInput[]
}

export interface CalculationStep {
  rowId: string
  /** 公式文本，例如「6 × 5 台 = 30」 */
  formula: string
  /** 来源说明，例如「默认配置（V3.0旧卡） V1 · 冷却器 6×L-100」 */
  detail: string
}

export interface UnitTotal {
  unit: string
  qty: number
}

/** 工程文件（P3）：原始路径只读引用，不复制文件 */
export interface SchemeEngineeringFile {
  relativePath: string
  absolutePath: string
  fileName: string
  fileRole: string
  existsStatus: 'exists' | 'missing' | 'unknown'
  fileSize: number | null
}

export interface SchemeEngineeringFiles {
  status: 'bound' | 'not_bound'
  set: {
    id: string
    configurationId: string
    revisionId: string | null
    sourceRoot: string | null
    cadDirectory: string | null
    cadMainFile: string | null
    inventorDirectory: string | null
    inventorAssemblyFile: string | null
    updatedAt: string
  } | null
  entries: SchemeEngineeringFile[]
  issues: SchemeIssue[]
  note: string
  checkedAt: string
}

/** 方案生成时读取到的配置关联资料（只供参考，不自动修改选型参数或计算公式） */
export interface SchemeLibrarySnapshot {
  /** 方案生成记录 ID；仅内部计算（不落使用记录）时为 null */
  schemeId: string | null
  generatedAt: string
  context: ConfigurationLibraryContext
  /** 本次生成实际引用的文件版本快照；contentUsed=true 表示读取并使用了当前版本解析文本 */
  refs: LibraryFileUsageSnapshot[]
}

export interface SchemeResult {
  customer: { name: string; note: string | null }
  towerQty: number
  config: {
    id: string
    modelCode: string
    configurationCode: string
    configurationName: string
    productCategory: string | null
    status: string
  }
  revision: ConfigRevisionInfo | null
  specs: ConfigSpec[]
  rawMaterials: ConfigMaterial[]
  /** 纯计算结果（未套人工调整） */
  rows: ProcurementRow[]
  steps: CalculationStep[]
  totalsByUnit: UnitTotal[]
  issues: SchemeIssue[]
  /** 工程文件：读取工程资料库绑定的原始路径并实时检查存在状态，不复制文件、不编造路径 */
  engineeringFiles: SchemeEngineeringFiles
  /** 配置关联资料库的正文/元数据快照，选型结果只引用它，不自动改计算参数 */
  library: SchemeLibrarySnapshot
  generatedAt: string
}

export interface SelectorApi {
  /** 预览/初始化/刷新：只读取计算，不写正式方案历史 */
  buildScheme: (input: SchemeBuildInput) => Promise<Result<SchemeResult>>
  /** 用户主动生成正式方案：创建 scheme_generations 和 scheme 类型资料引用快照 */
  generateScheme: (input: SchemeBuildInput) => Promise<Result<SchemeResult>>
}