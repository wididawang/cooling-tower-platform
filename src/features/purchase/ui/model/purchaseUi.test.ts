import { describe, expect, it } from 'vitest'
import type { DraftPreviewRow, PurchaseGroup } from '@shared/types'
import { groupListFor, groupsWithNotes, nextRowKey, rowSignature, toRowEdit } from './purchaseUi'

const baseRow: DraftPreviewRow = {
  category: '板件',
  name: '侧板',
  spec: '915*1648',
  unit: '件',
  qty: 2,
  note: null,
  materialId: null,
  evidence: 'library'
}

describe('采购页纯逻辑', () => {
  it('手工行键递增且不重复', () => {
    const a = nextRowKey()
    const b = nextRowKey()
    expect(a).not.toBe(b)
  })

  it('转成可编辑行后用签名识别是否被手工改过', () => {
    const row = toRowEdit(baseRow)
    expect(row.qty).toBe('2')
    expect(rowSignature(row)).toBe(row.baseline)
    expect(rowSignature({ ...row, qty: '3' })).not.toBe(row.baseline)
  })

  it('组件列表先保留卡片顺序，再补手加行带出的新组件', () => {
    const groups: PurchaseGroup[] = [
      { key: 'frame', name: '框架' },
      { key: 'frame', name: '重复项' }
    ]
    const result = groupListFor(groups, [{ category: 'frame' }, { category: '自定义材料' }])
    expect(result).toEqual([
      { key: 'frame', name: '框架' },
      { key: '自定义材料', name: '自定义材料' }
    ])
  })

  it('组件备注只保留非空备注，不给空备注补空字段', () => {
    const groups: PurchaseGroup[] = [
      { key: 'frame', name: '框架', note: '旧备注' },
      { key: 'panel', name: '板件' }
    ]
    expect(groupsWithNotes(groups, { frame: ' 新备注 ', panel: '   ' })).toEqual([
      { key: 'frame', name: '框架', note: '新备注' },
      { key: 'panel', name: '板件' }
    ])
  })
})