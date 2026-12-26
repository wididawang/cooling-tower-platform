import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import { buildScheme } from './selectorService'

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-selector-'))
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

let seq = 0
function uid(prefix: string): string {
  seq += 1
  return `${prefix}-${seq}`
}

/** 型号级造数：塔型档案 → 单台用料卡 → 明细（配置层已删除） */
function seedModel(input: { modelCode: string; productCategory?: string }) {
  const now = '2026-12-26T00:00:00.000Z'
  const modelId = uid('model')
  db.prepare(
    `INSERT INTO tower_models (id, model_code, norm_key, status, note, created_at, updated_at)
     VALUES (?, ?, ?, 'active', NULL, ?, ?)`
  ).run(modelId, input.modelCode, input.modelCode.toUpperCase(), now, now)

  const cardId = uid('card')
  db.prepare(
    `INSERT INTO material_cards (id, tower_model, kind, model_id, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?)`
  ).run(cardId, input.modelCode, input.productCategory ?? 'closed', modelId, now, now)

  function addMaterial(row: {
    category: string
    name?: string
    spec: string
    unit: string
    qtyPerTower: number | null
  }) {
    db.prepare(
      `INSERT INTO materials (id, category, tower_model, name, spec, unit, qty_per_tower,
                              qty_blank_confirmed, card_id, model_id, sort_order, source, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, 'manual', NULL, ?, ?)`
    ).run(
      uid('mat'),
      row.category,
      input.modelCode,
      row.name ?? row.category,
      row.spec,
      row.unit,
      row.qtyPerTower,
      cardId,
      modelId,
      now,
      now
    )
  }
  return { modelId, cardId, addMaterial }
}

