import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'fs'
import os from 'os'
import path from 'path'
import { createHash } from 'crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MIGRATIONS_DIR } from '../../test/migrateForTest'
import { ShimDb } from '../../test/sqliteShim'
import {
  applyMigrationBatch,
  ensureSchemaMigrationsTable,
  readAppliedVersions,
  validateMigrationFiles
} from '@main/db/migrationCore'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-migrate-0048-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  holder.db = db
})

afterEach(() => {
  holder.db = null
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const NOW = '2026-12-26T00:00:00.000Z'

function loadAll(): { version: number; name: string; sql: string }[] {
  return validateMigrationFiles(
    readdirSync(MIGRATIONS_DIR)
      .filter((name) => /^(\d+)_[A-Za-z0-9_-]+\.sql$/.test(name))
      .map((name) => ({
        version: Number.parseInt(name.slice(0, 4), 10),
        name,
        sql: readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8')
      }))
  )
}

/** 跑到 0047（0048 之前的全部迁移），供造数 */
function applyUpTo47(): void {
  ensureSchemaMigrationsTable(db)
  applyMigrationBatch(db, loadAll().filter((f) => f.version <= 47))
}

function run0048(sql?: string): void {
  ensureSchemaMigrationsTable(db)
  const real = loadAll().find((f) => f.version === 48)!
  applyMigrationBatch(db, [{ ...real, sql: sql ?? real.sql }])
}

function insertTowerModel(id: string, code: string) {
  db.prepare(
    `INSERT INTO tower_models (id, model_code, norm_key, status, note, created_at, updated_at)
     VALUES (?, ?, ?, 'active', NULL, ?, ?)`
  ).run(id, code, code.toUpperCase(), NOW, NOW)
}

function insertConfiguration(id: string, modelId: string, code: string, name: string) {
  db.prepare(
    `INSERT INTO tower_configurations (id, tower_model_id, configuration_code, configuration_name,
       product_category, description, status, current_revision_id, is_legacy_default, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'closed', NULL, 'active', NULL, 0, ?, ?)`
  ).run(id, modelId, code, name, NOW, NOW)
}

function insertCard(id: string, towerModel: string, modelId: string, configurationId: string, createdAt: string) {
  db.prepare(
    `INSERT INTO material_cards (id, tower_model, kind, model_id, configuration_id, note, created_at, updated_at)
     VALUES (?, ?, 'closed', ?, ?, NULL, ?, ?)`
  ).run(id, towerModel, modelId, configurationId, createdAt, createdAt)
}

function insertMaterial(id: string, cardId: string, modelId: string, towerModel: string, category: string, spec: string, qty: number | null) {
  db.prepare(
    `INSERT INTO materials (id, category, tower_model, name, spec, unit, qty_per_tower,
       qty_blank_confirmed, card_id, model_id, sort_order, source, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '件', ?, 0, ?, ?, 0, 'manual', NULL, ?, ?)`
  ).run(id, category, towerModel, category, spec, qty, cardId, modelId, NOW, NOW)
}

function countOf(sql: string): number {
  return Number((db.prepare(sql).get() as unknown as { n: number }).n)
}

const ORIG_MAT_COLS = ['id', 'category', 'tower_model', 'name', 'spec', 'unit', 'qty_per_tower', 'note', 'source', 'created_at', 'updated_at', 'card_id', 'model_id', 'qty_blank_confirmed', 'sort_order']

/** 以主键排序对全部原始列计算 SHA-256 指纹（不含归档元数据列） */
function fingerprint(rows: Record<string, unknown>[]): string {
  const hash = createHash('sha256')
  for (const row of rows) {
    const line = ORIG_MAT_COLS.map((col) => JSON.stringify(row[col] ?? null)).join('\u0001')
    hash.update(line + '\u0002')
  }
  return hash.digest('hex')
}

describe('0048 归档迁移', () => {
  it('行级归档：重复卡与物料先归档后删除，字段指纹与源数据一致，活跃行数正确', () => {
    applyUpTo47()
    // KBL-250T 两张卡：旧卡 12 条（2026-12-05）、宏宇卡 20 条（2026-12-23）
    insertTowerModel('tm-kbl250', 'KBL-250T')
    insertConfiguration('cfg-old', 'tm-kbl250', 'DEFAULT', '默认配置（V3.0旧卡）')
    insertConfiguration('cfg-hy', 'tm-kbl250', 'KBL-250T-宏宇', '宏宇配置')
    insertCard('card-old', 'KBL-250T', 'tm-kbl250', 'cfg-old', '2026-12-05T11:57:54.545Z')
    insertCard('card-hy', 'KBL-250T', 'tm-kbl250', 'cfg-hy', '2026-12-23T02:59:27.256Z')
    for (let i = 1; i <= 12; i++) insertMaterial(`mat-old-${String(i).padStart(2, '0')}`, 'card-old', 'tm-kbl250', 'KBL-250T', '板件', `旧规格-${i}`, i)
    for (let i = 1; i <= 20; i++) insertMaterial(`mat-hy-${String(i).padStart(2, '0')}`, 'card-hy', 'tm-kbl250', 'KBL-250T', '板件', `宏宇规格-${i}`, i)
    // 另一个型号只有一张卡，不应被动
    insertTowerModel('tm-kbl100', 'KBL-100T')
    insertConfiguration('cfg-100', 'tm-kbl100', 'DEFAULT', '默认配置（V3.0旧卡）')
    insertCard('card-100', 'KBL-100T', 'tm-kbl100', 'cfg-100', NOW)
    insertMaterial('mat-100-1', 'card-100', 'tm-kbl100', 'KBL-100T', '冷却器', '6×L-100', 6)

    // 迁移前源数据与指纹
    const oldRowsBefore = db
      .prepare(`SELECT ${ORIG_MAT_COLS.join(', ')} FROM materials WHERE card_id = 'card-old' ORDER BY id`)
      .all() as unknown as Record<string, unknown>[]
    const fpBefore = fingerprint(oldRowsBefore)

    run0048()

    // 归档行数
    expect(countOf('SELECT COUNT(*) AS n FROM archive_0048_material_cards')).toBe(1)
    expect(countOf('SELECT COUNT(*) AS n FROM archive_0048_materials')).toBe(12)

    // 字段指纹一致
    const archivedRows = db
      .prepare(`SELECT ${ORIG_MAT_COLS.join(', ')} FROM archive_0048_materials WHERE storage_kind = 'duplicate_card_material' ORDER BY id`)
      .all() as unknown as Record<string, unknown>[]
    expect(fingerprint(archivedRows)).toBe(fpBefore)

    // 保留物料条数最多的宏宇卡
    const kept = db
      .prepare("SELECT id FROM material_cards WHERE model_id = 'tm-kbl250' AND deleted_at IS NULL")
      .all() as unknown as { id: string }[]
    expect(kept.map((r) => r.id)).toEqual(['card-hy'])
    expect(countOf("SELECT COUNT(*) AS n FROM materials WHERE card_id = 'card-hy'")).toBe(20)

    // 单卡型号不受影响；model_id 无空洞
    expect(countOf("SELECT COUNT(*) AS n FROM materials WHERE card_id = 'card-100'")).toBe(1)
    expect(countOf("SELECT COUNT(*) AS n FROM materials WHERE (model_id IS NULL OR model_id = '') AND card_id IS NOT NULL")).toBe(0)

    // 配置层整表归档
    expect(countOf('SELECT COUNT(*) AS n FROM archive_0048_tower_configurations')).toBe(3)
    expect(countOf('SELECT COUNT(*) AS n FROM archive_0048_configuration_revisions')).toBe(0)
  })

  it('重复卡规则确定性：条数并列时取 created_at 最晚；再并列按卡 id 升序取第一个', () => {
    applyUpTo47()
    insertTowerModel('tm-tie', 'KBL-200T')
    insertConfiguration('cfg-a', 'tm-tie', 'DEFAULT', '默认配置（V3.0旧卡）')
    insertConfiguration('cfg-b', 'tm-tie', 'STD', '标准配置')
    insertConfiguration('cfg-c', 'tm-tie', 'PRO', '加强配置')
    insertCard('card-zzz', 'KBL-200T', 'tm-tie', 'cfg-a', '2026-12-01T00:00:00.000Z')
    insertCard('card-aaa', 'KBL-200T', 'tm-tie', 'cfg-b', '2026-12-02T00:00:00.000Z')
    insertCard('card-mmm', 'KBL-200T', 'tm-tie', 'cfg-c', '2026-12-02T00:00:00.000Z')
    const ties: [string, string][] = [
      ['card-zzz', 'z'],
      ['card-aaa', 'a'],
      ['card-mmm', 'm']
    ]
    for (const [card, tag] of ties) {
      insertMaterial(`mat-${tag}-1`, card, 'tm-tie', 'KBL-200T', '板件', `${tag}-1`, 1)
      insertMaterial(`mat-${tag}-2`, card, 'tm-tie', 'KBL-200T', '板件', `${tag}-2`, 2)
    }

    run0048()

    const kept = db
      .prepare("SELECT id FROM material_cards WHERE model_id = 'tm-tie' AND deleted_at IS NULL")
      .all() as unknown as { id: string }[]
    // 条数并列 → created_at 最晚的两张（card-aaa / card-mmm）再并列 → 按 id 升序第一个 card-aaa 保留
    expect(kept.map((r) => r.id)).toEqual(['card-aaa'])
    const archived = db
      .prepare('SELECT id FROM archive_0048_material_cards ORDER BY id')
      .all() as unknown as { id: string }[]
    expect(archived.map((r) => r.id)).toEqual(['card-mmm', 'card-zzz'])
  })

  it('故障注入：归档成功后删除步骤失败 → 整批回滚，数据库完全回到迁移前状态', () => {
    applyUpTo47()
    insertTowerModel('tm-kbl250', 'KBL-250T')
    insertConfiguration('cfg-old', 'tm-kbl250', 'DEFAULT', '默认配置（V3.0旧卡）')
    insertConfiguration('cfg-hy', 'tm-kbl250', 'KBL-250T-宏宇', '宏宇配置')
    insertCard('card-old', 'KBL-250T', 'tm-kbl250', 'cfg-old', '2026-12-05T11:57:54.545Z')
    insertCard('card-hy', 'KBL-250T', 'tm-kbl250', 'cfg-hy', '2026-12-23T02:59:27.256Z')
    for (let i = 1; i <= 12; i++) insertMaterial(`mat-old-${String(i).padStart(2, '0')}`, 'card-old', 'tm-kbl250', 'KBL-250T', '板件', `旧规格-${i}`, i)
    for (let i = 1; i <= 20; i++) insertMaterial(`mat-hy-${String(i).padStart(2, '0')}`, 'card-hy', 'tm-kbl250', 'KBL-250T', '板件', `宏宇规格-${i}`, i)

    // 迁移前完整结构 + 数据基线
    const tablesBefore = db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' ORDER BY name").all()
    const indexesBefore = db
      .prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
    const cardsBefore = db.prepare('SELECT * FROM material_cards ORDER BY id').all()
    const matsBefore = db.prepare('SELECT * FROM materials ORDER BY id').all()
    const cfgsBefore = db.prepare('SELECT * FROM tower_configurations ORDER BY id').all()

    // 注入故障：真实 0048 末尾追加一条引用不存在表的 SQL（归档已完成、删除阶段后失败）
    const real = loadAll().find((f) => f.version === 48)!
    const brokenSql = `${real.sql}\nINSERT INTO no_such_table_0048 VALUES (1);`
    expect(() => run0048(brokenSql)).toThrow(/no_such_table_0048|不存在|no such table/i)

    // 完整回滚断言
    expect(db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' ORDER BY name").all()).toEqual(tablesBefore)
    expect(
      db.prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
    ).toEqual(indexesBefore)
    expect(db.prepare('SELECT * FROM material_cards ORDER BY id').all()).toEqual(cardsBefore)
    expect(db.prepare('SELECT * FROM materials ORDER BY id').all()).toEqual(matsBefore)
    expect(db.prepare('SELECT * FROM tower_configurations ORDER BY id').all()).toEqual(cfgsBefore)
    // 归档表不存在（连建表都回滚了）
    expect(
      countOf("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name LIKE 'archive_0048_%'")
    ).toBe(0)
    // schema_migrations 没有记录 48
    const versions = [...readAppliedVersions(db)]
    expect(versions).not.toContain(48)
    expect(Math.max(...versions)).toBe(47)
  })

  it('订单新结构读写：重建后的三表支持订单创建、快照、文件快照、读取与删除', () => {
    applyUpTo47()
    run0048()
    // 创建订单
    db.prepare(
      `INSERT INTO customer_orders (id, customer_name, note, status, tower_qty, model_id, model_code, created_at, updated_at)
       VALUES ('ord-1', '测试客户', NULL, 'draft', 3, 'tm-1', 'KBL-250T', ?, ?)`
    ).run(NOW, NOW)
    // 快照
    db.prepare(
      `INSERT INTO order_snapshots (id, order_id, model_id, model_code, model_snapshot_json,
         material_snapshot_json, calculation_snapshot_json, created_at)
       VALUES ('snap-1', 'ord-1', 'tm-1', 'KBL-250T', '{}', '[]', '{}', ?)`
    ).run(NOW)
    // 文件快照
    db.prepare(
      `INSERT INTO order_file_snapshots (id, snapshot_id, file_type, original_directory, original_file_path,
         file_name, revision, file_exists_at_order_time, created_at)
       VALUES ('ofs-1', 'snap-1', 'cad_main', 'D:\\dir', 'D:\\dir\\a.dwg', 'a.dwg', 'V1', 1, ?)`
    ).run(NOW)

    // 读：join 链完整
    const row = db
      .prepare(
        `SELECT o.customer_name, s.model_code, f.file_name
         FROM customer_orders o
         JOIN order_snapshots s ON s.order_id = o.id
         JOIN order_file_snapshots f ON f.snapshot_id = s.id`
      )
      .get() as unknown as { customer_name: string; model_code: string; file_name: string }
    expect(row).toEqual({ customer_name: '测试客户', model_code: 'KBL-250T', file_name: 'a.dwg' })

    // 约束：同一订单只允许一份快照（唯一索引）
    expect(() =>
      db.prepare(`INSERT INTO order_snapshots (id, order_id, created_at) VALUES ('snap-2', 'ord-1', ?)`).run(NOW)
    ).toThrow()

    // 外键级联：删订单连带删快照与文件快照
    db.prepare('DELETE FROM customer_orders WHERE id = ?').run('ord-1')
    expect(countOf('SELECT COUNT(*) AS n FROM order_snapshots')).toBe(0)
    expect(countOf('SELECT COUNT(*) AS n FROM order_file_snapshots')).toBe(0)

    // NOT NULL：tower_qty 缺失被拒；customer_name 空串合法（NOT NULL 约束不等于非空串校验，业务层负责）
    expect(() =>
      db.prepare(
        `INSERT INTO customer_orders (id, customer_name, tower_qty, created_at, updated_at) VALUES ('ord-3', 'x', NULL, ?, ?)`
      ).run(NOW, NOW)
    ).toThrow()
    db.prepare(
      `INSERT INTO customer_orders (id, customer_name, tower_qty, created_at, updated_at) VALUES ('ord-2', '', 1, ?, ?)`
    ).run(NOW, NOW)
    expect(countOf('SELECT COUNT(*) AS n FROM customer_orders')).toBe(1)
    db.prepare('DELETE FROM customer_orders').run()
  })

  it('结构审计：material_cards 型号级唯一索引重建（软删口径），外键链按新语义保留', () => {
    applyUpTo47()
    run0048()
    // 新唯一索引存在且按软删口径
    const idx = db
      .prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_material_cards_model_active'")
      .get() as unknown as { sql: string } | undefined
    expect(idx?.sql).toContain('deleted_at IS NULL')
    expect(idx?.sql).toContain('model_id')
    // 旧索引已删
    expect(
      countOf("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='index' AND name IN ('idx_material_cards_legacy_model','idx_material_cards_config')")
    ).toBe(0)

    // 唯一性实测：同型号两张未软删卡被拒
    insertTowerModel('tm-u', 'KBL-800T')
    db.prepare(
      `INSERT INTO material_cards (id, tower_model, kind, model_id, note, created_at, updated_at)
       VALUES ('card-u1', 'KBL-800T', 'closed', 'tm-u', NULL, ?, ?)`
    ).run(NOW, NOW)
    expect(() =>
      db.prepare(
        `INSERT INTO material_cards (id, tower_model, kind, model_id, note, created_at, updated_at)
         VALUES ('card-u2', 'KBL-800T', 'closed', 'tm-u', NULL, ?, ?)`
      ).run(NOW, NOW)
    ).toThrow(/UNIQUE constraint failed/)

    // 软删第一张后，可以再建第二张（软删口径生效）
    db.prepare('UPDATE material_cards SET deleted_at = ? WHERE id = ?').run(NOW, 'card-u1')
    expect(() =>
      db.prepare(
        `INSERT INTO material_cards (id, tower_model, kind, model_id, note, created_at, updated_at)
         VALUES ('card-u3', 'KBL-800T', 'closed', 'tm-u', NULL, ?, ?)`
      ).run(NOW, NOW)
    ).not.toThrow()

    // 外键链：order_snapshots → customer_orders 级联仍在
    const fk = db.pragma('foreign_key_list(order_snapshots)') as unknown as { table: string; on_delete: string }[]
    expect(fk.some((r) => r.table === 'customer_orders' && r.on_delete === 'CASCADE')).toBe(true)
  })

  it('model_id 为空的重复卡：先按塔型文本回填，再按规则归档，不绕过唯一索引', () => {
    applyUpTo47()
    insertTowerModel('tm-null', 'KBL-350T')
    // 两张卡 model_id 均为空（历史数据），靠 tower_model 文本归属同一型号
    db.prepare(
      `INSERT INTO material_cards (id, tower_model, kind, model_id, configuration_id, note, created_at, updated_at)
       VALUES ('card-null-old', 'kbl-350t', 'closed', NULL, NULL, NULL, ?, ?)`
    ).run('2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
    db.prepare(
      `INSERT INTO material_cards (id, tower_model, kind, model_id, configuration_id, note, created_at, updated_at)
       VALUES ('card-null-new', 'KBL-350T', 'closed', '', NULL, NULL, ?, ?)`
    ).run('2026-12-02T00:00:00.000Z', '2026-12-02T00:00:00.000Z')
    insertMaterial('mat-null-1', 'card-null-old', '', 'KBL-350T', '板件', '旧-1', 1)
    insertMaterial('mat-null-2', 'card-null-new', '', 'KBL-350T', '板件', '新-1', 1)
    insertMaterial('mat-null-3', 'card-null-new', '', 'KBL-350T', '板件', '新-2', 2)

    run0048()

    const kept = db
      .prepare('SELECT id, model_id FROM material_cards WHERE deleted_at IS NULL')
      .all() as unknown as { id: string; model_id: string }[]
    expect(kept).toEqual([{ id: 'card-null-new', model_id: 'tm-null' }])
    expect(countOf('SELECT COUNT(*) AS n FROM archive_0048_material_cards')).toBe(1)
    expect(countOf('SELECT COUNT(*) AS n FROM archive_0048_materials')).toBe(1)
  })

  it('空表可跑：全新空库（无配置/订单数据）0048 照常通过，归档表 0 行', () => {
    applyUpTo47()
    // 0036 会为空 material_cards 造 0 个配置——全新库上 tower_configurations 就是空表
    run0048()
    expect(countOf('SELECT COUNT(*) AS n FROM archive_0048_tower_configurations')).toBe(0)
    expect(countOf('SELECT COUNT(*) AS n FROM archive_0048_materials')).toBe(0)
    expect(readAppliedVersions(db).has(48)).toBe(true)
    // integrity 由执行器在事务内已检查；此处补 foreign_key_check
    const fkViolations = db.pragma('foreign_key_check') as unknown as unknown[]
    expect(fkViolations).toEqual([])
  })
})
