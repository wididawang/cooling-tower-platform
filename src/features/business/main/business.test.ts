import path from 'path'
import os from 'os'
import { mkdtempSync, rmSync } from 'fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import { createTask, removeTask } from '@features/workcenter/main/tasksRepo'
import { createInventoryItem, listInventoryMovements } from '@features/inventory/main/inventoryRepo'
import * as notifications from './notificationsRepo'
import * as favorites from './favoritesRepo'
import * as closure from './closureRepo'
import * as reports from './reportsRepo'
import * as assistant from './assistantRepo'

let dir: string
let db: ShimDb
const at = (day: number, hour = 9): Date => new Date(2026, 11, day, hour, 0, 0, 0)

function seedProject(id = 'p1', code = 'PRJ-001', name = '菲律宾 KBL-350T 项目'): void {
  db.prepare(
    "INSERT INTO projects (id, code, name, customer, tower_type, status, remark, created_at, updated_at) VALUES (?, ?, ?, '科尔德', 'KBL-350T', '设计中', ?, ?, ?)"
  ).run(id, code, name, '测试项目', at(10).toISOString(), at(10).toISOString())
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-business-'))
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

describe('通知中心', () => {
  it('规则同步可重复执行并按 dedupe 去重，已读/稍后提醒/静音可用', () => {
    const task = createTask({ title: '逾期任务', dueAt: at(17, 9).toISOString() }, at(16))
    const first = notifications.syncNotifications(at(18, 10))
    expect(first.created).toBeGreaterThanOrEqual(1)
    const second = notifications.syncNotifications(at(18, 10))
    expect(second.created).toBe(0)
    const list = notifications.listNotifications({ status: 'unread' }, at(18, 10))
    const hit = list.find((item) => item.sourceRef === task.id)
    expect(hit).toBeDefined()
    expect(hit?.title).toContain('逾期任务')
    expect(hit?.route).toBe(`/tasks?focus=${encodeURIComponent(task.id)}`)

    const read = notifications.setNotificationRead(hit!.id, true, at(18, 10))
    expect(read.isRead).toBe(true)
    const muted = notifications.setNotificationMuted(hit!.id, true, at(18, 10))
    expect(muted.muted).toBe(true)
    expect(notifications.listNotifications({ status: 'unread' }, at(18, 10)).some((item) => item.id === hit!.id)).toBe(false)
    const snoozed = notifications.snoozeNotification(hit!.id, 24, at(18, 10))
    expect(snoozed.snoozedUntil).toBe(at(19, 10).toISOString())
    expect(() => notifications.snoozeNotification(hit!.id, 0)).toThrow('稍后提醒')
  })

  it('源任务删除后通知标记失效，不保留死链接', () => {
    const task = createTask({ title: '待删除任务', dueAt: at(17, 9).toISOString() }, at(16))
    notifications.syncNotifications(at(18, 10))
    const hit = notifications.listNotifications({ status: 'all' }, at(18, 10)).find((item) => item.sourceRef === task.id)
    expect(hit).toBeDefined()
    removeTask(task.id)
    notifications.refreshNotificationValidity()
    const invalid = notifications.listNotifications({ status: 'invalid' }, at(18, 10))
    expect(invalid.some((item) => item.id === hit!.id)).toBe(true)
  })
})

describe('收藏与最近访问', () => {
  it('收藏可切换，最近访问去重并更新标题', () => {
    seedProject()
    const input = { entityType: 'project', entityId: 'p1', title: '菲律宾 KBL-350T 项目', route: '/projects/p1' }
    expect(favorites.toggleFavorite(input, at(18, 9)).active).toBe(true)
    expect(favorites.listFavorites()).toHaveLength(1)
    expect(favorites.toggleFavorite(input, at(18, 10)).active).toBe(false)
    expect(favorites.listFavorites()).toHaveLength(0)

    favorites.recordRecentView(input, at(18, 9))
    favorites.recordRecentView({ ...input, title: '新标题' }, at(18, 11))
    const recent = favorites.listRecentViews()
    expect(recent).toHaveLength(1)
    expect(recent[0]).toMatchObject({ title: '新标题', viewedAt: at(18, 11).toISOString() })
  })
})

describe('P6-1 项目里程碑与交付', () => {
  it('里程碑保存、生成任务幂等、交付清单状态可控', () => {
    seedProject()
    const m = closure.saveMilestone({ projectId: 'p1', title: '图纸会签', dueDate: '2026-12-25', status: 'in_progress', progress: 40 }, at(18, 9))
    expect(m.projectCode).toBe('PRJ-001')
    const first = closure.generateTaskFromMilestone(m.id, at(18, 10))
    const second = closure.generateTaskFromMilestone(m.id, at(18, 11))
    expect(second.taskId).toBe(first.taskId)
    const task = db.prepare('SELECT title, task_type, project_id, priority FROM tasks WHERE id = ?').get(first.taskId) as {
      title: string
      task_type: string
      project_id: string
      priority: string
    }
    expect(task.title).toContain('图纸会签')
    expect(task.task_type).toBe('project')
    expect(task.priority).toBe('medium')

    const d = closure.saveDeliverable({ projectId: 'p1', title: '竣工资料', status: 'ready' }, at(18, 9))
    expect(d.status).toBe('ready')
    const updated = closure.saveDeliverable({ id: d.id, projectId: 'p1', title: '竣工资料', status: 'delivered' }, at(18, 10))
    expect(updated.status).toBe('delivered')
    closure.removeDeliverable(d.id)
    expect(closure.listDeliverables('p1')).toHaveLength(0)
  })
})

describe('P6-2 供应商、报价与采购跟踪', () => {
  it('报价空单价保持 null，选中互斥，采购到货累计并校验超收', () => {
    seedProject()
    const s1 = closure.saveSupplier({ name: '无锡电机厂', contact: '张工' }, at(18, 9))
    const s2 = closure.saveSupplier({ name: '常州电机厂' }, at(18, 9))
    expect(() => closure.saveSupplier({ name: '无锡电机厂' })).toThrow('同名')

    const q1 = closure.saveQuote({ supplierId: s1.id, projectId: 'p1', materialName: '电机', spec: '7.5kW', qty: 2, unitPrice: 1200 }, at(18, 9))
    const q2 = closure.saveQuote({ supplierId: s2.id, projectId: 'p1', materialName: '电机', spec: '7.5kW', qty: 2 }, at(18, 9))
    expect(q1.totalPrice).toBe(2400)
    expect(q2.totalPrice).toBeNull()
    closure.selectQuote(q1.id, true, at(18, 10))
    closure.selectQuote(q2.id, true, at(18, 11))
    const quotes = closure.listQuotes({ projectId: 'p1' })
    expect(quotes.filter((q) => q.isSelected).map((q) => q.id)).toEqual([q2.id])

    const t = closure.savePurchaseTracking({ supplierId: s1.id, projectId: 'p1', materialName: '电机', orderedQty: 3, expectedDate: '2026-12-30' }, at(18, 9))
    expect(t.status).toBe('pending')
    const partial = closure.receivePurchaseTracking(t.id, 1, at(18, 10))
    expect(partial.receivedQty).toBe(1)
    expect(partial.status).toBe('partial')
    const done = closure.receivePurchaseTracking(t.id, 2, at(18, 11))
    expect(done.status).toBe('received')
    expect(() => closure.receivePurchaseTracking(t.id, 1, at(18, 12))).toThrow('超过订购数量')
  })
})

describe('P6-3 库存安全、预留、盘点、齐套', () => {
  it('安全量低库存提示、预留占用可用量、盘点走原库存调整流水', () => {
    seedProject()
    const item = createInventoryItem({ name: '填料', spec: 'PVC 750x500', unit: '片', qty: 10 })
    closure.setInventorySafety({ itemId: item.id, safetyQty: 8, location: 'A-01' }, at(18, 9))
    expect(closure.listInventorySafety()[0]).toMatchObject({ lowStock: false, safetyQty: 8 })
    closure.setInventorySafety({ itemId: item.id, safetyQty: 12 }, at(18, 9))
    expect(closure.listInventorySafety()[0]?.lowStock).toBe(true)

    const r = closure.createReservation({ itemId: item.id, projectId: 'p1', qty: 4 }, at(18, 10))
    expect(r.status).toBe('active')
    expect(() => closure.createReservation({ itemId: item.id, projectId: 'p1', qty: 7 }, at(18, 10))).toThrow('可用库存')
    expect(closure.listKitProjects()[0]).toMatchObject({ projectId: 'p1', reservedCount: 1, shortageCount: 0 })
    closure.setReservationStatus(r.id, 'released', at(18, 11))
    expect(closure.listReservations()[0]?.status).toBe('released')

    const before = listInventoryMovements(item.id).length
    const st = closure.createStocktake({ itemId: item.id, countedQty: 8, note: '月末盘点' }, at(18, 12))
    expect(st.diffQty).toBe(-2)
    expect(listInventoryMovements(item.id).length).toBe(before + 1)
    const row = db.prepare('SELECT qty FROM inventory_items WHERE id = ?').get(item.id) as { qty: number }
    expect(row.qty).toBe(8)
  })
})

describe('P6-4 客户需求 / P6-5 质量 / P6-6 售后', () => {
  it('需求状态流转、质量整改复验关闭写事件、售后工单与回访', () => {
    seedProject()
    const req = closure.saveRequirement({ customerName: '科尔德', projectId: 'p1', title: '噪声要求 ≤75dB', pendingParams: '风机型号' }, at(18, 9))
    expect(req.status).toBe('pending')
    expect(closure.setRequirementStatus(req.id, 'reviewing', at(18, 10)).status).toBe('reviewing')

    const qi = closure.saveQualityInspection({ projectId: 'p1', title: '焊缝外观检查', plannedDate: '2026-12-20' }, at(18, 9))
    closure.setQualityStatus(qi.id, 'in_progress', '开始', at(18, 10))
    closure.setQualityStatus(qi.id, 'failed', '有气孔', at(18, 11))
    closure.setQualityStatus(qi.id, 'rectifying', '返修', at(18, 12))
    closure.setQualityStatus(qi.id, 'rechecking', '提交复验', at(18, 13))
    closure.setQualityStatus(qi.id, 'closed', '复验合格', at(18, 14))
    expect(closure.listQualityInspections()[0]?.status).toBe('closed')
    expect(closure.listQualityEvents(qi.id).length).toBe(6)

    const eq = closure.saveEquipment({ customerName: '科尔德', projectId: 'p1', productCode: 'KBL-350T', serialNo: 'SN-001' }, at(18, 9))
    const wo = closure.saveWorkOrder({ equipmentId: eq.id, title: '风机异响', technician: '李工', revisitDue: '2026-12-30' }, at(18, 10))
    closure.setWorkOrderStatus(wo.id, 'reviewing', '维修完成', at(18, 11))
    expect(closure.listWorkOrders()[0]?.status).toBe('reviewing')
    expect(closure.listWorkOrderEvents(wo.id).length).toBe(2)
  })
})

describe('P6-7 报表中心 & P6-8 AI 助手', () => {
  it('报表汇总来自真实表，导出不触碰业务表', () => {
    seedProject()
    const eq = closure.saveEquipment({ customerName: '科尔德', projectId: 'p1' }, at(18, 9))
    closure.saveWorkOrder({ equipmentId: eq.id, title: '回访工单', revisitDue: '2026-12-10' }, at(18, 10))
    const summary = reports.buildReportSummary(at(18, 12))
    expect(summary.projects.total).toBe(1)
    expect(summary.afterSales.equipmentCount).toBe(1)
    expect(summary.afterSales.openOrders).toBe(1)
    expect(summary.afterSales.revisitDue).toBe(1)
  })

  it('本地资料检索必须带出处，无命中不编造；草稿需人工采纳', () => {
    seedProject()
    const result = assistant.askAssistant('PRJ-001 项目')
    expect(result.found).toBe(true)
    expect(result.citations.length).toBeGreaterThan(0)
    expect(result.citations[0]).toMatchObject({ group: 'project', route: '/projects/p1' })
    expect(result.answer).toContain('PRJ-001')

    const empty = assistant.askAssistant('完全不存在的关键词zzzz')
    expect(empty.found).toBe(false)
    expect(empty.citations).toHaveLength(0)

    const draft = assistant.saveAssistantDraft({ question: result.question, answer: result.answer, citations: result.citations }, at(18, 12))
    expect(draft.status).toBe('draft')
    expect(draft.citations).toHaveLength(result.citations.length)
    expect(assistant.setAssistantDraftStatus(draft.id, 'adopted', at(18, 13)).status).toBe('adopted')
    assistant.removeAssistantDraft(draft.id)
    expect(assistant.listAssistantDrafts()).toHaveLength(0)
  })
})