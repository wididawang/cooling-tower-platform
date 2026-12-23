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

import * as purchaseRepo from '@features/purchase/main/purchaseRepo'
import * as engineeringRepo from '@features/engineering/main/engineeringRepo'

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

describe('V4.0 迁移 0036 / 0037', () => {
  it('V3.0 旧库升级：旧用料卡回填为默认配置 + V1 版本，旧采购订单清空，旧「单台用料」仍能看到旧卡', () => {
    applyUpToV3()

    // 造 V3.0 数据：一张用料卡 + 两条物料 + 一张采购订单（用原始 SQL，避免旧仓库代码引用 V4 才有的表）
    const card = purchaseRepo.createMaterialCard({ towerModel: 'KBL-100T', kind: 'closed' })
    const now = new Date().toISOString()
    const insertMaterial = db.prepare(
      `INSERT INTO materials (id, category, tower_model, card_id, name, spec, unit, qty_per_tower, note, source, created_at, updated_at)
       VALUES (?, ?, 'KBL-100T', ?, ?, ?, ?, ?, NULL, '手工录入', ?, ?)`
    )
    insertMaterial.run('mat_1', '冷却器', card.id, '冷却器', '6×L-100', '台', 6, now, now)
    insertMaterial.run('mat_2', '板件', card.id, '板件', '1000×1000', '件', 4, now, now)
    const order = purchaseRepo.createOrder({ model: 'KBL-100T', towerQty: 1 })
    purchaseRepo.addItem({ orderId: order.order.id, category: '板件', name: '侧板', spec: '1000×1000', unit: '件', qty: 2 })
    expect(purchaseRepo.listOrders()).toHaveLength(1)

    // 升级
    applyMigrations(db)

    // 0037：旧采购订单与明细全部清空
    expect((db.prepare('SELECT COUNT(*) AS n FROM purchase_orders').get() as { n: number }).n).toBe(0)
    expect((db.prepare('SELECT COUNT(*) AS n FROM purchase_items').get() as { n: number }).n).toBe(0)

    // 0036：旧卡变默认配置，挂回配置，生成 V1
    const config = db
      .prepare('SELECT id, configuration_code, is_legacy_default FROM tower_configurations')
      .get() as { id: string; configuration_code: string; is_legacy_default: number } | undefined
    expect(config?.configuration_code).toBe('DEFAULT')
    expect(config?.is_legacy_default).toBe(1)
    expect(config?.id).toBe(`cfg_default_${card.id}`)

    const cardRow = db.prepare('SELECT configuration_id, model_id FROM material_cards WHERE id = ?').get(card.id) as {
      configuration_id: string
      model_id: string | null
    }
    expect(cardRow.configuration_id).toBe(config?.id)
    expect(cardRow.model_id).toBeTruthy()

    const detail = engineeringRepo.getConfigDetail(config?.id as string)
    expect(detail.revisions).toHaveLength(1)
    expect(detail.revisions[0]?.revisionCode).toBe('V1')
    expect(detail.revisions[0]?.status).toBe('published')
    expect(detail.materials).toHaveLength(2)

    // 老「单台用料」页仍能看到旧卡和旧物料
    expect(purchaseRepo.listMaterialCards().map((row) => row.id)).toContain(card.id)
    expect(purchaseRepo.listMaterials({ towerModel: 'KBL-100T' })).toHaveLength(2)
    expect(purchaseRepo.listMaterialModels()).toContain('KBL-100T')

    // 在默认配置上继续维护：自动升到 V2，旧页面看不到新卡，但能看到默认配置新增的行
    const afterAdd = engineeringRepo.addMaterial({
      configurationId: config?.id as string,
      category: '电机',
      spec: '5.5kW',
      unit: '台',
      qtyPerTower: 2
    })
    expect(afterAdd.config.currentRevisionCode).toBe('V2')
    expect(purchaseRepo.listMaterialCards().map((row) => row.id)).toEqual([card.id])
    expect(purchaseRepo.listMaterials({ towerModel: 'KBL-100T' })).toHaveLength(3)

    // 新配置的物料不计入旧「单台用料」页
    const model = engineeringRepo.listModels()[0]
    const newConfig = engineeringRepo.createConfig({
      towerModelId: model?.id as string,
      configurationCode: 'STD',
      configurationName: '标准配置',
      productCategory: 'closed'
    })
    engineeringRepo.addMaterial({
      configurationId: newConfig.config.id,
      category: '冷却器',
      spec: '4×L-100',
      unit: '台',
      qtyPerTower: 4
    })
    expect(purchaseRepo.listMaterialCards().map((row) => row.id)).toEqual([card.id])
    expect(purchaseRepo.listMaterials({ towerModel: 'KBL-100T' })).toHaveLength(3)
    // 旧页面的保存不会动到新配置的物料
    purchaseRepo.upsertMaterial({ category: '冷却器', towerModel: 'KBL-100T', spec: '4×L-100', unit: '台', qtyPerTower: 99 })
    expect(engineeringRepo.getConfigDetail(newConfig.config.id).materials[0]?.qtyPerTower).toBe(4)

    // 0038 / 0039：工程文件索引表、客户订单与快照表已建好，旧采购订单已清空不再被新表回填
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
    ).map((row) => row.name)
    expect(tables).toEqual(
      expect.arrayContaining([
        'engineering_file_sets',
        'engineering_file_entries',
        'customer_orders',
        'order_snapshots',
        'order_file_snapshots'
      ])
    )
    const columns = (table: string): string[] =>
      (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((row) => row.name)
    expect(columns('engineering_file_sets')).toEqual(
      expect.arrayContaining([
        'configuration_id',
        'revision_id',
        'cad_directory',
        'cad_main_file',
        'inventor_directory',
        'inventor_assembly_file',
        'source_root'
      ])
    )
    expect(columns('engineering_file_entries')).toEqual(
      expect.arrayContaining([
        'file_set_id',
        'relative_path',
        'absolute_path',
        'file_name',
        'file_extension',
        'file_role',
        'file_size',
        'modified_at',
        'file_hash',
        'exists_status'
      ])
    )
    expect(columns('customer_orders')).not.toContain('order_code')
    expect(columns('order_snapshots')).toEqual(
      expect.arrayContaining([
        'order_id',
        'configuration_snapshot_json',
        'material_snapshot_json',
        'calculation_snapshot_json',
        'engineering_snapshot_json',
        'library_version'
      ])
    )
    expect(columns('order_file_snapshots')).toEqual(
      expect.arrayContaining([
        'snapshot_id',
        'file_type',
        'original_directory',
        'original_file_path',
        'file_name',
        'revision',
        'file_exists_at_order_time'
      ])
    )
  })
})