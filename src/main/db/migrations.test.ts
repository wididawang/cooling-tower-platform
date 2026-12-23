import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyMigrations } from '../../test/migrateForTest'
import { ShimDb } from '../../test/sqliteShim'

const EXPECTED_MIGRATIONS = 41
// 24 个迁移文件里的 CREATE [UNIQUE] INDEX 总数：45
// 0025 数据安全与索引性能：新增 7 个索引（library_scan_generations 状态 1、library_files generation+path 唯一 1、
// generation+modified 1、generation+category 1、technical_documents deleted_at 1、file_path_key 1、status+updated 1；
// 原 library_files(path) 唯一索引替换为普通索引、library_dirs 重建主键不改变索引总数）
// 0026 日常工作中心：tasks 4 个索引、task_events 1 个、inbox_items 1 个，共新增 6 个
// 0027 业务闭环 MVP：通知 2、收件箱附件 1、收藏 1、最近 1、里程碑 1、交付 1、供应商 1、报价 1、
// 采购跟踪 1、预留 2、盘点 1、需求 1、质量检验 1、质量事件 1、售后设备 1、售后工单 1、售后事件 1、助手草稿 1，共新增 20 个
// 0036 V4.0 工程资料库：新增 8 个索引（tower_configurations 2、configuration_specs 1、configuration_revisions 1、
// material_cards 2、materials 2），替换掉旧 2 个（idx_material_cards_model、idx_materials_key），净增 6 个
const EXPECTED_INDEXES = 138

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-migrate-'))
  db = new ShimDb(path.join(dir, 'test.db'))
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('数据库迁移', () => {
  it('空库执行一次：41 个迁移全部执行，版本 1..41 连续', () => {
    const applied = applyMigrations(db)
    expect(applied).toHaveLength(EXPECTED_MIGRATIONS)
    expect(applied[0]).toBe('0001_init.sql')
    expect(applied[applied.length - 1]).toBe('0041_material_sort_order.sql')

    const rows = db.prepare('SELECT version, name FROM schema_migrations ORDER BY version').all() as unknown as {
      version: number
      name: string
    }[]
    expect(rows).toHaveLength(EXPECTED_MIGRATIONS)
    expect(rows.map((row) => row.version)).toEqual(Array.from({ length: EXPECTED_MIGRATIONS }, (_, index) => index + 1))
    expect(rows.every((row) => row.name.endsWith('.sql'))).toBe(true)
  })

  it('再执行一次不会重复跑，也不会多写记录', () => {
    applyMigrations(db)
    const second = applyMigrations(db)
    expect(second).toEqual([])

    const rows = db.prepare('SELECT version FROM schema_migrations').all()
    expect(rows).toHaveLength(EXPECTED_MIGRATIONS)
  })

  it('关键表都建出来了', () => {
    applyMigrations(db)
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as unknown as { name: string }[]
    ).map((row) => row.name)
    for (const table of [
      'projects',
      'library_files',
      'library_dirs',
      'materials',
      'material_cards',
      'purchase_orders',
      'purchase_items',
      'inventory_items',
      'inventory_movements',
      'cooling_products',
      'product_change_logs',
      'product_import_batches',
      'technical_documents',
      'technical_document_logs',
      'doc_categories',
      'library_scan_generations',
      'tasks',
      'task_events',
      'inbox_items'
    ]) {
      expect(tables, `缺表 ${table}`).toContain(table)
    }
  })

  it('后续代码依赖的关键列都在', () => {
    applyMigrations(db)
    const columnsOf = (table: string): string[] =>
      (db.pragma(`table_info('${table}')`) as unknown as { name: string }[]).map((row) => row.name)

    expect(columnsOf('library_files')).toContain('modified_at')
    expect(columnsOf('material_cards')).toContain('deleted_at')
    expect(columnsOf('materials')).toContain('qty_blank_confirmed')
    expect(columnsOf('materials')).toContain('sort_order')
    expect(columnsOf('purchase_items')).toContain('order_id')
    expect(columnsOf('inventory_movements')).toContain('item_id')
    expect(columnsOf('projects')).toContain('tower_groups')
    expect(columnsOf('cooling_products')).toContain('actual_total_heat_area_m2')
    expect(columnsOf('cooling_products')).toContain('series')
    expect(columnsOf('cooling_products')).toContain('status')
    expect(columnsOf('technical_documents')).toContain('doc_code')
    expect(columnsOf('technical_documents')).toContain('version')
    expect(columnsOf('technical_documents')).toContain('status')
    expect(columnsOf('technical_documents')).toContain('deleted_at')
    expect(columnsOf('technical_documents')).toContain('file_path_key')
    expect(columnsOf('library_files')).toContain('generation_id')
    expect(columnsOf('library_dirs')).toContain('generation_id')
    expect(columnsOf('library_scan_generations')).toContain('partial_scan')
    expect(columnsOf('tasks')).toContain('due_at')
    expect(columnsOf('tasks')).toContain('deleted_at')
    expect(columnsOf('tasks')).toContain('project_id')
    expect(columnsOf('task_events')).toContain('task_id')
    expect(columnsOf('inbox_items')).toContain('converted_ref')
  })

  it('0024 回填产品系列/名称并写入 12 个内置资料分类', () => {
    applyMigrations(db)
    const products = db.prepare('SELECT series, product_name, status FROM cooling_products').all() as unknown as {
      series: string
      product_name: string
      status: string
    }[]
    expect(products).toHaveLength(12)
    expect(products.every((row) => row.series === '闭式横流塔' && row.status === 'active')).toBe(true)
    expect(products.some((row) => (row.product_name ?? '').includes('40#'))).toBe(true)
    const categories = db.prepare('SELECT name FROM doc_categories ORDER BY sort_order').all() as unknown as {
      name: string
    }[]
    expect(categories).toHaveLength(12)
    expect(categories[0]?.name).toBe('标准规范')
    expect(categories[11]?.name).toBe('其他资料')
  })

  it('产品数据库首批 12 个型号已初始化，原表空白参数保持 NULL', () => {
    applyMigrations(db)
    const count = db.prepare('SELECT COUNT(*) AS n FROM cooling_products').get() as unknown as { n: number }
    expect(Number(count.n)).toBe(12)
    const nulls = db.prepare("SELECT COUNT(*) AS n FROM cooling_products WHERE pvc_board_dimensions IS NULL").get() as unknown as { n: number }
    expect(Number(nulls.n)).toBe(8)
    const models = db.prepare('SELECT model_label, nominal_tonnage FROM cooling_products WHERE model_label = ? ORDER BY nominal_tonnage').all('40#') as unknown as { model_label: string; nominal_tonnage: number }[]
    expect(models.map((row) => row.nominal_tonnage)).toEqual([400, 450])
  })

  it('索引数量是 99 条，且 library_files 不再有全表唯一 path 索引', () => {
    applyMigrations(db)
    const row = db
      .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")
      .get() as unknown as { n: number }
    expect(Number(row.n)).toBe(EXPECTED_INDEXES)
    const oldUniquePath = db
      .prepare(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_library_files_path' AND sql LIKE 'CREATE UNIQUE%'"
      )
      .get() as unknown as { n: number }
    expect(Number(oldUniquePath.n)).toBe(0)
    const generationPathUnique = db
      .prepare(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_library_files_generation_path' AND sql LIKE 'CREATE UNIQUE%'"
      )
      .get() as unknown as { n: number }
    expect(Number(generationPathUnique.n)).toBe(1)
  })
})


