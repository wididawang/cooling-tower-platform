import { describe, expect, it } from 'vitest'
import { buildSummary, canExtract, extractKeywords, normalizeText } from '@features/library/main/libraryContent'

describe('libraryContent 内容提取', () => {
  it('normalizeText 去掉标签和多余空白', () => {
    expect(normalizeText('<p>KBL-300T   冷却塔</p>')).toBe('KBL-300T 冷却塔')
  })

  it('buildSummary 截到 160 字以内', () => {
    const summary = buildSummary('x'.repeat(500))
    expect(summary.length).toBe(160)
  })

  it('extractKeywords 抓塔型、尺寸、功率和流量', () => {
    const keywords = extractKeywords('KBL-300T 外形 3000*1250*1.8 喷淋泵 7.5kw 循环水量 143m³/h')
    expect(keywords).toContain('KBL-300T')
    expect(keywords).toContain('3000*1250')
    expect(keywords).toContain('7.5KW')
    expect(keywords).toContain('143M³/H')
  })

  it('canExtract 认文本、Excel、Word、PDF 且限制大小', () => {
    expect(canExtract('xlsx', 1024)).toBe(true)
    expect(canExtract('docx', 1024)).toBe(true)
    expect(canExtract('pdf', 1024)).toBe(true)
    expect(canExtract('md', 1024)).toBe(true)
    expect(canExtract('dwg', 1024)).toBe(false)
    expect(canExtract(null, 1024)).toBe(false)
    expect(canExtract('txt', 100 * 1024 * 1024)).toBe(false)
  })
})
