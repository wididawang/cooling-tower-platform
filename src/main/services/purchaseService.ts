import type { PurchaseItemInput, PurchaseOrderDetail } from '../../shared/types'
import {
  getOrderDetail,
  listHistoryItems,
  listMaterials,
  replaceDraftItems
} from '../repo/purchaseRepo'

/** 型号归一：KBL-400T → C400（闭式），400K-C / 400K → O400（开式），跨写法都能对上 */
function modelKey(model: string): string {
  const upper = model.toUpperCase().replace(/[\s-]/g, '')
  const tonnage = upper.match(/(\d{2,4})/)
  const isOpen = !upper.includes('KBL') && upper.includes('K')
  return `${isOpen ? 'O' : 'C'}${tonnage ? Number(tonnage[1]) : upper}`
}

const CATEGORY_ORDER = ['板件', '风机', '填料', '冷却器管', '弯头', 'PVC板', '水泵', '水箱', '电控柜', '五金件', '其他']

function categoryRank(category: string): number {
  const index = CATEGORY_ORDER.indexOf(category)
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
    const same = history.filter((row) => row.category === material.category && row.spec === material.spec)
    const conflicts = same
      .filter((row) => row.qty !== qty)
      .map((row) => `${row.orderCode} ${row.qty}`)
    return {
      orderId,
      category: material.category,
      name: materialName(material.category, material.spec, material.name),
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
