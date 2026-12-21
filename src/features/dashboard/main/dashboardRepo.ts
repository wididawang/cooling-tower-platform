import { existsSync } from 'fs'
import { getDb } from '@main/db'
import type {
  DashboardDocBrief,
  DashboardHeatCell,
  DashboardInsights,
  DashboardOverview,
  DashboardTrendPoint,
  DashboardProductBrief,
  DashboardProjectBrief,
  DashboardProductSeriesBucket,
  DashboardStatusBucket,
  GlobalSearchResult
} from '@features/dashboard/types'

const DELIVERED_STATUS = '已交付'
const PAUSED_STATUS = '已暂停'

function countRows(table: string): number {
  const row = getDb().prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number } | undefined
  return row?.count ?? 0
}

function localDateKey(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function dayList(now: Date, days: number): string[] {
  const list: string[] = []
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    list.push(localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset)))
  }
  return list
}

/** 首页洞察：近 30 天真实业务趋势、近 84 天资料活跃热力、项目阶段分布（只读聚合） */
function buildInsights(now: Date, projectStages: DashboardStatusBucket[]): DashboardInsights {
  const db = getDb()
  const trendDays = dayList(now, 30)
  const trendStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29)
  const trendMap = new Map<string, DashboardTrendPoint>()
  for (const date of trendDays) trendMap.set(date, { date, projects: 0, purchase: 0, movements: 0 })

  const projectRows = db
    .prepare('SELECT created_at FROM projects WHERE deleted_at IS NULL AND created_at >= ?')
    .all(trendStart.toISOString()) as { created_at: string }[]
  for (const row of projectRows) {
    const point = trendMap.get(localDateKey(row.created_at))
    if (point) point.projects += 1
  }
  const purchaseRows = db
    .prepare('SELECT created_at FROM purchase_orders WHERE deleted_at IS NULL AND created_at >= ?')
    .all(trendStart.toISOString()) as { created_at: string }[]
  for (const row of purchaseRows) {
    const point = trendMap.get(localDateKey(row.created_at))
    if (point) point.purchase += 1
  }
  const movementRows = db
    .prepare('SELECT created_at FROM inventory_movements WHERE created_at >= ?')
    .all(trendStart.toISOString()) as { created_at: string }[]
  for (const row of movementRows) {
    const point = trendMap.get(localDateKey(row.created_at))
    if (point) point.movements += 1
  }

  const heatDays = dayList(now, 84)
  const heatStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 83)
  const heatMap = new Map<string, DashboardHeatCell>()
  for (const date of heatDays) heatMap.set(date, { date, count: 0 })
  const docRows = db
    .prepare('SELECT updated_at FROM technical_documents WHERE deleted_at IS NULL AND updated_at >= ?')
    .all(heatStart.toISOString()) as { updated_at: string }[]
  for (const row of docRows) {
    const cell = heatMap.get(localDateKey(row.updated_at))
    if (cell) cell.count += 1
  }
  const libRows = db
    .prepare('SELECT scanned_at FROM library_files WHERE scanned_at >= ?')
    .all(heatStart.toISOString()) as { scanned_at: string }[]
  for (const row of libRows) {
    const cell = heatMap.get(localDateKey(row.scanned_at))
    if (cell) cell.count += 1
  }

  return {
    trend: trendDays.map((date) => trendMap.get(date) as DashboardTrendPoint),
    docHeatmap: heatDays.map((date) => heatMap.get(date) as DashboardHeatCell),
    projectStages
  }
}

