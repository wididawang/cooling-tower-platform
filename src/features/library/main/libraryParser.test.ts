import JSZip from 'jszip'
import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import {
  MAX_PARSE_FILE_BYTES,
  parseLibraryBuffer,
  parserKindForExtension,
  unsupportedReasonForExtension
} from './libraryParser'

function escapePdfText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

/** 构造一个最小可解析的单页 PDF（Helvetica，文本可被 pdfjs 提取） */
export function buildSimplePdf(text: string): Buffer {
  const content = `BT /F1 18 Tf 72 720 Td (${escapePdfText(text)}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  let out = '%PDF-1.4\n'
  const offsets: number[] = [0]
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(out, 'latin1'))
    out += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`
  }
  const xrefPosition = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let index = 1; index <= objects.length; index += 1) {
    out += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPosition}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

async function buildDocx(text: string): Promise<Buffer> {
  const zip = new JSZip()
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p><w:p><w:r><w:t>第二段 &amp; 内容</w:t></w:r></w:p></w:body>
</w:document>`
  )
  return zip.generateAsync({ type: 'nodebuffer' })
}

async function buildPptx(text: string): Promise<Buffer> {
  const zip = new JSZip()
  zip.file(
    'ppt/slides/slide2.xml',
    `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>第二页</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`
  )
  zip.file(
    'ppt/slides/slide1.xml',
    `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`
  )
  return zip.generateAsync({ type: 'nodebuffer' })
}

async function buildXlsx(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('选型清单')
  sheet.addRow(['型号', '数量', '备注'])
  sheet.addRow(['LCT-500', 2, '冷却塔'])
  sheet.addRow(['LCT-300', 1, null])
  const data = await workbook.xlsx.writeBuffer()
  return Buffer.from(data as ArrayBuffer)
}

describe('资料库文本解析器', () => {
  it('文本类：UTF-8、BOM、UTF-16LE、空文本、截断与不支持格式提示', async () => {
    const utf8 = await parseLibraryBuffer(Buffer.from('第一行\n第二行', 'utf8'), { extension: 'txt' })
    expect(utf8).toMatchObject({ status: 'completed', parser: 'text:utf-8', text: '第一行\n第二行' })

    const bomBuffer = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('带 BOM 的文本', 'utf8')])
    const bom = await parseLibraryBuffer(bomBuffer, { extension: 'md' })
    expect(bom.status === 'completed' && bom.text.startsWith('带')).toBe(true)
    expect(bom.status === 'completed' && bom.text).toBe('带 BOM 的文本')

    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('UTF-16 内容', 'utf16le')])
    const utf16Outcome = await parseLibraryBuffer(utf16, { extension: 'csv' })
    expect(utf16Outcome).toMatchObject({ status: 'completed', parser: 'text:utf-16le', text: 'UTF-16 内容' })

    const empty = await parseLibraryBuffer(Buffer.alloc(0), { extension: 'txt' })
    expect(empty).toEqual({ status: 'completed', parser: 'text:utf-8', text: '' })

    const legacy = await parseLibraryBuffer(Buffer.from('fake'), { extension: 'doc' })
    expect(legacy.status).toBe('unsupported')
    expect(legacy.status === 'unsupported' && legacy.message).toContain('旧版 Office')
    expect(unsupportedReasonForExtension('dwg')).toContain('CAD')
    expect(parserKindForExtension('MD')).toBe('text')
    expect(parserKindForExtension('xlsm')).toBe('xlsx')
    expect(parserKindForExtension('dwg')).toBeNull()
  })

  it('PDF：正常提取文本；空文件与损坏 PDF 返回 failed', async () => {
    const outcome = await parseLibraryBuffer(buildSimplePdf('LCTERA PDF TEXT 2026'), { extension: 'pdf' })
    expect(outcome.status).toBe('completed')
    if (outcome.status === 'completed') {
      expect(outcome.parser).toBe('pdf')
      expect(outcome.text).toContain('LCTERA PDF TEXT 2026')
    }
    const empty = await parseLibraryBuffer(Buffer.alloc(0), { extension: 'pdf' })
    expect(empty.status).toBe('failed')
    const corrupt = await parseLibraryBuffer(Buffer.from('%PDF-1.4 not really a pdf'), { extension: 'pdf' })
    expect(corrupt.status).toBe('failed')
  })

  it('DOCX / PPTX：通过 OOXML 提取文本并解析实体；损坏文件返回 failed', async () => {
    const docx = await parseLibraryBuffer(await buildDocx('Hello DOCX 内容'), { extension: 'docx' })
    expect(docx.status).toBe('completed')
    if (docx.status === 'completed') {
      expect(docx.parser).toBe('docx')
      expect(docx.text).toContain('Hello DOCX 内容')
      expect(docx.text).toContain('第二段 & 内容')
    }
    const pptx = await parseLibraryBuffer(await buildPptx('幻灯片标题'), { extension: 'pptx' })
    expect(pptx.status).toBe('completed')
    if (pptx.status === 'completed') {
      expect(pptx.parser).toBe('pptx')
      expect(pptx.text).toContain('幻灯片 1')
      expect(pptx.text).toContain('幻灯片标题')
      expect(pptx.text.indexOf('幻灯片标题')).toBeLessThan(pptx.text.indexOf('第二页'))
    }
    const badDocx = await parseLibraryBuffer(Buffer.from('not a zip'), { extension: 'docx' })
    expect(badDocx.status).toBe('failed')
  })

  it('XLSX：读取工作表和单元格；空/损坏文件失败；图片完成且不解析文本；超大文件失败', async () => {
    const xlsx = await parseLibraryBuffer(await buildXlsx(), { extension: 'xlsx' })
    expect(xlsx.status).toBe('completed')
    if (xlsx.status === 'completed') {
      expect(xlsx.parser).toBe('xlsx')
      expect(xlsx.text).toContain('工作表：选型清单')
      expect(xlsx.text).toContain('LCT-500\t2\t冷却塔')
      expect(xlsx.text).toContain('LCT-300\t1')
    }
    const badXlsx = await parseLibraryBuffer(Buffer.from('broken'), { extension: 'xlsx' })
    expect(badXlsx.status).toBe('failed')
    const image = await parseLibraryBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47]), { extension: 'png' })
    expect(image).toEqual({ status: 'completed', parser: 'image', text: '' })
    const huge = await parseLibraryBuffer(Buffer.alloc(MAX_PARSE_FILE_BYTES + 1), { extension: 'txt' })
    expect(huge.status).toBe('failed')
    expect(huge.status === 'failed' && huge.message).toContain('文件过大')
  })
})