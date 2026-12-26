import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyMigrationBatch,
  ensureSchemaMigrationsTable,
  readAppliedVersions,
  validateMigrationFiles
} from '@main/db/migrationCore'
import { applyMigrations, MIGRATIONS_DIR } from '../../test/migrateForTest'
import { ShimDb } from '../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-migrate-v4-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  holder.db = db
})

afterEach(() => {
  holder.db = null
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

/** 先只跑到 V3.0 的 0035，模拟升级前的旧库 */
function applyUpToV3(): void {
  const all = validateMigrationFiles(
    readdirSync(MIGRATIONS_DIR)
      .filter((name) => /^(\d+)_[A-Za-z0-9_-]+\.sql$/.test(name))
      .map((name) => ({
        version: Number.parseInt(name.slice(0, 4), 10),
        name,
        sql: readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8')
      }))
      .filter((file) => file.version <= 35)
  )
  ensureSchemaMigrationsTable(db)
  const applied = readAppliedVersions(db)
  applyMigrationBatch(
    db,
    all.filter((file) => !applied.has(file.version))
  )
}

describe('V4.0 迁移 0036~0048', () => {
  it('V3.0 旧库一路升级到最新：旧采购订单清空，配置层被 0048 删除，物料按用料卡归到型号', () => {
    applyUpToV3()

    // 造 V3.0 数据：一张用料卡 + 两条物料 + 一张采购订单（原始 SQL）
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO material_cards (id, tower_model, kind, note, created_at, updated_at)
       VALUES ('card_1', 'KBL-100T', 'closed', NULL, ?, ?)`
    ).run(now, now)
    const insertMaterial = db.prepare(
      `INSERT INTO materials (id, category, tower_model, card_id, name, spec, unit, qty_per_tower, note, source, created_at, updated_at)
       VALUES (?, ?, 'KBL-100T', 'card_1', ?, ?, ?, ?, NULL, '手工录入', ?, ?)`
    )
    insertMaterial.run('mat_1', '冷却器', '冷却器', '6×L-100', '台', 6, now, now)
    insertMaterial.run('mat_2', '板件', '板件', '1000×1000', '件', 4, now, now)
    db.prepare(
      `INSERT INTO purchase_orders (id, code, model, tower_qty, status, created_at, updated_at)
       VALUES ('po_1', 'PO-001', 'KBL-100T', 1, 'draft', ?, ?)`
    ).run(now, now)
    db.prepare(
      `INSERT INTO purchase_items (id, order_id, seq, category, name, spec, unit, qty, source_kind, created_at)
       VALUES ('pi_1', 'po_1', 0, '板件', '侧板', '1000×1000', '件', 2, 'manual', ?)`
    ).run(now)
    expect((db.prepare('SELECT COUNT(*) AS n FROM purchase_orders').get() as { n: number }).n).toBe(1)

    // 升级（一路跑到最新，含 0048 删配置层）
    applyMigrations(db)

    // 0037：旧采购订单与明细全部清空
    expect((db.prepare('SELECT COUNT(*) AS n FROM purchase_orders').get() as { n: number }).n).toBe(0)
    expect((db.prepare('SELECT COUNT(*) AS n FROM purchase_items').get() as { n: number }).n).toBe(0)

    // 0036 曾把旧卡回填为默认配置，0048 把配置层整体删掉（归档式）：配置相关表不再存在
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
    ).map((row) => row.name)
    for (const gone of [
      'tower_configurations',
      'configuration_specs',
      'configuration_revisions',
      'engineering_file_sets',
      'engineering_file_entries',
      'scheme_generations',
      'project_library_bindings',
      'library_usage_refs'
    ]) {
      expect(tables).not.toContain(gone)
    }
    // 归档表存在（order_file_snapshots 重建后仍在）
    expect(tables).toContain('archive_0048_tower_configurations')
    // 0048 重建后的客户订单 / 快照 / 文件快照表还在
    expect(tables).toContain('customer_orders')
    expect(tables).toContain('order_snapshots')
    expect(tables).toContain('order_file_snapshots')

    // 旧用料卡与两条物料保留，model_id 已按卡归到型号
    const cardRow = db.prepare('SELECT model_id FROM material_cards WHERE id = ?').get('card_1') as {
      model_id: string | null
    }
    expect(cardRow.model_id).toBeTruthy()
    const mats = db
      .prepare('SELECT id, model_id FROM materials WHERE card_id = ?')
      .all('card_1') as unknown as { id: string; model_id: string | null }[]
    expect(mats).toHaveLength(2)
    for (const mat of mats) expect(mat.model_id).toBe(cardRow.model_id)

    // customer_orders 是 0048 重建后的型号字段版本
    const orderColumns = (db.prepare('PRAGMA table_info(customer_orders)').all() as Array<{ name: string }>).map(
      (row) => row.name
    )
    expect(orderColumns).toEqual(expect.arrayContaining(['model_id', 'model_code']))
    expect(orderColumns).not.toContain('order_code')
    expect(orderColumns).not.toContain('configuration_id')
    const snapshotColumns = (db.prepare('PRAGMA table_info(order_snapshots)').all() as Array<{ name: string }>).map(
      (row) => row.name
    )
    expect(snapshotColumns).toEqual(expect.arrayContaining(['model_id', 'model_code', 'material_snapshot_json', 'calculation_snapshot_json']))
  })
})
