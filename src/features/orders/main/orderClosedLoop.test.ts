import { createHash } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import ExcelJS from 'exceljs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import { buildScheme, generateFormalScheme } from '../../selector/main/selectorService'
import { resetAuditStateForTest, setAuditDirOverrideForTest } from '../../../main/utils/auditLog'
import { downloadLibraryFileVersionTo } from '../../library/main/libraryService'
import { confirmOrder, createOrder, duplicateOrder, getOrderDetail } from './orderService'
import { exportOrderFolder } from './orderFolderExport'
import { ORDER_DRAFT_BANNER } from './workbook'

/**
 * 真实一单闭环集成测试（2026-12-26）：
 * 数据按生产库副本 KBL-250T「宏宇」用料卡 20 条原样构造（分类/名称/规格/单位/单台用量/
 * 留空确认标记/备注与副本一致），走服务层全流程：
 * 选型（buildScheme/generateFormalScheme）→ 采购方案 → 订单（草稿→确认）→ 订单文件夹五件套，
 * 并验证单台口径折算、异常提示、图纸配对、草稿标注与快照不可变
 * （建单后改资料库 + 图纸升版/软删，订单与再导出不变，图纸仍为冻结版本）。
 */

let dir: string
let db: ShimDb
let storageRoot: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-closed-loop-'))
  storageRoot = path.join(dir, 'library-storage')
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
  setAuditDirOverrideForTest(path.join(dir, 'audit'))
  resetAuditStateForTest()
})

