import { describe, expect, it } from 'vitest'
import type { AfterSalesEquipment, AfterSalesWorkOrder, QualityInspection } from '@features/business/types'
import { resolveAfterSalesScope, resolveQualityScope } from '@shared/ledgerScope'
import { buildAfterSalesWorkbook, buildQualityWorkbook } from './ledgerExport'
import { buildAfterSalesPrintHtml, buildQualityPrintHtml } from '@shared/ledgerPrint'

const now = new Date(2026, 11, 19, 10, 30, 0)

const equipment: AfterSalesEquipment[] = [
  {
    id: 'e1',
    customerName: '无锡华瑞化工',
    projectId: 'p1',
    projectCode: 'PRJ-001',
    projectName: '循环水改造',
    productCode: 'KLD-500',
    serialNo: 'SN-001',
    installedAt: '2025-11-20',
    note: null,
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
    serialNo: 'SN-002',
    installedAt: '2024-09-12',
    note: null,
    createdAt: '2024-09-12T00:00:00.000Z',
    updatedAt: '2024-09-12T00:00:00.000Z'
  }
]

function order(patch: Partial<AfterSalesWorkOrder> & { id: string; equipmentId: string; title: string; status: AfterSalesWorkOrder['status'] }): AfterSalesWorkOrder {
  return {
    equipmentLabel: patch.equipmentId === 'e1' ? '无锡华瑞化工 · SN-001' : '常州新材科技 · SN-002',
    issue: null,
    technician: null,
    partsNote: null,
    resolution: null,
    scheduledDate: null,
    revisitDue: null,
    revisitNote: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
    ...patch
  }
}

const orders: AfterSalesWorkOrder[] = [
  order({ id: 'w1', equipmentId: 'e1', title: '风机异响', status: 'closed', technician: '王工' }),
  order({ id: 'w2', equipmentId: 'e1', title: '补水阀渗漏', status: 'in_progress' }),
  order({ id: 'w3', equipmentId: 'e2', title: '配电箱故障', status: 'open', technician: '王工' })
]

const records: QualityInspection[] = [
  {
    id: 'q1',
    projectId: 'p1',
    projectCode: 'PRJ-001',
    projectName: '一期改造',
    title: '焊缝外观检查',
    standardNote: null,
    plannedDate: null,
    measuredValue: null,
    resultNote: null,
    status: 'closed',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z'
  },
  {
    id: 'q2',
    projectId: 'p2',
    projectCode: 'PRJ-002',
    projectName: '二期改造',
    title: '风机叶轮动平衡',
    standardNote: null,
    plannedDate: null,
    measuredValue: '振动 4.5mm/s',
    resultNote: '超标',
    status: 'failed',
    createdAt: '2026-12-03T00:00:00.000Z',
    updatedAt: '2026-12-04T00:00:00.000Z'
  },
  {
    id: 'q3',
    projectId: null,
    projectCode: null,
    projectName: null,
    title: '填料厚度抽检',
    standardNote: null,
    plannedDate: null,
    measuredValue: '12.1mm',
    resultNote: null,
    status: 'planned',
    createdAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:00.000Z'
  }
]

describe('售后导出/打印范围解析', () => {
  it('不带筛选时返回全量并标记未筛选', () => {
    const scope = resolveAfterSalesScope(equipment, orders, {})
    expect(scope.filtered).toBe(false)
    expect(scope.filterNote).toBe('')
    expect(scope.equipment.map((e) => e.id)).toEqual(['e1', 'e2'])
    expect(scope.orders.map((o) => o.id)).toEqual(['w1', 'w2', 'w3'])
    expect(resolveAfterSalesScope(equipment, orders, { equipmentId: 'all', status: 'all', keyword: '  ' }).filtered).toBe(false)
  })

  it('按设备筛选只导出该设备及其工单', () => {
    const scope = resolveAfterSalesScope(equipment, orders, { equipmentId: 'e2' })
    expect(scope.filtered).toBe(true)
    expect(scope.equipment.map((e) => e.id)).toEqual(['e2'])
    expect(scope.orders.map((o) => o.id)).toEqual(['w3'])
    expect(scope.filterNote).toBe('设备：常州新材科技 · SN-002')
  })

  it('按状态筛选只保留状态命中的工单和关联设备', () => {
    const scope = resolveAfterSalesScope(equipment, orders, { status: 'closed' })
    expect(scope.filtered).toBe(true)
    expect(scope.orders.map((o) => o.id)).toEqual(['w1'])
    expect(scope.equipment.map((e) => e.id)).toEqual(['e1'])
    expect(scope.filterNote).toBe('状态：已关闭')
  })

  it('设备、状态、关键字组合时筛选说明按顺序拼接', () => {
    const scope = resolveAfterSalesScope(equipment, orders, { equipmentId: 'e1', status: 'in_progress', keyword: ' 补水 ' })
    expect(scope.orders.map((o) => o.id)).toEqual(['w2'])
    expect(scope.equipment.map((e) => e.id)).toEqual(['e1'])
    expect(scope.filterNote).toBe('设备：无锡华瑞化工 · SN-001；状态：维修中；关键字：补水')
  })

  it('只按关键字时跨设备命中，设备取工单关联的设备', () => {
    const scope = resolveAfterSalesScope(equipment, orders, { keyword: '王工' })
    expect(scope.orders.map((o) => o.id)).toEqual(['w1', 'w3'])
    expect(scope.equipment.map((e) => e.id)).toEqual(['e1', 'e2'])
    expect(scope.filterNote).toBe('关键字：王工')
  })

  it('筛选命中为空时不返回数据', () => {
    const scope = resolveAfterSalesScope(equipment, orders, { keyword: '不存在' })
    expect(scope.filtered).toBe(true)
    expect(scope.orders).toEqual([])
    expect(scope.equipment).toEqual([])
  })
})

