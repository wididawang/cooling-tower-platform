import type {
  DraftPreview,
  DraftRowInput,
  PurchaseCreateInput,
  PurchaseItemInput,
  PurchaseOrderDetail,
  PurchaseGroup,
  PurchaseTower
} from '@shared/types'
import { AppError } from '@main/utils/result'
import { getDb } from '@main/db'
import {
  clearUndo,
  createOrder,
  dropLastUndo,
  getOrderDetail,
  listMaterials,
  readGroupTemplate,
  replaceDraftItems,
  replaceTowerDraftItems
} from '@features/purchase/main/purchaseRepo'
import { CATEGORY_ORDER, categoryRank, normalizeCategory, qtyProblem, sanitizeUnit, unitOfCategory } from '@features/purchase/main/categories'
import { checkInventoryUse, useInventory } from '@features/inventory/main/inventoryService'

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

/** 预览行：还没落库，但字段和写进库的行一一对应 */
interface DraftRow {
  category: string
  name: string
  spec: string
  unit: string
  qty: number
  materialId: string
  evidence: string
  note: string | null
  /** 合并订单时这行属于哪个塔型 */
  towerModel?: string
}

/**
 * 按「单台用料」卡片算采购数量：单台数量 × 台数。
 * 预览、建单、重算三处共用这一份，保证「确认时看到的」就是「存进去的」。
 */
function buildDraftRows(
  model: string,
  towerQty: number
): { cardModel: string; rows: DraftRow[]; skipped: number } {
  if (!Number.isInteger(towerQty) || towerQty < 1) {
    throw new AppError('台数要是 1 以上的整数，先把台数填好再生成')
  }
  const { cardModel, materials: matched } = resolveCardMaterials(model)
  if (matched.length === 0) {
    throw new AppError(`「${cardModel}」这张卡还没填物料，先去「单台用料」页填上再生成`)
  }
  // 单台数量填 0 的行不算“要买”，别塞进采购清单里当好几十行噪声
  const kept = matched.filter((material) => (material.qtyPerTower ?? 0) > 0)
  const rows: DraftRow[] = kept.map((material) => {
    const perTower = material.qtyPerTower ?? 0
    // 0.1 米 × 3 台在浮点里是 0.30000000000000004，这里按千分位收一下，免得界面和 Excel 冒出长小数
    const qty = Math.round(perTower * towerQty * 1000) / 1000
    const category = normalizeCategory(material.category)
    return {
      category,
      name: materialName(category, material.spec, material.name),
      spec: material.spec,
      unit: material.unit || unitOfCategory(category) || '件',
      qty,
      materialId: material.id,
      evidence: `单台用料 ${cardModel} ${perTower} × ${towerQty} 台`,
      note: material.note ?? null
    }
  })
  rows.sort(
    (a, b) =>
      categoryRank(a.category) - categoryRank(b.category) ||
      // 和「单台用料」页同一套中文自然排序：Φ25*76 排在 Φ25*100 前面
      a.spec.localeCompare(b.spec, 'zh-CN', { numeric: true })
  )
  return { cardModel, rows, skipped: matched.length - kept.length }
}

function rowsToItems(orderId: string, rows: DraftRow[]): PurchaseItemInput[] {
  return rows.map((row) => ({
    orderId,
    category: row.category,
    name: row.name,
    spec: row.spec,
    unit: row.unit,
    qty: row.qty,
    sourceKind: 'library',
    materialId: row.materialId || undefined,
    towerModel: row.towerModel,
    evidence: row.evidence,
    note: row.note ?? undefined
  }))
}

/**
 * 确认窗里手改的行：只校验、只用于这张订单。
 * 这里绝不写回 material 表——单台用料是长期资料，订单改数不该污染卡片。
 */
