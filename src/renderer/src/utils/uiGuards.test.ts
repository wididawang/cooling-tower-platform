import { describe, expect, it } from 'vitest'
import { cadConflictNames, confirmLevelMeta, exportStatusLabel, groupIssues, issueFixRoute } from './uiGuards'

describe('confirmLevelMeta 确认框三级', () => {
  it('危险级：红按钮、焦点落在取消、防回车误触', () => {
    expect(confirmLevelMeta('danger')).toEqual({ tone: 'danger', initialFocus: 'cancel', badge: '危险操作' })
  })
  it('谨慎级：普通色调但焦点落在取消', () => {
    expect(confirmLevelMeta('caution').initialFocus).toBe('cancel')
    expect(confirmLevelMeta('caution').tone).toBe('default')
  })
  it('普通级与未标注：焦点落在确认、无徽章', () => {
    expect(confirmLevelMeta('normal')).toEqual({ tone: 'default', initialFocus: 'confirm', badge: null })
    expect(confirmLevelMeta(undefined).initialFocus).toBe('confirm')
  })
})

describe('cadConflictNames 与主进程同口径', () => {
  it('同名多份（大小写/空格差异）判冲突', () => {
    expect(cadConflictNames(['KBL-250T总装.dwg', ' kbl-250t总装.DWG '])).toEqual(['kbl-250t总装.dwg'])
  })
  it('不同名不冲突，空名忽略，空列表无冲突', () => {
    expect(cadConflictNames(['a.dwg', 'b.dwg'])).toEqual([])
    expect(cadConflictNames(['', '  '])).toEqual([])
    expect(cadConflictNames([])).toEqual([])
  })
})

describe('groupIssues / issueFixRoute / exportStatusLabel', () => {
  it('异常按等级分组', () => {
    const grouped = groupIssues([
      { level: 'error' as const, code: 'A', message: 'x' },
      { level: 'warn' as const, code: 'B', message: 'y' }
    ])
    expect(grouped.errors).toHaveLength(1)
    expect(grouped.warns).toHaveLength(1)
  })
  it('图纸异常跳资料库、用料异常跳工程资料库、未知不给假跳转', () => {
    expect(issueFixRoute('LIBRARY_FILE_CONFLICT')?.to).toBe('/library')
    expect(issueFixRoute('QTY_MISSING')?.to).toBe('/engineering')
    expect(issueFixRoute('SOMETHING_ELSE')).toBeNull()
  })
  it('只有已确认订单算正式导出', () => {
    expect(exportStatusLabel('confirmed')).toContain('正式导出')
    expect(exportStatusLabel('draft')).toContain('草稿导出')
    expect(exportStatusLabel('cancelled')).toContain('草稿导出')
  })
})
