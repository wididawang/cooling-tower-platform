import { describe, expect, it } from 'vitest'
import {
  afterSalesExportFilterFromParams,
  buildAfterSalesExportFilter,
  buildQualityExportFilter,
  parseAfterSalesTab,
  qualityExportFilterFromParams,
  QUALITY_URL_KEYS,
  AFTER_SALES_URL_KEYS
} from './ledgerUrlFilter'

/** V1.13 N7：URL 参数 → 导出入参契约（纯函数），页面与导出共用 */
describe('台账 URL 参数 → 导出入参契约（V1.13 N7）', () => {
  it('工单 tab：只带工单三条件，不带设备关键字；与页面 buildAfterSalesExportFilter 结果一致', () => {
    const params = new URLSearchParams('as.equipment=e1&as.status=closed&as.keyword= 风机 &as.eqKeyword=华瑞&q.status=failed')
    const fromUrl = afterSalesExportFilterFromParams(params, { validEquipmentIds: ['e1', 'e2'] })
    expect(fromUrl).toEqual({ equipmentId: 'e1', status: 'closed', keyword: '风机' })
    expect(fromUrl).toEqual(buildAfterSalesExportFilter({ tab: 'orders', equipmentId: 'e1', status: 'closed', keyword: ' 风机 ', equipmentKeyword: '华瑞' }))
    expect(fromUrl).not.toHaveProperty('equipmentKeyword')
  })

  it('设备 tab：只带设备关键字，不带工单筛选；as.tab 优先于旧裸 tab', () => {
    const params = new URLSearchParams('as.tab=equipment&as.equipment=e1&as.status=closed&as.keyword=风机&as.eqKeyword= 华瑞 ')
    expect(parseAfterSalesTab(params)).toBe('equipment')
    expect(afterSalesExportFilterFromParams(params, { validEquipmentIds: ['e1'] })).toEqual({ equipmentKeyword: '华瑞' })

    const both = new URLSearchParams('as.tab=orders&tab=equipment&as.keyword=风机')
    expect(parseAfterSalesTab(both)).toBe('orders')
    expect(afterSalesExportFilterFromParams(both)).toEqual({ equipmentId: 'all', status: 'all', keyword: '风机' })
  })

  it('旧链接兼容：只有裸 tab=equipment 时按设备 tab 解析；裸 tab 非法值回退订单 tab', () => {
    expect(parseAfterSalesTab(new URLSearchParams('tab=equipment'))).toBe('equipment')
    expect(afterSalesExportFilterFromParams(new URLSearchParams('tab=equipment&as.eqKeyword=恒泰'))).toEqual({ equipmentKeyword: '恒泰' })
    expect(parseAfterSalesTab(new URLSearchParams('tab=unknown'))).toBe('orders')
    expect(parseAfterSalesTab(new URLSearchParams(''))).toBe('orders')
  })

  it('非法值回退：状态白名单校验、不存在的设备 id 回退 all、超长关键字截断 120', () => {
    const params = new URLSearchParams(`as.equipment=missing&as.status=deleted&as.keyword=${'x'.repeat(150)}`)
    const filter = afterSalesExportFilterFromParams(params, { validEquipmentIds: ['e1'] })
    expect(filter.equipmentId).toBe('all')
    expect(filter.status).toBe('all')
    expect(filter.keyword).toHaveLength(120)

    // 未提供设备白名单时不校验 id（页面会用设备列表校验后再调用）
    expect(afterSalesExportFilterFromParams(params).equipmentId).toBe('missing')
  })

  it('质量页：q.status/q.project/q.keyword 还原为导出入参，项目 id 校验与非法状态回退', () => {
    const params = new URLSearchParams('q.status=failed&q.project=p1&q.keyword= 动平衡 ')
    expect(params.get(QUALITY_URL_KEYS.project)).toBe('p1')
    expect(AFTER_SALES_URL_KEYS.tab).toBe('as.tab')
    const filter = qualityExportFilterFromParams(params, { validProjectIds: ['p1', 'p2'] })
    expect(filter).toEqual({ projectId: 'p1', status: 'failed', keyword: '动平衡' })
    expect(filter).toEqual(buildQualityExportFilter({ projectId: 'p1', status: 'failed', keyword: ' 动平衡 ' }))

    const bad = new URLSearchParams('q.status=deleted&q.project=gone&q.keyword=   ')
    expect(qualityExportFilterFromParams(bad, { validProjectIds: ['p1'] })).toEqual({ projectId: 'all', status: 'all', keyword: '' })
    expect(qualityExportFilterFromParams(new URLSearchParams(''))).toEqual({ projectId: 'all', status: 'all', keyword: '' })
  })
})