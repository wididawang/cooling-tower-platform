import { describe, expect, it } from 'vitest'
import { summarizeWorkOrders } from '@shared/workOrderStats'

const base = { id: 'w', title: 't' }

describe('售后工单统计', () => {
  it('空列表返回全零且没有平均天数', () => {
    expect(summarizeWorkOrders([])).toEqual({ total: 0, open: 0, closed: 0, avgCloseDays: null })
  })

  it('区分未关闭与已关闭', () => {
    const stats = summarizeWorkOrders([
      { ...base, status: 'open', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' },
      { ...base, status: 'in_progress', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z' },
      { ...base, status: 'closed', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-03T00:00:00.000Z' }
    ])
    expect(stats.total).toBe(3)
    expect(stats.open).toBe(2)
    expect(stats.closed).toBe(1)
    expect(stats.avgCloseDays).toBe(2)
  })

  it('平均天数按关闭工单取一位小数', () => {
    const stats = summarizeWorkOrders([
      { ...base, status: 'closed', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-03T00:00:00.000Z' },
      { ...base, status: 'closed', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-04T12:00:00.000Z' }
    ])
    expect(stats.avgCloseDays).toBe(2.8)
  })

  it('时间非法或倒挂的工单不计入平均天数', () => {
    const stats = summarizeWorkOrders([
      { ...base, status: 'closed', createdAt: 'bad', updatedAt: '2026-12-03T00:00:00.000Z' },
      { ...base, status: 'closed', createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-03T00:00:00.000Z' }
    ])
    expect(stats.closed).toBe(2)
    expect(stats.avgCloseDays).toBeNull()
  })
})