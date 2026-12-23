import { describe, expect, it } from 'vitest'
import { applyAdjustments, computeProcurement, roundQty, validateTowerQty } from './calculation'
import type { CalcMaterialInput, CalcResult } from './calculation'

let seq = 0
function item(overrides: Partial<CalcMaterialInput> = {}): CalcMaterialInput {
  seq += 1
  return {
    materialId: `m-${seq}`,
    configurationId: 'cfg-1',
    configurationCode: 'STD',
    configurationName: '标准配置',
    revisionCode: 'V1',
    category: '板件',
    name: '侧板',
    spec: '1000×1000×2',
    unit: '件',
    qtyPerTower: 2,
    materialCode: null,
    ...overrides
  }
}

const EMPTY_ADJ = { qtyEdits: {}, removedRowIds: [], addedRows: [] }

describe('采购清单计算（规格 §3.3 / 验收测试 2）', () => {
  it('验收测试 2：A 2件、B 5件、C 10米，5 台 → 10件 / 25件 / 50米', () => {
    const result = computeProcurement({
      towerQty: 5,
      items: [
        item({ category: '板件', name: '侧板', spec: 'A', unit: '件', qtyPerTower: 2 }),
        item({ category: '风机', name: '电机', spec: 'B', unit: '件', qtyPerTower: 5 }),
        item({ category: '管件', name: '铜管', spec: 'C', unit: '米', qtyPerTower: 10 })
      ]
    })
    expect(result.issues).toEqual([])
    expect(result.rows.map((row) => [row.name, row.qty, row.unit])).toEqual([
      ['侧板', 10, '件'],
      ['电机', 25, '件'],
      ['铜管', 50, '米']
    ])
    expect(result.totalsByUnit).toEqual([
      { unit: '件', qty: 35 },
      { unit: '米', qty: 50 }
    ])
    expect(result.steps[0]?.formula).toBe('2 × 5 台 = 10')
    expect(result.steps[0]?.detail).toContain('标准配置 V1')
  })

  it('浮点收口：0.1 × 3 = 0.3 而不是 0.30000000000000004', () => {
    const result = computeProcurement({ towerQty: 3, items: [item({ qtyPerTower: 0.1 })] })
    expect(result.rows[0]?.qty).toBe(0.3)
    expect(roundQty(1.23456)).toBe(1.235)
    expect(result.rows[0]?.qty).toBe(roundQty(0.1 * 3))
  })

  it('单台用量为空或为 0：保留行、报异常、总量为 null，不当成 0 也不丢弃', () => {
    const empty = computeProcurement({ towerQty: 4, items: [item({ spec: 'X1', qtyPerTower: null })] })
    expect(empty.rows).toHaveLength(1)
    expect(empty.rows[0]?.qty).toBeNull()
    expect(empty.issues.map((issue) => issue.code)).toContain('QTY_MISSING')
    expect(empty.totalsByUnit).toEqual([])

    const zero = computeProcurement({ towerQty: 4, items: [item({ spec: 'X2', qtyPerTower: 0 })] })
    expect(zero.rows[0]?.qty).toBeNull()
    expect(zero.issues.map((issue) => issue.code)).toContain('QTY_NOT_POSITIVE')
  })

  it('无编码时按分类+名称+规格+单位合并并给出提醒，不自动加损耗', () => {
    const result = computeProcurement({
      towerQty: 5,
      items: [
        item({ configurationId: 'cfg-1', configurationName: '标准配置', spec: '6×L-100', qtyPerTower: 6 }),
        item({ configurationId: 'cfg-2', configurationName: '加强配置', spec: '6×L-100', qtyPerTower: 2 })
      ]
    })
    expect(result.rows).toHaveLength(1)
    const row = result.rows[0]
    expect(row?.merged).toBe(true)
    expect(row?.mergeBasis).toBe('same_attrs_no_code')
    expect(row?.perTowerQty).toBe(8)
    expect(row?.qty).toBe(40)
    expect(row?.sources).toHaveLength(2)
    expect(result.issues).toEqual([
      expect.objectContaining({ level: 'warn', code: 'MERGED_WITHOUT_CODE' })
    ])
  })

  it('有物料编码时按 编码+规格+单位 合并，不报无编码提醒', () => {
    const result = computeProcurement({
      towerQty: 2,
      items: [
        item({ configurationId: 'cfg-1', spec: '6×L-100', materialCode: 'MAT-001', qtyPerTower: 6 }),
        item({ configurationId: 'cfg-2', spec: '6×L-100', materialCode: 'MAT-001', qtyPerTower: 1 })
      ]
    })
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]?.mergeBasis).toBe('material_code')
    expect(result.rows[0]?.qty).toBe(14)
    expect(result.issues).toEqual([])
  })

  it('规格不同不合并；单位不一致报异常且不合并', () => {
    const diffSpec = computeProcurement({
      towerQty: 1,
      items: [item({ spec: '6×L-100' }), item({ spec: '8×L-100' })]
    })
    expect(diffSpec.rows).toHaveLength(2)

    const mismatch = computeProcurement({
      towerQty: 1,
      items: [item({ category: '冷却器', name: '冷却器', spec: '6×L-100', unit: '台' }), item({ category: '冷却器', name: '冷却器', spec: '6×L-100', unit: '套' })]
    })
    expect(mismatch.rows).toHaveLength(2)
    expect(mismatch.issues.map((issue) => issue.code)).toContain('UNIT_MISMATCH')
  })

  it('分类/规格/单位为空、同配置重复物料、设备数量非法都报错误', () => {
    const empty = computeProcurement({
      towerQty: 1,
      items: [item({ category: '', spec: '', unit: '', qtyPerTower: 1 })]
    })
    const codes = empty.issues.map((issue) => issue.code)
    expect(codes).toEqual(expect.arrayContaining(['CATEGORY_EMPTY', 'SPEC_EMPTY', 'UNIT_EMPTY']))

    const dup = computeProcurement({
      towerQty: 1,
      items: [item({ spec: 'D1' }), item({ spec: 'D1' })]
    })
    expect(dup.issues.map((issue) => issue.code)).toContain('DUPLICATE_MATERIAL')

    const badQty = computeProcurement({ towerQty: 0, items: [item()] })
    expect(badQty.rows).toEqual([])
    expect(badQty.issues[0]?.code).toBe('TOWER_QTY_INVALID')
  })

  it('设备数量校验：正整数 1~9999', () => {
    expect(validateTowerQty(1)).toBeNull()
    expect(validateTowerQty(9999)).toBeNull()
    expect(validateTowerQty(0)).not.toBeNull()
    expect(validateTowerQty(1.5)).not.toBeNull()
    expect(validateTowerQty(10000)).not.toBeNull()
  })
})

