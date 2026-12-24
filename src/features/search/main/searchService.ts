import { getDb } from '@main/db'
import type { GlobalSearchResult } from '@features/search/types'

function likeTerm(value: string): string {
  return `%${value.replace(/[\\%_]/g, (match) => `\\${match}`)}%`
}

/** 顶栏全局搜索：只查保留模块的数据（工程资料库塔型 / 配置、客户订单），每组最多 6 条 */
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

  const configs = db
    .prepare(
      `SELECT c.id, c.tower_model_id, c.configuration_code, c.configuration_name, c.product_category,
              c.status, m.model_code
       FROM tower_configurations c
       LEFT JOIN tower_models m ON m.id = c.tower_model_id
       WHERE c.configuration_code LIKE @kw ESCAPE '\\' OR c.configuration_name LIKE @kw ESCAPE '\\'
         OR IFNULL(c.description, '') LIKE @kw ESCAPE '\\' OR IFNULL(m.model_code, '') LIKE @kw ESCAPE '\\'
       ORDER BY c.updated_at DESC LIMIT 6`
    )
    .all({ kw }) as {
    id: string
    tower_model_id: string
    configuration_code: string
    configuration_name: string
    product_category: string | null
    status: string
    model_code: string | null
  }[]
  if (configs.length > 0) {
    groups.push({
      group: 'config',
      label: '配置',
      items: configs.map((row) => ({
        group: 'config',
        id: row.id,
        title: `${row.model_code ?? ''} ${row.configuration_name}`.trim(),
        subtitle: [row.configuration_code, row.product_category, row.status].filter(Boolean).join(' · '),
        route: `/engineering?model=${encodeURIComponent(row.tower_model_id)}&config=${encodeURIComponent(row.id)}`
      }))
    })
  }

  const orders = db
    .prepare(
      `SELECT id, customer_name, model_code, configuration_name, tower_qty, status, created_at
       FROM customer_orders
       WHERE customer_name LIKE @kw ESCAPE '\\' OR IFNULL(model_code, '') LIKE @kw ESCAPE '\\'
         OR IFNULL(configuration_name, '') LIKE @kw ESCAPE '\\' OR IFNULL(note, '') LIKE @kw ESCAPE '\\'
       ORDER BY created_at DESC LIMIT 6`
    )
    .all({ kw }) as {
    id: string
    customer_name: string
    model_code: string | null
    configuration_name: string | null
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
        subtitle: [row.model_code, row.configuration_name, `${row.tower_qty}台`, statusLabel[row.status] ?? row.status]
          .filter(Boolean)
          .join(' · '),
        route: `/orders?open=${encodeURIComponent(row.id)}`
      }))
    })
  }

  const total = groups.reduce((sum, group) => sum + group.items.length, 0)
  return { keyword, total, groups }
}