import { readFile, stat } from 'fs/promises'
import JSZip from 'jszip'
import { isUsableText, readDocumentText } from '@features/recognition/main/documentReader'

/**
 * 资料库内容提取：扫描时顺手读一下文件里的文字，抽出「摘要 + 关键词」存进索引，
 * 让界面能按内容查到文件（比如按「KBL-300T」「3000*1250」直接搜）。
 * 只读、不改文件；数字 PDF 抽文字层，扫描 PDF 只保留文件名（不跑 OCR，避免扫描卡死）。
 */

/** 抽出内容的文件大小上限：再大就是整本图册/视频工程，读也没意义 */
export const EXTRACT_MAX_BYTES = 12 * 1024 * 1024

/** 一次扫描最多解析这么多文件，避免异常大目录把扫描拖成无限长（正常 1 万份以内能全覆盖） */
export const EXTRACT_MAX_FILES = 15000

/** zip 包（xlsx/docx）防炸弹上限：条目数、解压后总量、单个 XML 文本长度 */
export const ZIP_MAX_ENTRIES = 500
export const ZIP_MAX_UNCOMPRESSED_BYTES = 32 * 1024 * 1024
export const ZIP_MAX_XML_CHARS = 8 * 1024 * 1024
export const PLAIN_MAX_BYTES = 64 * 1024

interface ZipInternalEntry {
  _data?: { uncompressedSize?: number }
}

/** 打开 zip 前先看条目数与解压后总大小，超限直接拒绝，避免小压缩包膨胀吃掉内存 */
async function loadZipLimited(buffer: Buffer): Promise<JSZip> {
  const zip = await JSZip.loadAsync(buffer, { checkCRC32: false })
  const entries = Object.values(zip.files)
  if (entries.length > ZIP_MAX_ENTRIES) throw new Error(`zip 条目过多（${entries.length}）`)
  let total = 0
  for (const entry of entries) {
    const size = (entry as unknown as ZipInternalEntry)._data?.uncompressedSize
    if (typeof size === 'number') {
      if (size > ZIP_MAX_UNCOMPRESSED_BYTES) throw new Error('zip 单个条目解压后过大')
      total += size
      if (total > ZIP_MAX_UNCOMPRESSED_BYTES) throw new Error('zip 解压后总大小超限')
    }
  }
  return zip
}

/** 纯文本类：直接读前 64KB */
const PLAIN_EXTS = ['txt', 'md', 'csv', 'json', 'xml', 'ini', 'yml', 'yaml', 'sql', 'bat', 'ps1', 'html', 'htm']

export function canExtract(ext: string | null, sizeBytes: number): boolean {
  if (!ext) return false
  if (sizeBytes > EXTRACT_MAX_BYTES) return false
  return PLAIN_EXTS.includes(ext) || ext === 'xlsx' || ext === 'docx' || ext === 'pdf'
}

/** 去掉标签、控制字符和多余空白，只留人读得懂的一行文字 */
export function normalizeText(raw: string): string {
  const stripped = raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
  // 控制字符（换行、制表符之外的 0x00-0x1f 和 0x7f）统一当空格，避免索引里出现怪字符
  const printable = Array.from(stripped, (char) => {
    const code = char.charCodeAt(0)
    return code < 32 || code === 127 ? ' ' : char
  }).join('')
  return printable.replace(/[\u3000\s]+/g, ' ').trim()
}

/** 摘要取前 160 个字，够在表格里看清这文件讲什么 */
export function buildSummary(text: string): string {
  return normalizeText(text).slice(0, 160)
}

/**
 * 从内容里挑出工程上真正有用的词：塔型编号、长宽尺寸、功率、立方米/小时这类参数。
 * 搜「KBL-300T」「3000*1250」「7.5kW」都能命中，比拿整段中文当关键词更准。
 */
export function extractKeywords(text: string): string {
  const source = normalizeText(text)
  const picked: string[] = []
  const push = (value: string): void => {
    const clean = value.replace(/\s+/g, '').toUpperCase()
    if (clean.length < 2) return
    if (!picked.includes(clean)) picked.push(clean)
  }
  for (const match of source.matchAll(/[A-Za-z]{2,4}[-\s]?\d{2,4}[A-Za-z]?/g)) push(match[0])
  for (const match of source.matchAll(/\d{2,5}\s*[*×xX]\s*\d{2,5}/g)) push(match[0].replace(/[×xX]/g, '*'))
  for (const match of source.matchAll(/\d+(?:\.\d+)?\s*[kK][wW]/g)) push(match[0])
  for (const match of source.matchAll(/\d+(?:\.\d+)?\s*m[³3]\/h/g)) push(match[0])
  return picked.slice(0, 24).join(' ')
}

/** xlsx：把共享字符串表和第一个工作表里的文字捞出来（不引 exceljs，扫描时更轻） */
async function readXlsx(buffer: Buffer): Promise<string> {
  const zip = await loadZipLimited(buffer)
  const shared = zip.file('xl/sharedStrings.xml')
  const sharedText = shared ? (await shared.async('string')).slice(0, ZIP_MAX_XML_CHARS) : ''
  const sheet = zip.file('xl/worksheets/sheet1.xml')
  const sheetText = sheet ? (await sheet.async('string')).slice(0, ZIP_MAX_XML_CHARS) : ''
  const fromShared = [...sharedText.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((match) => match[1] ?? '')
  const fromSheet = [...sheetText.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((match) => match[1] ?? '')
  return [...fromShared, ...fromSheet].join(' ').slice(0, 400_000)
}

/** docx：正文都在 word/document.xml，按段落断开再抽文字 */
async function readDocx(buffer: Buffer): Promise<string> {
  const zip = await loadZipLimited(buffer)
  const doc = zip.file('word/document.xml')
  if (!doc) return ''
  const xml = (await doc.async('string')).slice(0, ZIP_MAX_XML_CHARS)
  return xml
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:tab[^>]*\/>/g, ' ')
    .replace(/<[^>]*>/g, '')
    .slice(0, 400_000)
}

/** 读一个文件的内容；读不了就返回空串，绝不让单个坏文件打断整次扫描 */
export async function extractFileContent(absPath: string, ext: string | null): Promise<string> {
  if (!ext) return ''
  try {
    const info = await stat(absPath)
    if (!info.isFile() || info.size > EXTRACT_MAX_BYTES) return ''
    if (ext === 'xlsx') return await readXlsx(await readFile(absPath))
    if (ext === 'docx') return await readDocx(await readFile(absPath))
    if (ext === 'pdf') {
      const result = await readDocumentText(absPath, { allowOcr: false })
      // 扫描件文字层只有水印，别把「扫描全能王 创建」写进资料库索引
      return isUsableText(result.text) ? result.text : ''
    }
    if (PLAIN_EXTS.includes(ext)) {
      const buffer = await readFile(absPath)
      return buffer.subarray(0, PLAIN_MAX_BYTES).toString('utf8')
    }
    return ''
  } catch {
    return ''
  }
}

/** 给扫描用的一步到位版本：返回可直接入库的摘要与关键词 */
export async function analyseFile(
  absPath: string,
  ext: string | null
): Promise<{ summary: string; keywords: string }> {
  const text = await extractFileContent(absPath, ext)
  if (!text) return { summary: '', keywords: '' }
  return { summary: buildSummary(text), keywords: extractKeywords(text) }
}
