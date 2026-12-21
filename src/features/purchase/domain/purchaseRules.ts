import type { PurchaseGroup, PurchaseTower } from '@shared/types'

/** 老数据没有 kind 时按型号给个初值；界面上可以随时改 */
export function guessCardKind(towerModel: string): 'open' | 'closed' {
  return towerModel.toUpperCase().includes('KBL') ? 'closed' : 'open'
}

/** 塔型名自然排序：KBL-100T 排在 KBL-1000T 前面 */
export function compareTowerModel(left: string, right: string): number {
  return left.localeCompare(right, 'zh-CN', { numeric: true, sensitivity: 'base' })
}

export function parsePurchaseFiles(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

/** 老单没有 towers_json 时，用订单抬头补一条，界面永远能拿到一个数组 */
export function parsePurchaseTowers(raw: string | null, fallbackModel: string, fallbackQty: number): PurchaseTower[] {
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        const towers = parsed
          .map((item) => {
            if (!item || typeof item !== 'object') return null
            const record = item as { model?: unknown; qty?: unknown; draftQty?: unknown }
            const model = typeof record.model === 'string' ? record.model.trim() : ''
            const qty = Number(record.qty)
            if (!model || !Number.isFinite(qty) || qty < 1) return null
            const draftQty = Number(record.draftQty)
            return Number.isFinite(draftQty) && draftQty >= 1 ? { model, qty, draftQty } : { model, qty }
          })
          .filter((item): item is PurchaseTower => item !== null)
        if (towers.length > 0) return towers
      }
    } catch {
      // 坏 JSON 按老单处理
    }
  }
  return [{ model: fallbackModel, qty: Math.max(1, fallbackQty) }]
}

export function parsePurchaseGroups(raw: string | null): PurchaseGroup[] | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    const list: PurchaseGroup[] = []
    for (const row of parsed) {
      if (!row || typeof row !== 'object') continue
      const item = row as { key?: unknown; name?: unknown; note?: unknown }
      const key = typeof item.key === 'string' ? item.key.trim() : ''
      if (!key) continue
      const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : key
      const note = typeof item.note === 'string' ? item.note.trim().slice(0, 500) : ''
      list.push(note ? { key, name, note } : { key, name })
    }
    return list.length > 0 ? list : null
  } catch {
    return null
  }
}