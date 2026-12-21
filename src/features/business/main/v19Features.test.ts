import { describe, expect, it } from 'vitest'
import type { AfterSalesEquipment, AfterSalesWorkOrder, QualityInspection } from '@features/business/types'
import { buildAfterSalesWorkbook, buildQualityWorkbook } from './ledgerExport'
import { buildAfterSalesPrintHtml, buildQualityPrintHtml, escapeHtml, formatLedgerTime } from '@shared/ledgerPrint'

const now = new Date(2026, 11, 18, 10, 30, 0)

const equipment: AfterSalesEquipment[] = [
  {
    id: 'e1',
    customerName: '华东化纤',
    projectId: 'p1',
    projectCode: 'PRJ-001',
    projectName: '一期改造',
    productCode: 'KBL-350T',
    serialNo: 'SN-001',
    installedAt: '2026-11-01',
    note: null,
    createdAt: '2026-11-01T02:00:00.000Z',
    updatedAt: '2026-11-01T02:00:00.000Z'
  }
]

const orders: AfterSalesWorkOrder[] = [
  {
    id: 'w1',
    equipmentId: 'e1',
    equipmentLabel: '华东化纤 · SN-001',
    title: '风机异响',
    issue: '运行时有金属摩擦声',
    status: 'closed',
    technician: '张工',
    partsNote: '更换轴承',
    resolution: '已更换轴承并复测',
    scheduledDate: '2026-12-02',
    revisitDue: '2026-12-10',
    revisitNote: '客户确认正常',
    createdAt: '2026-12-01T01:00:00.000Z',
    updatedAt: '2026-12-03T01:00:00.000Z'
  },
  {
    id: 'w2',
    equipmentId: 'e1',
    equipmentLabel: '华东化纤 · SN-001',
    title: '补水阀渗漏',
    issue: null,
    status: 'in_progress',
    technician: null,
    partsNote: null,
    resolution: null,
    scheduledDate: null,
    revisitDue: null,
    revisitNote: null,
    createdAt: '2026-12-10T01:00:00.000Z',
    updatedAt: '2026-12-11T01:00:00.000Z'
  }
]

const records: QualityInspection[] = [
  {
    id: 'q1',
    projectId: 'p1',
    projectCode: 'PRJ-001',
    projectName: '一期改造',
    title: '焊缝外观检查',
    standardNote: 'GB/T 50205',
    plannedDate: '2026-12-20',
    measuredValue: null,
    resultNote: null,
    status: 'planned',
    createdAt: '2026-12-15T01:00:00.000Z',
    updatedAt: '2026-12-15T01:00:00.000Z'
  },
  {
    id: 'q2',
    projectId: null,
    projectCode: null,
    projectName: null,
    title: '填料厚度抽检',
    standardNote: null,
    plannedDate: null,
    measuredValue: '12.1mm',
    resultNote: '<偏薄>',
    status: 'failed',
    createdAt: '2026-12-16T01:00:00.000Z',
    updatedAt: '2026-12-17T01:00:00.000Z'
  },
  {
    id: 'q3',
    projectId: 'p1',
    projectCode: 'PRJ-001',
    projectName: '一期改造',
    title: '风机试运行',
    standardNote: null,
    plannedDate: null,
    measuredValue: '正常',
    resultNote: null,
    status: 'closed',
    createdAt: '2026-12-16T01:00:00.000Z',
    updatedAt: '2026-12-17T02:00:00.000Z'
  }
]

