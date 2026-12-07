import type { PurchaseOrderDetail } from '@shared/types'

/** 文件夹名的一段：去掉 Windows 保留字符，并限制长度，避免路径过长 */
function safeSegment(value: string, fallback: string, maxLength: number): string {
  const cleaned = value
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
  if (!cleaned) return fallback
  const shortened = cleaned.length > maxLength ? cleaned.slice(0, maxLength).trim() : cleaned
  // Windows 不允许文件夹直接叫 CON、COM1 等保留名
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(shortened) ? `_${shortened}` : shortened
}

function localDate(now: Date): string {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 采购导出子文件夹：塔型 + 单位名称 + 台数 + 日期 */
export function purchasePackageFolderName(
  order: Pick<PurchaseOrderDetail['order'], 'model' | 'customer' | 'towerQty' | 'orderDate'>,
  now = new Date()
): string {
  const date =
    order.orderDate && /^\d{4}-\d{2}-\d{2}/.test(order.orderDate) ? order.orderDate.slice(0, 10) : localDate(now)
  return [
    safeSegment(order.model, '未命名塔型', 40),
    safeSegment(order.customer ?? '', '未填单位', 50),
    `${Math.max(1, order.towerQty)}台`,
    date
  ].join('-')
}
