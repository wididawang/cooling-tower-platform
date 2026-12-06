import { describe, expect, it } from 'vitest'
import { classifyFileKind, guessLibraryCategory, searchKeywordVariants } from '@shared/constants'

describe('文件类型归类', () => {
  it('Inventor 与 CAD 分开，表格/文档/图纸各归各的', () => {
    expect(classifyFileKind('ipt')).toBe('inventor')
    expect(classifyFileKind('.IAM')).toBe('inventor')
    expect(classifyFileKind('dwg')).toBe('cad')
    expect(classifyFileKind('xlsx')).toBe('sheet')
    expect(classifyFileKind('step')).toBe('model3d')
    expect(classifyFileKind('.PDF')).toBe('pdf')
  })

  it('没有后缀或陌生后缀归「其他」，不报错', () => {
    expect(classifyFileKind(null)).toBe('other')
    expect(classifyFileKind('')).toBe('other')
    expect(classifyFileKind('xyz')).toBe('other')
  })
})

describe('资料库自动归类', () => {
  it('只为成词组的关键字打标，单字不误判', () => {
    expect(guessLibraryCategory('G:\\lc\\闭式塔\\KBL-500T.dwg')).toBe('closed')
    expect(guessLibraryCategory('G:\\lc\\开式塔\\100K.pdf')).toBe('open')
    expect(guessLibraryCategory('G:\\lc\\开启记录.xlsx')).toBe('other')
    expect(guessLibraryCategory('G:\\lc\\开头说明.docx')).toBe('other')
  })
})

describe('检索关键词变体', () => {
  it('100T 同时认 100t / 100-T / 100吨', () => {
    const variants = searchKeywordVariants('100T')
    expect(variants).toContain('100T')
    expect(variants).toContain('100吨')
    expect(variants).toContain('100-T')
    expect(variants).toContain('100_T')
  })

  it('不是「数字+T」的关键词，不加变体也不报错', () => {
    expect(searchKeywordVariants('板件')).toEqual(['板件'])
    expect(searchKeywordVariants('   ')).toEqual([])
  })
})
