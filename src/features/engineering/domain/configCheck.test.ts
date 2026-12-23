import { describe, expect, it } from 'vitest'
import { checkConfigIntegrity } from './configCheck'
import type { IntegrityInput } from './configCheck'

const base: IntegrityInput = {
  config: {
    status: 'active',
    currentRevisionId: 'rev-1',
    configurationCode: 'STD',
    configurationName: '标准配置'
  },
  specs: [{ attributeKey: 'flow', attributeName: '冷却水量', attributeValue: '100' }],
  materials: [{ category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 6 }]
}

describe('配置资料完整性检查', () => {
  it('资料齐全时没有问题', () => {
    expect(checkConfigIntegrity(base)).toEqual([])
  })

  it('停用、无版本、无物料各报一条错误', () => {
    const issues = checkConfigIntegrity({
      config: { ...base.config, status: 'disabled', currentRevisionId: null },
      specs: [],
      materials: []
    })
    const codes = issues.map((issue) => issue.code)
    expect(codes).toContain('CONFIG_DISABLED')
    expect(codes).toContain('NO_REVISION')
    expect(codes).toContain('NO_MATERIALS')
    expect(issues.every((issue) => issue.level === 'error')).toBe(true)
  })

  it('单台用量为空报错误，为 0 只给提醒', () => {
    const missing = checkConfigIntegrity({
      ...base,
      materials: [{ category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: null }]
    })
    expect(missing.map((issue) => issue.code)).toContain('QTY_MISSING')

    // 客户确认留空的行不再报「单台用量为空」
    const confirmed = checkConfigIntegrity({
      ...base,
      materials: [{ category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: null, qtyBlankConfirmed: true }]
    })
    expect(confirmed.map((issue) => issue.code)).not.toContain('QTY_MISSING')

    const zero = checkConfigIntegrity({
      ...base,
      materials: [{ category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 0 }]
    })
    const warn = zero.find((issue) => issue.code === 'QTY_NOT_POSITIVE')
    expect(warn?.level).toBe('warn')
  })

  it('同分类同规格重复出现报重复；单位不一致单独提示', () => {
    const dup = checkConfigIntegrity({
      ...base,
      materials: [
        { category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 6 },
        { category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 6 }
      ]
    })
    expect(dup.map((issue) => issue.code)).toContain('DUPLICATE_MATERIAL')

    const mismatch = checkConfigIntegrity({
      ...base,
      materials: [
        { category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 6 },
        { category: '冷却器', spec: '6×L-100', unit: '套', qtyPerTower: 6 }
      ]
    })
    expect(mismatch.map((issue) => issue.code)).toContain('UNIT_MISMATCH')
  })

  it('分类/规格/单位为空、规格参数不完整都报错误', () => {
    const issues = checkConfigIntegrity({
      ...base,
      specs: [{ attributeKey: 'flow', attributeName: '冷却水量', attributeValue: '' }],
      materials: [{ category: '', spec: '', unit: '', qtyPerTower: 1 }]
    })
    const codes = issues.map((issue) => issue.code)
    expect(codes).toEqual(expect.arrayContaining(['SPEC_PARAM_INCOMPLETE', 'CATEGORY_EMPTY', 'SPEC_EMPTY', 'UNIT_EMPTY']))
  })
})