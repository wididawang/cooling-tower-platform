import type { PurchaseItemInput, PurchaseOrderDetail } from '@shared/types'
import {
  getOrderDetail,
  listHistoryItems,
  listMaterials,
  replaceDraftItems
} from '@features/purchase/main/purchaseRepo'

/** 历史配置表写法更省：冷却器只写「5040」，资料库写「Φ25*5040」，比时去掉管径前缀再比 */
function specKey(spec: string): string {
  return spec.replace(/\s+/g, '').toUpperCase().replace(/^Φ\d*(\.\d+)?\*/u, '')
}

function sameSpec(left: string, right: string): boolean {
  return specKey(left) === specKey(right)
}

/** 型号归一：KBL-400T → C400（闭式），400K-C / 400K → O400（开式），跨写法都能对上 */
function modelKey(model: string): string {
  const upper = model.toUpperCase().replace(/[\s-]/g, '')
  const tonnage = upper.match(/(\d{2,4})/)
  const isOpen = !upper.includes('KBL') && upper.includes('K')
  return `${isOpen ? 'O' : 'C'}${tonnage ? Number(tonnage[1]) : upper}`
}

/** 与用户模板「冷却塔订单配置表」的组件顺序完全一致 */
export const CATEGORY_ORDER = [
  '板件',
  '风机',
  '填料',
  '冷却器',
  '弯头',
  '喷淋水泵',
  '循环水泵',
  '水箱',
  '电控柜',
  '五金件',
  '电加热管',
  'PVC板',
  '进出管径'
] as const

/** 旧资料里写法不一，统一归到模板组件名 */
const CATEGORY_ALIAS: Record<string, string> = {
  冷却器管: '冷却器',
  '冷却器管(闭式)': '冷却器',
  水泵: '循环水泵',
  其他: '五金件'
}

export function normalizeCategory(category: string): string {
  return CATEGORY_ALIAS[category] ?? category
}

function categoryRank(category: string): number {
  const index = CATEGORY_ORDER.indexOf(normalizeCategory(category) as (typeof CATEGORY_ORDER)[number])
  return index === -1 ? CATEGORY_ORDER.length : index
}

/** 资料库里的名称统一成「分类 + 规格」，避免各来源写法不一 */
function materialName(category: string, spec: string, rawName: string): string {
  if (rawName.includes('*') && rawName === spec) return `${category} ${spec}`
  return rawName
}

/**
 * 按资料库生成草稿：物料 × 台数，能对上历史订单的行做数量对照，不一致只标记不裁决。
 * 纯规则实现，不联网、不调外部模型。
 */
export function generateDraft(orderId: string): PurchaseOrderDetail {
  const detail = getOrderDetail(orderId)
  const materials = listMaterials()
  const key = modelKey(detail.order.model)
  const matched = materials.filter((item) => modelKey(item.towerModel) === key)
  if (matched.length === 0) throw new Error(`资料库里没有 ${detail.order.model} 的物料，请先在物料库补录`)

  const history = listHistoryItems(detail.order.model)
  const itemInputs: PurchaseItemInput[] = matched.map((material) => {
    const qty = (material.qtyPerTower ?? 0) * detail.order.towerQty
    const category = normalizeCategory(material.category)
    const same = history.filter(
      (row) => normalizeCategory(row.category) === category && sameSpec(row.spec, material.spec)
    )
    const conflicts = same
      .filter((row) => row.qty !== qty)
      .map((row) => `${row.orderCode} ${row.qty}`)
    return {
      orderId,
      category,
      name: materialName(category, material.spec, material.name),
      spec: material.spec,
      unit: material.unit || '件',
      qty,
      sourceKind: 'library',
      materialId: material.id,
      evidence: `资料库 ${material.towerModel} 单台 ${material.qtyPerTower ?? '-'} × ${detail.order.towerQty} 台`,
      conflict: conflicts.length > 0 ? `历史：${conflicts.join('；')}` : undefined,
      note: material.note ?? undefined
    }
  })

  itemInputs.sort((a, b) => categoryRank(a.category) - categoryRank(b.category) || a.spec.localeCompare(b.spec))
  replaceDraftItems(orderId, itemInputs)
  return getOrderDetail(orderId)
}