describe('质量导出/打印范围解析', () => {
  it('不带筛选时返回全量', () => {
    const scope = resolveQualityScope(records, {})
    expect(scope.filtered).toBe(false)
    expect(scope.filterNote).toBe('')
    expect(scope.records.map((r) => r.id)).toEqual(['q1', 'q2', 'q3'])
  })

  it('按状态、项目、关键字筛选并生成说明', () => {
    expect(resolveQualityScope(records, { status: 'failed' }).records.map((r) => r.id)).toEqual(['q2'])
    expect(resolveQualityScope(records, { status: 'failed' }).filterNote).toBe('状态：不合格')
    expect(resolveQualityScope(records, { projectId: 'p1' }).records.map((r) => r.id)).toEqual(['q1'])
    expect(resolveQualityScope(records, { projectId: 'p1' }).filterNote).toBe('项目：PRJ-001 一期改造')
    expect(resolveQualityScope(records, { keyword: '动平衡' }).records.map((r) => r.id)).toEqual(['q2'])
    const combo = resolveQualityScope(records, { projectId: 'p2', status: 'failed', keyword: '超标' })
    expect(combo.records.map((r) => r.id)).toEqual(['q2'])
    expect(combo.filterNote).toBe('项目：PRJ-002 二期改造；状态：不合格；关键字：超标')
  })
})

describe('设备档案关键字纳入导出/打印范围（V1.12 O1）', () => {
  const equipmentWithEmpty: AfterSalesEquipment[] = [
    ...equipment,
    {
      id: 'e3',
      customerName: '江苏华瑞冷却设备',
      projectId: null,
      projectCode: null,
      projectName: null,
      productCode: 'KLD-200',
      serialNo: null,
      installedAt: null,
      note: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }
  ]

  it('设备关键字只命中设备档案时，设备范围取命中设备、工单只留关联工单', () => {
    const scope = resolveAfterSalesScope(equipmentWithEmpty, orders, { equipmentKeyword: ' 华瑞 ' })
    expect(scope.filtered).toBe(true)
    expect(scope.equipment.map((e) => e.id)).toEqual(['e1', 'e3'])
    expect(scope.orders.map((o) => o.id)).toEqual(['w1', 'w2'])
    expect(scope.filterNote).toBe('设备关键字：华瑞')
  })

  it('搜到但没有工单的设备也要留在设备范围里，不能由工单反推设备', () => {
    const scope = resolveAfterSalesScope(equipmentWithEmpty, orders, { equipmentKeyword: '冷却设备' })
    expect(scope.equipment.map((e) => e.id)).toEqual(['e3'])
    expect(scope.orders).toEqual([])
    expect(scope.filtered).toBe(true)
  })

  it('设备关键字叠加状态、工单关键字时说明按“设备→设备关键字→状态→工单关键字”顺序拼接', () => {
    const byKeyword = resolveAfterSalesScope(equipmentWithEmpty, orders, { equipmentKeyword: '华瑞', status: 'closed' })
    expect(byKeyword.orders.map((o) => o.id)).toEqual(['w1'])
    expect(byKeyword.filterNote).toBe('设备关键字：华瑞；状态：已关闭')

    const combo = resolveAfterSalesScope(equipmentWithEmpty, orders, { equipmentId: 'e1', equipmentKeyword: '华瑞', status: 'closed', keyword: '风机' })
    expect(combo.equipment.map((e) => e.id)).toEqual(['e1'])
    expect(combo.orders.map((o) => o.id)).toEqual(['w1'])
    expect(combo.filterNote).toBe('设备：无锡华瑞化工 · SN-001；设备关键字：华瑞；状态：已关闭；关键字：风机')
  })
})

