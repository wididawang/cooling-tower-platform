import path from 'path'
import os from 'os'
import { mkdtempSync, rmSync } from 'fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '@main/utils/result'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as tasks from './tasksRepo'
import * as inbox from './inboxRepo'

let dir: string
let db: ShimDb

const at = (day: number, hour = 9, minute = 0): Date => new Date(2026, 11, day, hour, minute, 0, 0)

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-workcenter-'))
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

describe('tasksRepo', () => {
  it('创建任务写默认值与创建日志，标题必填', () => {
    const t = tasks.createTask({ title: '  跟进菲律宾合同  ' }, at(18, 9))
    expect(t.title).toBe('跟进菲律宾合同')
    expect(t.taskType).toBe('general')
    expect(t.priority).toBe('medium')
    expect(t.status).toBe('todo')
    expect(t.createdAt).toBe(at(18, 9).toISOString())
    const events = tasks.listTaskEvents(t.id)
    expect(events).toHaveLength(1)
    expect(events[0].action).toBe('created')

    expect(() => tasks.createTask({ title: '   ' })).toThrow(AppError)
    expect(() => tasks.createTask({ title: 'x'.repeat(201) })).toThrow(AppError)
  })

  it('更新只记录真实变化的字段，状态完成与重开维护 completed_at', () => {
    const t = tasks.createTask({ title: '核对 KBL-350T 参数', description: '旧说明', dueAt: at(19).toISOString() }, at(18, 9))
    const u1 = tasks.updateTask({ id: t.id, title: '核对 KBL-350T 参数', priority: 'high' }, at(18, 10))
    expect(u1.priority).toBe('high')
    expect(u1.updatedAt).toBe(at(18, 10).toISOString())
    const events1 = tasks.listTaskEvents(t.id)
    expect(events1.map((e) => e.action)).toEqual(['updated', 'created'])
    expect(events1[0].detail).toContain('优先级')

    const u2 = tasks.updateTask({ id: t.id, status: 'done' }, at(18, 11))
    expect(u2.completedAt).toBe(at(18, 11).toISOString())
    const u3 = tasks.updateTask({ id: t.id, status: 'in_progress' }, at(18, 12))
    expect(u3.completedAt).toBeNull()
    expect(tasks.listTaskEvents(t.id).filter((e) => e.action === 'status')).toHaveLength(2)

    expect(() => tasks.updateTask({ id: 'nope', title: 'x' })).toThrow('任务不存在')
  })

  it('视图口径正确：今日、逾期、未来 7 天、等待中、已完成、全部', () => {
    const now = at(18, 15)
    const overdue = tasks.createTask({ title: '逾期任务', dueAt: at(17, 18).toISOString(), priority: 'urgent' }, at(16))
    const today = tasks.createTask({ title: '今日任务', dueAt: at(18, 20).toISOString() }, at(18, 8))
    const upcoming = tasks.createTask({ title: '未来任务', dueAt: at(22, 10).toISOString() }, at(18, 8))
    const far = tasks.createTask({ title: '远期任务', dueAt: at(30, 10).toISOString() }, at(18, 8))
    const waiting = tasks.createTask({ title: '等客户回复', status: 'waiting' }, at(18, 8))
    const done = tasks.createTask({ title: '已完成任务', dueAt: at(18, 9).toISOString() }, at(18, 8))
    tasks.setTaskStatus(done.id, 'done', at(18, 14))
    const noDue = tasks.createTask({ title: '无截止任务' }, at(18, 8))

    expect(tasks.listTasks({ view: 'overdue' }, now).map((t) => t.id)).toEqual([overdue.id])
    expect(tasks.listTasks({ view: 'today' }, now).map((t) => t.id)).toEqual([today.id])
    expect(tasks.listTasks({ view: 'upcoming' }, now).map((t) => t.id)).toEqual([upcoming.id])
    expect(tasks.listTasks({ view: 'waiting' }, now).map((t) => t.id)).toEqual([waiting.id])
    expect(tasks.listTasks({ view: 'done' }, now).map((t) => t.id)).toEqual([done.id])
    const allRows = tasks.listTasks({ view: 'all' }, now)
    expect(allRows).toHaveLength(7)
    expect(allRows.map((t) => t.id)).toContain(done.id)
    expect(allRows.map((t) => t.id)).toContain(noDue.id)
    expect(allRows.map((t) => t.id)).toContain(far.id)
    // 优先级紧急的排最前
    expect(allRows[0].id).toBe(overdue.id)

    const summary = tasks.getWorkcenterSummary(now)
    expect(summary).toMatchObject({
      todayCount: 1,
      overdueCount: 1,
      upcomingCount: 1,
      waitingCount: 1,
      openTotal: 6,
      doneTodayCount: 1,
      inboxCount: 0
    })
  })

  it('按项目与关键字过滤，并带出项目编号名称；延期与软删可追溯', () => {
    const now = at(18, 10)
    db.prepare(
      "INSERT INTO projects (id, code, name, customer, tower_type, status, created_at, updated_at) VALUES ('p1', 'PRJ-001', '菲律宾科尔德项目', '科尔德', 'KBL-350T', '进行中', ?, ?)"
    ).run(now.toISOString(), now.toISOString())
    const linked = tasks.createTask(
      { title: '提交 KBL-350T 图纸', projectId: 'p1', dueAt: at(18, 9).toISOString() },
      at(18, 8)
    )
    tasks.createTask({ title: '无关任务' }, at(18, 8))

    const byProject = tasks.listTasks({ projectId: 'p1' }, now)
    expect(byProject).toHaveLength(1)
    expect(byProject[0]).toMatchObject({ projectCode: 'PRJ-001', projectName: '菲律宾科尔德项目' })
    expect(tasks.listTasks({ keyword: 'kbl-350t' }, now).map((t) => t.id)).toEqual([linked.id])

    // 已过期：从当前时间（18 日 10:00）起顺延 2 天 -> 12-20 10:00
    const snoozed = tasks.snoozeTask(linked.id, 2, now)
    expect(snoozed.dueAt).toBe(at(20, 10).toISOString())
    // 未过期：在原截止时间上继续顺延 1 天
    const snoozed2 = tasks.snoozeTask(linked.id, 1, now)
    expect(snoozed2.dueAt).toBe(at(21, 10).toISOString())
    expect(() => tasks.snoozeTask(linked.id, 0, now)).toThrow(AppError)

    tasks.removeTask(linked.id, at(18, 11))
    expect(tasks.listTasks({ projectId: 'p1' }, now)).toHaveLength(0)
    expect(() => tasks.getTask(linked.id)).toThrow('任务不存在')
    const events = tasks.listTaskEvents(linked.id)
    expect(events.some((e) => e.action === 'deleted')).toBe(true)
  })
})

