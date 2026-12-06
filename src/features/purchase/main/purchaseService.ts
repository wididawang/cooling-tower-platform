import type { PurchaseItemInput, PurchaseOrderDetail } from '@shared/types'
import { AppError } from '@main/utils/result'
import { getOrderDetail, listMaterials, replaceDraftItems } from '@features/purchase/main/purchaseRepo'
import { categoryRank, normalizeCategory, unitOfCategory } from '@features/purchase/main/categories'

/** 型号归一：去掉空格、大小写、短横线、全角符号，KBL-500T / KBL 500T / kbl－500t 都能对上 */
function normalizeModel(model: string): string {
  return model
    .replace(/[\uFF01-\uFF5E]/gu, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/[\s\-_、·]/gu, '')
    .toUpperCase()
}

/** 型号再归一：KBL-400T → C400（闭式），400K-C / 400K → O400（开式），跨写法都能对上 */
function modelKey(model: string): string {
  const upper = normalizeModel(model)
  const tonnage = upper.match(/(\d{2,4})/)
  const isOpen = !upper.includes('KBL') && upper.includes('K')
  return `${isOpen ? 'O' : 'C'}${tonnage ? Number(tonnage[1]) : upper}`
}

/** 资料库里的名称统一成「分类 + 规格」，避免各来源写法不一 */
function materialName(category: string, spec: string, rawName: string): string {
  if (rawName.includes('*') && rawName === spec) return `${category} ${spec}`
  return rawName
}

/**
 * 找订单型号对应的那张单台用料卡。找不到、或者同时对上好几张，都直接报错不猜。
 * 建单前先用它探一次，免得卡不存在还留下一张空订单。
 */
export function resolveCardMaterials(model: string): { cardModel: string; materials: ReturnType<typeof listMaterials> } {
  const materials = listMaterials()

  // 先精确同名（忽略大小写/空格/横线），找不到再按吨位 + 开闭式归一
  const exact = materials.filter((item) => normalizeModel(item.towerModel) === normalizeModel(model))
  if (exact.length > 0) {
    const models = new Set(exact.map((item) => item.towerModel))
    if (models.size > 1) {
      throw new AppError(
        `型号「${model}」同时对上多张卡片：${[...models].join('、')}。请把卡片名字改成不重复的，再生成`
      )
    }
    return { cardModel: exact[0].towerModel, materials: exact }
  }
  const matched = materials.filter((item) => modelKey(item.towerModel) === modelKey(model))
  const models = new Set(matched.map((item) => item.towerModel))
  if (models.size > 1) {
    throw new AppError(
      `型号「${model}」同时匹配到多张卡片：${[...models].join('、')}。请把订单型号写精确，或调整卡片名字`
    )
  }
  if (matched.length === 0) {
    throw new AppError(`「${model}」还没有单台用料卡，请先去「单台用料」页建一张`)
  }
  return { cardModel: matched[0].towerModel, materials: matched }
}

/** 建单前预检：型号有没有卡、有几行，没问题返回提示语 */
export function checkDraftReady(model: string): { cardModel: string; rowCount: number } {
  const { cardModel, materials } = resolveCardMaterials(model)
  const rowCount = materials.filter((item) => (item.qtyPerTower ?? 0) > 0).length
  if (rowCount === 0) {
    throw new AppError(`「${cardModel}」这张卡还没填单台数量，先去「单台用料」页填上再生成`)
  }
  return { cardModel, rowCount }
}

/**
 * 按「单台用料」卡片生成草稿：卡片里的单台数量 × 订单台数。
 * 只读卡片数据，不再参考历史订单；找不到卡就直接报错，不猜。
 */
export function generateDraft(orderId: string): PurchaseOrderDetail {
  const detail = getOrderDetail(orderId)
  const model = detail.order.model
  const towerQty = detail.order.towerQty
  if (!Number.isInteger(towerQty) || towerQty < 1) {
    throw new AppError('台数要是 1 以上的整数，先在抬头把台数改好再生成')
  }
  const { cardModel, materials: matched } = resolveCardMaterials(model)
  if (matched.length === 0) {
    throw new AppError(`「${cardModel}」这张卡还没填物料，先去「单台用料」页填上再生成`)
  }

  const itemInputs: PurchaseItemInput[] = matched
    // 单台数量填 0 的行不算“要买”，别塞进采购清单里当好几十行噪声
    .filter((material) => (material.qtyPerTower ?? 0) > 0)
    .map((material) => {
    const perTower = material.qtyPerTower ?? 0
    // 0.1 米 × 3 台在浮点里是 0.30000000000000004，这里按千分位收一下，免得界面和 Excel 冒出长小数
    const qty = Math.round(perTower * detail.order.towerQty * 1000) / 1000
    const category = normalizeCategory(material.category)
    return {
      orderId,
      category,
      name: materialName(category, material.spec, material.name),
      spec: material.spec,
      unit: material.unit || unitOfCategory(category) || '件',
      qty,
      sourceKind: 'library',
      materialId: material.id,
      evidence: `单台用料 ${cardModel} ${perTower} × ${detail.order.towerQty} 台`,
      note: material.note ?? undefined
    }
  })

  itemInputs.sort(
    (a, b) =>
      categoryRank(a.category) - categoryRank(b.category) ||
      // 和「单台用料」页同一套中文自然排序：Φ25*76 排在 Φ25*100 前面
      a.spec.localeCompare(b.spec, 'zh-CN', { numeric: true })
  )
  replaceDraftItems(orderId, itemInputs, detail.order.towerQty)
  return getOrderDetail(orderId)
}