function normalizeHandRows(input: DraftRowInput[]): DraftRow[] {
  return input.map((row, index) => {
    const no = index + 1
    const category = normalizeCategory((row.category ?? '').trim())
    if (!category) throw new AppError(`第 ${no} 行没选组件`)
    const qty = Number(row.qty)
    if (!Number.isFinite(qty) || qty <= 0) throw new AppError(`第 ${no} 行数量要大于 0`)
    if (qty > 1000000) throw new AppError(`第 ${no} 行数量超出上限`)
    const unit = sanitizeUnit(row.unit, unitOfCategory(category) ?? '件')
    const problem = qtyProblem(unit, qty)
    if (problem) throw new AppError(`第 ${no} 行：${problem}`)
    const spec = (row.spec ?? '').trim().slice(0, 200)
    if (!spec) throw new AppError(`第 ${no} 行规格没填`)
    return {
      category,
      name: (row.name ?? '').trim().slice(0, 120) || category,
      spec,
      unit,
      qty: Math.round(qty * 1000) / 1000,
      materialId: '',
      towerModel: (row.towerModel ?? '').trim().slice(0, 60) || undefined,
      evidence: (row.evidence ?? '').trim().slice(0, 200) || '本单手工调整',
      note: (row.note ?? '').trim().slice(0, 120) || null
    }
  })
}

/** 预览用的组件分组：存过模板就按模板顺序，没存过按默认 13 组，数据里多出来的补在后面 */
function previewGroups(rows: DraftRow[]): PurchaseGroup[] {
  const template = readGroupTemplate()
  const groups: PurchaseGroup[] = template
    ? template.map((group) => ({ ...group }))
    : CATEGORY_ORDER.map((category) => ({ key: category, name: category }))
  const known = new Set(groups.map((group) => group.key))
  for (const row of rows) {
    if (known.has(row.category)) continue
    known.add(row.category)
    groups.push({ key: row.category, name: row.category })
  }
  return groups
}

/** 建单前试算：只读单台用料，不写库；取消建单不会留下任何订单 */
export function previewDraft(model: string, towerQty: number): DraftPreview {
  const { cardModel, rows, skipped } = buildDraftRows(model, towerQty)
  return {
    model,
    towerQty,
    cardModel,
    groups: previewGroups(rows),
    rows: rows.map((row) => ({
      category: row.category,
      name: row.name,
      spec: row.spec,
      unit: row.unit,
      qty: row.qty,
      evidence: row.evidence,
      note: row.note,
      materialId: row.materialId
    })),
    skippedRows: skipped
  }
}

/**
 * 用户确认清单后建单：带 rows 就按手改后的行存（只影响这张订单），
 * 不带才按「单台用料 × 台数」现算。算不出来/校验不过就不会留下一张空单。
 */
export function createOrderFromPreview(
  input: PurchaseCreateInput & { rows?: DraftRowInput[]; inventoryUse?: { itemId: string; qty: number }[] }
): PurchaseOrderDetail {
  const towerQty = input.towerQty && input.towerQty > 0 ? input.towerQty : 1
  const rows =
    input.rows && input.rows.length > 0
      ? normalizeHandRows(input.rows)
      : buildDraftRows(input.model, towerQty).rows
  if (rows.length === 0) throw new AppError('清单里一行都没有，先把材料行补上再保存')
  // 用了库存材料：先核库存够不够，建单成功后再扣减，建单失败库存不动
  const inventoryUse = input.inventoryUse ?? []
  if (inventoryUse.length > 0) checkInventoryUse(inventoryUse)
  let orderId: string | null = null
  try {
    // 建单、写明细、扣库存必须同进同退；任何一步失败都不留空单、不白扣库存
    return getDb().transaction(() => {
      const detail = createOrder({ ...input, towerQty })
      orderId = detail.order.id
      replaceDraftItems(detail.order.id, rowsToItems(detail.order.id, rows), towerQty)
      if (inventoryUse.length > 0) useInventory(inventoryUse, detail.order.id)
      return getOrderDetail(detail.order.id)
    })()
  } catch (error) {
    if (orderId) clearUndo(orderId)
    throw error
  }
}

