import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '@main/utils/result'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

// vi.mock 会被提升到 import 之前，holder 必须用 vi.hoisted 一起提升；
// 这样仓库模块加载时拿到的 getDb 才指向每个用例新建的测试库。
const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as repo from './modelRepo'

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-model-'))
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

function columnsOf(table: string): string[] {
  return (db.pragma(`table_info('${table}')`) as unknown as { name: string }[]).map((row) => row.name)
}

function count(sql: string, ...params: unknown[]): number {
  return Number((db.prepare(sql).get(...params) as { n: number }).n)
}

describe('型号档案表', () => {
  it('迁移后两张档案表存在，四张业务表都有 model_id 列', () => {
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as unknown as {
        name: string
      }[]
    ).map((row) => row.name)
    expect(tables).toContain('tower_models')
    expect(tables).toContain('tower_aliases')
    for (const table of ['material_cards', 'materials', 'purchase_orders', 'purchase_items']) {
      expect(columnsOf(table), `${table} 缺 model_id`).toContain('model_id')
    }
  })

  it('upsertModel 建型号并写 self 别名，重复写法被拒绝', () => {
    const model = repo.upsertModel({ modelCode: 'KBL-500T', note: '测试型号' })

    expect(model.id).toBeTruthy()
    expect(model.modelCode).toBe('KBL-500T')
    expect(model.normKey).toBe('KBL500T')
    expect(model.status).toBe('active')
    expect(model.aliases).toEqual(['KBL-500T'])
    expect(repo.resolveModelId(' kbl-500t ')).toBe(model.id)

    let error: unknown = null
    try {
      repo.upsertModel({ modelCode: 'kbl500t' })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(AppError)
    expect((error as Error).message).toContain('已经存在')
    expect(count('SELECT COUNT(*) AS n FROM tower_models')).toBe(1)
  })

  it('addAlias 能解析新写法，同型号幂等，跨型号报错', () => {
    const first = repo.upsertModel({ modelCode: 'KBL-500T' })
    const second = repo.upsertModel({ modelCode: 'KBL-500TA' })

    repo.addAlias(first.id, 'KBL-500T（旧写法）')
    expect(repo.resolveModelId('KBL-500T（旧写法）')).toBe(first.id)
    expect(count('SELECT COUNT(*) AS n FROM tower_aliases WHERE model_id = ?', first.id)).toBe(2)

    repo.addAlias(first.id, 'kbl 500t 旧写法')
    expect(count('SELECT COUNT(*) AS n FROM tower_aliases WHERE model_id = ?', first.id)).toBe(2)

    let error: unknown = null
    try {
      repo.addAlias(second.id, 'KBL-500T（旧写法）')
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(AppError)
    expect((error as Error).message).toContain('KBL-500T')

    expect(() => repo.addAlias(first.id, '（）')).toThrowError(AppError)
  })

  it('mergeModels 把别名、四张表引用和状态一起迁到目标型号', () => {
    const target = repo.upsertModel({ modelCode: 'KBL-350T' })
    const source = repo.upsertModel({ modelCode: 'KBL-35OT' })
    repo.addAlias(source.id, 'KBL-350T 旧写法')

    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO material_cards (id, tower_model, model_id, note, created_at, updated_at)
       VALUES ('card-1', 'KBL-35OT', ?, NULL, ?, ?)`
    ).run(source.id, now, now)
    db.prepare(
      `INSERT INTO purchase_orders (id, code, model, model_id, tower_qty, status, created_at, updated_at)
       VALUES ('order-1', 'PO-TEST-01', 'KBL-35OT', ?, 1, 'draft', ?, ?)`
    ).run(source.id, now, now)

    repo.mergeModels(source.id, target.id)

    expect(count('SELECT COUNT(*) AS n FROM tower_aliases WHERE model_id = ?', source.id)).toBe(0)
    const movedAliases = count('SELECT COUNT(*) AS n FROM tower_aliases WHERE model_id = ?', target.id)
    expect(movedAliases).toBeGreaterThanOrEqual(3)
    expect(count("SELECT COUNT(*) AS n FROM material_cards WHERE id = 'card-1' AND model_id = ?", target.id)).toBe(1)
    expect(count("SELECT COUNT(*) AS n FROM purchase_orders WHERE id = 'order-1' AND model_id = ?", target.id)).toBe(1)

    const merged = repo.getModel(source.id)
    expect(merged?.status).toBe('merged')
    expect(merged?.mergedInto).toBe(target.id)
    expect(repo.resolveModelId('KBL-35OT')).toBe(target.id)

    expect(repo.listModels().map((model) => model.id)).not.toContain(source.id)
    expect(repo.listModels(true).map((model) => model.id)).toContain(source.id)
  })

  it('mergeModels 的三种非法情况都抛 AppError，且库内数据不变', () => {
    const target = repo.upsertModel({ modelCode: 'KBL-350T' })
    const source = repo.upsertModel({ modelCode: 'KBL-35OT' })
    const modelsBefore = count('SELECT COUNT(*) AS n FROM tower_models')
    const aliasesBefore = count('SELECT COUNT(*) AS n FROM tower_aliases')
    const cardsBefore = count('SELECT COUNT(*) AS n FROM material_cards')

    expect(() => repo.mergeModels(target.id, target.id)).toThrowError(AppError)
    expect(() => repo.mergeModels(source.id, 'not-exists')).toThrowError(AppError)

    repo.mergeModels(source.id, target.id)
    expect(() => repo.mergeModels(source.id, target.id)).toThrowError(AppError)

    expect(count('SELECT COUNT(*) AS n FROM tower_models')).toBe(modelsBefore)
    expect(count('SELECT COUNT(*) AS n FROM tower_aliases')).toBe(aliasesBefore)
    expect(count('SELECT COUNT(*) AS n FROM material_cards')).toBe(cardsBefore)
  })

  it('resolveModelId 对从来没出现过的写法返回 null', () => {
    expect(repo.resolveModelId('KBL-999Z')).toBeNull()
    expect(repo.resolveModelId('（）')).toBeNull()
  })
})
