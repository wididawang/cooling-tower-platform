import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CoolingProductSaveInput } from '@features/products/types'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import { buildDashboardOverview, searchGlobal } from './dashboardRepo'
import * as productRepo from '@features/products/main/productRepo'
import * as docRepo from '@features/documents/main/documentsRepo'

let dir: string
let db: ShimDb
let docA: string
let docB: string

function insertProject(row: { id: string; code: string; name: string; customer?: string; contractNo?: string; status: string; updatedAt: string; deletedAt?: string | null }): void {
  db.prepare(
    `INSERT INTO projects (id, code, name, customer, contract_no, tower_type, status, deleted_at, created_at, updated_at)
     VALUES (@id, @code, @name, @customer, @contractNo, '闭式冷却塔', @status, @deletedAt, @updatedAt, @updatedAt)`
  ).run({
    id: row.id,
    code: row.code,
    name: row.name,
    customer: row.customer ?? null,
    contractNo: row.contractNo ?? null,
    status: row.status,
    deletedAt: row.deletedAt ?? null,
    updatedAt: row.updatedAt
  })
}

function product(partial: Partial<CoolingProductSaveInput>): CoolingProductSaveInput {
  return {
    productCode: 'KLD-CCT-10-100T',
    modelLabel: '10#',
    category: '闭式横流塔',
    series: '闭式横流塔',
    productName: '闭式横流塔 10# 100T',
    nominalTonnage: 100,
    coolingCapacity: '100m³/h',
    coilGroupCount: null,
    coilDiameterMm: null,
    longPipeLengthMm: null,
    shortPipeLengthMm: null,
    coilPipeCount: null,
    singleRowPipeCount: null,
    elbowSpec: null,
    elbowCount: null,
    longHeatAreaM2: null,
    shortHeatAreaM2: null,
    elbowHeatAreaM2: null,
    actualTotalHeatAreaM2: 102.5,
    actualAreaPerTonM2: null,
    formulaHeatAreaM2: null,
    outerDimensions: null,
    auxiliaryDimensions: null,
    sprayPump: null,
    fan: null,
    fillerDimensions: null,
    fillerQuantity: null,
    sprayHeadCount: null,
    pvcBoardDimensions: null,
    pvcBoardQuantity: null,
    note: null,
    ...partial
  }
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-dash-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  db.prepare('DELETE FROM cooling_products').run()
  holder.db = db
  docA = path.join(dir, 'KEDK-500T 外形图.pdf')
  docB = path.join(dir, 'KBL 总装图.pdf')
  writeFileSync(docA, 'doc-a')
  writeFileSync(docB, 'doc-b')

  // 项目：2 个在用/已交付 + 1 个软删除（不应计入）
  insertProject({ id: 'p1', code: 'KLDE-2612-01', name: '菲律宾 KBL-350T 项目', customer: '广州憬裕', contractNo: 'HT-2026-186', status: '设计中', updatedAt: '2026-12-10T08:00:00.000Z' })
  insertProject({ id: 'p2', code: 'KLDE-2612-02', name: '无锡 KEDK-500T 项目', customer: '无锡客户', status: '已交付', updatedAt: '2026-12-12T08:00:00.000Z' })
  insertProject({ id: 'p3', code: 'KLDE-2612-03', name: '已暂停项目', status: '已暂停', updatedAt: '2026-12-11T08:00:00.000Z' })
  insertProject({ id: 'p4', code: 'KLDE-2612-04', name: '已删除 KBL 项目', status: '设计中', updatedAt: '2026-12-13T08:00:00.000Z', deletedAt: '2026-12-13T09:00:00.000Z' })

  // 产品：闭塔 2 个（其中 1 个停用）+ 开塔 1 个
  productRepo.saveCoolingProduct(product({ productCode: 'KLD-CCT-10-100T', modelLabel: '10#', nominalTonnage: 100 }))
  productRepo.saveCoolingProduct(product({ productCode: 'KLD-CCT-40-450T', modelLabel: '40#', nominalTonnage: 450, productName: '闭式横流塔 40# 450T' }))
  productRepo.setCoolingProductStatus('KLD-CCT-40-450T', 'disabled')
  productRepo.saveCoolingProduct(
    product({
      productCode: 'KLD-CCT-KEDK-500T',
      modelLabel: 'KEDK-500T',
      category: '开式冷却塔',
      series: '开式冷却塔',
      productName: '开式冷却塔 KEDK-500T 500T',
      nominalTonnage: 500,
      note: '开塔主推'
    })
  )

  // 技术档案：1 个有效且存在，1 个原文件缺失
  docRepo.saveDocument(
    {
      docCode: 'KLD-DWG-KEDK-500T',
      title: 'KEDK-500T 外形图',
      category: '设计图纸',
      productModel: 'KEDK-500T',
      projectId: null,
      filePath: docA,
      version: 'V1.0',
      status: 'valid',
      docDate: null,
      source: '本机归档',
      owner: null,
      note: null
    },
    { ext: 'pdf', size: 5 }
  )
  docRepo.saveDocument(
    {
      docCode: null,
      title: 'KBL 总装图（缺失）',
      category: '其他资料',
      productModel: 'KBL-350T',
      projectId: null,
      filePath: docB,
      version: null,
      status: 'void',
      docDate: null,
      source: '本机归档',
      owner: null,
      note: null
    },
    { ext: 'pdf', size: 3 }
  )
  // 登记后把原文件删掉，模拟“档案在、原文件缺失”
  unlinkSync(docB)

  // 资料索引（只读扫描表）
  const insertLib = db.prepare(
    `INSERT INTO library_files (path, dir, name, ext, size_bytes, modified_at, category, scanned_at, summary)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  insertLib.run('G:\\lc\\KBL-350T 图纸.dwg', 'G:\\lc\\图纸', 'KBL-350T 图纸.dwg', 'dwg', 1024, '2026-12-01T00:00:00.000Z', 'closed', '2026-12-15T00:00:00.000Z', '闭塔总装')
  insertLib.run('G:\\lc\\KEDK 样本.pdf', 'G:\\lc\\样本', 'KEDK 样本.pdf', 'pdf', 2048, '2026-12-02T00:00:00.000Z', 'open', '2026-12-15T00:00:00.000Z', null)

  // 采购订单（1 个有效 + 1 个软删除）、物料
  const insertOrder = db.prepare(
    `INSERT INTO purchase_orders (id, code, model, customer, tower_qty, status, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)`
  )
  insertOrder.run('o1', 'PO-2612-01', 'KBL-350T', '广州憬裕', 'draft', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z', null)
  insertOrder.run('o2', 'PO-2612-02', 'KEDK-500T', '无锡客户', 'draft', '2026-12-11T00:00:00.000Z', '2026-12-11T00:00:00.000Z', '2026-12-12T00:00:00.000Z')
  db.prepare(
    `INSERT INTO materials (id, category, tower_model, name, spec, unit, created_at, updated_at)
     VALUES ('m1', '风机', 'KBL-350T', '轴流风机', '5.5kW', '台', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`
  ).run()
})

afterEach(() => {
  holder.db = null
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('首页总览（真实数据库统计）', () => {
  it('项目/产品/档案/索引/采购/物料统计与来源一致，软删除数据被排除', () => {
    const overview = buildDashboardOverview()
    expect(overview.generatedAt).toBeTruthy()

    expect(overview.projects.total).toBe(3)
    expect(overview.projects.deliveredCount).toBe(1)
    expect(overview.projects.activeCount).toBe(1)
    expect(overview.projects.byStatus).toEqual(
      expect.arrayContaining([
        { status: '设计中', count: 1 },
        { status: '已交付', count: 1 },
        { status: '已暂停', count: 1 }
      ])
    )
    expect(overview.projects.recent.map((item) => item.id)).toEqual(['p2', 'p3', 'p1'])
    expect(overview.projects.recent[0]).toMatchObject({ code: 'KLDE-2612-02', towerType: '闭式冷却塔' })

    expect(overview.products).toMatchObject({ total: 3, active: 2, disabled: 1 })
    expect(overview.products.series).toEqual(
      expect.arrayContaining([
        { name: '闭式横流塔', total: 2, active: 1 },
        { name: '开式冷却塔', total: 1, active: 1 }
      ])
    )
    expect(overview.products.recent).toHaveLength(3)

    expect(overview.documents).toMatchObject({ total: 2, valid: 1, void: 1, missing: 1 })
    expect(overview.documents.byCategory).toEqual(
      expect.arrayContaining([
        { name: '设计图纸', count: 1 },
        { name: '其他资料', count: 1 }
      ])
    )
    expect(overview.documents.recent.find((item) => item.title === 'KEDK-500T 外形图')).toMatchObject({ fileExists: true, fileExt: 'pdf' })
    expect(overview.documents.recent.find((item) => item.title === 'KBL 总装图（缺失）')).toMatchObject({ fileExists: false, status: 'void' })

    expect(overview.library).toEqual({
      totalFiles: 2,
      extracted: 1,
      lastScanAt: '2026-12-15T00:00:00.000Z',
      closed: 1,
      open: 1,
      other: 0
    })
    expect(overview.purchase.total).toBe(1)
    expect(overview.purchase.recent.map((item) => item.code)).toEqual(['PO-2612-01'])
    expect(overview.materials.total).toBe(1)
    expect(overview.backups).toMatchObject({ count: 0, latestAt: null })
  })

  it('空库：所有指标为 0 / 空列表，不出现演示数字', () => {
    for (const table of ['projects', 'cooling_products', 'technical_documents', 'library_files', 'purchase_orders', 'materials']) {
      db.prepare(`DELETE FROM ${table}`).run()
    }
    const overview = buildDashboardOverview()
    expect(overview.projects).toMatchObject({ total: 0, activeCount: 0, deliveredCount: 0, byStatus: [], recent: [] })
    expect(overview.products).toMatchObject({ total: 0, active: 0, disabled: 0, series: [], recent: [] })
    expect(overview.documents).toMatchObject({ total: 0, valid: 0, void: 0, missing: 0, byCategory: [], recent: [] })
    expect(overview.library).toMatchObject({ totalFiles: 0, extracted: 0, lastScanAt: null, closed: 0, open: 0, other: 0 })
    expect(overview.purchase).toMatchObject({ total: 0, recent: [] })
    expect(overview.materials.total).toBe(0)
  })
})

describe('顶部全局搜索', () => {
  it('空关键字返回空结果', () => {
    expect(searchGlobal('   ')).toEqual({ keyword: '', total: 0, groups: [] })
  })

  it('跨项目 / 产品 / 技术文档 / 资料索引分组命中，并给出可跳转路由', () => {
    const result = searchGlobal('KBL')
    expect(result.total).toBe(3)
    expect(result.groups.map((group) => group.group)).toEqual(['project', 'document', 'library'])

    const project = result.groups.find((group) => group.group === 'project')
    expect(project?.items.map((item) => item.id)).toEqual(['p1'])
    expect(project?.items[0]).toMatchObject({ title: 'KLDE-2612-01 菲律宾 KBL-350T 项目', subtitle: '广州憬裕 · 设计中', route: '/projects/p1' })
    expect(project?.items.some((item) => item.id === 'p4')).toBe(false)

    const document = result.groups.find((group) => group.group === 'document')
    expect(document?.items.map((item) => item.title)).toEqual(['KBL 总装图（缺失）'])
    expect(document?.items[0]?.route).toMatch(/^\/library\?tab=docs&doc=\d+$/)
    expect(document?.items[0]?.subtitle).toContain('已作废')

    const library = result.groups.find((group) => group.group === 'library')
    expect(library?.items.map((item) => item.title)).toEqual(['KBL-350T 图纸.dwg'])
    expect(library?.items[0]?.route).toBe('/library?tab=index&q=KBL')
  })

  it('按型号 / 系列 / 摘要等不同字段检索', () => {
    const kedk = searchGlobal('KEDK-500T')
    expect(kedk.groups.map((group) => group.group)).toEqual(['project', 'product', 'document'])
    expect(kedk.total).toBe(3)
    const product = kedk.groups.find((group) => group.group === 'product')
    expect(product?.items.map((item) => item.id)).toEqual(['KLD-CCT-KEDK-500T'])
    expect(product?.items[0]?.route).toBe('/products?code=KLD-CCT-KEDK-500T')
    expect(product?.items[0]?.subtitle).toContain('开式冷却塔')

    const series = searchGlobal('开式冷却塔')
    expect(series.groups.map((group) => group.group)).toEqual(['product'])
    expect(series.groups[0]?.items[0]).toMatchObject({ id: 'KLD-CCT-KEDK-500T' })

    const note = searchGlobal('开塔主推')
    expect(note.groups.map((group) => group.group)).toEqual(['product'])

    const summary = searchGlobal('闭塔总装')
    expect(summary.groups.map((group) => group.group)).toEqual(['library'])
    expect(summary.groups[0]?.items[0]?.route).toBe('/library?tab=index&q=' + encodeURIComponent('闭塔总装'))

    expect(searchGlobal('不存在的关键字XYZ')).toEqual({ keyword: '不存在的关键字XYZ', total: 0, groups: [] })
  })

  it('LIKE 通配符被转义：搜索 % 不会命中全部记录', () => {
    expect(searchGlobal('%').total).toBe(0)
    expect(searchGlobal('_').total).toBe(0)
  })
})