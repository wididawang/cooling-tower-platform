import path from 'path'
import os from 'os'
import { mkdtempSync, rmSync } from 'fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import { flattenTowerModels, parseChineseNumber, parseModelQty } from '@shared/modelQty'
import { createInventoryItem } from '@features/inventory/main/inventoryRepo'
import * as closure from './closureRepo'
import { pageArchivedRecords, listArchivedRecords } from './archiveRepo'
import { computeBomKit } from './bomKitRepo'
import { getDashboardPrefs, saveDashboardPrefs } from './prefsRepo'

let dir: string
let db: ShimDb
const at = (day: number, hour = 9): Date => new Date(2026, 11, day, hour, 0, 0, 0)

function seedProject(id = 'p1', code = 'KBL-350T-2026-12-18', towerGroups: string | null = null, towerType: string | null = 'KBL-350T'): void {
  db.prepare(
    `INSERT INTO projects (id, code, name, customer, tower_type, tower_groups, status, remark, created_at, updated_at)
     VALUES (?, ?, '测试项目', '科尔德', ?, ?, '设计中', null, ?, ?)`
  ).run(id, code, towerType, towerGroups, at(10).toISOString(), at(10).toISOString())
}

function seedMaterial(towerModel: string, name: string, spec: string, unit: string, qtyPerTower: number): void {
  db.prepare(
    `INSERT INTO materials (id, category, tower_model, name, spec, unit, qty_per_tower, created_at, updated_at)
     VALUES (?, '板件', ?, ?, ?, ?, ?, ?, ?)`
  ).run(`m-${towerModel}-${spec}-${name}`, towerModel, name, spec, unit, qtyPerTower, at(10).toISOString(), at(10).toISOString())
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-v17-'))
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

describe('塔型台数解析', () => {
  it('认中文台数和阿拉伯数字台数', () => {
    expect(parseChineseNumber('五')).toBe(5)
    expect(parseChineseNumber('十')).toBe(10)
    expect(parseChineseNumber('十二')).toBe(12)
    expect(parseChineseNumber('二十')).toBe(20)
    expect(parseChineseNumber('两')).toBe(2)
    expect(parseChineseNumber('7')).toBe(7)
    expect(parseChineseNumber('面')).toBeNull()

    expect(parseModelQty('KBL-500T五台')).toEqual({ model: 'KBL-500T', qty: 5 })
    expect(parseModelQty('KBL-300T 2台')).toEqual({ model: 'KBL-300T', qty: 2 })
    // 结尾不是「台」的括号说明原样当型号，台数按 1
    expect(parseModelQty('KBL-350T（6组冷却器）')).toEqual({ model: 'KBL-350T（6组冷却器）', qty: 1 })
  })

  it('塔型组和塔型文字都能合并同型号台数', () => {
    const fromGroups = flattenTowerModels([{ models: ['KBL-500T五台', 'KBL-500T2台', 'KBL-300T一台'] }], null)
    expect(fromGroups).toEqual([
      { model: 'KBL-500T', qty: 7 },
      { model: 'KBL-300T', qty: 1 }
    ])
    const fromText = flattenTowerModels(null, 'KBL-300T一台 / KBL-400T一台 / KBL-500T五台')
    expect(fromText.map((item) => item.qty)).toEqual([1, 1, 5])
  })
})

describe('真实 BOM 齐套', () => {
  it('按塔型台数算需求，扣他项预留后给出缺口', () => {
    seedProject('p1', 'KBL-350T-2026-12-18', JSON.stringify([{ kind: 'closed', label: '闭式塔', models: ['KBL-350T五台'] }]), null)
    seedProject('p2', 'KBL-350T-OTHER')
    seedMaterial('KBL-350T', '换热管', 'Φ16', '根', 2)
    seedMaterial('KBL-350T', '风机', '3kW', '台', 1)
    const tube = createInventoryItem({ name: '换热管', spec: 'Φ16', unit: '根', qty: 10 })
    createInventoryItem({ name: '风机', spec: '3kW', unit: '台', qty: 8 })
    closure.createReservation({ itemId: tube.id, projectId: 'p2', qty: 4 }, at(11))

    const result = computeBomKit('p1')
    expect(result.models).toEqual([{ model: 'KBL-350T', qty: 5 }])
    expect(result.lineCount).toBe(2)
    const tubeLine = result.lines.find((line) => line.name === '换热管')!
    expect(tubeLine.required).toBe(10)
    expect(tubeLine.stock).toBe(10)
    expect(tubeLine.reservedOthers).toBe(4)
    expect(tubeLine.available).toBe(6)
    expect(tubeLine.shortage).toBe(4)
    const fanLine = result.lines.find((line) => line.name === '风机')!
    expect(fanLine.shortage).toBe(0)
    expect(result.shortageLines).toBe(1)
    // 缺口大的排前面
    expect(result.lines[0].name).toBe('换热管')
  })

  it('本项目预留算回可用量；材料库没单台用量时单独提示', () => {
    seedProject('p1', 'KBL-350T-2026-12-18', null, 'KBL-350T 2台')
    seedMaterial('KBL-350T', '换热管', 'Φ16', '根', 3)
    const tube = createInventoryItem({ name: '换热管', spec: 'Φ16', unit: '根', qty: 5 })
    closure.createReservation({ itemId: tube.id, projectId: 'p1', qty: 4 }, at(11))

    const result = computeBomKit('p1')
    const line = result.lines[0]
    expect(line.required).toBe(6)
    expect(line.reservedOwn).toBe(4)
    expect(line.available).toBe(9)
    expect(line.shortage).toBe(0)

    seedProject('p3', 'KBL-999T-2026-12-18', null, 'KBL-999T')
    expect(() => computeBomKit('p3')).toThrow('没有单台用料')

    seedProject('p4', 'KBL-000T-2026-12-18', null, null)
    expect(() => computeBomKit('p4')).toThrow('还没填塔型')
  })

  it('材料库型号带括号说明时也能匹配', () => {
    seedProject('p1', 'KBL-500T-2026-12-18', null, 'KBL-500T五台')
    seedMaterial('KBL-500T（6组冷却器）', '冷却器', 'Φ25*5040', '根', 6)
    createInventoryItem({ name: '冷却器', spec: 'Φ25*5040', unit: '根', qty: 20 })

    const result = computeBomKit('p1')
    expect(result.missingModels).toEqual([])
    expect(result.lines).toHaveLength(1)
    expect(result.lines[0].required).toBe(30)
    expect(result.lines[0].shortage).toBe(10)
  })
})

describe('归档分页', () => {
  it('按类型计数、关键字过滤并分页', () => {
    const now = at(12).toISOString()
    const insert = db.prepare(
      `INSERT INTO suppliers (id, name, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?)`
    )
    insert.run('s1', '甲公司', now, now, at(12).toISOString())
    insert.run('s2', '乙公司', now, now, at(13).toISOString())
    insert.run('s3', '丙公司', now, now, null)

    const all = pageArchivedRecords()
    expect(all.total).toBe(2)
    expect(all.items.length).toBe(2)
    expect(all.typeCounts).toEqual([{ entityType: 'supplier', typeLabel: '供应商', count: 2 }])
    // 新的在前
    expect(all.items[0].id).toBe('s2')

    const filtered = pageArchivedRecords({ keyword: '甲' })
    expect(filtered.total).toBe(1)
    expect(filtered.items[0].title).toBe('甲公司')

    const beyond = pageArchivedRecords({ page: 3, pageSize: 10 })
    expect(beyond.total).toBe(2)
    expect(beyond.items.length).toBe(0)

    expect(listArchivedRecords('supplier').length).toBe(2)
  })
})

describe('工作台偏好', () => {
  it('默认全部显示，保存后能读回，非法值被清掉', () => {
    expect(getDashboardPrefs()).toEqual({ preset: 'all', hidden: {} })
    const saved = saveDashboardPrefs({ preset: 'purchase', hidden: { kpis: true, bottom: false } })
    expect(saved.preset).toBe('purchase')
    expect(saved.hidden).toEqual({ kpis: true })
    expect(getDashboardPrefs()).toEqual({ preset: 'purchase', hidden: { kpis: true } })

    const fallback = saveDashboardPrefs({ preset: '不存在的岗位' })
    expect(fallback.preset).toBe('all')
    expect(fallback.hidden).toEqual({ kpis: true })
  })
})

describe('客户需求转项目', () => {
  it('回填项目并把需求置为已确认', () => {
    seedProject('p2', 'KBL-300T-2026-12-18')
    const requirement = closure.saveRequirement({ customerName: '客户A', title: '要 300T 塔' }, at(12))
    expect(requirement.projectId).toBeNull()
    expect(requirement.status).toBe('pending')

    const linked = closure.linkRequirementProject(requirement.id, 'p2', at(12))
    expect(linked.projectId).toBe('p2')
    expect(linked.projectCode).toBe('KBL-300T-2026-12-18')
    expect(linked.status).toBe('confirmed')
    expect(() => closure.linkRequirementProject(requirement.id, 'missing')).toThrow('项目不存在')
  })
})