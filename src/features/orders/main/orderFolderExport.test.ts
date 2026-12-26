import { createHash } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import { createOrder } from './orderService'
import { exportOrderFolder } from './orderFolderExport'
import { downloadLibraryFileVersionTo } from '../../library/main/libraryService'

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

const fakeCopy = async (_fileId: string, _versionNumber: number, targetPath: string): Promise<void> => {
  writeFileSync(targetPath, 'fake-dwg')
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function writeStored(storageRoot: string, storageKey: string, content: string): void {
  const target = path.join(storageRoot, ...storageKey.split('/'))
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, content)
}

/** 把 seed 的占位图纸换成受管存储里的真实 V1 副本（真实 checksum/size） */
function setupRealDrawing(storageRoot: string, name: string, v1Content: string): string {
  const row = db.prepare('SELECT id FROM library_files WHERE name = ?').get(name) as { id: string }
  const storageKey = `files/${row.id}/v1.dwg`
  writeStored(storageRoot, storageKey, v1Content)
  db.prepare('UPDATE library_files SET checksum = ?, storage_key = ?, file_size = ? WHERE id = ?').run(
    sha256(v1Content),
    storageKey,
    Buffer.byteLength(v1Content),
    row.id
  )
  db.prepare(
    'UPDATE library_file_versions SET checksum = ?, storage_key = ?, file_size = ? WHERE file_id = ? AND version_number = 1'
  ).run(sha256(v1Content), storageKey, Buffer.byteLength(v1Content), row.id)
  return row.id
}

/** 模拟资料库升版：新增 V2 副本并把主表当前版本切到 V2 */
function upgradeDrawing(storageRoot: string, fileId: string, v2Content: string): void {
  const storageKey = `files/${fileId}/v2.dwg`
  writeStored(storageRoot, storageKey, v2Content)
  db.prepare(
    `INSERT INTO library_file_versions (id, file_id, version_number, checksum, storage_key, file_size, created_at)
     VALUES (?, ?, 2, ?, ?, ?, ?)`
  ).run(uid('ver'), fileId, sha256(v2Content), storageKey, Buffer.byteLength(v2Content), NOW)
  db.prepare('UPDATE library_files SET checksum = ?, storage_key = ?, file_size = ? WHERE id = ?').run(
    sha256(v2Content),
    storageKey,
    Buffer.byteLength(v2Content),
    fileId
  )
}

const realCopy =
  (storageRoot: string) =>
  async (fileId: string, versionNumber: number, targetPath: string): Promise<void> => {
    await downloadLibraryFileVersionTo(fileId, versionNumber, targetPath, storageRoot)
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

  it('资料库升版（甚至软删）后导出旧订单，图纸仍是冻结版内容/哈希', async () => {
    const { modelId } = seedModel({
      modelCode: 'KBL-250T',
      materials: [{ category: '冷却器', spec: '6×L-250', unit: '台', qtyPerTower: 6 }],
      drawings: ['KBL-250T-总图.dwg']
    })
    const storageRoot = path.join(dir, 'library-storage')
    const v1 = 'DWG-V1-frozen-content'
    const fileId = setupRealDrawing(storageRoot, 'KBL-250T-总图.dwg', v1)
    const order = await createOrder({ customerName: '客户甲', modelId, towerQty: 1, confirm: true })
    expect(order.libraryFiles[0]?.versionNumber).toBe(1)

    // 资料库升版到 V2，随后文件被软删：旧订单导出不应受影响
    upgradeDrawing(storageRoot, fileId, 'DWG-V2-new-content-different')
    db.prepare('UPDATE library_files SET deleted_at = ? WHERE id = ?').run(NOW, fileId)

    const result = await exportOrderFolder(order.order.id, path.join(dir, '订单输出'), {
      copyDrawing: realCopy(storageRoot),
      today: '2026-12-26'
    })
    expect(result.drawingCount).toBe(1)
    expect(result.extraIssues).toEqual([])
    const exported = readFileSync(path.join(result.folderPath, '03-CAD图纸', 'KBL-250T-总图.dwg'), 'utf8')
    expect(exported).toBe(v1)
    expect(sha256(exported)).toBe(sha256(v1))
  })

  it('冻结版本取不到时进异常清单且不复制资料库新版', async () => {
    const { modelId } = seedModel({
      modelCode: 'KBL-250T',
      materials: [{ category: '冷却器', spec: '6×L-250', unit: '台', qtyPerTower: 6 }],
      drawings: ['KBL-250T-总图.dwg']
    })
    const storageRoot = path.join(dir, 'library-storage')
    const fileId = setupRealDrawing(storageRoot, 'KBL-250T-总图.dwg', 'DWG-V1-frozen-content')
    const order = await createOrder({ customerName: '客户甲', modelId, towerQty: 1, confirm: true })

    // 升版后冻结的 V1 版本行丢失（异常数据）：宁缺勿错，不能拿 V2 顶替
    upgradeDrawing(storageRoot, fileId, 'DWG-V2-new-content-different')
    db.prepare('DELETE FROM library_file_versions WHERE file_id = ? AND version_number = 1').run(fileId)

    const result = await exportOrderFolder(order.order.id, path.join(dir, '订单输出'), {
      copyDrawing: realCopy(storageRoot),
      today: '2026-12-26'
    })
    expect(result.drawingCount).toBe(0)
    expect(result.issueCount).toBeGreaterThan(0)
    expect(result.extraIssues.join('\n')).toContain('冻结版本 V1')
    expect(result.extraIssues.join('\n')).toContain('未用资料库当前版本替代')
    const issues = readFileSync(path.join(result.folderPath, '04-异常与待确认.md'), 'utf8')
    expect(issues).toContain('冻结版本 V1')
    expect(issues).toContain('未用资料库当前版本替代')
    // 03 目录里只有清单，没有被新版顶替的图纸
    expect(readdirSync(path.join(result.folderPath, '03-CAD图纸'))).toEqual(['图纸清单.md'])
  })
})
