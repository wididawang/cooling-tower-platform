import { describe, expect, it } from 'vitest'
import type { PurchaseGroup, PurchaseItem, PurchaseOrderDetail } from '@shared/types'
import { buildOrderWorkbook, customerNamePinyin, orderDateText } from '@features/purchase/main/purchaseExport'

function item(seq: number, category: string, spec: string, qty: number, note: string | null = null): PurchaseItem {
  return {
    id: `item-${seq}`,
    orderId: 'order-1',
    seq,
    category,
    name: `${category} ${spec}`,
    spec,
    unit: '件',
    qty,
    sourceKind: 'library',
    evidence: null,
    conflict: null,
    note,
    materialId: null,
    towerModel: null
  }
}

const groups: PurchaseGroup[] = [
  { key: '板件', name: '板件', note: '304不锈钢' },
  { key: '冷却器', name: '冷却器', note: '304不锈钢' },
  { key: '弯头', name: '弯头' },
  { key: 'PVC板', name: 'PVC板' }
]

const detail: PurchaseOrderDetail = {
  order: {
    id: 'order-1',
    code: 'PO-20261208-01',
    model: 'KBL-500T',
    customer: '福州聚利泰合国际贸易有限公司',
    projectId: null,
    workspaceId: null,
    towerQty: 2,
    towers: [{ model: 'KBL-500T', qty: 2 }],
    draftTowerQty: 2,
    status: 'draft',
    sourceFiles: [],
    note: '测试订单备注',
    shipDate: null,
    shipAddress: null,
    contactPhone: null,
    orderDate: null,
    createdAt: '2026-12-08T01:47:13.395Z',
    updatedAt: '2026-12-08T01:47:13.395Z',
    itemCount: 5
  },
  groups,
  items: [
    item(1, '板件', '2800*1220*1', 22),
    item(2, '板件', '3000*1250*1.8', 72),
    item(3, '冷却器', 'Φ25*5350', 624),
    item(4, '冷却器', 'Φ25*5450', 624),
    item(5, '弯头', 'Φ25*76', 936, '客户要求')
  ]
}

describe('采购清单导出格式', () => {
  it('单位名称转拼音大写', () => {
    expect(customerNamePinyin('福州聚利泰合国际贸易有限公司')).toBe(
      'FUZHOUJULITAIHEGUOJIMAOYIYOUXIANGONGSI'
    )
  })

  it('已有下单日期只保留日期部分', () => {
    expect(
      orderDateText({ orderDate: '2026-12-08T09:30:00.000Z', createdAt: '2026-12-07T00:00:00.000Z' })
    ).toBe('2026-12-08')
  })

  it('组件备注写进 F 列并随组件合并，下单日期回退到创建日期', async () => {
    const wb = await buildOrderWorkbook(detail)
    const ws = wb.getWorksheet('Sheet1')
    if (!ws) throw new Error('缺少 Sheet1')

    expect(ws.getCell('B3').value).toBe('FUZHOUJULITAIHEGUOJIMAOYIYOUXIANGONGSI')
    expect(ws.getCell('F6').value).toBe('304不锈钢')
    expect(ws.getCell('F8').value).toBe('304不锈钢')
    expect(ws.getCell('F10').value).toBe('客户要求')
    expect(String(ws.getCell('F11').value ?? '')).not.toContain('组件备注')
    expect(ws.getCell('A14').value).toBe('下单日期：')
    expect(ws.getCell('B14').value).toBe('2026-12-08')
    expect(ws.getCell('C13').value).toBe('4 组 · 5 行')
    expect(ws.getCell('C13').alignment.horizontal).toBe('left')
    expect(ws.getCell('B6').alignment.horizontal).toBe('center')
    expect(ws.getCell('D6').alignment.horizontal).toBe('center')
    expect(ws.getCell('E6').alignment.horizontal).toBe('center')
    expect(ws.getCell('F6').alignment.horizontal).toBe('center')
    expect(ws.getCell('C6').alignment.horizontal).toBe('left')
    expect(ws.getCell('A6').border.left?.color?.argb).toBe('FF000000')
    expect(ws.getCell('B3').border.left?.color?.argb).toBe('FF000000')
    expect(ws.getColumn(2).width).toBe(38.625)
    expect(ws.getColumn(3).width).toBe(14.25)
    expect(ws.getColumn(5).width).toBe(4.625)
    expect(ws.getColumn(6).width).toBe(13.75)
    expect(ws.getRow(3).height).toBe(22)
  })
})
