import { describe, expect, it } from 'vitest'
import { isUsableText } from '@features/recognition/main/documentReader'

describe('documentReader 文字层质量', () => {
  it('扫描 App 的水印不算正文，应继续走 OCR', () => {
    expect(isUsableText('扫描全能王 创建\n扫描全能王 创建\n扫描全能王 创建\n扫描全能王 创建\n扫描全能王 创建')).toBe(false)
  })

  it('只有水印加少量页眉也不应被当成正文', () => {
    expect(isUsableText('无锡科尔德冷却设备有限公司\n扫描全能王 创建\n第 1 页\n扫描全能王 创建')).toBe(false)
  })

  it('真正的中文正文仍然可用', () => {
    expect(isUsableText('冷却塔技术方案：KBL-320T 型横流式闭式冷却塔 1 台，冷却水量 320m3/h。')).toBe(true)
  })
})
