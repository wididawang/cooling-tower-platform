import { describe, expect, it } from 'vitest'
import { parseInventoryQty } from '@features/inventory/main/inventoryExcel'

describe('库存 Excel 数量解析', () => {
  it('整数、小数、千分位都能读', () => {
    expect(parseInventoryQty('12')).toBe(12)
    expect(parseInventoryQty('1,200')).toBe(1200)
    expect(parseInventoryQty('3.5')).toBe(3.5)
  })

  it('全角数字和带单位后缀也能读', () => {
    expect(parseInventoryQty('１２')).toBe(12)
    expect(parseInventoryQty('5张')).toBe(5)
  })

  it('空值、负数、文字返回 null', () => {
    expect(parseInventoryQty('')).toBeNull()
    expect(parseInventoryQty('-2')).toBeNull()
    expect(parseInventoryQty('若干')).toBeNull()
  })
})
