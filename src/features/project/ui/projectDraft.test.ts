import { describe, expect, it } from 'vitest'
import { nextProjectCode, projectCodePart, projectDateText, projectNameText } from './projectDraft'

describe('projectDraft', () => {
  it('日期用本地年月日，两位数补零', () => {
    expect(projectDateText(new Date(2026, 11, 7))).toBe('2026-12-07')
    expect(projectDateText(new Date(2026, 0, 5))).toBe('2026-01-05')
  })

  it('塔型里的斜杠、空格和非法字符压成短横线', () => {
    expect(projectCodePart('KBL-250T / KBL-350T')).toBe('KBL-250T-KBL-350T')
    expect(projectCodePart('  KBL/500T  ')).toBe('KBL-500T')
    expect(projectCodePart('***')).toBe('冷却塔')
  })

  it('默认编号是塔型-创建日期，重名自动加序号', () => {
    const base = nextProjectCode('KBL-250T', '2026-12-07', [])
    expect(base).toBe('KBL-250T-2026-12-07')
    expect(nextProjectCode('KBL-250T', '2026-12-07', [base])).toBe('KBL-250T-2026-12-07-2')
    expect(nextProjectCode('KBL-250T', '2026-12-07', [base, `${base}-2`])).toBe('KBL-250T-2026-12-07-3')
  })

  it('编号不会超过 40 个字符', () => {
    const long = 'A'.repeat(30)
    const code = nextProjectCode(long, '2026-12-07', [])
    expect(code.length).toBeLessThanOrEqual(40)
    expect(code.startsWith(long)).toBe(true)
  })

  it('项目名称按客户+塔型+日期拼接，空客户不留下双空格', () => {
    expect(projectNameText('无锡某公司', 'KBL-250T', '2026-12-07')).toBe('无锡某公司 KBL-250T 2026-12-07')
    expect(projectNameText('', 'KBL-250T', '2026-12-07')).toBe('KBL-250T 2026-12-07')
    expect(projectNameText('', '', '2026-12-07')).toBe('冷却塔 2026-12-07')
  })
})
