import { existsSync } from 'fs'
import { getDb } from '@main/db'

export interface DataQualityIssue {
  key: string
  label: string
  count: number
  severity: 'warn' | 'danger'
  samples: string[]
}

export interface ReportDataQuality {
  generatedAt: string
  totalIssues: number
  issues: DataQualityIssue[]
  modelLinkage: { table: string; label: string; total: number; missingModelId: number }[]
}

/** 报表数据质量检查：只读扫描，返回问题计数与样例，供报表页与交付核对 */
export function buildDataQualityReport(now: Date = new Date()): ReportDataQuality {
  const db = getDb()
  const issues: DataQualityIssue[] = []
  const scalar = (sql: string): number => Number((db.prepare(sql).get() as { n: number }).n ?? 0)
  const samples = (sql: string): string[] => (db.prepare(sql).all() as { label: string }[]).map((row) => String(row.label))

  // 1. 孤立外键（model_id 指向不存在的型号）
  const fkTables = ['material_cards', 'materials', 'purchase_orders', 'purchase_items', 'cooling_products', 'technical_documents']
  let orphanFk = 0
  const orphanSamples: string[] = []
  for (const table of fkTables) {
    const count = scalar(`SELECT COUNT(*) AS n FROM ${table} WHERE model_id IS NOT NULL AND model_id <> '' AND model_id NOT IN (SELECT id FROM tower_models)`)
    orphanFk += count
    if (count > 0) orphanSamples.push(...samples(`SELECT CAST(rowid AS TEXT) || '（' || '${table}' || '）' AS label FROM ${table} WHERE model_id IS NOT NULL AND model_id <> '' AND model_id NOT IN (SELECT id FROM tower_models) LIMIT 3`))
  }
  issues.push({ key: 'orphan_fk', label: '孤立外键（型号引用不存在）', count: orphanFk, severity: orphanFk > 0 ? 'danger' : 'warn', samples: orphanSamples })

  // 2. 未关联标准型号
  const modelLinkage = fkTables.map((table) => ({
    table,
    label: { material_cards: '用料卡', materials: '材料明细', purchase_orders: '采购单', purchase_items: '采购明细', cooling_products: '产品档案', technical_documents: '技术资料' }[table] ?? table,
    total: scalar(`SELECT COUNT(*) AS n FROM ${table}`),
    missingModelId: scalar(`SELECT COUNT(*) AS n FROM ${table} WHERE model_id IS NULL OR model_id = ''`)
  }))
  const missingModel = modelLinkage.reduce((sum, row) => sum + row.missingModelId, 0)
  issues.push({ key: 'missing_model_id', label: '未关联标准型号的记录', count: missingModel, severity: missingModel > 0 ? 'warn' : 'warn', samples: modelLinkage.filter((row) => row.missingModelId > 0).map((row) => `${row.label} ${row.missingModelId}`) })

  // 3. 缺项目关联（采购单/技术资料）
  const missingProject = scalar("SELECT COUNT(*) AS n FROM purchase_orders WHERE deleted_at IS NULL AND (project_id IS NULL OR project_id = '')")
  issues.push({ key: 'missing_project', label: '采购单未关联项目', count: missingProject, severity: missingProject > 0 ? 'warn' : 'warn', samples: samples("SELECT code AS label FROM purchase_orders WHERE deleted_at IS NULL AND (project_id IS NULL OR project_id = '') LIMIT 5") })

  // 4. 技术资料文件失效 / 路径非法
  const docs = db.prepare("SELECT id, title, file_path FROM technical_documents WHERE NOT (status = 'void' AND doc_status = 'void')").all() as { id: number; title: string; file_path: string }[]
  const invalidPaths = docs.filter((doc) => !doc.file_path || /[\0<>|]/.test(doc.file_path))
  const missingFiles = docs.filter((doc) => doc.file_path && !/[\0<>|]/.test(doc.file_path) && !existsSync(doc.file_path))
  issues.push({ key: 'invalid_path', label: '技术资料路径非法', count: invalidPaths.length, severity: invalidPaths.length > 0 ? 'danger' : 'warn', samples: invalidPaths.slice(0, 5).map((doc) => `#${doc.id} ${doc.title}`) })
  issues.push({ key: 'missing_file', label: '技术资料文件缺失', count: missingFiles.length, severity: missingFiles.length > 0 ? 'danger' : 'warn', samples: missingFiles.slice(0, 5).map((doc) => `#${doc.id} ${doc.title}`) })

  // 5. 库存台账与流水不一致
  const mismatchRows = db
    .prepare(
      `SELECT i.id, i.name, i.qty AS ledger, COALESCE((SELECT SUM(m.qty) FROM inventory_movements m WHERE m.item_id = i.id), 0) AS movement_sum
       FROM inventory_items i WHERE i.deleted_at IS NULL`
    )
    .all() as { id: string; name: string; ledger: number; movement_sum: number }[]
  const mismatches = mismatchRows.filter((row) => Math.abs(Number(row.ledger) - Number(row.movement_sum)) > 0.0005)
  issues.push({ key: 'ledger_mismatch', label: '库存台账与流水不一致', count: mismatches.length, severity: mismatches.length > 0 ? 'danger' : 'warn', samples: mismatches.slice(0, 5).map((row) => `${row.name} 台账 ${row.ledger} / 流水 ${row.movement_sum}`) })

  // 6. 未关闭异常单（质量异常 + 未关闭售后）
  const openQuality = scalar("SELECT COUNT(*) AS n FROM quality_inspections WHERE deleted_at IS NULL AND status IN ('failed', 'rectifying', 'rechecking')")
  const openAfterSales = scalar("SELECT COUNT(*) AS n FROM after_sales_work_orders WHERE deleted_at IS NULL AND status <> 'closed'")
  issues.push({ key: 'open_anomaly', label: '未关闭异常单（质检/售后）', count: openQuality + openAfterSales, severity: openQuality + openAfterSales > 0 ? 'warn' : 'warn', samples: [`质检异常 ${openQuality} 条`, `未关闭售后 ${openAfterSales} 条`] })

  return {
    generatedAt: now.toISOString(),
    totalIssues: issues.reduce((sum, issue) => sum + issue.count, 0),
    issues,
    modelLinkage
  }
}