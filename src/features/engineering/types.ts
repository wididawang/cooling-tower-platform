import type { Result } from '@shared/result'

/** 工程资料库（型号级）：塔型 → 单台用料（采购清单） */

export interface EngineeringModel {
  id: string
  modelCode: string
  normKey: string
  status: string
  note: string | null
  /** 产品类别：closed 闭式 / open 开式（来自用料卡 kind，没有卡时为 null） */
  productCategory: string | null
  materialCount: number
  createdAt: string
  updatedAt: string
}

export interface ModelMaterial {
  id: string
  cardId: string | null
  category: string
  name: string
  spec: string
  unit: string
  qtyPerTower: number | null
  /** 客户确认这行单台用量就留空，不再报「单台用量为空」 */
  qtyBlankConfirmed: boolean
  /** 自定义排序号，小的在前 */
  sortOrder: number
  note: string | null
}

export interface ModelIssue {
  level: 'error' | 'warn'
  code: string
  message: string
}

export interface ModelDetail {
  model: EngineeringModel
  materials: ModelMaterial[]
  issues: ModelIssue[]
}

export interface EngineeringApi {
  models: () => Promise<Result<EngineeringModel[]>>
  /** 按型号读取单台用料（采购清单）与完整性检查 */
  modelDetail: (modelId: string) => Promise<Result<ModelDetail>>
}