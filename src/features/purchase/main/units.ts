import type { PurchaseItem } from '@shared/types'

export interface UnitTotal {
  unit: string
  total: number
}

/**
 * 明细按单位分别累加：件、张、台各算各的，不能直接混成一个数。
 * 空单位按「件」算（老数据里空单位大多就是件），负数和 0 不进合计。
 */
export function sumByUnit(items: Pick<PurchaseItem, 'qty' | 'unit'>[]): UnitTotal[] {
  const totals = new Map<string, number>()
  for (const item of items) {
    const unit = item.unit?.trim() || '件'
    totals.set(unit, (totals.get(unit) ?? 0) + item.qty)
  }
  return [...totals.entries()]
    .map(([unit, total]) => ({ unit, total: Math.round(total * 1000) / 1000 }))
    .filter((entry) => entry.total > 0)
    .sort((left, right) => right.total - left.total)
}

/** 合计行文案，例如「1018 件 · 48 张」；没有正数明细时返回空串 */
export function formatUnitTotals(items: Pick<PurchaseItem, 'qty' | 'unit'>[]): string {
  return sumByUnit(items)
    .map((entry) => `${entry.total} ${entry.unit}`)
    .join(' · ')
}
