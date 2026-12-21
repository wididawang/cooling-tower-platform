import { beforeEach, describe, expect, it } from 'vitest'
import { reportIssue, routeLabel, useIssueStore } from './issueStore'

const store = useIssueStore

beforeEach(() => {
  store.getState().clear()
})

describe('问题弹窗队列', () => {
  it('按顺序排队，关闭当前后下一条接上', () => {
    reportIssue({ message: '第一条' })
    reportIssue({ message: '第二条' })

    expect(store.getState().items.map((item) => item.message)).toEqual(['第一条', '第二条'])
    store.getState().dismiss()
    expect(store.getState().items.map((item) => item.message)).toEqual(['第二条'])
  })

  it('同一句话和同一位置 3 秒内不重复入队', () => {
    const target = { path: '/projects', anchorId: 'project-code', label: '项目台账 · 项目编号' }
    reportIssue({ message: '请填写项目编号', target })
    reportIssue({ message: '请填写项目编号', target })

    expect(store.getState().items).toHaveLength(1)
  })

  it('保留跨页面定位信息，标题为空时给默认标题', () => {
    const target = { path: '/bom', anchorId: 'multi-tower-qty', label: '采购清单 · 台数' }
    reportIssue({ message: '台数要填 1 以上的整数', target })

    const item = store.getState().items[0]
    expect(item?.title).toBe('操作没完成')
    expect(item?.target).toEqual(target)
  })

  it('路由标签覆盖首页、项目详情和未知页面', () => {
    expect(routeLabel('/')).toBe('仪表盘')
    expect(routeLabel('/projects/abc')).toBe('项目详情')
    expect(routeLabel('/unknown')).toBe('当前页面')
  })
})
