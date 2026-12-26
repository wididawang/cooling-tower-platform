import { getDb } from '@main/db'
import type { GlobalSearchResult } from '@features/search/types'

function likeTerm(value: string): string {
  return `%${value.replace(/[\\%_]/g, (match) => `\\${match}`)}%`
}

/** 顶栏全局搜索：只查保留模块的数据（工程资料库塔型、客户订单），每组最多 6 条 */
export function searchGlobal(rawKeyword: string): GlobalSearchResult {
  const keyword = rawKeyword.trim()
  if (!keyword) return { keyword: '', total: 0, groups: [] }
  const db = getDb()
  const kw = likeTerm(keyword)
  const groups: GlobalSearchResult['groups'] = []

  const models = db
    .prepare(
      `SELECT id, model_code, status, note FROM tower_models
       WHERE model_code LIKE @kw ESCAPE '\\' OR IFNULL(note, '') LIKE @kw ESCAPE '\\'
       ORDER BY updated_at DESC LIMIT 6`
    )
    .all({ kw }) as { id: string; model_code: string; status: string; note: string | null }[]
  if (models.length > 0) {
    groups.push({
      group: 'model',
      label: '塔型',
      items: models.map((row) => ({
        group: 'model',
        id: row.id,
        title: row.model_code,
        subtitle: row.note || (row.status === 'active' ? '启用' : row.status),
        route: `/engineering?model=${encodeURIComponent(row.id)}`
      }))
    })
  }

  const orders = db
    .prepare(
      `SELECT id, customer_name, model_code, tower_qty, status, created_at
       FROM customer_orders
       WHERE customer_name LIKE @kw ESCAPE '\\' OR IFNULL(model_code, '') LIKE @kw ESCAPE '\\'
         OR IFNULL(note, '') LIKE @kw ESCAPE '\\'
       ORDER BY created_at DESC LIMIT 6`
    )
    .all({ kw }) as {
    id: string
    customer_name: string
    model_code: string | null
    tower_qty: number
    status: string
    created_at: string
  }[]
  if (orders.length > 0) {
    const statusLabel: Record<string, string> = { draft: '草稿', confirmed: '已确认', cancelled: '已取消' }
    groups.push({
      group: 'order',
      label: '客户订单',
      items: orders.map((row) => ({
        group: 'order',
        id: row.id,
        title: row.customer_name,
        subtitle: [row.model_code, `${row.tower_qty}台`, statusLabel[row.status] ?? row.status]
          .filter(Boolean)
          .join(' · '),
        route: `/orders?open=${encodeURIComponent(row.id)}`
      }))
    })
  }

  const total = groups.reduce((sum, group) => sum + group.items.length, 0)
  return { keyword, total, groups }
}