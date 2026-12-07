import { describe, expect, it } from 'vitest'
import { purchasePackageFolderName } from './purchasePackageName'

describe('purchasePackageFolderName', () => {
  const now = new Date(2026, 11, 7)

  it('按塔型 + 单位 + 台数 + 日期命名', () => {
    expect(
      purchasePackageFolderName({ model: 'KBL-500T', customer: '无锡测试单位', towerQty: 2, orderDate: null }, now)
    ).toBe('KBL-500T-无锡测试单位-2台-2026-12-07')
  })

  it('单位没填时用未填单位，不空着', () => {
    expect(purchasePackageFolderName({ model: 'KBL-400T', customer: null, towerQty: 1, orderDate: null }, now)).toBe(
      'KBL-400T-未填单位-1台-2026-12-07'
    )
  })

  it('型号里的 Windows 非法字符换成下划线', () => {
    expect(
      purchasePackageFolderName({ model: '3000*1250/1.8', customer: 'A/B 公司', towerQty: 3, orderDate: null }, now)
    ).toBe('3000_1250_1.8-A_B 公司-3台-2026-12-07')
  })

  it('订单日期优先，别的日期格式回落到当前日期', () => {
    expect(
      purchasePackageFolderName(
        { model: 'KBL-300T', customer: '测试', towerQty: 1, orderDate: '2026-11-20T10:00:00.000Z' },
        now
      )
    ).toBe('KBL-300T-测试-1台-2026-11-20')
    expect(purchasePackageFolderName({ model: 'KBL-300T', customer: '测试', towerQty: 1, orderDate: '2026/11/20' }, now)).toBe(
      'KBL-300T-测试-1台-2026-12-07'
    )
  })
})
