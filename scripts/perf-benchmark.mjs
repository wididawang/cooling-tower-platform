// V1.17 性能基准：10k / 50k 合成数据，常用筛选/聚合查询 P95 <= 300ms
import { DatabaseSync } from 'node:sqlite'
import { performance } from 'node:perf_hooks'

const WARMUP = 5
const ITERATIONS = 30
const THRESHOLD_MS = 300

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]
}

function bench(db, label, sql, params, rows) {
  const stmt = db.prepare(sql)
  for (let i = 0; i < WARMUP; i += 1) stmt.all(...params)
  const samples = []
  for (let i = 0; i < ITERATIONS; i += 1) {
    const start = performance.now()
    const result = stmt.all(...params)
    samples.push(performance.now() - start)
    rows.push(result.length)
  }
  return {
    label,
    p50Ms: Number(percentile(samples, 50).toFixed(2)),
    p95Ms: Number(percentile(samples, 95).toFixed(2)),
    resultRows: rows[rows.length - 1]
  }
}

function run(size) {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, code TEXT, name TEXT, tower_type TEXT, deleted_at TEXT);
    CREATE INDEX idx_projects_tower_type ON projects(tower_type);
    CREATE TABLE purchase_orders (id TEXT PRIMARY KEY, code TEXT, status TEXT, project_id TEXT, created_at TEXT);
    CREATE INDEX idx_purchase_orders_project ON purchase_orders(project_id);
    CREATE INDEX idx_purchase_orders_status_created ON purchase_orders(status, created_at);
    CREATE TABLE purchase_items (
      id TEXT PRIMARY KEY, order_id TEXT, name TEXT, unit TEXT, qty REAL, received_qty REAL, model_id TEXT
    );
    CREATE INDEX idx_purchase_items_order ON purchase_items(order_id);
    CREATE INDEX idx_purchase_items_model ON purchase_items(model_id);
    CREATE TABLE library_files (
      id INTEGER PRIMARY KEY, generation_id INTEGER, path TEXT, category TEXT, modified_at TEXT, deleted_at TEXT
    );
    CREATE INDEX idx_library_files_generation_category ON library_files(generation_id, category);
    CREATE INDEX idx_library_files_generation_modified ON library_files(generation_id, modified_at);
  `)
  db.exec('BEGIN')
  const insertProject = db.prepare('INSERT INTO projects (id, code, name, tower_type, deleted_at) VALUES (?, ?, ?, ?, ?)')
  const insertOrder = db.prepare('INSERT INTO purchase_orders (id, code, status, project_id, created_at) VALUES (?, ?, ?, ?, ?)')
  const insertItem = db.prepare('INSERT INTO purchase_items (id, order_id, name, unit, qty, received_qty, model_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
  const insertFile = db.prepare('INSERT INTO library_files (id, generation_id, path, category, modified_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?)')
  const models = ['KXL-500T', 'KXL-700T', 'KXL-1000T']
  for (let i = 0; i < size; i += 1) {
    const model = models[i % models.length]
    insertProject.run(`p-${i}`, `P-${String(i).padStart(6, '0')}`, `合成项目-${i}`, model, i % 50 === 0 ? '2026-01-01' : null)
    insertOrder.run(`o-${i}`, `PO-${String(i).padStart(6, '0')}`, i % 4 === 0 ? 'done' : 'open', `p-${i}`, `2026-${String((i % 12) + 1).padStart(2, '0')}-15`)
    insertItem.run(`i-${i}`, `o-${i}`, `填料-${i}`, '件', 10, i % 10, model)
    insertFile.run(i + 1, 1, `G:/lc/docs/${model}/doc-${i}.pdf`, i % 8 === 0 ? '图纸' : '样本', `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`, null)
  }
  db.exec('COMMIT')
  db.exec('ANALYZE')

  const rows = []
  const queries = [
    ['项目按塔型筛选', 'SELECT id, code, name FROM projects WHERE tower_type = ? AND deleted_at IS NULL LIMIT 50', ['KXL-700T']],
    ['采购单按项目与状态', 'SELECT o.code, i.name, i.qty, i.received_qty FROM purchase_orders o JOIN purchase_items i ON i.order_id = o.id WHERE o.project_id = ? AND o.status = ?', ['p-1234', 'open']],
    ['采购明细按型号聚合', 'SELECT model_id, COUNT(*) AS n, SUM(qty) AS total, SUM(received_qty) AS received FROM purchase_items WHERE model_id = ? GROUP BY model_id', ['KXL-1000T']],
    ['资料库分类分页', 'SELECT id, path, modified_at FROM library_files WHERE generation_id = ? AND category = ? AND deleted_at IS NULL ORDER BY modified_at DESC LIMIT 50', [1, '图纸']],
    ['资料路径关键字', 'SELECT id, path FROM library_files WHERE generation_id = ? AND path LIKE ? ORDER BY modified_at DESC LIMIT 50', [1, '%KXL-700T%doc-4%']]
  ]
  const results = queries.map(([label, sql, params]) => bench(db, label, sql, params, rows))
  const plans = Object.fromEntries(
    queries.map(([label, sql, params]) => {
      const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params)
      return [label, plan.map((row) => row.detail).join(' | ')]
    })
  )
  db.close()
  const maxP95 = Math.max(...results.map((r) => r.p95Ms))
  return { datasetRows: size, thresholdMs: THRESHOLD_MS, maxP95Ms: maxP95, passed: maxP95 <= THRESHOLD_MS, queries: results, plans }
}

const report = { generatedAt: new Date().toISOString(), results: [run(10000), run(50000)] }
console.log(JSON.stringify(report, null, 2))
if (report.results.some((item) => !item.passed)) process.exit(1)