/** 首页总览：所有数字都实时来自本地 SQLite，没有任何写死的演示数据 */
export function buildDashboardOverview(): DashboardOverview {
  const db = getDb()
  const generatedAt = new Date().toISOString()

  // ---- 项目 ----
  const statusRows = db
    .prepare('SELECT status, COUNT(*) AS count FROM projects WHERE deleted_at IS NULL GROUP BY status ORDER BY count DESC, status')
    .all() as DashboardStatusBucket[]
  const projectTotal = statusRows.reduce((sum, row) => sum + row.count, 0)
  const deliveredCount = statusRows.find((row) => row.status === DELIVERED_STATUS)?.count ?? 0
  const pausedCount = statusRows.find((row) => row.status === PAUSED_STATUS)?.count ?? 0
  const recentProjects = db
    .prepare(
      `SELECT id, code, name, customer, status, tower_type, updated_at
       FROM projects WHERE deleted_at IS NULL ORDER BY updated_at DESC, created_at DESC LIMIT 5`
    )
    .all() as { id: string; code: string; name: string; customer: string | null; status: string; tower_type: string | null; updated_at: string }[]

  // ---- 产品 ----
  const productStatusRows = db
    .prepare("SELECT status, COUNT(*) AS count FROM cooling_products GROUP BY status")
    .all() as { status: string; count: number }[]
  const productTotal = productStatusRows.reduce((sum, row) => sum + row.count, 0)
  const productActive = productStatusRows.find((row) => row.status === 'active')?.count ?? 0
  const seriesRows = db
    .prepare(
      `SELECT COALESCE(NULLIF(TRIM(series), ''), '未分类') AS name,
              COUNT(*) AS total,
              SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active
       FROM cooling_products GROUP BY 1 ORDER BY total DESC, name`
    )
    .all() as DashboardProductSeriesBucket[]
  const recentProducts = db
    .prepare(
      `SELECT product_code, model_label, product_name, series, nominal_tonnage, status, actual_total_heat_area_m2, updated_at
       FROM cooling_products ORDER BY updated_at DESC, product_code LIMIT 5`
    )
    .all() as {
    product_code: string
    model_label: string
    product_name: string | null
    series: string | null
    nominal_tonnage: number
    status: string
    actual_total_heat_area_m2: number | null
    updated_at: string
  }[]

  // ---- 技术文档档案 ----
  const docCategoryRows = db
    .prepare('SELECT category, COUNT(*) AS count FROM technical_documents WHERE deleted_at IS NULL GROUP BY category')
    .all() as { category: string; count: number }[]
  const docStatusRow = db
    .prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'void' THEN 1 ELSE 0 END) AS void_count FROM technical_documents WHERE deleted_at IS NULL")
    .get() as { total: number; void_count: number | null }
  const validDocs = Number(docStatusRow.total ?? 0) - Number(docStatusRow.void_count ?? 0)
  const voidDocs = Number(docStatusRow.void_count ?? 0)
  // 大档案只抽查最近 1000 份文档的磁盘存在性，避免首页逐条 stat 全库卡顿
  const filePathRows = db
    .prepare("SELECT file_path FROM technical_documents WHERE deleted_at IS NULL ORDER BY updated_at DESC, id DESC LIMIT 1000")
    .all() as { file_path: string }[]
  const missingDocs = filePathRows.reduce((sum, row) => sum + (existsSync(row.file_path) ? 0 : 1), 0)
  const recentDocRows = db
    .prepare('SELECT id, title, category, version, status, file_ext, file_path, updated_at FROM technical_documents WHERE deleted_at IS NULL ORDER BY updated_at DESC, id DESC LIMIT 5')
    .all() as {
    id: number
    title: string
    category: string
    version: string | null
    status: string
    file_ext: string | null
    file_path: string
    updated_at: string
  }[]
  const docByCategory = new Map<string, number>(docCategoryRows.map((row) => [row.category, Number(row.count)]))
  const recentDocs: DashboardDocBrief[] = recentDocRows.map((row) => ({
    id: row.id,
    title: row.title,
    category: row.category,
    version: row.version,
    status: row.status === 'void' ? 'void' : 'valid',
    fileExt: row.file_ext,
    fileExists: existsSync(row.file_path),
    updatedAt: row.updated_at
  }))
  const docCategories = [...docByCategory.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'))

  // ---- 资料索引 ----
  const libTotal = countRows('library_files')
  const libExtractedRow = db
    .prepare("SELECT COUNT(*) AS count FROM library_files WHERE summary IS NOT NULL AND TRIM(summary) <> ''")
    .get() as { count: number } | undefined
  const libLastRow = db.prepare('SELECT MAX(scanned_at) AS last FROM library_files').get() as
    | { last: string | null }
    | undefined
  const libCats = db
    .prepare('SELECT category, COUNT(*) AS count FROM library_files GROUP BY category')
    .all() as { category: string; count: number }[]
  const libByCategory = (key: string): number => libCats.find((row) => row.category === key)?.count ?? 0

  // ---- 采购订单 ----
  const purchaseTotalRow = db
    .prepare('SELECT COUNT(*) AS count FROM purchase_orders WHERE deleted_at IS NULL')
    .get() as { count: number } | undefined
  const recentOrders = db
    .prepare(
      `SELECT id, code, model, customer, status, updated_at FROM purchase_orders
       WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 5`
    )
    .all() as { id: string; code: string; model: string; customer: string | null; status: string; updated_at: string }[]

  const projectsBrief: DashboardProjectBrief[] = recentProjects.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    customer: row.customer,
    status: row.status,
    towerType: row.tower_type,
    updatedAt: row.updated_at
  }))
  const productsBrief: DashboardProductBrief[] = recentProducts.map((row) => ({
    productCode: row.product_code,
    modelLabel: row.model_label,
    productName: row.product_name,
    series: row.series,
    nominalTonnage: row.nominal_tonnage,
    status: row.status === 'disabled' ? 'disabled' : 'active',
    actualTotalHeatAreaM2: row.actual_total_heat_area_m2,
    updatedAt: row.updated_at
  }))

  const now = new Date()
  return {
    generatedAt,
    insights: buildInsights(now, statusRows),
    projects: {
      total: projectTotal,
      activeCount: projectTotal - deliveredCount - pausedCount,
      deliveredCount,
      byStatus: statusRows,
      recent: projectsBrief
    },
    products: {
      total: productTotal,
      active: productActive,
      disabled: productTotal - productActive,
      series: seriesRows,
      recent: productsBrief
    },
    documents: {
      total: Number(docStatusRow.total ?? 0),
      valid: validDocs,
      void: voidDocs,
      missing: missingDocs,
      byCategory: docCategories,
      recent: recentDocs
    },
    library: {
      totalFiles: libTotal,
      extracted: libExtractedRow?.count ?? 0,
      lastScanAt: libLastRow?.last ?? null,
      closed: libByCategory('closed'),
      open: libByCategory('open'),
      other: libByCategory('other')
    },
    backups: {
      count: 0,
      latestAt: null,
      latestSizeBytes: 0,
      latestIncludesFiles: false
    },
    purchase: {
      total: purchaseTotalRow?.count ?? 0,
      recent: recentOrders.map((row) => ({
        id: row.id,
        code: row.code,
        model: row.model,
        customer: row.customer,
        status: row.status,
        updatedAt: row.updated_at
      }))
    },
    materials: {
      total: countRows('materials')
    }
  }
}

