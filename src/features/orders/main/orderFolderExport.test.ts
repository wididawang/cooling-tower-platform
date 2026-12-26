import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import { createOrder } from './orderService'
import { exportOrderFolder } from './orderFolderExport'

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-order-folder-'))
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
const NOW = '2026-12-26T00:00:00.000Z'
function uid(prefix: string): string {
  seq += 1
  return `${prefix}-${seq}`
}

function seedModel(input: {
  modelCode: string
  materials: { category: string; spec: string; unit: string; qtyPerTower: number | null }[]
  drawings?: string[]
}) {
  const modelId = uid('model')
  db.prepare(
    `INSERT INTO tower_models (id, model_code, norm_key, status, note, created_at, updated_at)
     VALUES (?, ?, ?, 'active', NULL, ?, ?)`
  ).run(modelId, input.modelCode, input.modelCode.toUpperCase(), NOW, NOW)
  const cardId = uid('card')
  db.prepare(
    `INSERT INTO material_cards (id, tower_model, kind, model_id, note, created_at, updated_at)
     VALUES (?, ?, 'closed', ?, NULL, ?, ?)`
  ).run(cardId, input.modelCode, modelId, NOW, NOW)
  for (const row of input.materials) {
    db.prepare(
      `INSERT INTO materials (id, category, tower_model, name, spec, unit, qty_per_tower,
                              qty_blank_confirmed, card_id, model_id, sort_order, source, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, 'manual', NULL, ?, ?)`
    ).run(uid('mat'), row.category, input.modelCode, row.category, row.spec, row.unit, row.qtyPerTower, cardId, modelId, NOW, NOW)
  }
  if (input.drawings && input.drawings.length > 0) {
    const folderId = uid('folder')
    db.prepare(
      `INSERT INTO library_folders (id, parent_id, name, created_at, updated_at, deleted_at)
       VALUES (?, NULL, 'CAD图纸', ?, ?, NULL)`
    ).run(folderId, NOW, NOW)
    for (const name of input.drawings) {
      const fileId = uid('file')
      db.prepare(
        `INSERT INTO library_files (id, folder_id, name, extension, mime_type, file_size, checksum, storage_key, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, 'dwg', NULL, 10, 'sha-x', ?, ?, ?, NULL)`
      ).run(fileId, folderId, name, `library/files/${fileId}`, NOW, NOW)
      db.prepare(
        `INSERT INTO library_file_versions (id, file_id, version_number, checksum, storage_key, file_size, created_at)
         VALUES (?, ?, 1, 'sha-x', ?, 10, ?)`
      ).run(uid('ver'), fileId, `library/files/${fileId}`, NOW)
    }
  }
  return { modelId }
}

const fakeCopy = async (_fileId: string, targetPath: string): Promise<void> => {
  writeFileSync(targetPath, 'fake-dwg')
}

describe('订单文件夹生成器', () => {
  it('五件套齐全；重复生成 v2 不覆盖 v1', async () => {
    const { modelId } = seedModel({
      modelCode: 'KBL-250T',
      materials: [{ category: '冷却器', spec: '6×L-250', unit: '台', qtyPerTower: 6 }],
      drawings: ['KBL-250T-总图.dwg']
    })
    const order = await createOrder({ customerName: '客户甲', modelId, towerQty: 3, confirm: true })
    const outRoot = path.join(dir, '订单输出')

    const first = await exportOrderFolder(order.order.id, outRoot, { copyDrawing: fakeCopy, today: '2026-12-26' })
    expect(first.version).toBe(1)
    expect(path.basename(first.folderPath)).toBe('客户甲-KBL-250T-3台-2026-12-26-v1')
    expect(first.drawingCount).toBe(1)
    for (const name of ['01-采购清单.xlsx', '02-计算过程.md', '03-CAD图纸', '04-异常与待确认.md', '05-订单快照.json']) {
      expect(existsSync(path.join(first.folderPath, name)), name).toBe(true)
    }
    expect(existsSync(path.join(first.folderPath, '03-CAD图纸', 'KBL-250T-总图.dwg'))).toBe(true)
    expect(readFileSync(path.join(first.folderPath, '02-计算过程.md'), 'utf8')).toContain('6 × 3 台 = 18')
    expect(readFileSync(path.join(first.folderPath, '04-异常与待确认.md'), 'utf8')).toContain('无异常')
    const snapshot = JSON.parse(readFileSync(path.join(first.folderPath, '05-订单快照.json'), 'utf8')) as {
      libraryFiles: { name: string }[]
    }
    expect(snapshot.libraryFiles.map((file) => file.name)).toEqual(['KBL-250T-总图.dwg'])

    const second = await exportOrderFolder(order.order.id, outRoot, { copyDrawing: fakeCopy, today: '2026-12-26' })
    expect(second.version).toBe(2)
    expect(existsSync(first.folderPath)).toBe(true)
    expect(existsSync(second.folderPath)).toBe(true)
    expect(readdirSync(outRoot).sort()).toEqual([
      '客户甲-KBL-250T-3台-2026-12-26-v1',
      '客户甲-KBL-250T-3台-2026-12-26-v2'
    ])
  })

  it('留空用量只进异常清单、不进总量；缺图进异常清单', async () => {
    const { modelId } = seedModel({
      modelCode: 'KBL-300T',
      materials: [
        { category: '冷却器', spec: '6×L-300', unit: '台', qtyPerTower: 6 },
        { category: '填料', spec: 'PVC 填料', unit: '套', qtyPerTower: null }
      ]
      // 无图纸
    })
    const order = await createOrder({ customerName: '客户乙', modelId, towerQty: 2 })
    const outRoot = path.join(dir, '订单输出')
    const result = await exportOrderFolder(order.order.id, outRoot, { copyDrawing: fakeCopy, today: '2026-12-26' })
    expect(result.drawingCount).toBe(0)
    expect(result.issueCount).toBeGreaterThan(0)
    const issues = readFileSync(path.join(result.folderPath, '04-异常与待确认.md'), 'utf8')
    expect(issues).toContain('PVC 填料')
    expect(issues).toContain('留空')
    expect(issues).toContain('图纸')
    const calc = readFileSync(path.join(result.folderPath, '02-计算过程.md'), 'utf8')
    expect(calc).toContain('未计入（待确认）')
    // 草稿导出标注随文件夹与文件走
    expect(path.basename(result.folderPath)).toContain('草稿未确认')
    expect(calc).toContain('草稿未确认')
    expect(issues).toContain('草稿未确认')
    expect(readdirSync(path.join(result.folderPath, '03-CAD图纸'))).toEqual(['图纸清单.md'])
  })
})
