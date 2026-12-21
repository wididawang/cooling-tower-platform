import { describe, expect, it } from 'vitest'
import { buildAfterSalesPrintHtml, buildQualityPrintHtml, escapeHtml, type WorkOrderPrintRow } from './ledgerPrint'

const order = (patch: Partial<WorkOrderPrintRow>): WorkOrderPrintRow => ({
  id: 'w1',
  equipmentLabel: '无锡华瑞化工 · SN-001',
  title: '风机异响',
  status: 'closed',
  technician: null,
  issue: null,
  partsNote: null,
  resolution: null,
  scheduledDate: null,
  revisitDue: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-02T00:00:00.000Z',
  ...patch
})

describe('台账打印 HTML（V1.12 O7）', () => {
  it('escapeHtml 转义脚本标签、& 与单双引号', () => {
    expect(escapeHtml('<script>alert("x")</script>')).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
    expect(escapeHtml(`A & B '单引号' "双引号"`)).toBe('A &amp; B &#39;单引号&#39; &quot;双引号&quot;')
    expect(escapeHtml(null)).toBe('')
    expect(escapeHtml(undefined)).toBe('')
  })

  it('业务字段里的脚本与引号在打印页被转义，不会原样进 HTML', () => {
    const html = buildAfterSalesPrintHtml({
      equipment: [
        {
          customerName: '<script>alert(1)</script>',
          projectCode: 'P&1',
          projectName: '"一期"',
          productCode: null,
          serialNo: null,
          installedAt: null,
          note: `it's ok`
        }
      ],
      orders: [order({ title: '<img src=x onerror=alert(2)>', issue: `A&B "C"` })],
      generatedAt: '2026-12-19 10:30'
    })
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('&lt;img src=x onerror=alert(2)&gt;')
    expect(html).toContain('P&amp;1')
    expect(html).toContain('&quot;一期&quot;')
    expect(html).toContain('A&amp;B &quot;C&quot;')
    expect(html).toContain('it&#39;s ok')
  })

  it('质量问题标题与实测值同样转义', () => {
    const html = buildQualityPrintHtml({
      records: [
        {
          projectCode: null,
          projectName: null,
          title: '<b>动平衡</b> & "复测"',
          status: 'failed',
          plannedDate: null,
          standardNote: null,
          measuredValue: '<script>x</script>',
          resultNote: `'超'`,
          updatedAt: '2026-12-02T00:00:00.000Z'
        }
      ],
      generatedAt: '2026-12-19 10:30'
    })
    expect(html).not.toContain('<b>')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;b&gt;动平衡&lt;/b&gt; &amp; &quot;复测&quot;')
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;')
    expect(html).toContain('&#39;超&#39;')
  })

  it('空数据打印仍输出“暂无记录”，不出现空白表或报错', () => {
    const afterSales = buildAfterSalesPrintHtml({ equipment: [], orders: [], generatedAt: '2026-12-19 10:30' })
    expect(afterSales).toContain('暂无记录')
    expect(afterSales).toContain('设备 0 台 · 工单 0 条（未关闭 0 条）')
    expect(afterSales).toContain('平均关闭 —')
    const quality = buildQualityPrintHtml({ records: [], generatedAt: '2026-12-19 10:30' })
    expect(quality).toContain('暂无记录')
    expect(quality).toContain('检验记录 0 条')
  })

  it('售后页眉平均关闭天数按首次关闭事件计算；缺事件时标含估算', () => {
    const orders = [
      order({ id: 'w1', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-10T00:00:00.000Z' }),
      order({ id: 'w2', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-09T00:00:00.000Z' })
    ]
    const exact = buildAfterSalesPrintHtml({
      equipment: [],
      orders,
      generatedAt: '2026-12-19 10:30',
      events: [
        { entityId: 'w1', action: '关闭工单', createdAt: '2026-12-03T00:00:00.000Z' },
        { entityId: 'w2', action: '关闭工单', createdAt: '2026-12-05T00:00:00.000Z' }
      ]
    })
    // (2 + 4) / 2 = 3 天，忽略 updatedAt 的 9/8 天估算
    expect(exact).toContain('平均关闭 3 天')
    expect(exact).not.toContain('含估算')

    const mixed = buildAfterSalesPrintHtml({
      equipment: [],
      orders,
      generatedAt: '2026-12-19 10:30',
      events: [{ entityId: 'w1', action: '关闭工单', createdAt: '2026-12-03T00:00:00.000Z' }]
    })
    // w1 事件 2 天；w2 缺事件按 updatedAt 估算 8 天 → (2 + 8) / 2 = 5 天（含估算）
    expect(mixed).toContain('平均关闭 5 天（含估算）')
  })
})