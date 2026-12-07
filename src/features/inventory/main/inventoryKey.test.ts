import { describe, expect, it } from 'vitest'
import { normalizeKey } from '@features/inventory/main/inventoryKey'

describe('库存匹配键', () => {
  it('采购清单名称带规格时，能把规格剥掉和库存对上', () => {
    expect(normalizeKey('板件 2000*1220*1.8', '2000*1220*1.8')).toBe(normalizeKey('板件', '2000*1220*1.8'))
  })

  it('乘号 × / x / X 和空格写法不同也算同一个', () => {
    expect(normalizeKey('板件', '2400×1250×1.5')).toBe(normalizeKey('板件', '2400 * 1250 * 1.5'))
    expect(normalizeKey(' 板件 ', '2400x1250x1.5')).toBe(normalizeKey('板件', '2400X1250X1.5'))
  })

  it('规格不同就不是同一种材料', () => {
    expect(normalizeKey('板件', '2000*1220*1.8')).not.toBe(normalizeKey('板件', '2000*1220*1.5'))
  })

  it('名称里的连接符、标点不影响匹配', () => {
    expect(normalizeKey('喷淋泵-7.5kw', '7.5KW')).toBe(normalizeKey('喷淋泵 7.5kw', '7.5kw'))
  })
})
