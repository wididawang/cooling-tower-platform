import { describe, expect, it } from 'vitest'
import type { MaterialCard } from '@shared/types'
import { parseRequirement, sameTower } from '@features/purchase/ui/requirementParse'

function card(towerModel: string, id = towerModel): MaterialCard {
  return {
    id,
    towerModel,
    kind: 'closed',
    note: null,
    itemCount: 3,
    totalQtyPerTower: 10,
    categoryOrder: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
}

describe('parseRequirement', () => {
  it('识别 600T 和点名的冷却器组件', () => {
    const result = parseRequirement('使用600T的冷却器材料', [card('KBL-1600T'), card('KBL-600T')])
    expect(result.card?.towerModel).toBe('KBL-600T')
    expect(result.categories).toEqual(['冷却器'])
    expect(result.message).toBeNull()
  })

  it('识别客户点名的多个组件，冷却器和弯头都要读', () => {
    const result = parseRequirement('用600T冷却器和弯头', [card('KBL-600T')])
    expect(result.categories).toEqual(['冷却器', '弯头'])
    expect(result.card?.towerModel).toBe('KBL-600T')
  })

  it('喷淋水泵不会被额外拆成循环水泵', () => {
    const result = parseRequirement('使用600T的喷淋水泵和冷却器', [card('KBL-600T')])
    expect(result.categories).toEqual(['喷淋水泵', '冷却器'])
  })

  it('不会把 600T 错配到 1600T', () => {
    const result = parseRequirement('使用600T的冷却器材料', [card('KBL-1600T')])
    expect(result.card).toBeNull()
    expect(result.message).toContain('没找到')
    expect(result.message).toContain('600T')
  })

  it('同吨位多张卡时让用户选', () => {
    const result = parseRequirement('使用600T的冷却器材料', [card('KBL-600T'), card('600T', 'open-600')])
    expect(result.card).toBeNull()
    expect(result.candidates).toHaveLength(2)
    expect(result.message).toContain('同时匹配 2 张卡')
  })

  it('点名组件照旧返回，不点名时按整张卡并给提示', () => {
    const named = parseRequirement('KBL-600T 的风机材料', [card('KBL-600T')])
    expect(named.categories).toEqual(['风机'])
    expect(named.card?.towerModel).toBe('KBL-600T')

    const whole = parseRequirement('使用600T的整套材料', [card('KBL-600T')])
    expect(whole.categories).toEqual([])
    expect(whole.card?.towerModel).toBe('KBL-600T')
    expect(whole.message).toContain('没点名')
  })

  it('没有卡时提示去建卡', () => {
    const result = parseRequirement('使用600T的冷却器材料', [])
    expect(result.card).toBeNull()
    expect(result.message).toContain('单台用料')
  })

  it('型号归一化能认出 KBL-600T 和 600T', () => {
    expect(sameTower('KBL-600T', '600T')).toBe(true)
    expect(sameTower('KBL-600T', 'KBL-1600T')).toBe(false)
  })
})
