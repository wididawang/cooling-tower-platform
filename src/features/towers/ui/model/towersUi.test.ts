import { describe, expect, it } from 'vitest'
import type { Material, MaterialCard } from '@shared/types'
import { draftOf, isClosed, kindOf, modelHitsAll, parseTokens, sameDraft, searchKey, sortRows, unitSummary } from './towersUi'

function material(partial: Partial<Material>): Material {
  return {
    id: 'm1',
    category: '板件',
    towerModel: 'KBL-500T',
    name: '',
    spec: '100*200',
    unit: '件',
    qtyPerTower: 1,
    note: null,
    source: null,
    createdAt: '2026-12-19T00:00:00',
    updatedAt: '2026-12-19T00:00:00',
    ...partial
  }
}

describe('塔型页纯逻辑', () => {
  it('搜索口径统一全角、乘号、空白和大小写', () => {
    expect(searchKey(' KBL－５００Ｔ ×2 ')).toBe('kbl-500t*2')
    expect(parseTokens(' kbl　500 ')).toEqual(['kbl', '500'])
    expect(modelHitsAll(searchKey('KBL-500T'), parseTokens('kbl 500'))).toBe(true)
    expect(modelHitsAll(searchKey('KBL-500T'), parseTokens('400'))).toBe(false)
  })

  it('单位分别合计，缺数量单独计数', () => {
    const result = unitSummary([
      material({ unit: '件', qtyPerTower: 2 }),
      material({ unit: '件', qtyPerTower: 1.5 }),
      material({ unit: '张', qtyPerTower: 3 }),
      material({ unit: '张', qtyPerTower: null })
    ])
    expect(result).toEqual({ text: '件 3.5 / 张 3', missing: 1, unitCount: 2 })
  })

  it('开闭式优先看卡片字段，老卡才按型号兜底', () => {
    const card = { towerModel: 'KBL-500T', kind: '' } as unknown as MaterialCard
    expect(isClosed('kbl-300')).toBe(true)
    expect(kindOf(card)).toBe('closed')
    expect(kindOf({ ...card, kind: 'open' } as MaterialCard)).toBe('open')
  })

  it('分类顺序优先用卡片自定义，规格按数字顺序排', () => {
    const rows = [
      material({ id: 'a', category: '填料', spec: '1220*10' }),
      material({ id: 'b', category: '填料', spec: '1220*2' }),
      material({ id: 'c', category: '风机', spec: '1' })
    ]
    expect(sortRows(rows, ['填料', '风机']).map((row) => row.id)).toEqual(['b', 'a', 'c'])
  })

  it('草稿转换与比较识别数量和备注变化', () => {
    const row = material({ qtyPerTower: null, note: '备注' })
    const draft = draftOf(row)
    expect(draft.qty).toBe('')
    expect(sameDraft(draft, { ...draft, note: '改了' })).toBe(false)
  })
})