describe('台账打印 HTML', () => {
  it('转义特殊字符，空值不输出 null', () => {
    expect(escapeHtml('<b>&"\'</b>')).toBe('&lt;b&gt;&amp;&quot;&#39;&lt;/b&gt;')
    expect(escapeHtml(null)).toBe('')
  })

  it('时间格式化兜底', () => {
    expect(formatLedgerTime(null)).toBe('—')
    expect(formatLedgerTime('not-a-date')).toBe('not-a-date')
    expect(formatLedgerTime('2026-12-18T01:02:00.000Z')).toMatch(/^2026-12-18 \d{2}:\d{2}$/)
  })

  it('售后台账包含设备、工单、状态中文与计数', () => {
    const html = buildAfterSalesPrintHtml({ equipment, orders, generatedAt: '2026-12-18 10:30' })
    expect(html).toContain('售后服务台账')
    expect(html).toContain('设备 1 台 · 工单 2 条（未关闭 1 条）')
    expect(html).toContain('华东化纤')
    expect(html).toContain('PRJ-001 一期改造')
    expect(html).toContain('风机异响')
    expect(html).toContain('已关闭')
    expect(html).toContain('维修中')
    expect(html).toContain('张工')
  })

  it('售后台账无数据时输出占位行', () => {
    const html = buildAfterSalesPrintHtml({ equipment: [], orders: [], generatedAt: '2026-12-18 10:30' })
    expect(html).toContain('设备 0 台 · 工单 0 条（未关闭 0 条）')
    expect(html).toContain('暂无记录')
  })

  it('质量台账含状态汇总并转义用户输入', () => {
    const html = buildQualityPrintHtml({ records, generatedAt: '2026-12-18 10:30' })
    expect(html).toContain('质量检验台账')
    expect(html).toContain('检验记录 3 条（未关闭 2 条，不合格 1 条，已关闭 1 条）')
    expect(html).toContain('焊缝外观检查')
    expect(html).toContain('不合格')
    expect(html).toContain('&lt;偏薄&gt;')
    expect(html).not.toContain('<偏薄>')
  })
})

describe('台账 Excel 工作簿', () => {
  it('售后工作簿含汇总、设备档案、服务工单三张表', () => {
    const wb = buildAfterSalesWorkbook(equipment, orders, now)
    expect(wb.worksheets.map((sheet) => sheet.name)).toEqual(['汇总', '设备档案', '服务工单'])
    const equipmentSheet = wb.getWorksheet('设备档案')!
    expect(equipmentSheet.getRow(1).getCell(1).value).toBe('客户')
    expect(equipmentSheet.getRow(2).getCell(1).value).toBe('华东化纤')
    expect(equipmentSheet.getRow(2).getCell(6).value).toBe(2)
    expect(equipmentSheet.getRow(2).getCell(7).value).toBe(1)
    expect(equipmentSheet.getRow(2).getCell(8).value).toBe(2)
    const orderSheet = wb.getWorksheet('服务工单')!
    expect(orderSheet.getRow(2).getCell(3).value).toBe('已关闭')
    expect(orderSheet.getRow(3).getCell(3).value).toBe('维修中')
    expect(orderSheet.getRow(3).getCell(12).value).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  })

  it('质量工作簿含汇总与检验记录，状态计数正确', () => {
    const wb = buildQualityWorkbook(records, now)
    expect(wb.worksheets.map((sheet) => sheet.name)).toEqual(['汇总', '检验记录'])
    const summary = wb.getWorksheet('汇总')!
    const items = new Map<string, unknown>()
    for (let row = 2; row <= summary.rowCount; row += 1) {
      items.set(String(summary.getRow(row).getCell(1).value), summary.getRow(row).getCell(2).value)
    }
    expect(items.get('检验记录')).toBe(3)
    expect(items.get('未关闭')).toBe(2)
    expect(items.get('不合格')).toBe(1)
    expect(items.get('已关闭')).toBe(1)
    const detail = wb.getWorksheet('检验记录')!
    expect(detail.getRow(1).getCell(4).value).toBe('状态')
    expect(detail.getRow(2).getCell(4).value).toBe('检验计划')
    expect(detail.getRow(3).getCell(4).value).toBe('不合格')
    expect(detail.getRow(4).getCell(4).value).toBe('已关闭')
    expect(detail.getRow(2).getCell(1).value).toBe('PRJ-001')
    expect(detail.getRow(3).getCell(1).value).toBe('')
  })
})