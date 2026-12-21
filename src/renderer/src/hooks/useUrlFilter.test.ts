import { describe, expect, it } from 'vitest'
import { parseEnumParam, parseEnumParamWithLegacy, parseTextParam, URL_TEXT_MAX_LENGTH, withLegacyParam, withParam } from './useUrlFilter'

const STATUS = ['all', 'open', 'closed'] as const

describe('筛选条件 URL 参数纯函数（V1.12 O5）', () => {
  it('枚举参数：合法值原样返回，非法值/空值回退默认 all', () => {
    expect(parseEnumParam('closed', STATUS, 'all')).toBe('closed')
    expect(parseEnumParam('open', STATUS, 'all')).toBe('open')
    expect(parseEnumParam('deleted', STATUS, 'all')).toBe('all')
    expect(parseEnumParam('', STATUS, 'all')).toBe('all')
    expect(parseEnumParam(null, STATUS, 'all')).toBe('all')
    expect(parseEnumParam(undefined, STATUS, 'all')).toBe('all')
    expect(parseEnumParam('all', STATUS, 'open')).toBe('all')
  })

  it('文本参数：去首尾空白、超长截断、空值归一为空串', () => {
    expect(parseTextParam('  华瑞  ')).toBe('华瑞')
    expect(parseTextParam(null)).toBe('')
    expect(parseTextParam(undefined)).toBe('')
    expect(parseTextParam('   ')).toBe('')
    expect(parseTextParam('x'.repeat(200)).length).toBe(URL_TEXT_MAX_LENGTH)
    expect(parseTextParam('abcdef', 4)).toBe('abcd')
  })

  it('withParam 只增删当前 key，保留其它参数；空值或等于默认值时从 URL 移除', () => {
    const prev = new URLSearchParams('tab=equipment&as.keyword=风机&q.status=failed')
    const next = withParam(prev, 'as.status', 'closed')
    expect(next.get('tab')).toBe('equipment')
    expect(next.get('as.keyword')).toBe('风机')
    expect(next.get('q.status')).toBe('failed')
    expect(next.get('as.status')).toBe('closed')
    // 不修改原对象
    expect(prev.get('as.status')).toBeNull()

    const cleared = withParam(next, 'as.status', '')
    expect(cleared.get('as.status')).toBeNull()
    expect(cleared.get('as.keyword')).toBe('风机')

    const backToDefault = withParam(next, 'tab', 'orders', 'orders')
    expect(backToDefault.get('tab')).toBeNull()
    expect(backToDefault.get('as.keyword')).toBe('风机')
  })
})

describe('筛选条件 URL 参数纯函数（V1.13 N7 as.tab 与旧 tab 兼容）', () => {
  const TABS = ['orders', 'equipment'] as const

  it('parseEnumParamWithLegacy：新 key 优先，缺失时读旧 key，非法值回退 fallback', () => {
    expect(parseEnumParamWithLegacy(new URLSearchParams('as.tab=equipment'), 'as.tab', TABS, 'orders', 'tab')).toBe('equipment')
    // 旧链接只有裸 tab
    expect(parseEnumParamWithLegacy(new URLSearchParams('tab=equipment'), 'as.tab', TABS, 'orders', 'tab')).toBe('equipment')
    // 新旧同时存在时以新 key 为准
    expect(parseEnumParamWithLegacy(new URLSearchParams('as.tab=orders&tab=equipment'), 'as.tab', TABS, 'orders', 'tab')).toBe('orders')
    expect(parseEnumParamWithLegacy(new URLSearchParams('as.tab=bad&tab=equipment'), 'as.tab', TABS, 'orders', 'tab')).toBe('orders')
    expect(parseEnumParamWithLegacy(new URLSearchParams('tab=bad'), 'as.tab', TABS, 'orders', 'tab')).toBe('orders')
    expect(parseEnumParamWithLegacy(new URLSearchParams(''), 'as.tab', TABS, 'orders', 'tab')).toBe('orders')
    // 不传 legacyKey 时忽略旧参数
    expect(parseEnumParamWithLegacy(new URLSearchParams('tab=equipment'), 'as.tab', TABS, 'orders')).toBe('orders')
  })

  it('withLegacyParam：写入新 key 时删除旧 tab；切回默认值只删新 key 也不留旧 key', () => {
    const legacy = new URLSearchParams('tab=equipment&as.status=closed')
    const switched = withLegacyParam(legacy, 'as.tab', 'equipment', 'orders', 'tab')
    expect(switched.get('as.tab')).toBe('equipment')
    expect(switched.get('tab')).toBeNull()
    expect(switched.get('as.status')).toBe('closed')
    // 原对象不被修改
    expect(legacy.get('tab')).toBe('equipment')

    const backToDefault = withLegacyParam(switched, 'as.tab', 'orders', 'orders', 'tab')
    expect(backToDefault.get('as.tab')).toBeNull()
    expect(backToDefault.get('tab')).toBeNull()
    expect(backToDefault.get('as.status')).toBe('closed')
  })
})