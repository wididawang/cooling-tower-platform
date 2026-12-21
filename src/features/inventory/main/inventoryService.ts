import { AppError } from '@main/utils/result'
import { getDb } from '@main/db'
import { normalizeKey } from '@features/inventory/main/inventoryKey'
import {
  consumeInventory,
  createInventoryItem,
  findInventoryByKey,
  getInventoryItem,
  listInventory,
  listInventoryMovements,
  orderInventoryUsage,
  removeInventoryItem,
  returnOrderInventory,
  updateInventoryItem
} from '@features/inventory/main/inventoryRepo'
import type {
  InventoryCreateInput,
  InventoryImportPreview,
  InventoryImportRow,
  InventoryItem,
  InventoryMatch,
  InventoryMatchInputRow,
  InventoryOrderUsage,
  InventoryQuery,
  InventoryReturnResult,
  InventoryUpdateInput
} from '@features/inventory/types'

export function queryInventory(query: InventoryQuery = {}): InventoryItem[] {
  return listInventory(query)
}

export function addInventoryItem(input: InventoryCreateInput): InventoryItem {
  if (!Number.isFinite(input.qty) || input.qty < 0) throw new AppError('库存数量要是 0 以上的数字')
  return createInventoryItem(input)
}

export function editInventoryItem(input: InventoryUpdateInput): InventoryItem {
  if (input.qty !== undefined && (!Number.isFinite(input.qty) || input.qty < 0)) {
    throw new AppError('库存数量要是 0 以上的数字')
  }
  return updateInventoryItem(input)
}

export function deleteInventoryItem(id: string): void {
  removeInventoryItem(id)
}

/**
 * 建采购清单时读一次库存：只读，不扣减。
 * 名称 + 规格归一化后完全相同的才算命中，免得把尺寸相近的两块板当成同一种材料。
 */
export function matchInventory(rows: InventoryMatchInputRow[]): InventoryMatch[] {
  const matches: InventoryMatch[] = []
  // 同一批清单里可能有两行用到同一种库存：按顺序先到先得，后面的行只能用剩下的
  const claimed = new Map<string, number>()
  for (const row of rows) {
    if (!row.name.trim() || !row.spec.trim()) continue
    if (!Number.isFinite(row.qty) || row.qty <= 0) continue
    const item = findInventoryByKey(row.name, row.spec)
    if (!item || item.qty <= 0) continue
    const already = claimed.get(item.id) ?? 0
    const available = Math.round((item.qty - already) * 1000) / 1000
    if (available <= 0) continue
    const maxUse = Math.min(row.qty, available)
    claimed.set(item.id, already + maxUse)
    matches.push({
      key: row.key,
      itemId: item.id,
      name: item.name,
      spec: item.spec,
      needQty: row.qty,
      needUnit: row.unit,
      stockQty: item.qty,
      stockUnit: item.unit,
      maxUse: Math.round(maxUse * 1000) / 1000
    })
  }
  return matches
}

/** 扣库存前再核一遍：数量必须 > 0，库存必须够（脏数据不会把库存扣成负数） */
export function checkInventoryUse(items: { itemId: string; qty: number }[]): void {
  for (const item of items) {
    if (!Number.isFinite(item.qty) || item.qty <= 0) throw new AppError('使用数量要大于 0')
    const current = getInventoryItem(item.itemId)
    if (!current) throw new AppError('库存材料不存在，可能已被删掉')
    if (current.qty + 1e-9 < item.qty) {
      throw new AppError(`仓库里「${current.name} ${current.spec}」只剩 ${current.qty}${current.unit}，不够扣 ${item.qty}`)
    }
  }
}

export function useInventory(
  items: { itemId: string; qty: number }[],
  orderId?: string | null
): { itemId: string; remaining: number }[] {
  checkInventoryUse(items)
  return consumeInventory(items, orderId)
}

export function inventoryMovements(itemId?: string, limit?: number): ReturnType<typeof listInventoryMovements> {
  return listInventoryMovements(itemId, limit)
}

export function orderStockUsage(orderId: string): InventoryOrderUsage[] {
  return orderInventoryUsage(orderId)
}

export function returnOrderStock(orderId: string): InventoryReturnResult {
  return returnOrderInventory(orderId)
}

export {
  cleanupInventoryExports,
  exportInventoryToDir,
  openInventoryExportDir,
  previewInventoryImport
} from '@features/inventory/main/inventoryExcel'

/**
 * 按预览结果真正写入：update 覆盖已有库存，create 新增。
 * 先把每一行都校验完再动库，避免前几行写进去、后面一行才发现格式不对。
 */
export function applyInventoryImport(rows: InventoryImportRow[]): { created: number; updated: number } {
  if (rows.length === 0) throw new AppError('没有可导入的材料行')
  const seen = new Set<string>()
  for (const row of rows) {
    if (!row.name.trim()) throw new AppError('导入行里有一行材料名称为空')
    if (!row.spec.trim()) throw new AppError('导入行里有一行材料规格为空')
    if (!Number.isFinite(row.qty) || row.qty < 0) throw new AppError('导入行里有一行库存数量不对')
    const key = normalizeKey(row.name, row.spec)
    if (seen.has(key)) throw new AppError(`预览里有重复材料：「${row.name.trim()} ${row.spec.trim()}」，请先删掉一行`)
    seen.add(key)
  }
  let created = 0
  let updated = 0
  const run = getDb().transaction(() => {
    for (const row of rows) {
      // 用户可能在预览里改了名称/规格，不能相信打开预览时算出的 action/itemId，按最新名称+规格重新判断
      const existing = findInventoryByKey(row.name, row.spec)
      if (existing) {
        updateInventoryItem({
          id: existing.id,
          name: row.name,
          spec: row.spec,
          unit: row.unit,
          qty: row.qty,
          note: row.note
        })
        updated += 1
      } else {
        createInventoryItem({
          name: row.name,
          spec: row.spec,
          unit: row.unit,
          qty: row.qty,
          note: row.note ?? undefined
        })
        created += 1
      }
    }
  })
  run()
  return { created, updated }
}

/** 给界面显示用：导出预览和导入预览都从同一套 Excel 实现来 */
export type { InventoryImportPreview }
