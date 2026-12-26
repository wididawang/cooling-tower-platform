import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import {
  approveMaterialImportBatch,
  createMaterialImportBatch,
  diffMaterialImportBatch,
  getMaterialImportBatch,
  listMaterialImportBatches,
  rejectMaterialImportBatch,
  validateMaterialImport
} from './materialImportService'

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-material-import-'))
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

const NOW = '2026-12-26T00:00:00.000Z'
let seq = 0
function uid(prefix: string): string {
  seq += 1
  return `${prefix}-${seq}`
}

function count(table: string, where = ''): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table} ${where}`).get() as unknown as { n: number }
  return Number(row.n)
}

function seedModel(
  modelCode: string,
  materials: { category: string; spec: string; unit: string; qtyPerTower: number | null; qtyBlankConfirmed?: boolean }[]
): { modelId: string; cardId: string } {
  const modelId = uid('model')
  db.prepare(
    `INSERT INTO tower_models (id, model_code, norm_key, status, note, created_at, updated_at)
     VALUES (?, ?, ?, 'active', NULL, ?, ?)`
  ).run(modelId, modelCode, modelCode.toUpperCase(), NOW, NOW)
  const cardId = uid('card')
  db.prepare(
    `INSERT INTO material_cards (id, tower_model, kind, model_id, note, created_at, updated_at)
     VALUES (?, ?, 'closed', ?, NULL, ?, ?)`
  ).run(cardId, modelCode, modelId, NOW, NOW)
  for (const row of materials) {
    db.prepare(
      `INSERT INTO materials (id, category, tower_model, name, spec, unit, qty_per_tower,
                              qty_blank_confirmed, card_id, model_id, sort_order, source, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'manual', NULL, ?, ?)`
    ).run(
      uid('mat'),
      row.category,
      modelCode,
      row.category,
      row.spec,
      row.unit,
      row.qtyPerTower,
      row.qtyBlankConfirmed ? 1 : 0,
      cardId,
      modelId,
      NOW,
      NOW
    )
  }
  return { modelId, cardId }
}

function doubaoPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    modelCode: 'KBL-250T',
    source: 'doubao',
    towerKind: '闭式',
    materials: [
      {
        category: '冷却器',
        spec: '6×L-250',
        qtyPerTower: 6,
        unit: '台',
        sourceFile: 'KBL-250T用料卡.xlsx',
        sourceLocation: 'Sheet1 第3行',
        confidence: '高'
      },
      {
        category: '板件',
        spec: '1000×1000×2',
        qtyPerTower: 4,
        unit: '件',
        sourceRef: 'KBL-250T图纸.pdf @ 第2页',
        confidence: '中'
      },
      {
        category: '五金件',
        spec: 'M12螺栓',
        qtyPerTower: null,
        qty_blank: true,
        unit: '件',
        note: '原文未写数量',
        sourceRef: 'KBL-250T用料卡.xlsx @ Sheet1 第9行',
        confidence: '低'
      }
    ],
    ...overrides
  }
}

describe('0049 迁移结构', () => {
  it('新表与新列齐全，重复执行迁移幂等', () => {
    const columnsOf = (table: string): string[] =>
      (db.pragma(`table_info('${table}')`) as unknown as { name: string }[]).map((row) => row.name)
    expect(columnsOf('material_import_batches')).toEqual(
      expect.arrayContaining([
        'id',
        'source',
        'model_code',
        'model_id',
        'status',
        'created_at',
        'reviewed_at',
        'reviewed_by',
        'note'
      ])
    )
    expect(columnsOf('material_import_staging')).toEqual(
      expect.arrayContaining([
        'batch_id',
        'row_no',
        'category',
        'spec',
        'qty_per_tower',
        'unit',
        'note',
        'source_ref',
        'raw_json'
      ])
    )
    expect(columnsOf('materials')).toEqual(expect.arrayContaining(['import_batch_id', 'source_ref']))
    expect(columnsOf('audit_events')).toContain('batch_id')
    expect(columnsOf('order_file_snapshots')).toEqual(expect.arrayContaining(['file_id', 'file_size']))
    // 幂等：再跑一次无待执行迁移，版本记录不重复
    expect(applyMigrations(db)).toEqual([])
    expect(count('schema_migrations')).toBe(49)
  })

  it('批次状态与暂存留空约束由数据库兜底', () => {
    expect(() =>
      db
        .prepare(
          `INSERT INTO material_import_batches (id, source, model_code, status, created_at)
           VALUES ('b-bad', 'doubao', 'KBL-1T', 'unknown', ?)`
        )
        .run(NOW)
    ).toThrow()
    db.prepare(
      `INSERT INTO material_import_batches (id, source, model_code, status, created_at)
       VALUES ('b1', 'doubao', 'KBL-1T', 'pending', ?)`
    ).run(NOW)
    // qty 为空但 qty_blank=0 违反 CHECK
    expect(() =>
      db
        .prepare(
          `INSERT INTO material_import_staging
             (id, batch_id, row_no, category, spec, qty_per_tower, qty_blank, unit, source_ref, raw_json, created_at)
           VALUES ('s1', 'b1', 1, '板件', 'X', NULL, 0, '件', '来源', '{}', ?)`
        )
        .run(NOW)
    ).toThrow()
  })
})

describe('豆包 JSON 校验', () => {
  it('合法数据落暂存 pending，不直接进 materials', () => {
    const result = createMaterialImportBatch(doubaoPayload())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.batch.status).toBe('pending')
    expect(result.batch.modelCode).toBe('KBL-250T')
    expect(result.batch.rowCount).toBe(3)
    expect(count('material_import_staging')).toBe(3)
    expect(count('materials')).toBe(0)
    const detail = getMaterialImportBatch(result.batch.id)
    expect(detail.rows[2]?.qtyBlank).toBe(true)
    expect(detail.rows[2]?.qtyPerTower).toBeNull()
    expect(detail.rows[0]?.sourceRef).toContain('KBL-250T用料卡.xlsx')
    expect(listMaterialImportBatches('pending')).toHaveLength(1)
  })

  it('坏数据整批拒绝并给出逐行错误清单，不落暂存', () => {
    const result = createMaterialImportBatch({
      materials: [
        // 缺来源、缺置信度、用量为字符串
        { category: '板件', spec: 'A', qtyPerTower: '4', unit: '件' },
        // 用量留空未标记 qty_blank
        { category: '风机', spec: 'B', qtyPerTower: null, unit: '台', sourceRef: 'x.pdf', confidence: '高' },
        // 总量未折算
        {
          category: '填料',
          spec: 'C',
          qtyPerTower: 20,
          unit: '件',
          towerCount: 5,
          sourceRef: 'x.pdf',
          confidence: '中'
        },
        // 与第 1 行重复（分类+规格）
        { category: '板件', spec: 'A', qtyPerTower: 4, unit: '件', sourceRef: 'x.pdf', confidence: '高' },
        // 豆包自填留空确认
        {
          category: '五金件',
          spec: 'D',
          qtyPerTower: null,
          qty_blank: true,
          qtyBlankConfirmed: true,
          unit: '件',
          sourceRef: 'x.pdf',
          confidence: '低'
        }
      ]
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    const joined = result.errors.join('\n')
    expect(joined).toContain('modelCode')
    expect(joined).toContain('第 1 行')
    expect(joined).toContain('缺少来源')
    expect(joined).toContain('qty_blank')
    expect(joined).toContain('未折算为单台')
    expect(joined).toContain('重复')
    expect(joined).toContain('只能由审核人')
    expect(count('material_import_batches')).toBe(0)
    expect(count('material_import_staging')).toBe(0)
  })

  it('负数/零用量与整件小数被拒绝，折算说明齐全的总量行可通过', () => {
    const bad = validateMaterialImport(
      doubaoPayload({
        materials: [
          { category: '板件', spec: 'A', qtyPerTower: 0, unit: '件', sourceRef: 'x', confidence: '高' },
          { category: '板件', spec: 'B', qtyPerTower: 1.5, unit: '件', sourceRef: 'x', confidence: '高' }
        ]
      })
    )
    expect(bad.data).toBeNull()
    expect(bad.errors.join('\n')).toContain('正数')
    expect(bad.errors.join('\n')).toContain('整数')

    const good = validateMaterialImport(
      doubaoPayload({
        materials: [
          {
            category: '板件',
            spec: 'A',
            qtyPerTower: 4,
            unit: '件',
            towerCount: 5,
            conversionNote: '原文 5 台共 20 件，折算单台 4 件',
            sourceRef: 'x.xlsx',
            confidence: '高'
          }
        ]
      })
    )
    expect(good.errors).toEqual([])
    expect(good.data?.rows[0]?.qtyPerTower).toBe(4)
  })
})

describe('差异报告', () => {
  it('新增/修改/删除/不变四类正确，只出报告不入库', () => {
    seedModel('KBL-250T', [
      { category: '冷却器', spec: '6×L-250', unit: '台', qtyPerTower: 5 },
      { category: '板件', spec: '1000×1000×2', unit: '件', qtyPerTower: 4 },
      { category: '风机', spec: '旧风机', unit: '台', qtyPerTower: 1 }
    ])
    const created = createMaterialImportBatch(doubaoPayload())
    if (!created.ok) throw new Error(created.errors.join('；'))
    const diff = diffMaterialImportBatch(created.batch.id)
    expect(diff.hasCurrentCard).toBe(true)
    expect(diff.added.map((row) => row.spec)).toEqual(['M12螺栓'])
    expect(diff.modified.map((row) => row.spec)).toEqual(['6×L-250'])
    expect(diff.modified[0]?.changes.join('')).toContain('单台用量 5 → 6')
    expect(diff.removed.map((row) => row.spec)).toEqual(['旧风机'])
    expect(diff.unchanged.map((row) => row.spec)).toEqual(['1000×1000×2'])
    expect(diff.qtyBlankCount).toBe(1)
    expect(diff.markdown).toContain('# 待审核差异报告：KBL-250T')
    expect(diff.markdown).toContain('删除（approve 后将从用料卡移除）')
    // 只出报告：materials 仍是现行 3 行、用量未变
    expect(count('materials')).toBe(3)
    const qty = db.prepare("SELECT qty_per_tower FROM materials WHERE spec = '6×L-250'").get() as unknown as {
      qty_per_tower: number
    }
    expect(qty.qty_per_tower).toBe(5)
  })

  it('型号不存在时全部为新增', () => {
    const created = createMaterialImportBatch(doubaoPayload())
    if (!created.ok) throw new Error(created.errors.join('；'))
    const diff = diffMaterialImportBatch(created.batch.id)
    expect(diff.hasCurrentCard).toBe(false)
    expect(diff.added).toHaveLength(3)
    expect(diff.removed).toHaveLength(0)
  })
})

describe('审核入库与拒绝', () => {
  it('approve 同事务全量替换用料卡：带批次/来源、写 audit、状态 applied', () => {
    seedModel('KBL-250T', [
      { category: '冷却器', spec: '6×L-250', unit: '台', qtyPerTower: 5 },
      { category: '风机', spec: '旧风机', unit: '台', qtyPerTower: 1 }
    ])
    const created = createMaterialImportBatch(doubaoPayload())
    if (!created.ok) throw new Error(created.errors.join('；'))
    const result = approveMaterialImportBatch({
      batchId: created.batch.id,
      operator: 'Joseph',
      confirmQtyBlank: true
    })
    expect(result.batch.status).toBe('applied')
    expect(result.batch.reviewedBy).toBe('Joseph')
    expect(result.addedCount).toBe(2)
    expect(result.modifiedCount).toBe(1)
    expect(result.removedCount).toBe(1)

    const rows = db
      .prepare(
        `SELECT spec, qty_per_tower, qty_blank_confirmed, import_batch_id, source_ref
         FROM materials ORDER BY sort_order`
      )
      .all() as unknown as {
      spec: string
      qty_per_tower: number | null
      qty_blank_confirmed: number
      import_batch_id: string
      source_ref: string
    }[]
    expect(rows.map((row) => row.spec)).toEqual(['6×L-250', '1000×1000×2', 'M12螺栓'])
    expect(rows[0]?.qty_per_tower).toBe(6)
    expect(rows[2]?.qty_per_tower).toBeNull()
    expect(rows[2]?.qty_blank_confirmed).toBe(1)
    expect(rows.every((row) => row.import_batch_id === created.batch.id)).toBe(true)
    expect(rows.every((row) => row.source_ref.length > 0)).toBe(true)

    const audits = db.prepare('SELECT action, operator, batch_id FROM audit_events ORDER BY id').all() as unknown as {
      action: string
      operator: string | null
      batch_id: string
    }[]
    expect(audits.map((row) => row.action)).toEqual(['material_import.create_pending', 'material_import.approve_apply'])
    expect(audits[1]?.operator).toBe('Joseph')
    expect(audits.every((row) => row.batch_id === created.batch.id)).toBe(true)

    // 已 applied 不能重复审核
    expect(() => approveMaterialImportBatch({ batchId: created.batch.id, operator: 'Joseph' })).toThrow('只有 pending')
  })

  it('approve 未确认留空时 qty_blank_confirmed 保持 0；新模型自动建型号与用料卡', () => {
    const created = createMaterialImportBatch(doubaoPayload({ modelCode: 'kbl-300t' }))
    if (!created.ok) throw new Error(created.errors.join('；'))
    const result = approveMaterialImportBatch({ batchId: created.batch.id, operator: '呆呆' })
    expect(result.batch.status).toBe('applied')
    expect(result.batch.modelId).toBeTruthy()
    expect(count('tower_models')).toBe(1)
    expect(count('material_cards')).toBe(1)
    expect(count('materials')).toBe(3)
    const blank = db.prepare("SELECT qty_blank_confirmed FROM materials WHERE spec = 'M12螺栓'").get() as unknown as {
      qty_blank_confirmed: number
    }
    expect(blank.qty_blank_confirmed).toBe(0)
  })

  it('reject 只改状态留痕，不入库', () => {
    seedModel('KBL-250T', [{ category: '风机', spec: '旧风机', unit: '台', qtyPerTower: 1 }])
    const created = createMaterialImportBatch(doubaoPayload())
    if (!created.ok) throw new Error(created.errors.join('；'))
    const rejected = rejectMaterialImportBatch({
      batchId: created.batch.id,
      operator: 'Joseph',
      note: '来源对不上，退回重整'
    })
    expect(rejected.status).toBe('rejected')
    expect(rejected.reviewedBy).toBe('Joseph')
    expect(count('materials')).toBe(1)
    expect(count('materials', "WHERE spec = '旧风机'")).toBe(1)
    const audit = db
      .prepare("SELECT action, batch_id FROM audit_events WHERE action = 'material_import.reject'")
      .get() as unknown as { action: string; batch_id: string }
    expect(audit.batch_id).toBe(created.batch.id)
    expect(() => rejectMaterialImportBatch({ batchId: created.batch.id, operator: 'Joseph' })).toThrow('只有 pending')
  })
})