describe('智能选型服务', () => {
  it('按型号精确取单台用料，计算 5 台采购清单', async () => {
    const seed = seedModel({ modelCode: 'KBL-100T' })
    seed.addMaterial({ category: '冷却器', name: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 6 })
    seed.addMaterial({ category: '板件', name: '侧板', spec: '1000×1000×2', unit: '件', qtyPerTower: 4 })

    const scheme = await buildScheme({ modelId: seed.modelId, towerQty: 5, customerName: '测试客户', note: '加急' })

    expect(scheme.customer).toEqual({ name: '测试客户', note: '加急' })
    expect(scheme.model.modelCode).toBe('KBL-100T')
    expect(scheme.rows.map((row) => [row.spec, row.qty])).toEqual([
      ['6×L-100', 30],
      ['1000×1000×2', 20]
    ])
    expect(scheme.steps[0]?.formula).toBe('6 × 5 台 = 30')
    expect(scheme.totalsByUnit).toEqual([
      { unit: '台', qty: 30 },
      { unit: '件', qty: 20 }
    ])
    expect(scheme.issues.filter((issue) => issue.level === 'error')).toEqual([])
    expect(scheme.library.files).toEqual([])
  })

  it('型号不存在直接报错，不做名称模糊匹配兜底', async () => {
    seedModel({ modelCode: 'KBL-100T' })
    await expect(buildScheme({ modelId: 'not-exists', towerQty: 1 })).rejects.toThrow()
  })

  it('缺物料 → NO_MATERIALS；单台用量为空且未确认 → QTY_MISSING 只报一次、总量为 null', async () => {
    const emptyModel = seedModel({ modelCode: '100K', productCategory: 'open' })
    const empty = await buildScheme({ modelId: emptyModel.modelId, towerQty: 2 })
    expect(empty.rows).toEqual([])
    expect(empty.issues.map((issue) => issue.code)).toContain('NO_MATERIALS')

    const seed = seedModel({ modelCode: 'KBL-200T' })
    seed.addMaterial({ category: '冷却器', name: '冷却器', spec: '6×L-200', unit: '台', qtyPerTower: null })
    const scheme = await buildScheme({ modelId: seed.modelId, towerQty: 3 })
    expect(scheme.rows).toHaveLength(1)
    expect(scheme.rows[0]?.qty).toBeNull()
    const missing = scheme.issues.filter((issue) => issue.code === 'QTY_MISSING')
    expect(missing).toHaveLength(1)
    expect(missing[0]?.level).toBe('error')
  })

  it('单台用量留空已确认（qtyBlankConfirmed）→ 不再报 QTY_MISSING，行保留、总量为 null', async () => {
    const seed = seedModel({ modelCode: 'KBL-300T' })
    db.prepare(
      `INSERT INTO materials (id, category, tower_model, name, spec, unit, qty_per_tower,
                              qty_blank_confirmed, card_id, model_id, sort_order, source, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?, ?, 0, 'manual', NULL, '2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z')`
    ).run(uid('mat'), '填料', '填料', '填料', 'PVC 填料', '套', seed.cardId, seed.modelId)

    const scheme = await buildScheme({ modelId: seed.modelId, towerQty: 2 })
    expect(scheme.rows).toHaveLength(1)
    expect(scheme.rows[0]?.qty).toBeNull()
    expect(scheme.issues.filter((issue) => issue.code === 'QTY_MISSING')).toEqual([])
    expect(scheme.issues.filter((issue) => issue.level === 'error')).toEqual([])
  })

  it('同型号两行同分类+规格受唯一索引约束，仓库层报重复 → DUPLICATE_MATERIAL', async () => {
    const seed = seedModel({ modelCode: 'KBL-400T' })
    seed.addMaterial({ category: '板件', name: '侧板', spec: '6×L-100', unit: '件', qtyPerTower: 6 })
    // 数据库有 (card_id, category, spec) 唯一索引：第二行插入失败 = 数据层已挡住重复
    expect(() =>
      seed.addMaterial({ category: '板件', name: '侧板', spec: '6×L-100', unit: '件', qtyPerTower: 2 })
    ).toThrow(/UNIQUE constraint failed/)
  })

  it('方案按型号名从资料库匹配 CAD 文件，只读引用', async () => {
    const seed = seedModel({ modelCode: 'KBL-500T' })
    seed.addMaterial({ category: '冷却器', name: '冷却器', spec: '6×L-500', unit: '台', qtyPerTower: 6 })
    const now = '2026-12-26T00:00:00.000Z'
    const folderId = uid('folder')
    db.prepare(
      `INSERT INTO library_folders (id, parent_id, name, created_at, updated_at, deleted_at)
       VALUES (?, NULL, 'CAD图纸', ?, ?, NULL)`
    ).run(folderId, now, now)
    const fileId = uid('file')
    db.prepare(
      `INSERT INTO library_files (id, folder_id, name, extension, mime_type, file_size, checksum, storage_key, created_at, updated_at, deleted_at)
       VALUES (?, ?, 'KBL-500T-总图.dwg', 'dwg', NULL, 12345, 'sha-x', 'library/files/x', ?, ?, NULL)`
    ).run(fileId, folderId, now, now)
    db.prepare(
      `INSERT INTO library_file_versions (id, file_id, version_number, checksum, storage_key, file_size, created_at)
       VALUES (?, ?, 1, 'sha-x', 'library/files/x', 12345, ?)`
    ).run(uid('ver'), fileId, now)

    const scheme = await buildScheme({ modelId: seed.modelId, towerQty: 2 })
    expect(scheme.library.files).toHaveLength(1)
    expect(scheme.library.files[0]?.name).toBe('KBL-500T-总图.dwg')
    expect(scheme.library.files[0]?.folderPath).toBe('CAD图纸')
    expect(JSON.stringify(scheme.library.files[0])).not.toContain('storage')
    expect(scheme.issues.filter((issue) => issue.source === 'library')).toEqual([])
  })

  it('CAD 缺图报 warn 异常，不静默缺图', async () => {
    const seed = seedModel({ modelCode: 'KBL-600T' })
    seed.addMaterial({ category: '冷却器', spec: '6×L-600', unit: '台', qtyPerTower: 6 })
    const scheme = await buildScheme({ modelId: seed.modelId, towerQty: 1 })
    expect(scheme.library.files).toEqual([])
    const missing = scheme.issues.filter((issue) => issue.code === 'LIBRARY_FILES_MISSING')
    expect(missing).toHaveLength(1)
    expect(missing[0]?.level).toBe('warn')
    expect(missing[0]?.source).toBe('library')
  })

  it('CAD 同名多份（多版本冲突）报 error 异常', async () => {
    const seed = seedModel({ modelCode: 'KBL-700T' })
    seed.addMaterial({ category: '冷却器', spec: '6×L-700', unit: '台', qtyPerTower: 6 })
    const now = '2026-12-26T00:00:00.000Z'
    const folderId = uid('folder')
    db.prepare(
      `INSERT INTO library_folders (id, parent_id, name, created_at, updated_at, deleted_at)
       VALUES (?, NULL, 'CAD图纸', ?, ?, NULL)`
    ).run(folderId, now, now)
    for (const suffix of ['a', 'b']) {
      const fileId = uid('file')
      db.prepare(
        `INSERT INTO library_files (id, folder_id, name, extension, mime_type, file_size, checksum, storage_key, created_at, updated_at, deleted_at)
         VALUES (?, ?, 'KBL-700T-总图.dwg', 'dwg', NULL, 100, ?, ?, ?, ?, NULL)`
      ).run(fileId, folderId, `sha-${suffix}`, `library/files/${suffix}`, now, now)
      db.prepare(
        `INSERT INTO library_file_versions (id, file_id, version_number, checksum, storage_key, file_size, created_at)
         VALUES (?, ?, 1, ?, ?, 100, ?)`
      ).run(uid('ver'), fileId, `sha-${suffix}`, `library/files/${suffix}`, now)
    }
    const scheme = await buildScheme({ modelId: seed.modelId, towerQty: 1 })
    expect(scheme.library.files).toHaveLength(2)
    const conflict = scheme.issues.filter((issue) => issue.code === 'LIBRARY_FILE_CONFLICT')
    expect(conflict).toHaveLength(1)
    expect(conflict[0]?.level).toBe('error')
  })
})
