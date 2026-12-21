import type { CoolingProduct } from '@features/products/types'

/** 产品档案所有可写字段的键名 */
export type ProductFieldKey = Exclude<
  keyof CoolingProduct,
  'productCode' | 'status' | 'sourceFile' | 'sourceSheet' | 'sourceRow' | 'updatedBy' | 'createdAt' | 'updatedAt'
>

export interface ProductFieldDef {
  key: ProductFieldKey
  column: string
  label: string
  kind: 'text' | 'number'
}

/**
 * 字段清单：数据库列名、中文标签、值类型统一在这里维护，
 * 手工编辑记录变更、Excel 导入比对差异都用同一份定义，避免两处写漏。
 */
export const PRODUCT_FIELD_DEFS: ProductFieldDef[] = [
  { key: 'modelLabel', column: 'model_label', label: '塔型', kind: 'text' },
  { key: 'category', column: 'category', label: '产品类别', kind: 'text' },
  { key: 'series', column: 'series', label: '产品系列', kind: 'text' },
  { key: 'productName', column: 'product_name', label: '产品名称', kind: 'text' },
  { key: 'nominalTonnage', column: 'nominal_tonnage', label: '名义吨位', kind: 'number' },
  { key: 'coolingCapacity', column: 'cooling_capacity', label: '冷却量', kind: 'text' },
  { key: 'coilGroupCount', column: 'coil_group_count', label: '冷却器组数', kind: 'number' },
  { key: 'coilDiameterMm', column: 'coil_diameter_mm', label: '冷却器管径', kind: 'number' },
  { key: 'longPipeLengthMm', column: 'long_pipe_length_mm', label: '长管长度', kind: 'number' },
  { key: 'shortPipeLengthMm', column: 'short_pipe_length_mm', label: '短管长度', kind: 'number' },
  { key: 'coilPipeCount', column: 'coil_pipe_count', label: '冷却器管数', kind: 'number' },
  { key: 'singleRowPipeCount', column: 'single_row_pipe_count', label: '单排管数', kind: 'number' },
  { key: 'elbowSpec', column: 'elbow_spec', label: '弯头规格', kind: 'text' },
  { key: 'elbowCount', column: 'elbow_count', label: '弯头数量', kind: 'number' },
  { key: 'longHeatAreaM2', column: 'long_heat_area_m2', label: '长管散热面积', kind: 'number' },
  { key: 'shortHeatAreaM2', column: 'short_heat_area_m2', label: '短管散热面积', kind: 'number' },
  { key: 'elbowHeatAreaM2', column: 'elbow_heat_area_m2', label: '弯头散热面积', kind: 'number' },
  { key: 'actualTotalHeatAreaM2', column: 'actual_total_heat_area_m2', label: '实际总散热面积', kind: 'number' },
  { key: 'actualAreaPerTonM2', column: 'actual_area_per_ton_m2', label: '每吨实际散热面积', kind: 'number' },
  { key: 'formulaHeatAreaM2', column: 'formula_heat_area_m2', label: '公式计算散热面积', kind: 'number' },
  { key: 'outerDimensions', column: 'outer_dimensions', label: '外形尺寸', kind: 'text' },
  { key: 'auxiliaryDimensions', column: 'auxiliary_dimensions', label: '辅机尺寸', kind: 'text' },
  { key: 'sprayPump', column: 'spray_pump', label: '喷淋泵', kind: 'text' },
  { key: 'fan', column: 'fan', label: '风机', kind: 'text' },
  { key: 'fillerDimensions', column: 'filler_dimensions', label: '填料尺寸', kind: 'text' },
  { key: 'fillerQuantity', column: 'filler_quantity', label: '填料数量', kind: 'number' },
  { key: 'sprayHeadCount', column: 'spray_head_count', label: '喷淋头数量', kind: 'number' },
  { key: 'pvcBoardDimensions', column: 'pvc_board_dimensions', label: 'PVC板尺寸', kind: 'text' },
  { key: 'pvcBoardQuantity', column: 'pvc_board_quantity', label: 'PVC板数量', kind: 'number' },
  { key: 'note', column: 'note', label: '备注', kind: 'text' }
]

export function fieldDefOf(key: ProductFieldKey): ProductFieldDef {
  const found = PRODUCT_FIELD_DEFS.find((item) => item.key === key)
  if (!found) throw new Error(`未知产品字段：${key}`)
  return found
}

/** 写入/比较前把空字符串统一成 null，数字保持 number */
export function normalizeFieldValue(value: string | number | null | undefined): string | number | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  return Number.isFinite(value) ? value : null
}

export function displayValue(value: string | number | null): string {
  if (value === null) return '空'
  return String(value)
}

/** 两个字段值是否算一致（数字按数值比较，空值统一视为 null） */
export function sameFieldValue(left: string | number | null, right: string | number | null): boolean {
  if (left === null || right === null) return left === right
  if (typeof left === 'number' && typeof right === 'number') return Math.abs(left - right) < 1e-9
  return String(left) === String(right)
}