describe('人工调整（改数量 / 删除 / 手动添加）', () => {
  function baseOf(): CalcResult {
    return computeProcurement({
      towerQty: 5,
      items: [
        item({ category: '板件', name: '侧板', spec: 'A', unit: '件', qtyPerTower: 2 }),
        item({ category: '管件', name: '铜管', spec: 'C', unit: '米', qtyPerTower: 10 })
      ]
    })
  }

  it('改数量：标记人工、计算过程写明原计算值，合计随改后数量走', () => {
    const base = baseOf()
    const rowId = base.rows[0]?.rowId as string
    const result = applyAdjustments(base, { ...EMPTY_ADJ, qtyEdits: { [rowId]: 12 } })
    expect(result.rows[0]?.qty).toBe(12)
    expect(result.rows[0]?.edited).toBe(true)
    expect(result.steps[0]?.formula).toBe('人工调整：12 件（系统计算 10 件）')
    expect(result.totalsByUnit).toEqual([
      { unit: '件', qty: 12 },
      { unit: '米', qty: 50 }
    ])
    // 不改原结果
    expect(base.rows[0]?.qty).toBe(10)
    expect(base.rows[0]?.edited).toBe(false)
  })

  it('改数量填 0 或负数：报错误，保留系统计算值', () => {
    const base = baseOf()
    const rowId = base.rows[0]?.rowId as string
    const result = applyAdjustments(base, { ...EMPTY_ADJ, qtyEdits: { [rowId]: 0 } })
    expect(result.rows[0]?.qty).toBe(10)
    expect(result.rows[0]?.edited).toBe(false)
    expect(result.issues.map((issue) => issue.code)).toContain('EDIT_QTY_INVALID')
  })

  it('删除行：从清单和合计里去掉；删除后再改数量按删除处理并提醒', () => {
    const base = baseOf()
    const rowId = base.rows[1]?.rowId as string
    const removed = applyAdjustments(base, { ...EMPTY_ADJ, removedRowIds: [rowId] })
    expect(removed.rows).toHaveLength(1)
    expect(removed.totalsByUnit).toEqual([{ unit: '件', qty: 10 }])

    const both = applyAdjustments(base, { ...EMPTY_ADJ, removedRowIds: [rowId], qtyEdits: { [rowId]: 99 } })
    expect(both.rows).toHaveLength(1)
    expect(both.issues.map((issue) => issue.code)).toContain('EDIT_ON_REMOVED_ROW')
  })

  it('手动添加物料：记入手动来源与合计；必填不全或数量非法报错误并跳过', () => {
    const base = baseOf()
    const ok = applyAdjustments(base, {
      ...EMPTY_ADJ,
      addedRows: [{ id: 'x1', category: '紧固件', spec: 'M12', unit: '套', qty: 8, note: '现场补' }]
    })
    expect(ok.rows).toHaveLength(3)
    const manual = ok.rows[2]
    expect(manual?.origin).toBe('manual')
    expect(manual?.rowId).toBe('manual:x1')
    expect(manual?.name).toBe('紧固件 M12')
    expect(manual?.qty).toBe(8)
    expect(ok.steps[2]?.formula).toBe('手动添加：8 套')
    expect(ok.totalsByUnit.find((total) => total.unit === '套')?.qty).toBe(8)

    const bad = applyAdjustments(base, {
      ...EMPTY_ADJ,
      addedRows: [
        { id: 'x2', category: '', spec: 'M12', unit: '套', qty: 1 },
        { id: 'x3', category: '紧固件', spec: 'M12', unit: '套', qty: 0 }
      ]
    })
    expect(bad.rows).toHaveLength(2)
    const codes = bad.issues.map((issue) => issue.code)
    expect(codes).toContain('MANUAL_ROW_INCOMPLETE')
    expect(codes).toContain('MANUAL_ROW_QTY_INVALID')
  })
})