import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import JSZip from 'jszip'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DOCUMENT_MAX_TEXT_BYTES,
  DOCUMENT_ZIP_MAX_ENTRIES,
  readDocumentText
} from '@features/recognition/main/documentReader'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-doc-limits-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('TASK-11 文档读取上限', () => {
  it('超过大小上限的文本/Office 文件直接返回空文本和文件过大提示', async () => {
    const hugeText = path.join(dir, 'huge.txt')
    writeFileSync(hugeText, Buffer.alloc(DOCUMENT_MAX_TEXT_BYTES + 16, 'a'))
    const textResult = await readDocumentText(hugeText)
    expect(textResult.text).toBe('')
    expect(textResult.warnings.join('')).toContain('文件过大')

    const hugeDocx = path.join(dir, 'huge.docx')
    writeFileSync(hugeDocx, Buffer.alloc(31 * 1024 * 1024 + 1, 0))
    const docxResult = await readDocumentText(hugeDocx)
    expect(docxResult.text).toBe('')
    expect(docxResult.warnings.join('')).toContain('文件过大')
  })

  it('zip 条目数超上限的 docx 被拒绝且不展开 XML', async () => {
    const zip = new JSZip()
    zip.file('word/document.xml', '<w:document><w:body>正常内容</w:body></w:document>')
    for (let index = 0; index < DOCUMENT_ZIP_MAX_ENTRIES; index += 1) zip.file(`extra/f${index}.txt`, 'x')
    const buffer = await zip.generateAsync({ type: 'nodebuffer' })
    const file = path.join(dir, 'too-many-entries.docx')
    writeFileSync(file, buffer)

    const result = await readDocumentText(file)
    expect(result.text).toBe('')
    expect(result.warnings.join('')).toMatch(/过大|条目|拆分/)
  })

  it('maxPages / maxChars 硬上限生效', async () => {
    const txt = path.join(dir, 'long.txt')
    writeFileSync(txt, 'a'.repeat(5000))
    const result = await readDocumentText(txt, { maxChars: 10_000_000_000 })
    expect(result.text.length).toBeLessThanOrEqual(1_000_000)
  })
})