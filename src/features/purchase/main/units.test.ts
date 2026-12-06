import { describe, expect, it } from 'vitest'
import type { PurchaseItem } from '@shared/types'
import { formatUnitTotals, sumByUnit } from './units'

function item(qty: number, unit: string): Pick<PurchaseItem, 'qty' | 'unit'> {
  return { qty, unit }
}

describe('sumByUnit', () => {
  it('按单位分别累加，不把件和张混在一起', () => {
    expect(sumByUnit([item(22, '件'), item(48, '张'), item(30, '件')])).toEqual([
      { unit: '件', total: 52 },
      { unit: '张', total: 48 }
    ])
  })

  it('空单位按件算，前后空格不影响归并', () => {
    expect(sumByUnit([item(1, ''), item(2, ' 件 ')])).toEqual([{ unit: '件', total: 3 }])
  })

  it('小数保留三位并四舍五入', () => {
    expect(sumByUnit([item(1.2345, '米'), item(2.3456, '米')])).toEqual([{ unit: '米', total: 3.58 }])
  })

  it('0 和负数不进合计', () => {
    expect(sumByUnit([item(0, '件'), item(-3, '台'), item(5, '件')])).toEqual([{ unit: '件', total: 5 }])
  })

  it('按总量从大到小排', () => {
    expect(sumByUnit([item(1, '台'), item(9, '件'), item(4, '张')]).map((entry) => entry.unit)).toEqual([
      '件',
      '张',
      '台'
    ])
  })
})

describe('formatUnitTotals', () => {
  it('拼成「N 单位 · N 单位」', () => {
    expect(formatUnitTotals([item(1018, '件'), item(48, '张')])).toBe('1018 件 · 48 张')
  })

  it('没有正数明细时为空串', () => {
    expect(formatUnitTotals([])).toBe('')
    expect(formatUnitTotals([item(0, '件')])).toBe('')
  })
})
