import { describe, expect, it } from 'vitest'
import type { AfterSalesEquipment, AfterSalesWorkOrder, QualityInspection } from '@shared/types'
import {
  filterEquipment,
  filterQualityInspections,
  filterWorkOrders,
  inDateRange,
  localDayBounds,
  normalizeLocalDate
} from '@shared/ledgerFilter'

function order(patch: Partial<AfterSalesWorkOrder>): AfterSalesWorkOrder {
  return {
    id: 'w-' + Math.random().toString(36).slice(2, 8),
    equipmentId: 'eq-1',
    equipmentLabel: '无锡某厂 · 2024-001',
    title: '风机异响',
    issue: null,
    status: 'open',
    technician: null,
    partsNote: null,
    resolution: null,
    scheduledDate: null,
    revisitDue: null,
    revisitNote: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...patch
  }
}

function inspection(patch: Partial<QualityInspection>): QualityInspection {
  return {
    id: 'q-' + Math.random().toString(36).slice(2, 8),
    projectId: 'p-1',
    projectCode: 'P-2026-01',
    projectName: '某冷却塔项目',
    title: '壳体焊缝检验',
    standardNote: null,
    plannedDate: null,
    measuredValue: null,
    resultNote: null,
    status: 'planned',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...patch
  }
}

describe('售后工单筛选', () => {
  const orders = [
    order({ id: 'a', status: 'open', title: '风机异响', equipmentId: 'eq-1' }),
    order({ id: 'b', status: 'in_progress', title: '皮带更换', technician: '王工', partsNote: 'GB/T 11544 三角带', equipmentId: 'eq-2' }),
    order({ id: 'c', status: 'closed', title: '补水阀漏水', resolution: '更换密封垫', equipmentId: 'eq-1' }),
    order({ id: 'd', status: 'closed', title: '填料清理', resolution: '高压水冲洗', equipmentId: 'eq-2' })
  ]

  it('不传条件时原样返回', () => {
    expect(filterWorkOrders(orders, {}).map((o) => o.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(filterWorkOrders(orders, { keyword: '   ' }).map((o) => o.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('按设备、状态筛选', () => {
    expect(filterWorkOrders(orders, { equipmentId: 'eq-2' }).map((o) => o.id)).toEqual(['b', 'd'])
    expect(filterWorkOrders(orders, { status: 'closed' }).map((o) => o.id)).toEqual(['c', 'd'])
    expect(filterWorkOrders(orders, { equipmentId: 'eq-1', status: 'closed' }).map((o) => o.id)).toEqual(['c'])
  })

  it('关键字覆盖标题、维修人、备件、处理结果，大小写不敏感', () => {
    expect(filterWorkOrders(orders, { keyword: '阀' }).map((o) => o.id)).toEqual(['c'])
    expect(filterWorkOrders(orders, { keyword: '王工' }).map((o) => o.id)).toEqual(['b'])
    expect(filterWorkOrders(orders, { keyword: 'gb/t' }).map((o) => o.id)).toEqual(['b'])
    expect(filterWorkOrders(orders, { keyword: '冲洗' }).map((o) => o.id)).toEqual(['d'])
    expect(filterWorkOrders(orders, { keyword: '不存在的词' })).toEqual([])
  })

  it('空字段不会导致报错', () => {
    const blank = order({ id: 'x', title: '巡检', issue: null, technician: null, partsNote: null, resolution: null })
    expect(filterWorkOrders([blank], { keyword: '巡检' }).map((o) => o.id)).toEqual(['x'])
    expect(filterWorkOrders([blank], { keyword: 'null' })).toEqual([])
  })
})

describe('质量检验记录筛选', () => {
  const records = [
    inspection({ id: 'a', status: 'planned', title: '壳体焊缝检验', projectId: 'p-1', projectCode: 'P1', projectName: '甲项目' }),
    inspection({ id: 'b', status: 'in_progress', title: '电机绝缘测试', measuredValue: '500MΩ', projectId: 'p-2', projectCode: 'P2', projectName: '乙项目' }),
    inspection({ id: 'c', status: 'failed', title: '风机叶轮动平衡', resultNote: '振动超标 4.5mm/s', projectId: 'p-1', projectCode: 'P1', projectName: '甲项目' }),
    inspection({ id: 'd', status: 'closed', title: '喷淋密度复核', standardNote: 'GB/T 7190.1', projectId: 'p-2', projectCode: 'P2', projectName: '乙项目' })
  ]

  it('不传条件时原样返回', () => {
    expect(filterQualityInspections(records, {}).map((r) => r.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('按项目、状态筛选', () => {
    expect(filterQualityInspections(records, { projectId: 'p-2' }).map((r) => r.id)).toEqual(['b', 'd'])
    expect(filterQualityInspections(records, { status: 'failed' }).map((r) => r.id)).toEqual(['c'])
    expect(filterQualityInspections(records, { projectId: 'p-1', status: 'closed' })).toEqual([])
  })

  it('关键字覆盖标题、依据、实测值、结果说明与项目名', () => {
    expect(filterQualityInspections(records, { keyword: '动平衡' }).map((r) => r.id)).toEqual(['c'])
    expect(filterQualityInspections(records, { keyword: '500m' }).map((r) => r.id)).toEqual(['b'])
    expect(filterQualityInspections(records, { keyword: '7190' }).map((r) => r.id)).toEqual(['d'])
    expect(filterQualityInspections(records, { keyword: '甲项目' }).map((r) => r.id)).toEqual(['a', 'c'])
    expect(filterQualityInspections(records, { keyword: '超标' }).map((r) => r.id)).toEqual(['c'])
  })
})

describe('售后设备档案搜索', () => {
  const equipment: AfterSalesEquipment[] = [
    {
      id: 'e1',
      customerName: '无锡华瑞化工',
      projectId: 'p1',
      projectCode: 'P1',
      projectName: '循环水改造',
      productCode: 'KLD-500',
      serialNo: 'SN-2025-018',
      installedAt: '2025-11-20',
      note: '主塔',
      createdAt: '2025-11-20T00:00:00.000Z',
      updatedAt: '2025-11-20T00:00:00.000Z'
    },
    {
      id: 'e2',
      customerName: '常州新材科技',
      projectId: null,
      projectCode: null,
      projectName: null,
      productCode: 'KLD-300',
      serialNo: 'SN-2024-077',
      installedAt: '2024-09-12',
      note: null,
      createdAt: '2024-09-12T00:00:00.000Z',
      updatedAt: '2024-09-12T00:00:00.000Z'
    }
  ]

  it('空关键字返回全部', () => {
    expect(filterEquipment(equipment, '').map((e) => e.id)).toEqual(['e1', 'e2'])
    expect(filterEquipment(equipment, '   ').map((e) => e.id)).toEqual(['e1', 'e2'])
  })

  it('搜客户、项目、型号、出厂编号、备注，大小写不敏感', () => {
    expect(filterEquipment(equipment, '华瑞').map((e) => e.id)).toEqual(['e1'])
    expect(filterEquipment(equipment, '循环水').map((e) => e.id)).toEqual(['e1'])
    expect(filterEquipment(equipment, 'kld-300').map((e) => e.id)).toEqual(['e2'])
    expect(filterEquipment(equipment, 'sn-2025').map((e) => e.id)).toEqual(['e1'])
    expect(filterEquipment(equipment, '主塔').map((e) => e.id)).toEqual(['e1'])
    expect(filterEquipment(equipment, '不存在')).toEqual([])
  })
})

describe('本地日期时间口径（V1.14 P2）', () => {
  it('localDayBounds 用本地零点推到 ISO 边界，起止日各含当天', () => {
    const bounds = localDayBounds({ from: '2026-12-02', to: '2026-12-02' })
    expect(bounds.fromIso).toBe(new Date(2026, 11, 2, 0, 0, 0, 0).toISOString())
    expect(bounds.toIso).toBe(new Date(2026, 11, 3, 0, 0, 0, 0).toISOString())
    expect(normalizeLocalDate('2026-02-30')).toBeNull()
    expect(normalizeLocalDate('2026-02-28')).toBe('2026-02-28')
    expect(localDayBounds({}).fromIso).toBeNull()
  })

  it('inDateRange 对本地零点边界的 ISO 与纯日期字符串都按本地日期判断', () => {
    const range = { from: '2026-12-02', to: '2026-12-02' }
    expect(inDateRange(new Date(2026, 11, 2, 0, 0, 0, 0).toISOString(), range)).toBe(true)
    expect(inDateRange(new Date(2026, 11, 2, 23, 59, 59, 999).toISOString(), range)).toBe(true)
    expect(inDateRange(new Date(2026, 11, 3, 0, 0, 0, 0).toISOString(), range)).toBe(false)
    expect(inDateRange(new Date(2026, 11, 1, 23, 59, 59, 999).toISOString(), range)).toBe(false)
    expect(inDateRange('2026-12-02', range)).toBe(true)
    expect(inDateRange('2026-12-03', range)).toBe(false)
  })
})

describe('本地日期边界等价性（V1.15 Q4）', () => {
  const DATE_YMD = /^\d{4}-\d{2}-\d{2}$/

  function expectedInRange(value: string, range: { from?: string | null; to?: string | null }): boolean {
    const { fromIso, toIso } = localDayBounds(range)
    if (!fromIso && !toIso) return true
    const iso = DATE_YMD.test(value) ? new Date(`${value}T00:00:00`).toISOString() : new Date(value).toISOString()
    if (fromIso && iso < fromIso) return false
    if (toIso && iso >= toIso) return false
    return true
  }

  it('边界当日、次日零点、非本地时区偏移、DST 切换日与纯日期：inDateRange 与 localDayBounds 边界比较一致', () => {
    const ranges = [
      { from: '2026-03-08', to: '2026-03-08' }, // 美国 DST 开始日（本地零点/次日零点仍存在）
      { from: '2026-11-01', to: '2026-11-01' }, // 美国 DST 结束日（凌晨 1 点重复）
      { from: '2026-03-08', to: '2026-03-09' },
      { from: '2026-03-08' },
      { to: '2026-03-08' },
      { from: '2026-12-02', to: '2026-12-02' }
    ]
    const values = [
      new Date(2026, 2, 7, 23, 59, 59, 999).toISOString(),
      new Date(2026, 2, 8, 0, 0, 0, 0).toISOString(),
      new Date(2026, 2, 8, 12, 0, 0, 0).toISOString(),
      new Date(2026, 2, 8, 23, 59, 59, 999).toISOString(),
      new Date(2026, 2, 9, 0, 0, 0, 0).toISOString(),
      '2026-03-08T01:30:00-05:00',
      '2026-03-08T03:30:00-04:00',
      '2026-03-07T23:30:00-05:00',
      '2026-03-09T00:30:00+08:00',
      '2026-11-01T01:30:00-04:00',
      '2026-11-01T01:30:00-05:00',
      '2026-12-01T23:59:59.999+08:00',
      '2026-12-02T00:00:00.000+08:00',
      '2026-12-02T23:59:59.999+08:00',
      '2026-12-03T00:00:00.000+08:00',
      '2026-03-07',
      '2026-03-08',
      '2026-03-09',
      '2026-12-02',
      '2026-12-03'
    ]
    for (const range of ranges) {
      for (const value of values) {
        expect(inDateRange(value, range), `${value} @ ${JSON.stringify(range)}`).toBe(expectedInRange(value, range))
      }
    }
  })

  it('空值、非法日期在有限制范围时返回 false；无范围时保持原行为返回 true', () => {
    const range = { from: '2026-03-08', to: '2026-03-08' }
    expect(inDateRange(null, range)).toBe(false)
    expect(inDateRange('', range)).toBe(false)
    expect(inDateRange('2026-02-30', range)).toBe(false)
    expect(inDateRange('not-a-date', range)).toBe(false)
    expect(inDateRange('not-a-date', {})).toBe(true)
  })
})