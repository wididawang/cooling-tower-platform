import { describe, expect, it } from 'vitest'
import { modelFromFileName, normalizeModelKey, safeFileName } from '@features/purchase/main/materialExcel'

describe('塔型归一', () => {
  it('大小写、空格、横线、井号、全角括号都不参与比对', () => {
    expect(normalizeModelKey('KBL-500T')).toBe('KBL500T')
    expect(normalizeModelKey('kbl 500t')).toBe('KBL500T')
    expect(normalizeModelKey('KBL（500）T')).toBe('KBL500T')
    expect(normalizeModelKey('KBL#500T')).toBe('KBL500T')
    expect(normalizeModelKey('H-400T-ZL')).toBe('H400TZL')
  })

  it('同塔型不同写法归一后相等，判重才有意义', () => {
    expect(normalizeModelKey('KBL-35OT')).not.toBe(normalizeModelKey('KBL-350T'))
  })
})

describe('导出文件名', () => {
  it('Windows 非法字符换成下划线', () => {
    expect(safeFileName('KBL/500:T*?T')).toBe('KBL_500_T__T')
    expect(safeFileName('KBL"500"T')).toBe('KBL_500_T')
  })

  it('结尾的点和空格删掉（否则系统会截断）', () => {
    expect(safeFileName('KBL-500T. .')).toBe('KBL-500T')
    expect(safeFileName('  KBL-500T  ')).toBe('KBL-500T')
  })

  it('空白名给兜底名，超过 80 字截断，设备名加前缀', () => {
    expect(safeFileName('   ')).toBe('未命名塔型')
    expect(safeFileName('A'.repeat(100))).toHaveLength(80)
    expect(safeFileName('CON')).toBe('_CON')
    expect(safeFileName('LPT1')).toBe('_LPT1')
  })

  it('中文塔型原样保留', () => {
    expect(safeFileName('100K闭式塔')).toBe('100K闭式塔')
  })
})

describe('从文件名反推塔型', () => {
  it('几种常见后缀写法都能剥掉', () => {
    expect(modelFromFileName('KBL-500T单台用料.xlsx')).toBe('KBL-500T')
    expect(modelFromFileName('KBL-500T(单台用料).xlsx')).toBe('KBL-500T')
    expect(modelFromFileName('KBL-500T（单台用料）.xlsx')).toBe('KBL-500T')
    expect(modelFromFileName('KBL-500T-单台用料.xlsx')).toBe('KBL-500T')
    expect(modelFromFileName('KBL-500T 单台用料.xlsx')).toBe('KBL-500T')
  })

  it('没有后缀的普通文件名原样当塔型', () => {
    expect(modelFromFileName('KBL-500T.xlsx')).toBe('KBL-500T')
    expect(modelFromFileName('D:/资料/100K.xlsx')).toBe('100K')
  })
})