afterEach(() => {
  setAuditDirOverrideForTest(null)
  resetAuditStateForTest()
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

function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

interface MaterialSeed {
  category: string
  name: string
  spec: string
  unit: string
  qtyPerTower: number | null
  qtyBlankConfirmed: boolean
  note: string | null
}

/** KBL-250T 宏宇卡 20 条（生产库副本 app-0048-rehearsal-copy.db，card 5e1a312b…，2026-12-26 核对） */
const KBL250T_HONGYU: MaterialSeed[] = [
  {
    category: 'PVC板',
    name: 'PVC板 1040*300mm',
    spec: '1040*300mm',
    unit: '张',
    qtyPerTower: null,
    qtyBlankConfirmed: true,
    note: '注意：使用库存1040*300mm=9张'
  },
  {
    category: '冷却器',
    name: '冷却器 Φ22*3950*0.6',
    spec: 'Φ22*3950*0.6',
    unit: '支',
    qtyPerTower: null,
    qtyBlankConfirmed: true,
    note: '注意：已减去库存：\nΦ22*3950*0.6=6支'
  },
  {
    category: '冷却器',
    name: '冷却器 Φ22*4050*0.6',
    spec: 'Φ22*4050*0.6',
    unit: '支',
    qtyPerTower: 144,
    qtyBlankConfirmed: false,
    note: '注意：已减去库存：\nΦ22*3950*0.6=6支'
  },
  {
    category: '冷却器分汇水管',
    name: '冷却器分汇水管 DN100不锈钢管（厚度4mm）',
    spec: 'DN100不锈钢管（厚度4mm）',
    unit: '根',
    qtyPerTower: 1,
    qtyBlankConfirmed: false,
    note: '制做6支，单支管长990mm+350mm，总长8.04米'
  },
  {
    category: '冷却器进出总管径',
    name: '冷却器进出总管径 DN200不锈钢法兰（8孔）',
    spec: 'DN200不锈钢法兰（8孔）',
    unit: '片',
    qtyPerTower: 2,
    qtyBlankConfirmed: false,
    note: null
  },
  {
    category: '冷却器进出总管径',
    name: '冷却器进出总管径 DN200不锈钢管（厚度4.5mm）',
    spec: 'DN200不锈钢管（厚度4.5mm）',
    unit: '根',
    qtyPerTower: null,
    qtyBlankConfirmed: true,
    note: '注意：使用库存\n制做2支，单支管长860mm，总长1.72米'
  },
  {
    category: '喷淋分管',
    name: '喷淋分管 DN80PVC管',
    spec: 'DN80PVC管',
    unit: '根',
    qtyPerTower: null,
    qtyBlankConfirmed: true,
    note: '注意：使用库存\n制做2支，单支管长4米，总长8米\n已减去库存8米\n配2个DN80PVC法兰'
  },
  {
    category: '喷淋总管',
    name: '喷淋总管 DN100PVC管',
    spec: 'DN100PVC管',
    unit: '根',
    qtyPerTower: null,
    qtyBlankConfirmed: true,
    note: '注意：使用库存\n制做2支，单支管长1.5米，总长3米\n配3个DN100PVC90°弯头'
  },
  {
    category: '喷淋水泵',
    name: '喷淋水泵 P=5.5kw,Q=100m³/h,H=12.5m',
    spec: 'P=5.5kw,Q=100m³/h,H=12.5m',
    unit: '台',
    qtyPerTower: null,
    qtyBlankConfirmed: true,
    note: '注意：使用库存水泵1台'
  },
  {
    category: '喷淋连接分管',
    name: '喷淋连接分管 DN80铁管',
    spec: 'DN80铁管',
    unit: '根',
    qtyPerTower: null,
    qtyBlankConfirmed: true,
    note: '注意：使用库存\n制做2支，单支管长85mm，总长170mm\n配2个DN80铁法兰(8孔)'
  },
  {
    category: '喷淋连接总管',
    name: '喷淋连接总管 DN100铁管',
    spec: 'DN100铁管',
    unit: '根',
    qtyPerTower: null,
    qtyBlankConfirmed: true,
    note: '注意：使用库存\n制做1支，单支管长910mm+130mm，总长1.04米\n配1个DN100铁法兰(8孔)'
  },
  {
    category: '填料',
    name: '填料 915*1442',
    spec: '915*1442',
    unit: '张',
    qtyPerTower: 230,
    qtyBlankConfirmed: false,
    note: 'A/B面各115张。'
  },
  {
    category: '底部槽钢',
    name: '底部槽钢 12#（常规规格）',
    spec: '12#（常规规格）',
    unit: '根',
    qtyPerTower: null,
    qtyBlankConfirmed: true,
    note: '注意：使用库存底座'
  },
  {
    category: '弯头',
    name: '弯头 Φ22*60*0.6',
    spec: 'Φ22*60*0.6',
    unit: '个',
    qtyPerTower: null,
    qtyBlankConfirmed: true,
    note: '注意：使用库存16个'
  },
  {
    category: '循环水泵',
    name: '循环水泵 P=22kw,Q=138m³/h,H=37m',
    spec: 'P=22kw,Q=138m³/h,H=37m',
    unit: '台',
    qtyPerTower: 3,
    qtyBlankConfirmed: false,
    note: null
  },
  {
    category: '板件',
    name: '板件 2400*1250*1.8',
    spec: '2400*1250*1.8',
    unit: '张',
    qtyPerTower: 37,
    qtyBlankConfirmed: false,
    note: '镀铝锌板\n注意：已减去库存：\n2800*1250*1=3张'
  },
  {
    category: '板件',
    name: '板件 2800*1250*1',
    spec: '2800*1250*1',
    unit: '张',
    qtyPerTower: null,
    qtyBlankConfirmed: true,
    note: '镀铝锌板\n注意：已减去库存：\n2800*1250*1=3张'
  },
  {
    category: '水箱',
    name: '水箱 3T',
    spec: '3T',
    unit: '台',
    qtyPerTower: 1,
    qtyBlankConfirmed: false,
    note: '规格：长宽高：2*1*1.5m，304材质'
  },
  {
    category: '辅机',
    name: '辅机 暂定',
    spec: '暂定',
    unit: '件',
    qtyPerTower: null,
    qtyBlankConfirmed: true,
    note: null
  },
  {
    category: '风机',
    name: '风机 11# 3kw',
    spec: '11# 3kw',
    unit: '台',
    qtyPerTower: 3,
    qtyBlankConfirmed: false,
    note: '三防铝合金风机'
  }
]

function seedModel(modelCode: string, materials: MaterialSeed[]): { modelId: string; cardId: string } {
  const modelId = uid('model')
  db.prepare(
    `INSERT INTO tower_models (id, model_code, norm_key, status, note, created_at, updated_at)
     VALUES (?, ?, ?, 'active', NULL, ?, ?)`
  ).run(modelId, modelCode, modelCode.toUpperCase().replace(/[^A-Z0-9]/g, ''), NOW, NOW)
  const cardId = uid('card')
  db.prepare(
    `INSERT INTO material_cards (id, tower_model, kind, model_id, note, created_at, updated_at)
     VALUES (?, ?, 'closed', ?, NULL, ?, ?)`
  ).run(cardId, modelCode, modelId, NOW, NOW)
  for (const row of materials) {
    db.prepare(
      `INSERT INTO materials (id, category, tower_model, name, spec, unit, qty_per_tower,
                              qty_blank_confirmed, card_id, model_id, sort_order, source, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'V4配置', ?, ?, ?)`
    ).run(
      uid('mat'),
      row.category,
      modelCode,
      row.name,
      row.spec,
      row.unit,
      row.qtyPerTower,
      row.qtyBlankConfirmed ? 1 : 0,
      cardId,
      modelId,
      row.note,
      NOW,
      NOW
    )
  }
  return { modelId, cardId }
}

function seedDrawing(name: string, content: string): string {
  let folder = db.prepare(`SELECT id FROM library_folders WHERE name = 'CAD图纸' AND deleted_at IS NULL`).get() as
    { id: string } | undefined
  if (!folder) {
    const folderId = uid('folder')
    db.prepare(
      `INSERT INTO library_folders (id, parent_id, name, created_at, updated_at, deleted_at)
       VALUES (?, NULL, 'CAD图纸', ?, ?, NULL)`
    ).run(folderId, NOW, NOW)
    folder = { id: folderId }
  }
  const fileId = uid('file')
  const storageKey = `files/${fileId}/v1.dwg`
  const target = path.join(storageRoot, ...storageKey.split('/'))
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, content)
  db.prepare(
    `INSERT INTO library_files (id, folder_id, name, extension, mime_type, file_size, checksum, storage_key, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, 'dwg', NULL, ?, ?, ?, ?, ?, NULL)`
  ).run(fileId, folder.id, name, Buffer.byteLength(content), sha256(content), storageKey, NOW, NOW)
  db.prepare(
    `INSERT INTO library_file_versions (id, file_id, version_number, checksum, storage_key, file_size, created_at)
     VALUES (?, ?, 1, ?, ?, ?, ?)`
  ).run(uid('ver'), fileId, sha256(content), storageKey, Buffer.byteLength(content), NOW)
  return fileId
}

const realCopy = async (fileId: string, versionNumber: number, targetPath: string): Promise<void> => {
  await downloadLibraryFileVersionTo(fileId, versionNumber, targetPath, storageRoot)
}

async function workbookMatrix(file: string): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(readFileSync(file) as unknown as ArrayBuffer)
  const sheet = workbook.worksheets[0]
  const matrix: string[][] = []
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values = Array.isArray(row.values) ? row.values : []
    matrix.push(values.map((value) => (value === null || value === undefined ? '' : String(value))))
  })
  return matrix
}