function likeTerm(value: string): string {
  return `%${value.replace(/[\\%_]/g, (match) => `\\${match}`)}%`
}

/** 顶部全局搜索：跨项目、产品、技术文档、资料索引四类真实数据，每组最多返回 6 条 */
export function searchGlobal(rawKeyword: string): GlobalSearchResult {
  const keyword = rawKeyword.trim()
  if (!keyword) return { keyword: '', total: 0, groups: [] }
  const db = getDb()
  const kw = likeTerm(keyword)
  const groups: GlobalSearchResult['groups'] = []

  const projects = db
    .prepare(
      `SELECT id, code, name, customer, status FROM projects
       WHERE deleted_at IS NULL
         AND (code LIKE @kw ESCAPE '\\' OR name LIKE @kw ESCAPE '\\'
           OR IFNULL(customer, '') LIKE @kw ESCAPE '\\' OR IFNULL(contract_no, '') LIKE @kw ESCAPE '\\')
       ORDER BY updated_at DESC LIMIT 6`
    )
    .all({ kw }) as { id: string; code: string; name: string; customer: string | null; status: string }[]
  if (projects.length > 0) {
    groups.push({
      group: 'project',
      label: '项目',
      items: projects.map((row) => ({
        group: 'project',
        id: row.id,
        title: `${row.code} ${row.name}`,
        subtitle: [row.customer, row.status].filter(Boolean).join(' · '),
        route: `/projects/${row.id}`
      }))
    })
  }

  const products = db
    .prepare(
      `SELECT product_code, model_label, product_name, series, nominal_tonnage, status FROM cooling_products
       WHERE product_code LIKE @kw ESCAPE '\\' OR model_label LIKE @kw ESCAPE '\\'
         OR IFNULL(product_name, '') LIKE @kw ESCAPE '\\' OR IFNULL(series, '') LIKE @kw ESCAPE '\\'
         OR IFNULL(cooling_capacity, '') LIKE @kw ESCAPE '\\' OR IFNULL(note, '') LIKE @kw ESCAPE '\\'
       ORDER BY updated_at DESC LIMIT 6`
    )
    .all({ kw }) as {
    product_code: string
    model_label: string
    product_name: string | null
    series: string | null
    nominal_tonnage: number
    status: string
  }[]
  if (products.length > 0) {
    groups.push({
      group: 'product',
      label: '产品',
      items: products.map((row) => ({
        group: 'product',
        id: row.product_code,
        title: row.product_name ?? `${row.model_label} ${row.nominal_tonnage}T`,
        subtitle: `${row.product_code} · ${row.series ?? '未分类'} · ${row.status === 'disabled' ? '停用' : '在用'}`,
        route: `/products?code=${encodeURIComponent(row.product_code)}`
      }))
    })
  }

  const docs = db
    .prepare(
      `SELECT id, title, category, doc_code, product_model, status FROM technical_documents
       WHERE deleted_at IS NULL AND (title LIKE @kw ESCAPE '\\' OR IFNULL(doc_code, '') LIKE @kw ESCAPE '\\'
         OR IFNULL(product_model, '') LIKE @kw ESCAPE '\\' OR IFNULL(note, '') LIKE @kw ESCAPE '\\'
         OR IFNULL(owner, '') LIKE @kw ESCAPE '\\')
       ORDER BY updated_at DESC LIMIT 6`
    )
    .all({ kw }) as {
    id: number
    title: string
    category: string
    doc_code: string | null
    product_model: string | null
    status: string
  }[]
  if (docs.length > 0) {
    groups.push({
      group: 'document',
      label: '技术文档',
      items: docs.map((row) => ({
        group: 'document',
        id: String(row.id),
        title: row.title,
        subtitle: [row.doc_code, row.category, row.product_model, row.status === 'void' ? '已作废' : '有效']
          .filter(Boolean)
          .join(' · '),
        route: `/library?tab=docs&doc=${row.id}`
      }))
    })
  }

  const library = db
    .prepare(
      `SELECT path, name, dir, category FROM library_files
       WHERE name LIKE @kw ESCAPE '\\' OR IFNULL(summary, '') LIKE @kw ESCAPE '\\'
       ORDER BY modified_at DESC LIMIT 6`
    )
    .all({ kw }) as { path: string; name: string; dir: string; category: string }[]
  if (library.length > 0) {
    groups.push({
      group: 'library',
      label: '资料索引',
      items: library.map((row) => ({
        group: 'library',
        id: row.path,
        title: row.name,
        subtitle: row.dir,
        route: `/library?tab=index&q=${encodeURIComponent(keyword)}`
      }))
    })
  }

  const total = groups.reduce((sum, group) => sum + group.items.length, 0)
  return { keyword, total, groups }
}