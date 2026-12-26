import { describe, expect, it } from 'vitest'
import { checkModelMaterials } from './modelCheck'
import type { ModelMaterial } from '@features/engineering/types'

function mat(
  partial: Partial<ModelMaterial> & { category: string; spec: string; unit: string; qtyPerTower: number | null }
): ModelMaterial {
  return {
    id: 'mat-1',
    cardId: 'card-1',
    name: '物料',
    qtyBlankConfirmed: false,
    sortOrder: 0,
    note: null,
    ...partial
  }
}

describe('单台用料完整性检查', () => {
  it('资料齐全时没有问题', () => {
    expect(checkModelMaterials([mat({ category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 6 })])).toEqual([])
  })

  it('没有单台用料报一条错误', () => {
    const issues = checkModelMaterials([])
    expect(issues.map((issue) => issue.code)).toContain('NO_MATERIALS')
    expect(issues.every((issue) => issue.level === 'error')).toBe(true)
  })

  it('单台用量为空报错误，为 0 只给提醒', () => {
    const missing = checkModelMaterials([mat({ category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: null })])
    expect(missing.map((issue) => issue.code)).toContain('QTY_MISSING')

    // 客户确认留空的行不再报「单台用量为空」
    const confirmed = checkModelMaterials([
      mat({ category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: null, qtyBlankConfirmed: true })
    ])
    expect(confirmed.map((issue) => issue.code)).not.toContain('QTY_MISSING')

    const zero = checkModelMaterials([mat({ category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 0 })])
    const warn = zero.find((issue) => issue.code === 'QTY_NOT_POSITIVE')
    expect(warn?.level).toBe('warn')
  })

  it('同分类同规格重复出现报重复；单位不一致单独提示', () => {
    const dup = checkModelMaterials([
      mat({ id: 'a', category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 6 }),
      mat({ id: 'b', category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 6 })
    ])
    expect(dup.map((issue) => issue.code)).toContain('DUPLICATE_MATERIAL')

    const mismatch = checkModelMaterials([
      mat({ id: 'a', category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 6 }),
      mat({ id: 'b', category: '冷却器', spec: '6×L-100', unit: '套', qtyPerTower: 6 })
    ])
    expect(mismatch.map((issue) => issue.code)).toContain('UNIT_MISMATCH')
  })

  it('分类/规格/单位为空都报错误', () => {
    const issues = checkModelMaterials([mat({ category: '', spec: '', unit: '', qtyPerTower: 1 })])
    const codes = issues.map((issue) => issue.code)
    expect(codes).toEqual(expect.arrayContaining(['CATEGORY_EMPTY', 'SPEC_EMPTY', 'UNIT_EMPTY']))
  })
})