describe('真实一单闭环：KBL-250T 宏宇卡 20 条 × 3 台', () => {
  it('选型→方案→草稿→五件套（草稿标注）→确认→五件套→改库/升版后快照与再导出不变', async () => {
    const { modelId } = seedModel('KBL-250T', KBL250T_HONGYU)
    const drawingV1 = 'DWG-KBL-250T-V1-frozen'
    const drawingId = seedDrawing('KBL-250T-CAD钣金排版图.dwg', drawingV1)
    // 图纸配对防误配：相邻型号/近似型号的图不能被 KBL-250T 抓走
    seedDrawing('KBL-200T-CAD钣金排版图.dwg', 'DWG-KBL-200T')
    seedDrawing('KBL-2500T-CAD钣金排版图.dwg', 'DWG-KBL-2500T')
    seedDrawing('KBL-250TX-CAD钣金排版图.dwg', 'DWG-KBL-250TX')

    // ---- 1) 选型预览 + 正式方案：单台口径 × 3 台折算 ----
    const scheme = await generateFormalScheme({ modelId, towerQty: 3, customerName: '宏宇客户', note: '闭环验证' })
    expect(scheme.model.modelCode).toBe('KBL-250T')
    expect(scheme.rawMaterials).toHaveLength(20)
    expect(scheme.rows).toHaveLength(20)
    // 8 条有量、12 条确认留空；留空不报 QTY_MISSING、总量为 null 不当 0
    expect(scheme.rows.filter((row) => row.qty !== null)).toHaveLength(8)
    expect(scheme.rows.filter((row) => row.qty === null)).toHaveLength(12)
    expect(scheme.issues).toEqual([])
    const qtyOf = (spec: string) => scheme.rows.find((row) => row.spec === spec)?.qty
    expect(qtyOf('Φ22*4050*0.6')).toBe(432) // 144 × 3
    expect(qtyOf('DN100不锈钢管（厚度4mm）')).toBe(3) // 1 × 3
    expect(qtyOf('DN200不锈钢法兰（8孔）')).toBe(6) // 2 × 3
    expect(qtyOf('915*1442')).toBe(690) // 230 × 3
    expect(qtyOf('P=22kw,Q=138m³/h,H=37m')).toBe(9) // 3 × 3
    expect(qtyOf('2400*1250*1.8')).toBe(111) // 37 × 3
    expect(qtyOf('3T')).toBe(3) // 1 × 3
    expect(qtyOf('11# 3kw')).toBe(9) // 3 × 3
    expect(qtyOf('1040*300mm')).toBeNull()
    expect(qtyOf('暂定')).toBeNull()
    // 单台用料备注随行保留（留空原因/制做说明不能丢）
    expect(scheme.rows.find((row) => row.spec === '1040*300mm')?.note).toContain('使用库存1040*300mm=9张')
    expect(scheme.rows.find((row) => row.spec === 'DN100不锈钢管（厚度4mm）')?.note).toContain('制做6支')
    // 按单位合计只含已计入行：张 690+111=801，台 9+3+9=21
    expect(Object.fromEntries(scheme.totalsByUnit.map((total) => [total.unit, total.qty]))).toEqual({
      支: 432,
      根: 3,
      片: 6,
      张: 801,
      台: 21
    })
    expect(scheme.steps.find((step) => step.formula.includes('144'))?.formula).toBe('144 × 3 台 = 432')
    // 图纸配对：只配到本型号 1 张，冻结版本 V1
    expect(scheme.library.files.map((file) => [file.name, file.versionNumber])).toEqual([
      ['KBL-250T-CAD钣金排版图.dwg', 1]
    ])
    // 正式方案留审计痕（audit jsonl）
    const auditDir = path.join(dir, 'audit')
    const auditText = readdirSync(auditDir)
      .filter((name) => name.endsWith('.jsonl'))
      .map((name) => readFileSync(path.join(auditDir, name), 'utf8'))
      .join('\n')
    expect(auditText).toContain('"operation":"scheme.generate"')
    expect(auditText).toContain('"result":"success"')

    // ---- 2) 建单（草稿）→ 草稿五件套，标注随文件夹/文件走 ----
    const draft = await createOrder({ customerName: '宏宇客户', note: '闭环验证', modelId, towerQty: 3 })
    expect(draft.order.status).toBe('draft')
    expect(draft.order.rowCount).toBe(20)
    expect(draft.order.errorCount).toBe(0)
    expect(draft.libraryFiles.map((file) => file.fileId)).toEqual([drawingId])

    const outRoot = path.join(dir, '订单输出')
    const draftFolder = await exportOrderFolder(draft.order.id, outRoot, {
      copyDrawing: realCopy,
      today: '2026-12-26'
    })
    expect(path.basename(draftFolder.folderPath)).toBe('宏宇客户-KBL-250T-3台-2026-12-26-草稿未确认-v1')
    expect(draftFolder.drawingCount).toBe(1)
    expect(draftFolder.issueCount).toBe(12) // 12 条留空待确认
    expect(draftFolder.extraIssues).toEqual([])
    for (const name of ['01-采购清单.xlsx', '02-计算过程.md', '03-CAD图纸', '04-异常与待确认.md', '05-订单快照.json']) {
      expect(existsSync(path.join(draftFolder.folderPath, name)), name).toBe(true)
    }
    const draftCalc = readFileSync(path.join(draftFolder.folderPath, '02-计算过程.md'), 'utf8')
    expect(draftCalc).toContain('草稿未确认')
    expect(draftCalc).toContain('144 × 3 台 = 432')
    expect(draftCalc).toContain('未计入（待确认）')
    const draftIssues = readFileSync(path.join(draftFolder.folderPath, '04-异常与待确认.md'), 'utf8')
    expect(draftIssues).toContain('草稿未确认')
    expect(draftIssues.match(/\[待确认\]/g)).toHaveLength(12)
    expect(draftIssues).toContain('辅机 / 暂定')
    const draftMatrix = await workbookMatrix(path.join(draftFolder.folderPath, '01-采购清单.xlsx'))
    expect(draftMatrix.flat().join('|')).toContain(ORDER_DRAFT_BANNER)

    // ---- 3) 确认订单 → 正式五件套（无草稿标注） ----
    const confirmed = confirmOrder(draft.order.id)
    expect(confirmed.order.status).toBe('confirmed')
    const formal = await exportOrderFolder(draft.order.id, outRoot, { copyDrawing: realCopy, today: '2026-12-26' })
    expect(path.basename(formal.folderPath)).toBe('宏宇客户-KBL-250T-3台-2026-12-26-v1')
    expect(formal.drawingCount).toBe(1)
    expect(formal.issueCount).toBe(12)
    const formalCalc = readFileSync(path.join(formal.folderPath, '02-计算过程.md'), 'utf8')
    expect(formalCalc).toContain('已确认（正式导出）')
    expect(formalCalc).not.toContain('草稿未确认')
    for (const line of [
      '冷却器 / Φ22*4050*0.6：单台 144 支 × 3 台 = 432 支',
      '填料 / 915*1442：单台 230 张 × 3 台 = 690 张',
      '板件 / 2400*1250*1.8：单台 37 张 × 3 台 = 111 张',
      '风机 / 11# 3kw：单台 3 台 × 3 台 = 9 台',
      '- 张：801',
      '- 台：21',
      '- 支：432'
    ]) {
      expect(formalCalc, line).toContain(line)
    }
    const formalIssues = readFileSync(path.join(formal.folderPath, '04-异常与待确认.md'), 'utf8')
    expect(formalIssues.match(/\[待确认\]/g)).toHaveLength(12)
    // 留空待确认带备注说明原因；02 带工程备注
    expect(formalIssues).toContain('使用库存1040*300mm=9张')
    expect(formalCalc).toContain('A/B面各115张')
    expect(formalCalc).toContain('制做6支，单支管长990mm+350mm，总长8.04米')
    const drawingList = readFileSync(path.join(formal.folderPath, '03-CAD图纸', '图纸清单.md'), 'utf8')
    expect(drawingList).toContain('KBL-250T-CAD钣金排版图.dwg（版本 1')
    const exportedDrawing = readFileSync(path.join(formal.folderPath, '03-CAD图纸', 'KBL-250T-CAD钣金排版图.dwg'))
    expect(sha256(exportedDrawing)).toBe(sha256(drawingV1))
    const formalMatrix = await workbookMatrix(path.join(formal.folderPath, '01-采购清单.xlsx'))
    const formalText = formalMatrix.flat().join('|')
    expect(formalText).not.toContain(ORDER_DRAFT_BANNER)
    expect(formalText).toContain('KBL-250T')
    expect(formalText).toContain('3台')
    expect(formalText).toContain('432')
    expect(formalText).toContain('690')
    // 留空行在采购清单里数量留空 + 异常标注，不写 0；备注列带单台用料备注
    expect(formalText).toContain('单台用量留空，未计入总量，待确认')
    expect(formalText).toContain('使用库存1040*300mm=9张')
    expect(formalText).toContain('制做6支')
    const formalSnapshot = JSON.parse(readFileSync(path.join(formal.folderPath, '05-订单快照.json'), 'utf8')) as {
      order: { status: string; towerQty: number }
      calculation: { final: { rows: unknown[]; totalsByUnit: unknown[] } }
      libraryFiles: { name: string; versionNumber: number }[]
      extraIssues: string[]
    }
    expect(formalSnapshot.order).toMatchObject({ status: 'confirmed', towerQty: 3 })
    expect(formalSnapshot.calculation.final.rows).toHaveLength(20)
    expect(formalSnapshot.libraryFiles.map((file) => [file.name, file.versionNumber])).toEqual([
      ['KBL-250T-CAD钣金排版图.dwg', 1]
    ])
    expect(formalSnapshot.extraIssues).toEqual([])

    const detailBefore = getOrderDetail(draft.order.id)

    // ---- 4) 快照不可变：改资料库 + 图纸升版/改名/软删，订单与再导出不变 ----
    db.prepare(`UPDATE materials SET qty_per_tower = 999, spec = 'Φ22*4050*0.6-改' WHERE spec = 'Φ22*4050*0.6'`).run()
    db.prepare(`DELETE FROM materials WHERE spec = '915*1442'`).run()
    const card = db.prepare(`SELECT id FROM material_cards WHERE model_id = ?`).get(modelId) as { id: string }
    db.prepare(
      `INSERT INTO materials (id, category, tower_model, name, spec, unit, qty_per_tower,
                              qty_blank_confirmed, card_id, model_id, sort_order, source, note, created_at, updated_at)
       VALUES (?, '新增件', 'KBL-250T', '新增件 X', 'X-1', '件', 7, 0, ?, ?, 0, 'manual', NULL, ?, ?)`
    ).run(uid('mat'), card.id, modelId, NOW, NOW)
    // 图纸升版 V2（新内容）+ 改名 + 软删
    const v2Content = 'DWG-KBL-250T-V2-new-content'
    const v2Key = `files/${drawingId}/v2.dwg`
    writeFileSync(path.join(storageRoot, ...v2Key.split('/')), v2Content)
    db.prepare(
      `INSERT INTO library_file_versions (id, file_id, version_number, checksum, storage_key, file_size, created_at)
       VALUES (?, ?, 2, ?, ?, ?, ?)`
    ).run(uid('ver'), drawingId, sha256(v2Content), v2Key, Buffer.byteLength(v2Content), NOW)
    db.prepare(
      `UPDATE library_files SET name = 'KBL-250T-新版图.dwg', checksum = ?, storage_key = ?, file_size = ?, deleted_at = ? WHERE id = ?`
    ).run(sha256(v2Content), v2Key, Buffer.byteLength(v2Content), NOW, drawingId)

    // 当前资料库确实已变（新选型能看到变化，证明上面的改动生效）
    const schemeAfter = await buildScheme({ modelId, towerQty: 3 })
    expect(schemeAfter.rows.some((row) => row.spec === 'X-1')).toBe(true)
    expect(schemeAfter.rows.some((row) => row.spec === '915*1442')).toBe(false)
    expect(schemeAfter.issues.map((issue) => issue.code)).toContain('LIBRARY_FILES_MISSING')

    // 旧订单详情逐字段不变
    expect(getOrderDetail(draft.order.id)).toEqual(detailBefore)

    // 再导出 v2：五件套内容与正式版一致（05 仅 generatedAt/folderVersion 不同），图纸仍是冻结 V1
    const reexport = await exportOrderFolder(draft.order.id, outRoot, { copyDrawing: realCopy, today: '2026-12-26' })
    expect(path.basename(reexport.folderPath)).toBe('宏宇客户-KBL-250T-3台-2026-12-26-v2')
    expect(reexport.drawingCount).toBe(1)
    expect(reexport.extraIssues).toEqual([])
    expect(readFileSync(path.join(reexport.folderPath, '02-计算过程.md'), 'utf8')).toBe(formalCalc)
    expect(readFileSync(path.join(reexport.folderPath, '04-异常与待确认.md'), 'utf8')).toBe(formalIssues)
    expect(await workbookMatrix(path.join(reexport.folderPath, '01-采购清单.xlsx'))).toEqual(formalMatrix)
    const reDrawing = readFileSync(path.join(reexport.folderPath, '03-CAD图纸', 'KBL-250T-CAD钣金排版图.dwg'))
    expect(sha256(reDrawing)).toBe(sha256(drawingV1))
    const stripVolatile = (file: string) => {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      delete parsed.generatedAt
      delete parsed.folderVersion
      return parsed
    }
    expect(stripVolatile(path.join(reexport.folderPath, '05-订单快照.json'))).toEqual(
      stripVolatile(path.join(formal.folderPath, '05-订单快照.json'))
    )
    // 旧版文件夹不被覆盖
    expect(existsSync(formal.folderPath)).toBe(true)
    expect(readdirSync(outRoot).sort()).toEqual([
      '宏宇客户-KBL-250T-3台-2026-12-26-v1',
      '宏宇客户-KBL-250T-3台-2026-12-26-v2',
      '宏宇客户-KBL-250T-3台-2026-12-26-草稿未确认-v1'
    ])

    // 复制为新订单按当前资料库重算（与旧单形成对照，旧单仍不变）
    const copied = await duplicateOrder(draft.order.id)
    expect(copied.order.status).toBe('draft')
    expect(copied.calculation.final.rows.some((row) => row.spec === 'X-1')).toBe(true)
    expect(getOrderDetail(draft.order.id)).toEqual(detailBefore)
  })

  it('异常提示：缺图警告、图纸同名冲突报错阻确认、未确认留空报错阻确认', async () => {
    // 缺图：警告级，可建草稿、不可静默；导出 03 为空且 04 有缺图待确认
    const noDrawing = seedModel('KBL-600T', [
      {
        category: '冷却器',
        name: '冷却器 Φ22*4050*0.6',
        spec: 'Φ22*4050*0.6',
        unit: '支',
        qtyPerTower: 144,
        qtyBlankConfirmed: false,
        note: null
      }
    ])
    const schemeMissing = await buildScheme({ modelId: noDrawing.modelId, towerQty: 2 })
    expect(schemeMissing.issues).toEqual([
      expect.objectContaining({ level: 'warn', code: 'LIBRARY_FILES_MISSING', source: 'library' })
    ])
    const missingOrder = await createOrder({ customerName: '缺图客户', modelId: noDrawing.modelId, towerQty: 2 })
    const missingFolder = await exportOrderFolder(missingOrder.order.id, path.join(dir, 'out-missing'), {
      copyDrawing: realCopy,
      today: '2026-12-26'
    })
    expect(missingFolder.drawingCount).toBe(0)
    expect(missingFolder.extraIssues.join('\n')).toContain('订单快照无图纸')
    expect(readdirSync(path.join(missingFolder.folderPath, '03-CAD图纸'))).toEqual(['图纸清单.md'])
    expect(readFileSync(path.join(missingFolder.folderPath, '04-异常与待确认.md'), 'utf8')).toContain('未匹配到')

    // 同名多份图纸冲突：错误级，确认被阻（宁缺勿错）
    const conflict = seedModel('KBL-800T', [
      {
        category: '冷却器',
        name: '冷却器 Φ22*4050*0.6',
        spec: 'Φ22*4050*0.6',
        unit: '支',
        qtyPerTower: 144,
        qtyBlankConfirmed: false,
        note: null
      }
    ])
    seedDrawing('KBL-800T-CAD钣金排版图.dwg', 'DWG-800-A')
    seedDrawing('KBL-800T-CAD钣金排版图.dwg', 'DWG-800-B')
    const schemeConflict = await buildScheme({ modelId: conflict.modelId, towerQty: 1 })
    expect(schemeConflict.library.files).toHaveLength(2)
    expect(schemeConflict.issues).toEqual([
      expect.objectContaining({ level: 'error', code: 'LIBRARY_FILE_CONFLICT', source: 'library' })
    ])
    await expect(
      createOrder({ customerName: '冲突客户', modelId: conflict.modelId, towerQty: 1, confirm: true })
    ).rejects.toThrow(/错误级异常/)
    const conflictDraft = await createOrder({ customerName: '冲突客户', modelId: conflict.modelId, towerQty: 1 })
    expect(() => confirmOrder(conflictDraft.order.id)).toThrow(/错误级异常/)

    // 未确认留空：错误级 QTY_MISSING，确认被阻；总量 null 不进合计
    const blank = seedModel('KBL-400T', [
      {
        category: '填料',
        name: '填料 915*1442',
        spec: '915*1442',
        unit: '张',
        qtyPerTower: null,
        qtyBlankConfirmed: false,
        note: null
      },
      {
        category: '风机',
        name: '风机 11# 3kw',
        spec: '11# 3kw',
        unit: '台',
        qtyPerTower: 3,
        qtyBlankConfirmed: false,
        note: null
      }
    ])
    seedDrawing('KBL-400T-CAD钣金排版图.dwg', 'DWG-400')
    const schemeBlank = await buildScheme({ modelId: blank.modelId, towerQty: 2 })
    expect(schemeBlank.issues.filter((issue) => issue.code === 'QTY_MISSING')).toHaveLength(1)
    expect(schemeBlank.totalsByUnit).toEqual([{ unit: '台', qty: 6 }])
    await expect(
      createOrder({ customerName: '留空客户', modelId: blank.modelId, towerQty: 2, confirm: true })
    ).rejects.toThrow(/错误级异常/)
  })
})
