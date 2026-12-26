import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyMigrations } from '../../test/migrateForTest'
import { ShimDb } from '../../test/sqliteShim'

const EXPECTED_MIGRATIONS = 49
// 24 个迁移文件里的 CREATE [UNIQUE] INDEX 总数：45
// 0025 数据安全与索引性能：新增 7 个索引（library_scan_generations 状态 1、library_files generation+path 唯一 1、
// generation+modified 1、generation+category 1、technical_documents deleted_at 1、file_path_key 1、status+updated 1；
// 原 library_files(path) 唯一索引替换为普通索引、library_dirs 重建主键不改变索引总数）
// 0026 日常工作中心：tasks 4 个索引、task_events 1 个、inbox_items 1 个，共新增 6 个
// 0027 业务闭环 MVP：通知 2、收件箱附件 1、收藏 1、最近 1、里程碑 1、交付 1、供应商 1、报价 1、
// 采购跟踪 1、预留 2、盘点 1、需求 1、质量检验 1、质量事件 1、售后设备 1、售后工单 1、售后事件 1、助手草稿 1，共新增 20 个
// 0036 V4.0 工程资料库：新增 8 个索引（tower_configurations 2、configuration_specs 1、configuration_revisions 1、
// material_cards 2、materials 2），替换掉旧 2 个（idx_material_cards_model、idx_materials_key），净增 6 个
// 0042 独立资料库：library_folders 2、library_files 4、library_file_versions 3、
// project_library_bindings 3、library_file_contents 1，共新增 13 个索引
// 0043 解析任务持久化：新增 library_file_contents(file_version_id) 与 library_files(name) 2 个索引
// 0044 业务资料使用快照：scheme_generations 1 个、library_usage_refs 3 个，共新增 4 个索引
// 0045 资料库全文检索：只新增 FTS5 虚拟表 library_search_fts（及其 shadow 表），普通索引数量不变
// 0046 批量导入任务：library_import_jobs 2 个、library_import_items 2 个，共新增 4 个索引
// 0047 全文索引映射表 library_search_ids：只新增表（主键/唯一约束走 sqlite_autoindex，不计入普通索引），普通索引数量不变
// 0048 删除配置功能（归档迁移版）：删掉配置/规格/版本/工程文件/配置关联资料库/方案资料引用等 17 个索引，
// 重建 material_cards 型号级唯一索引 idx_material_cards_model_active（净 +1），order_file_snapshots 重建不带索引，
// 净减 16 个
// 0049 待审核通道：material_import_batches 2、material_import_staging 1、
// materials(import_batch_id) 1、audit_events(batch_id) 1，共新增 5 个
const EXPECTED_INDEXES = 150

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
  it('空库执行一次：49 个迁移全部执行，版本 1..49 连续', () => {
    const applied = applyMigrations(db)
    expect(applied).toHaveLength(EXPECTED_MIGRATIONS)
    expect(applied[0]).toBe('0001_init.sql')
    expect(applied[applied.length - 1]).toBe('0049_material_import_review.sql')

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
      'library_folders',
      'library_files',
      'library_file_versions',
      'library_file_contents',
      'legacy_library_files',
      'legacy_library_dirs',
      'legacy_library_scan_generations',
      'materials',
      'material_cards',
      'library_search_fts',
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

    expect(columnsOf('legacy_library_files')).toContain('modified_at')
    expect(columnsOf('library_files')).toEqual(
      expect.arrayContaining([
        'id',
        'folder_id',
        'name',
        'extension',
        'mime_type',
        'file_size',
        'checksum',
        'storage_key',
        'created_at',
        'updated_at',
        'deleted_at'
      ])
    )
    expect(columnsOf('library_folders')).toEqual(['id', 'parent_id', 'name', 'created_at', 'updated_at', 'deleted_at'])
    expect(columnsOf('library_file_versions')).toEqual([
      'id',
      'file_id',
      'version_number',
      'checksum',
      'storage_key',
      'file_size',
      'created_at'
    ])
    expect(columnsOf('library_file_contents')).toEqual(
      expect.arrayContaining(['file_id', 'checksum', 'status', 'derived_key', 'updated_at'])
    )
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
    expect(columnsOf('legacy_library_files')).toContain('generation_id')
    expect(columnsOf('legacy_library_dirs')).toContain('generation_id')
    expect(columnsOf('legacy_library_scan_generations')).toContain('partial_scan')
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

  it('索引数量是 150 条，旧资料库表归档后 path 索引保持原样，新资料库存储路径唯一', () => {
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
    const storageKeyUnique = db
      .prepare(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_lib_files_storage_key' AND sql LIKE 'CREATE UNIQUE%'"
      )
      .get() as unknown as { n: number }
    expect(Number(storageKeyUnique.n)).toBe(1)
  })

  it('0048 删掉配置功能：配置相关表与列都不在了，订单表改成型号字段，归档表齐全', () => {
    applyMigrations(db)
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as unknown as { name: string }[]
    ).map((row) => row.name)
    for (const table of [
      'tower_configurations',
      'configuration_revisions',
      'configuration_specs',
      'engineering_file_sets',
      'engineering_file_entries',
      'project_library_bindings',
      'library_usage_refs',
      'scheme_generations'
    ]) {
      expect(tables, `不应再有表 ${table}`).not.toContain(table)
    }
    // 订单三表保留（重建为型号级），归档表 13 张全部存在
    for (const table of ['customer_orders', 'order_snapshots', 'order_file_snapshots']) {
      expect(tables, `重建后的表应存在 ${table}`).toContain(table)
    }
    for (const table of [
      'archive_0048_tower_configurations',
      'archive_0048_configuration_revisions',
      'archive_0048_configuration_specs',
      'archive_0048_engineering_file_sets',
      'archive_0048_engineering_file_entries',
      'archive_0048_scheme_generations',
      'archive_0048_library_usage_refs',
      'archive_0048_project_library_bindings',
      'archive_0048_customer_orders',
      'archive_0048_order_snapshots',
      'archive_0048_order_file_snapshots',
      'archive_0048_material_cards',
      'archive_0048_materials'
    ]) {
      expect(tables, `缺归档表 ${table}`).toContain(table)
    }
    const columnsOf = (table: string): string[] =>
      (db.pragma(`table_info('${table}')`) as unknown as { name: string }[]).map((row) => row.name)
    expect(columnsOf('material_cards')).not.toContain('configuration_id')
    expect(columnsOf('customer_orders')).toEqual(expect.arrayContaining(['model_id', 'model_code']))
    expect(columnsOf('customer_orders')).not.toContain('configuration_id')
    expect(columnsOf('order_snapshots')).not.toContain('configuration_id')
    // 归档表带元数据列
    expect(columnsOf('archive_0048_tower_configurations')).toEqual(
      expect.arrayContaining(['archived_at', 'archive_reason', 'storage_kind'])
    )
  })
})