describe('inboxRepo', () => {
  it('快速记录、修改不了空内容，转任务后同事务打标记且不能重复转', () => {
    expect(() => inbox.captureInbox('   ', 'note', at(18))).toThrow('先写点内容')
    const item = inbox.captureInbox('客户催 350T 报价\n下周一前给', 'customer', at(18, 9))
    expect(item.status).toBe('inbox')
    expect(item.kind).toBe('customer')
    expect(inbox.listInbox('inbox')).toHaveLength(1)

    const task = inbox.convertInboxToTask(item.id, {}, at(18, 10))
    expect(task.title).toBe('客户催 350T 报价')
    expect(task.taskType).toBe('project')
    expect(task.description).toBe('客户催 350T 报价\n下周一前给')
    expect(task.sourceModule).toBe('inbox')
    expect(task.sourceRef).toBe(item.id)
    expect(inbox.getInbox(item.id)).toMatchObject({ status: 'converted', convertedRef: task.id })
    expect(inbox.listInbox('inbox')).toHaveLength(0)
    expect(() => inbox.convertInboxToTask(item.id, {})).toThrow('已处理')
    expect(() => inbox.removeInbox(item.id)).toThrow('已转任务')
  })

  it('归档、恢复、删除仅限未转任务记录', () => {
    const item = inbox.captureInbox('记一下 400T 配件想法', 'idea', at(18))
    expect(inbox.archiveInbox(item.id, at(18, 1)).status).toBe('archived')
    expect(inbox.restoreInbox(item.id, at(18, 2)).status).toBe('inbox')
    inbox.removeInbox(item.id)
    expect(inbox.listInbox('all')).toHaveLength(0)
    expect(() => inbox.getInbox(item.id)).toThrow('不存在')
  })
})

describe('listCalendarEntries', () => {
  it('返回区间内任务与采购单真实日期，不编造日期', () => {
    const now = at(18, 9)
    const t = tasks.createTask({ title: '交付图纸', dueAt: at(20, 17).toISOString(), priority: 'high' }, now)
    tasks.createTask({ title: '下月任务', dueAt: at(28, 9).toISOString() }, now)
    tasks.createTask({ title: '无日期任务' }, now)
    db.prepare(
      "INSERT INTO purchase_orders (id, code, model, tower_qty, status, order_date, ship_date, created_at, updated_at) VALUES ('o1', 'CG-001', 'KBL-350T', 2, 'confirmed', '2026-12-19', '2026-12-25', ?, ?)"
    ).run(now.toISOString(), now.toISOString())

    const entries = tasks.listCalendarEntries(at(18, 0).toISOString(), at(25, 0).toISOString())
    const kinds = entries.map((e) => `${e.kind}:${e.date}:${e.title}`)
    expect(kinds).toEqual([
      'purchase:2026-12-19:CG-001 下单',
      'task:2026-12-20:交付图纸'
    ])
    const taskEntry = entries.find((e) => e.id === `task-${t.id}`)
    expect(taskEntry).toMatchObject({
      kind: 'task',
      status: 'todo',
      priority: 'high',
      route: `/tasks?focus=${encodeURIComponent(t.id)}`
    })
    const wide = tasks.listCalendarEntries(at(18, 0).toISOString(), at(31, 0).toISOString())
    expect(wide.map((e) => `${e.kind}:${e.date}:${e.title}`)).toEqual([
      'purchase:2026-12-19:CG-001 下单',
      'task:2026-12-20:交付图纸',
      'purchase:2026-12-25:CG-001 交货',
      'task:2026-12-28:下月任务'
    ])
    expect(wide.some((e) => e.title === '无日期任务')).toBe(false)
  })
})