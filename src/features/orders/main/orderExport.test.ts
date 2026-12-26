import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import ExcelJS from 'exceljs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import { cancelOrder, confirmOrder, createOrder } from './orderService'
import { ORDER_DRAFT_BANNER } from './workbook'
import { defaultOrderExcelName, exportCustomerOrderExcel } from './orderExport'

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-order-export-'))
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

function seedModel(input: { modelCode: string }) {
  seq += 1
  const modelId = `model-${seq}`
  db.prepare(
    `INSERT INTO tower_models (id, model_code, norm_key, status, note, created_at, updated_at)
     VALUES (?, ?, ?, 'active', NULL, ?, ?)`
  ).run(modelId, input.modelCode, input.modelCode.toUpperCase(), NOW, NOW)
  const cardId = `card-${seq}`
  db.prepare(
    `INSERT INTO material_cards (id, tower_model, kind, model_id, note, created_at, updated_at)
     VALUES (?, ?, 'closed', ?, NULL, ?, ?)`
  ).run(cardId, input.modelCode, modelId, NOW, NOW)
  const addMaterial = (row: { category: string; spec: string; unit: string; qtyPerTower: number }) => {
    seq += 1
    db.prepare(
      `INSERT INTO materials (id, category, tower_model, name, spec, unit, qty_per_tower,
                              qty_blank_confirmed, card_id, model_id, sort_order, source, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, 'manual', NULL, ?, ?)`
    ).run(`mat-${seq}`, row.category, input.modelCode, row.category, row.spec, row.unit, row.qtyPerTower, cardId, modelId, NOW, NOW)
  }
  return { modelId, addMaterial }
}

function workbookText(workbook: ExcelJS.Workbook): string {
  const parts: string[] = []
  workbook.eachSheet((sheet) => {
    sheet.eachRow((row) => {
      const values = Array.isArray(row.values) ? row.values : []
      for (const value of values) {
        if (value !== null && value !== undefined) parts.push(String(value))
      }
    })
  })
  return parts.join('|')
}

describe('P4 客户订单 Excel 导出（只写 Excel，不复制工程文件）', () => {
  it('导出复用采购清单模板：含客户/型号/台数/分组物料/人工调整备注，输出目录不多出文件', async () => {
    const seed = seedModel({ modelCode: 'KBL-100T' })
    seed.addMaterial({ category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 6 })
    seed.addMaterial({ category: '板件', spec: '1000×1000×2', unit: '件', qtyPerTower: 4 })

    const draft = await createOrder({ customerName: '无锡测试客户', note: '月底交付', modelId: seed.modelId, towerQty: 2 })
    const firstRowId = draft.calculation.base.rows.find((row) => row.spec === '6×L-100')!.rowId
    const order = await createOrder({
      customerName: '无锡测试客户',
      note: '月底交付',
      modelId: seed.modelId,
      towerQty: 2,
      adjustments: {
        qtyEdits: { [firstRowId]: 15 },
        removedRowIds: [],
        addedRows: [{ id: 'manual-1', category: '弯头', spec: 'DN80', unit: '件', qty: 3, note: '现场加装' }]
      }
    })
    const outDir = path.join(dir, '导出')
    mkdirSync(outDir, { recursive: true })
    const target = path.join(outDir, defaultOrderExcelName(order))
    const saved = await exportCustomerOrderExcel(order.order.id, target)
    expect(saved).toBe(target)
    expect(existsSync(target)).toBe(true)
    // 只写出一个 xlsx，没有复制任何工程文件，也没有残留临时文件
    expect(readdirSync(outDir)).toEqual([path.basename(target)])

    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(readFileSync(target) as unknown as ArrayBuffer)
    const text = workbookText(workbook)
    // 模板沿用旧采购单：客户名显示为拼音
    expect(text).toContain('WUXICESHIKEHU')
    expect(text).toContain('KBL-100T')
    expect(text).toContain('6×L-100')
    expect(text).toContain('1000×1000×2')
    expect(text).toContain('冷却器')
    expect(text).toContain('板件')
    expect(text).toContain('弯头')
    expect(text).toContain('DN80')
    expect(text).toContain('月底交付')
    expect(text).toContain('人工调整')
    // 人工改过数量的行导出调整后数量 15，而不是系统值 12
    expect(text).toContain('15')
    expect(defaultOrderExcelName(order)).toBe('KBL-100T-2台-无锡测试客户-采购清单.xlsx')
    // 草稿单文件导出必须带标注（随文件走）
    expect(text).toContain(ORDER_DRAFT_BANNER)
  })

  it('草稿/已取消 Excel 带草稿标注行与页眉，已确认不加', async () => {
    const seed = seedModel({ modelCode: 'KBL-100T' })
    seed.addMaterial({ category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 6 })
    const outDir = path.join(dir, '导出')
    mkdirSync(outDir, { recursive: true })

    const loadSheet = async (target: string) => {
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(readFileSync(target) as unknown as ArrayBuffer)
      return { workbook, sheet: workbook.worksheets[0] }
    }

    const draft = await createOrder({ customerName: '客户甲', modelId: seed.modelId, towerQty: 1 })
    const draftTarget = path.join(outDir, 'draft.xlsx')
    await exportCustomerOrderExcel(draft.order.id, draftTarget)
    const draftLoaded = await loadSheet(draftTarget)
    expect(String(draftLoaded.sheet.getCell('A1').value)).toContain(ORDER_DRAFT_BANNER)
    expect(String(draftLoaded.sheet.headerFooter?.oddHeader ?? '')).toContain(ORDER_DRAFT_BANNER)
    expect(workbookText(draftLoaded.workbook)).toContain('冷却塔订单配置表')

    const cancelled = cancelOrder(draft.order.id)
    expect(cancelled.order.status).toBe('cancelled')
    const cancelledTarget = path.join(outDir, 'cancelled.xlsx')
    await exportCustomerOrderExcel(draft.order.id, cancelledTarget)
    const cancelledLoaded = await loadSheet(cancelledTarget)
    expect(String(cancelledLoaded.sheet.getCell('A1').value)).toContain('已取消')
    expect(String(cancelledLoaded.sheet.getCell('A1').value)).toContain(ORDER_DRAFT_BANNER)

    const confirmedDraft = await createOrder({ customerName: '客户乙', modelId: seed.modelId, towerQty: 1 })
    confirmOrder(confirmedDraft.order.id)
    const confirmedTarget = path.join(outDir, 'confirmed.xlsx')
    await exportCustomerOrderExcel(confirmedDraft.order.id, confirmedTarget)
    const confirmedLoaded = await loadSheet(confirmedTarget)
    expect(String(confirmedLoaded.sheet.getCell('A1').value)).toBe('冷却塔订单配置表')
    expect(workbookText(confirmedLoaded.workbook)).not.toContain(ORDER_DRAFT_BANNER)
    expect(String(confirmedLoaded.sheet.headerFooter?.oddHeader ?? '')).not.toContain(ORDER_DRAFT_BANNER)
  })
})