/** 多塔型合并订单：一张单号、一批明细，但每行记住塔型；导出时按塔型拆成独立 Excel */
export function createMultiOrderFromPreview(
  input: PurchaseCreateInput & { towers: PurchaseTower[]; rows: DraftRowInput[] }
): PurchaseOrderDetail {
  const towers = input.towers
    .map((tower) => ({ model: tower.model.trim(), qty: Number(tower.qty) }))
    .filter((tower) => tower.model && Number.isInteger(tower.qty) && tower.qty >= 1 && tower.qty <= 1000)
  if (towers.length < 2) throw new AppError('至少要有两个塔型才能合并成一张多塔型订单')
  if (new Set(towers.map((tower) => normalizeModel(tower.model))).size !== towers.length) {
    throw new AppError('合并订单里有重复塔型，请先改掉重复的型号')
  }
  const rows = normalizeHandRows(input.rows)
  if (rows.length === 0) throw new AppError('清单里一行都没有，先把材料行补上再保存')
  for (const tower of towers) {
    if (!rows.some((row) => row.towerModel === tower.model)) {
      throw new AppError(`「${tower.model}」还没有材料行，先把这台塔的清单补上`)
    }
  }
  const totalQty = towers.reduce((sum, tower) => sum + tower.qty, 0)
  const label = towers.map((tower) => `${tower.model} ${tower.qty}台`).join(' + ')
  let orderId: string | null = null
  try {
    return getDb().transaction(() => {
      const detail = createOrder({ ...input, model: label, towerQty: totalQty, towers })
      orderId = detail.order.id
      replaceDraftItems(
        detail.order.id,
        rowsToItems(detail.order.id, rows),
        totalQty,
        Object.fromEntries(towers.map((tower) => [tower.model, tower.qty]))
      )
      return getOrderDetail(detail.order.id)
    })()
  } catch (error) {
    if (orderId) clearUndo(orderId)
    throw error
  }
}

/**
 * 按「单台用料」卡片生成草稿：卡片里的单台数量 × 订单台数。
 * 只读卡片数据，不再参考历史订单；找不到卡就直接报错，不猜。
 */
export function generateDraft(
  orderId: string,
  plan?: { rows?: DraftRowInput[]; inventoryUse?: { itemId: string; qty: number }[] }
): PurchaseOrderDetail {
  const detail = getOrderDetail(orderId)
  const towerQty = detail.order.towerQty
  if (!Number.isInteger(towerQty) || towerQty < 1) {
    throw new AppError('台数要是 1 以上的整数，先在抬头把台数改好再生成')
  }
  // 带 rows 说明用户在库存弹窗里确认过用量：按改过的行写，只影响这张单
  const rows =
    plan?.rows !== undefined
      ? plan.rows.length > 0
        ? normalizeHandRows(plan.rows)
        : []
      : buildDraftRows(detail.order.model, towerQty).rows
  const inventoryUse = plan?.inventoryUse ?? []
  if (inventoryUse.length > 0) checkInventoryUse(inventoryUse)
  try {
    return getDb().transaction(() => {
      replaceDraftItems(orderId, rows.length > 0 ? rowsToItems(orderId, rows) : [], towerQty)
      if (inventoryUse.length > 0) useInventory(inventoryUse, orderId)
      return getOrderDetail(orderId)
    })()
  } catch (error) {
    // 事务回滚后 recordChange 里的内存撤销记录也要撤回，避免撤销条指向已回滚的改动
    dropLastUndo(orderId)
    throw error
  }
}

/** 多塔型订单里只重算某一台塔，其它塔型的材料原样保留 */
export function generateTowerDraft(orderId: string, towerModel: string): PurchaseOrderDetail {
  const detail = getOrderDetail(orderId)
  const tower = detail.order.towers.find((item) => item.model === towerModel)
  if (!tower) throw new AppError(`订单里没有塔型「${towerModel}」`)
  if (!Number.isInteger(tower.qty) || tower.qty < 1) {
    throw new AppError(`「${towerModel}」台数要是 1 以上的整数`)
  }
  const built = buildDraftRows(tower.model, tower.qty)
  const rows = built.rows.map((row) => ({ ...row, towerModel: tower.model }))
  try {
    return getDb().transaction(() => {
      replaceTowerDraftItems(orderId, tower.model, rowsToItems(orderId, rows), tower.qty)
      return getOrderDetail(orderId)
    })()
  } catch (error) {
    dropLastUndo(orderId)
    throw error
  }
}
