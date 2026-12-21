import { describe, expect, it } from 'vitest'
import { QUALITY_ACTION, WORK_ORDER_ACTION } from './ledgerLabels'
import { closeDaysCaliber, summarizeWorkOrders, summarizeWorkOrdersByEvents, type EntityEventLike } from './workOrderStats'

const order = (id: string, status: string, createdAt: string, updatedAt: string): { id: string; status: string; createdAt: string; updatedAt: string } => ({
  id,
  status,
  createdAt,
  updatedAt
})

describe('平均关闭天数：事件口径（V1.12 O4）', () => {
  it('3 条已关闭工单：2 条按首次关闭事件精确计算，1 条缺事件回退旧算法并计入估算', () => {
    const orders = [
      order('w1', 'closed', '2026-12-01T01:00:00.000Z', '2026-12-03T01:00:00.000Z'), // 事件：2 天
      order('w2', 'closed', '2026-12-01T01:00:00.000Z', '2026-12-09T01:00:00.000Z'), // 事件：1.5 天（中间流转不算）
      order('w3', 'closed', '2026-12-01T01:00:00.000Z', '2026-12-06T01:00:00.000Z'), // 无关闭事件：按 updatedAt 估算 5 天
      order('w4', 'in_progress', '2026-12-01T01:00:00.000Z', '2026-12-02T01:00:00.000Z') // 未关闭不计样本
    ]
    const events: EntityEventLike[] = [
      { entityId: 'w1', action: WORK_ORDER_ACTION.open, createdAt: '2026-12-01T01:00:00.000Z' },
      { entityId: 'w1', action: WORK_ORDER_ACTION.closed, createdAt: '2026-12-03T01:00:00.000Z' },
      { entityId: 'w2', action: WORK_ORDER_ACTION.closed, createdAt: '2026-12-02T13:00:00.000Z' },
      { entityId: 'w4', action: WORK_ORDER_ACTION.open, createdAt: '2026-12-01T01:00:00.000Z' }
    ]
    const stats = summarizeWorkOrdersByEvents(orders, events)
    expect(stats.total).toBe(4)
    expect(stats.open).toBe(1)
    expect(stats.closed).toBe(3)
    expect(stats.eventSamples).toBe(2)
    expect(stats.estimatedSamples).toBe(1)
    // (2 + 1.5 + 5) / 3 = 2.833… → 2.8
    expect(stats.avgCloseDays).toBe(2.8)
  })

  it('重复关闭事件取首次关闭时间：关闭后再打开又关闭，按第一次关闭算', () => {
    const orders = [order('w1', 'closed', '2026-12-01T00:00:00.000Z', '2026-12-20T00:00:00.000Z')]
    const events: EntityEventLike[] = [
      { entityId: 'w1', action: WORK_ORDER_ACTION.closed, createdAt: '2026-12-03T00:00:00.000Z' },
      { entityId: 'w1', action: WORK_ORDER_ACTION.closed, createdAt: '2026-12-10T00:00:00.000Z' }
    ]
    const stats = summarizeWorkOrdersByEvents(orders, events)
    expect(stats.eventSamples).toBe(1)
    expect(stats.estimatedSamples).toBe(0)
    expect(stats.avgCloseDays).toBe(2)
  })

  it('全部缺关闭事件时回退旧算法，结果与旧口径一致并标含估算', () => {
    const orders = [
      order('w1', 'closed', '2026-12-01T00:00:00.000Z', '2026-12-03T00:00:00.000Z'),
      order('w2', 'closed', '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z')
    ]
    const stats = summarizeWorkOrdersByEvents(orders, [])
    const legacy = summarizeWorkOrders(orders)
    expect(stats.avgCloseDays).toBe(legacy.avgCloseDays)
    expect(stats.eventSamples).toBe(0)
    expect(stats.estimatedSamples).toBe(2)
    expect(closeDaysCaliber(stats)).toContain('含估算')
  })

  it('无已关闭工单时平均关闭天数为 null，口径为精确计算说明', () => {
    const stats = summarizeWorkOrdersByEvents([order('w1', 'open', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')], [])
    expect(stats.avgCloseDays).toBeNull()
    expect(stats.estimatedSamples).toBe(0)
    expect(closeDaysCaliber(stats)).toBe('已关闭工单按首次关闭事件时间减建单时间计算')
  })

  it('回退估算时把未知动作按 action 归类计数，口径文字追加“未知动作：X×N”', () => {
    const orders = [
      order('w1', 'closed', '2026-12-01T00:00:00.000Z', '2026-12-03T00:00:00.000Z'),
      order('w2', 'closed', '2026-12-01T00:00:00.000Z', '2026-12-04T00:00:00.000Z')
    ]
    const events: EntityEventLike[] = [
      { entityId: 'w1', action: '复核关闭', createdAt: '2026-12-02T00:00:00.000Z' },
      { entityId: 'w1', action: '关单', createdAt: '2026-12-02T01:00:00.000Z' },
      { entityId: 'w2', action: '复核关闭', createdAt: '2026-12-02T00:00:00.000Z' },
      // 正常流程动作不算未知
      { entityId: 'w1', action: WORK_ORDER_ACTION.open, createdAt: '2026-12-01T00:00:00.000Z' }
    ]
    const stats = summarizeWorkOrdersByEvents(orders, events)
    expect(stats.estimatedSamples).toBe(2)
    expect(stats.unknownActions).toEqual({ 复核关闭: 2, 关单: 1 })
    const text = closeDaysCaliber(stats)
    expect(text).toContain('含估算')
    expect(text).toContain('（未知动作：复核关闭×2、关单×1）')
  })

  it('质量检验沿用同一套事件口径：只有“关闭检验”动作算关闭事件', () => {
    const records = [order('q1', 'closed', '2026-12-01T00:00:00.000Z', '2026-12-09T00:00:00.000Z')]
    const events: EntityEventLike[] = [
      { entityId: 'q1', action: QUALITY_ACTION.failed, createdAt: '2026-12-02T00:00:00.000Z' },
      { entityId: 'q1', action: QUALITY_ACTION.closed, createdAt: '2026-12-04T00:00:00.000Z' }
    ]
    const stats = summarizeWorkOrdersByEvents(records, events, QUALITY_ACTION.closed)
    expect(stats.avgCloseDays).toBe(3)
    expect(stats.eventSamples).toBe(1)
    expect(stats.estimatedSamples).toBe(0)
  })
})