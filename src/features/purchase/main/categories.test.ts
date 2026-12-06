import { describe, expect, it } from 'vitest'
import {
  normalizeCategory,
  parseQtyInput,
  qtyProblem,
  sanitizeUnit,
  unitOfCategory,
  unitWantsWhole,
  categoryRank
} from '@features/purchase/main/categories'

describe('组件分类归一', () => {
  it('旧写法归到模板组件名', () => {
    expect(normalizeCategory('冷却器管')).toBe('冷却器')
    expect(normalizeCategory('冷却器管(闭式)')).toBe('冷却器')
    expect(normalizeCategory('水泵')).toBe('循环水泵')
    expect(normalizeCategory('其他')).toBe('五金件')
  })

  it('不认识的分类原样返回，不丢数据', () => {
    expect(normalizeCategory('填料')).toBe('填料')
    expect(normalizeCategory('临时分类')).toBe('临时分类')
  })

  it('排序按模板 13 组顺序，未知的排最后', () => {
    expect(categoryRank('板件')).toBe(0)
    expect(categoryRank('冷却器管')).toBe(categoryRank('冷却器'))
    expect(categoryRank('板件')).toBeLessThan(categoryRank('进出管径'))
    expect(categoryRank('临时分类')).toBeGreaterThan(categoryRank('进出管径'))
  })
})

describe('单位约定', () => {
  it('喷淋水泵固定按台，其它组件没有默认单位', () => {
    expect(unitOfCategory('喷淋水泵')).toBe('台')
    expect(unitOfCategory('板件')).toBeNull()
    expect(unitOfCategory('水泵')).toBeNull()
  })

  it('件/台/张要整数，米/千克允许小数，不认识的单位不拦', () => {
    expect(unitWantsWhole('件')).toBe(true)
    expect(unitWantsWhole('台')).toBe(true)
    expect(unitWantsWhole('米')).toBe(false)
    expect(unitWantsWhole('千克')).toBe(false)
    expect(unitWantsWhole('捆')).toBe(false)
  })
})

describe('数量校验文案', () => {
  it('整件单位填小数会被拦，并说明现在填的是多少', () => {
    expect(qtyProblem('件', 1.5)).toBe('单位是「件」，只能填整数（现在是 1.5）')
    expect(qtyProblem('台', 2.5)).toBe('单位是「台」，只能填整数（现在是 2.5）')
  })

  it('整数、0、可分割单位都不拦', () => {
    expect(qtyProblem('件', 3)).toBeNull()
    expect(qtyProblem('件', 0)).toBeNull()
    expect(qtyProblem('米', 1.25)).toBeNull()
    expect(qtyProblem('', 1.5)).toBeNull()
  })

  it('负数与非数字单独提示', () => {
    expect(qtyProblem('件', -1)).toBe('数量不能是负数')
    expect(qtyProblem('件', Number.NaN)).toBe('数量要是数字')
    expect(qtyProblem('件', Number.POSITIVE_INFINITY)).toBe('数量要是数字')
    expect(qtyProblem('件', null)).toBeNull()
  })
})

describe('单位文本收口', () => {
  it('去空格、空值按兜底单位', () => {
    expect(sanitizeUnit(' 台 ')).toBe('台')
    expect(sanitizeUnit('')).toBe('件')
    expect(sanitizeUnit(undefined)).toBe('件')
    expect(sanitizeUnit(null, '套')).toBe('套')
  })

  it('过长单位截断到 6 个字，不把一句话塞进格子', () => {
    expect(sanitizeUnit('米/件/每套的花纹')).toBe('米/件/每套')
    expect(sanitizeUnit('千克')).toBe('千克')
  })
})

describe('界面数量文本解析', () => {
  it('空串按 0，不报错', () => {
    expect(parseQtyInput('件', '  ')).toEqual({ value: 0, error: null })
  })

  it('整件单位填小数被拦下，带单位名称', () => {
    const result = parseQtyInput('件', '1.5')
    expect(result.error).toBe('单位是「件」，只能填整数（现在是 1.5）')
  })

  it('负数、字母、米数各按各的规则', () => {
    expect(parseQtyInput('件', '-2').error).toBe('数量不能是负数')
    expect(parseQtyInput('件', 'abc').error).toBe('数量要填数字，比如 4')
    expect(parseQtyInput('件', '2')).toEqual({ value: 2, error: null })
    expect(parseQtyInput('米', '1.25')).toEqual({ value: 1.25, error: null })
  })
})