describe('报表期间口径（V1.12 O6）', () => {
  it('售后按创建时间本地日期筛选，起止含当天，说明追加在末尾', () => {
    const dated = [
      order({ id: 'a', equipmentId: 'e1', title: 'A', status: 'open', createdAt: '2026-12-01T04:00:00.000Z' }),
      order({ id: 'b', equipmentId: 'e1', title: 'B', status: 'closed', createdAt: '2026-12-05T04:00:00.000Z' }),
      order({ id: 'c', equipmentId: 'e2', title: 'C', status: 'open', createdAt: '2026-12-10T04:00:00.000Z' })
    ]
    const ranged = resolveAfterSalesScope(equipment, dated, { dateRange: { from: '2026-12-02', to: '2026-12-05' } })
    expect(ranged.filtered).toBe(true)
    expect(ranged.orders.map((o) => o.id)).toEqual(['b'])
    expect(ranged.equipment.map((e) => e.id)).toEqual(['e1'])
    expect(ranged.filterNote).toBe('期间：2026-12-02 ~ 2026-12-05')

    const combined = resolveAfterSalesScope(equipment, dated, { status: 'open', dateRange: { from: '2026-12-06', to: null } })
    expect(combined.orders.map((o) => o.id)).toEqual(['c'])
    expect(combined.filterNote).toBe('状态：待处理；期间：2026-12-06 ~ 不限')
  })

  it('质量按创建时间筛选，期间与项目/状态/关键字顺序统一', () => {
    expect(resolveQualityScope(records, { dateRange: { from: '2026-12-01', to: '2026-12-01' } }).records.map((r) => r.id)).toEqual(['q1'])
    expect(resolveQualityScope(records, { dateRange: { from: '2026-12-02', to: '2026-12-04' } }).records.map((r) => r.id)).toEqual(['q2'])
    const combo = resolveQualityScope(records, { projectId: 'p2', status: 'failed', keyword: '动平衡', dateRange: { from: '2026-12-01', to: '2026-12-31' } })
    expect(combo.records.map((r) => r.id)).toEqual(['q2'])
    expect(combo.filterNote).toBe('项目：PRJ-002 二期改造；状态：不合格；关键字：动平衡；期间：2026-12-01 ~ 2026-12-31')
    expect(resolveQualityScope(records, { dateRange: { from: null, to: null } }).filtered).toBe(false)
  })
})

describe('导出与打印带上筛选说明', () => {
  it('Excel 汇总表在有筛选时增加筛选条件行', () => {
    const full = buildAfterSalesWorkbook(equipment, orders, now)
    expect(full.getWorksheet('汇总')!.getRow(2).getCell(1).value).toBe('生成时间')
    expect(full.getWorksheet('汇总')!.getRow(3).getCell(1).value).toBe('设备档案')
    const scoped = buildAfterSalesWorkbook(equipment.filter((e) => e.id === 'e1'), orders.filter((o) => o.id === 'w1'), now, '状态：已关闭')
    const summary = scoped.getWorksheet('汇总')!
    expect(summary.getRow(2).getCell(1).value).toBe('生成时间')
    expect(summary.getRow(3).getCell(1).value).toBe('筛选条件')
    expect(summary.getRow(3).getCell(2).value).toBe('状态：已关闭')
    expect(summary.getRow(4).getCell(1).value).toBe('设备档案')
    expect(summary.getRow(4).getCell(3).value).toBe('按当前筛选统计')
  })

  it('质量 Excel 汇总表在有筛选时增加筛选条件行', () => {
    const scoped = buildQualityWorkbook(records.filter((r) => r.id === 'q2'), now, '关键字：动平衡')
    const summary = scoped.getWorksheet('汇总')!
    expect(summary.getRow(3).getCell(1).value).toBe('筛选条件')
    expect(summary.getRow(3).getCell(2).value).toBe('关键字：动平衡')
    expect(summary.getRow(4).getCell(3).value).toBe('按当前筛选统计')
    expect(scoped.getWorksheet('检验记录')!.rowCount).toBe(2)
  })

  it('打印页眉标注筛选条件，无筛选时不出现筛选字样', () => {
    const full = buildAfterSalesPrintHtml({ equipment, orders, generatedAt: '2026-12-19 10:30' })
    expect(full).not.toContain('筛选：')
    const scoped = buildAfterSalesPrintHtml({
      equipment: equipment.filter((e) => e.id === 'e1'),
      orders: orders.filter((o) => o.id === 'w1'),
      generatedAt: '2026-12-19 10:30',
      filterNote: '状态：已关闭'
    })
    expect(scoped).toContain('筛选：状态：已关闭')
    expect(scoped).toContain('设备 1 台 · 工单 1 条（未关闭 0 条）')

    const qFull = buildQualityPrintHtml({ records, generatedAt: '2026-12-19 10:30' })
    expect(qFull).not.toContain('筛选：')
    const qScoped = buildQualityPrintHtml({ records: records.filter((r) => r.id === 'q2'), generatedAt: '2026-12-19 10:30', filterNote: '关键字：动平衡' })
    expect(qScoped).toContain('筛选：关键字：动平衡')
    expect(qScoped).toContain('检验记录 1 条（未关闭 1 条，不合格 1 条，已关闭 0 条）')
  })
})