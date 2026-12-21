import { describe, expect, it } from 'vitest'
import {
  compareTowerModel,
  guessCardKind,
  parsePurchaseFiles,
  parsePurchaseGroups,
  parsePurchaseTowers
} from './purchaseRules'

describe('V1.17 P3 采购纯规则拆分', () => {
  it('型号类型猜测与自然排序保持原行为', () => {
    expect(guessCardKind('KBL-500T')).toBe('closed')
    expect(guessCardKind('KXL-500T')).toBe('open')
    expect(['KBL-1000T', 'KBL-100T', 'KBL-200T'].sort(compareTowerModel)).toEqual(['KBL-100T', 'KBL-200T', 'KBL-1000T'])
  })

  it('附件清单只接受字符串数组，坏 JSON 返回空数组', () => {
    expect(parsePurchaseFiles('["a.pdf",2,"b.xlsx"]')).toEqual(['a.pdf', 'b.xlsx'])
    expect(parsePurchaseFiles('not-json')).toEqual([])
    expect(parsePurchaseFiles(null)).toEqual([])
  })

  it('塔型数组缺省回退订单抬头，过滤无效项并保留草稿数量', () => {
    expect(parsePurchaseTowers(null, 'KXL-500T', 0)).toEqual([{ model: 'KXL-500T', qty: 1 }])
    expect(
      parsePurchaseTowers('[{"model":"KXL-500T","qty":2,"draftQty":3},{"model":"","qty":1},{"qty":2},{"model":"KBL-100T","qty":1}]', 'X', 1)
    ).toEqual([
      { model: 'KXL-500T', qty: 2, draftQty: 3 },
      { model: 'KBL-100T', qty: 1 }
    ])
    expect(parsePurchaseTowers('broken', 'KXL-700T', 2)).toEqual([{ model: 'KXL-700T', qty: 2 }])
  })

  it('组件分组清洗空键、默认名称与备注长度，空结果按未保存处理', () => {
    expect(parsePurchaseGroups('[]')).toBeNull()
    expect(parsePurchaseGroups('oops')).toBeNull()
    expect(parsePurchaseGroups('[{"key":" 管件 ","note":"   "},{"key":"","name":"x"},{"key":"阀件","name":"阀门","note":" 备注 "}]')).toEqual([
      { key: '管件', name: '管件' },
      { key: '阀件', name: '阀门', note: '备注' }
    ])
  })
})