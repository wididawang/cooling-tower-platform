import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as repo from './modelRepo'
import { buildModelReferenceAudit, listMergeBatches, mergeModelsAudited, previewMergeModels, rollbackMergeBatch } from './modelAudit'
import { scanProjectModelCandidates } from './modelGovernance'

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-model-audit-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
})

afterEach(() => {
  holder.db = null
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const NOW = '2026-12-19T00:00:00.000Z'

function seedSource(table: string, id: string, modelId: string): void {
  const up = 'upper place'
  if (table === 'material_cards') {
    db.prepare('INSERT INTO material_cards (id, tower_model, created_at, updated_at, model_id) VALUES (?, ?, ?, ?, ?)').run(id, up, NOW, NOW, modelId)
  } else if (table === 'materials') {
    db.prepare('INSERT INTO materials (id, category, tower_model, name, spec, created_at, updated_at, model_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, '填料', up, '填料', `S-${id}`, NOW, NOW, modelId)
  } else if (table === 'purchase_orders') {
    db.prepare('INSERT INTO purchase_orders (id, code, model, created_at, updated_at, model_id) VALUES (?, ?, ?, ?, ?, ?)').run(id, `PO-${id}`, up, NOW, NOW, modelId)
  } else if (table === 'purchase_items') {
    const orderId = `order-${id}`
    db.prepare('INSERT INTO purchase_orders (id, code, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(orderId, `PO-${orderId}`, up, NOW, NOW)
    db.prepare(
      'INSERT INTO purchase_items (id, order_id, category, name, spec, tower_model, created_at, model_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(id, orderId, '填料', '填料', `S-${id}`, up, NOW, modelId)
  } else if (table === 'cooling_products') {
    db.prepare(
      'INSERT INTO cooling_products (product_code, model_label, nominal_tonnage, created_at, updated_at, model_id) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, up, 100, NOW, NOW, modelId)
  } else {
    db.prepare(
      'INSERT INTO technical_documents (id, title, category, product_model, file_path, created_at, updated_at, model_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(id, `资料-${id}`, '样本', up, `C:/tmp/${id}.pdf`, NOW, NOW, modelId)
  }
}

describe('型号合并审计与引用审计', () => {
  it('合并前预览六表影响，合并写批次，事务后无残留引用，回滚恢复原型号', () => {
    const from = repo.upsertModel({ modelCode: 'KXL-500T' })
    const to = repo.upsertModel({ modelCode: 'KXL-500TA' })
    repo.addAlias(from.id, 'KXL-500T(旧)')

    const tables = ['material_cards', 'materials', 'purchase_orders', 'purchase_items', 'cooling_products', 'technical_documents']
    const ids: Record<string, string> = {}
    tables.forEach((table, index) => {
      const id = table === 'technical_documents' ? '9001' : `${table}-${index}`
      ids[table] = id
      seedSource(table, id, from.id)
    })

    const preview = previewMergeModels(from.id, to.id)
    expect(preview.totalRows).toBe(6)
    expect(preview.aliasCount).toBe(2)
    expect(preview.impacts.reduce((sum, row) => sum + row.count, 0)).toBe(6)
    expect(preview.impacts.every((row) => row.count === 1)).toBe(true)

    const batch = mergeModelsAudited(from.id, to.id, '测试员', '合并测试')
    expect(batch.itemCount).toBe(6)
    expect(batch.aliasCount).toBe(2)
    expect(listMergeBatches()).toHaveLength(1)

    for (const table of tables) {
      const row = db.prepare(`SELECT model_id FROM ${table} WHERE ${table === 'cooling_products' ? 'product_code' : 'id'} = ?`).get(ids[table]) as { model_id: string }
      expect(row.model_id, table).toBe(to.id)
    }
    expect(repo.resolveModelId('KXL-500T(旧)')).toBe(to.id)
    const event = db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'model_merge'").get() as { n: number }
    expect(Number(event.n)).toBe(6)

    const audit = buildModelReferenceAudit()
    expect(audit.sources.every((source) => source.mergedRefs === 0 && source.invalidFk === 0)).toBe(true)
    expect(
      audit.sources.filter((source) => source.label.includes('项目')).every((source) => !source.hasModelId && source.missingModelId === 0)
    ).toBe(true)
    expect(audit.projectsReadOnlyCandidates.towerType).toBeGreaterThanOrEqual(0)

    const rolled = rollbackMergeBatch(batch.id)
    expect(rolled.restoredRows).toBe(6)
    expect(rolled.restoredAliases).toBe(2)
    expect(rolled.modelRestored).toBe(true)
    for (const table of tables) {
      const row = db.prepare(`SELECT model_id FROM ${table} WHERE ${table === 'cooling_products' ? 'product_code' : 'id'} = ?`).get(ids[table]) as { model_id: string }
      expect(row.model_id, table).toBe(from.id)
    }
    expect(listMergeBatches()[0].rolledBackAt).toBeTruthy()
  })

  it('引用审计统计缺失 model_id 与无效外键', () => {
    const model = repo.upsertModel({ modelCode: 'KXL-700T' })
    seedSource('materials', 'm-missing', model.id)
    db.prepare('UPDATE materials SET model_id = NULL WHERE id = ?').run('m-missing')
    seedSource('purchase_orders', 'p-invalid', model.id)
    db.prepare('PRAGMA foreign_keys = OFF').run()
    db.prepare('UPDATE purchase_orders SET model_id = ? WHERE id = ?').run('no-such-model', 'p-invalid')
    db.pragma('foreign_keys = ON')

    const audit = buildModelReferenceAudit()
    const materials = audit.sources.find((row) => row.table === 'materials')
    const orders = audit.sources.find((row) => row.table === 'purchase_orders')
    expect(materials?.missingModelId).toBeGreaterThanOrEqual(1)
    expect(orders?.invalidFk).toBeGreaterThanOrEqual(1)
  })

  it('项目塔型只读扫描不回填、不自动合并', () => {
    const model = repo.upsertModel({ modelCode: 'KXL-900T' })
    db.prepare("INSERT INTO projects (id, code, name, tower_type, tower_groups, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      'proj-1',
      'PRJ-001',
      '测试项目',
      'KXL-900T 定制',
      JSON.stringify([{ model: 'KXL-900T' }]),
      NOW,
      NOW
    )
    const groups = scanProjectModelCandidates()
    expect(groups.length).toBeGreaterThanOrEqual(1)
    const hit = groups.find((group) => group.rawTexts.includes('KXL-900T'))
    expect(hit?.sources[0]?.table).toBe('projects.tower_groups')
    const row = db.prepare('SELECT tower_type, tower_groups FROM projects WHERE id = ?').get('proj-1') as { tower_type: string; tower_groups: string }
    expect(row.tower_type).toBe('KXL-900T 定制')
    expect(row.tower_groups).toContain('KXL-900T')
    expect(model.id).toBeTruthy()
  })
})