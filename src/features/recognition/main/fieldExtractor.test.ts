import { describe, expect, it } from 'vitest'
import { compactOcrText, correctCustomerName, extractContractFields, findQtys } from './fieldExtractor'

describe('统一字段抽取', () => {
  it('识别一份合同里的两个塔型', () => {
    const text = ['甲方：上海兆力申炉设备有限公司', '合同编号：xS2026092101', '规格型号', 'KBL-3#', 'KBL-8#'].join('\n')
    const fields = extractContractFields(text, ['KBL-3#', 'KBL-8#'], ['上海兆力电炉设备有限公司'])
    expect(fields.multiTower).toBe(true)
    expect(fields.towerList).toEqual([
      { model: 'KBL-3#', qty: 1 },
      { model: 'KBL-8#', qty: 1 }
    ])
    expect(fields.customer?.value).toBe('上海兆力电炉设备有限公司')
    expect(fields.contractNo?.value).toBe('XS2026092101')
  })

  it('只差一个字的客户名用已入库名称纠正', () => {
    expect(correctCustomerName('上海兆力申炉设备有限公司', ['上海兆力电炉设备有限公司'])).toBe(
      '上海兆力电炉设备有限公司'
    )
    expect(correctCustomerName('福州景城贸易有限公司', ['上海兆力电炉设备有限公司'])).toBe('福州景城贸易有限公司')
  })

  it('OCR 常见误识别先做归一', () => {
    expect(compactOcrText('KBL一3〇〇T 申炉')).toContain('KBL-')
    expect(compactOcrText('蚬格型号')).toBe('规格型号')
    expect(compactOcrText('KBL-IOOT')).toBe('KBL-100T')
  })

  it('扫描合同表格被拆成列后，仍识别闭塔和开塔各一台', () => {
    const text = compactOcrText(
      [
        '产品名称',
        '闭式冷却塔',
        '开式冷却塔',
        '循环泵',
        '提升泵',
        '规格型号',
        'KBL-IOOT',
        'KEDB-250',
        '150KQW290-50',
        '200KQW300-20',
        '数量 单价（元）',
        '90000',
        '50000',
        '1台'
      ].join('\n')
    )
    const fields = extractContractFields(text, ['200K'])
    expect(fields.multiTower).toBe(true)
    expect(fields.towerList).toEqual([
      { model: 'KBL-100T', qty: 1 },
      { model: 'KEDB-250T', qty: 1 }
    ])
    expect(fields.towerGroups).toEqual([
      { kind: 'closed', label: '闭式塔', models: ['KBL-100T'] },
      { kind: 'open', label: '开式塔', models: ['KEDB-250T'] }
    ])
  })

  it('合同表格里数量列丢了单位也能识别', () => {
    const text = ['规格型号', 'KBL-300T', '数量', '1', 'Y150,000.00', '单位', '口'].join('\n')
    const fields = extractContractFields(text, ['KBL-300T'])
    expect(fields.qtys[0]?.value).toBe('1')
  })

  it('Word 表格一行一条记录时，同一开式塔窗口能收多个型号', () => {
    const text = [
      '产品名称\t规格型号\t数量\t单价（元）\t总金额（元）\t备注',
      '闭式冷却塔\tKBL-350T\t3台\t170000\t510000\t冷却3套20T感应电炉电气部分',
      '开式冷却塔\tKEDK-1200T\t1台\t228000\t228000\t冷却3套20T感应电炉炉体部分',
      '炉体循环泵\tDFW200-400/4/75\t4台\t25000\t100000\t三用一备',
      '开式冷却塔\tKEDK-500T\t1台\t95000\t95000\t冷却三机三流结晶器',
      '开式冷却塔\tKEDB-400T\t1台\t80000\t80000\t冷却二冷水'
    ].join('\n')
    const fields = extractContractFields(text, [])
    expect(fields.multiTower).toBe(true)
    expect(fields.towerList).toEqual([
      { model: 'KBL-350T', qty: 3 },
      { model: 'KEDK-1200T', qty: 1 },
      { model: 'KEDK-500T', qty: 1 },
      { model: 'KEDB-400T', qty: 1 }
    ])
    expect(fields.towerGroups).toEqual([
      { kind: 'closed', label: '闭式塔', models: ['KBL-350T'] },
      { kind: 'open', label: '开式塔', models: ['KEDK-1200T', 'KEDK-500T', 'KEDB-400T'] }
    ])
  })

  it('KEDK 在合同里标成开式塔时，按原文归到开式窗口', () => {
    const text = ['开式冷却塔\tKEDK-1200T\t1台', '闭式冷却塔\tKEDK-1000T\t1台'].join('\n')
    const fields = extractContractFields(text, [])
    expect(fields.towerGroups).toEqual([
      { kind: 'closed', label: '闭式塔', models: ['KEDK-1000T'] },
      { kind: 'open', label: '开式塔', models: ['KEDK-1200T'] }
    ])
  })

  it('没有表格上下文的「数量 1 箱」不当作塔数', () => {
    expect(findQtys('工具数量：1箱，包装数量：2箱')).toEqual([])
  })

  it('KEDB 系列不再显示未识别', () => {
    const text = ['选用KEDB-200T型 横流式 闭式冷却塔1台', '设备型号 KEDB-200', '冷却循环水量 200m3/h'].join('\n')
    const fields = extractContractFields(text, ['KEDB-200T'])
    expect(fields.models[0]?.value).toBe('KEDB-200T')
    expect(fields.towerQty).toBe(1)
    expect(fields.towerList).toEqual([{ model: 'KEDB-200T', qty: 1 }])
  })

  it('同一方案多段选型句按型号合并台数', () => {
    const text = [
      '冷却3套12T加大炉，选用KBL-250T型 闭式冷却塔3台。',
      '选用KEDK-1000T型 闭式冷却塔1台。',
      '选用KEDK-300T型 闭式冷却塔1台。',
      '备用，选用KBL-250T型 闭式冷却塔1台。',
      '备用，选用KEDK-300T型 闭式冷却塔1台。'
    ].join('\n')
    const fields = extractContractFields(text, ['KBL-250T', 'KEDK-1000T', 'KEDK-300T'])
    expect(fields.towerList).toEqual([
      { model: 'KBL-250T', qty: 4 },
      { model: 'KEDK-1000T', qty: 1 },
      { model: 'KEDK-300T', qty: 2 }
    ])
    expect(fields.multiTower).toBe(true)
  })

  it('风机/水泵台数不抢塔数', () => {
    const text = ['选用KBL-500T型 闭式冷却塔1台', '风机 48000m3/h*5台', '喷淋水泵 3台，2用1备'].join('\n')
    const fields = extractContractFields(text, ['KBL-500T'])
    expect(fields.towerQty).toBe(1)
    expect(fields.towerList).toEqual([{ model: 'KBL-500T', qty: 1 }])
  })

  it('保留 KBL-320KW 后缀，不改成 KBL-320T', () => {
    const text = '选用KBL-320kw型 闭式冷却塔1台'
    const fields = extractContractFields(text, ['KBL-320KW'])
    expect(fields.models[0]?.value).toBe('KBL-320KW')
    expect(fields.towerList).toEqual([{ model: 'KBL-320KW', qty: 1 }])
  })

  it('DFPL/GDNT 等非 KBL 型号也能进塔型计划', () => {
    const fields = extractContractFields(['冷却塔型号 DFPL-400', '设备型号 DFPL-400'].join('\n'), ['DFPL-400'])
    expect(fields.towerList).toEqual([{ model: 'DFPL-400', qty: 1 }])
    const gdnt = extractContractFields(['冷却水塔建设 叁台', '设备型号 GDNT-1200'].join('\n'), ['GDNT-1200'])
    expect(gdnt.towerList).toEqual([{ model: 'GDNT-1200', qty: 1 }])
  })

  it('选型句之外的标题型号不误判成第二台塔', () => {
    const text = ['选用KBL-150T型 闭式冷却塔1台', '1.1KBL-120T 不锈钢 闭式冷却塔单台参数', '设备型号 KBL-150T'].join(
      '\n'
    )
    const fields = extractContractFields(text, ['KBL-150T'])
    expect(fields.towerList).toEqual([{ model: 'KBL-150T', qty: 1 }])
  })
})
