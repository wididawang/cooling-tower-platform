import { readFile } from 'fs/promises'
import JSZip from 'jszip'

/**
 * 资料库内容提取：扫描时顺手读一下文件里的文字，抽出「摘要 + 关键词」存进索引，
 * 让界面能按内容查到文件（比如按「KBL-300T」「3000*1250」直接搜）。
 * 只读、不改文件；解析不了的类型（三维图纸、PDF、压缩包）只留文件名和目录。
 */

/** 抽出内容的文件大小上限：再大就是整本图册/视频工程，读也没意义 */
export const EXTRACT_MAX_BYTES = 12 * 1024 * 1024

/** 一次扫描最多解析这么多文件，避免异常大目录把扫描拖成无限长（正常 1 万份以内能全覆盖） */
export const EXTRACT_MAX_FILES = 15000

/** 纯文本类：直接读前 64KB */
const PLAIN_EXTS = ['txt', 'md', 'csv', 'json', 'xml', 'ini', 'yml', 'yaml', 'sql', 'bat', 'ps1', 'html', 'htm']

export function canExtract(ext: string | null, sizeBytes: number): boolean {
  if (!ext) return false
  if (sizeBytes > EXTRACT_MAX_BYTES) return false
  return PLAIN_EXTS.includes(ext) || ext === 'xlsx' || ext === 'docx'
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
  const zip = await JSZip.loadAsync(buffer)
  const shared = zip.file('xl/sharedStrings.xml')
  const sharedText = shared ? await shared.async('string') : ''
  const sheet = zip.file('xl/worksheets/sheet1.xml')
  const sheetText = sheet ? await sheet.async('string') : ''
  const fromShared = [...sharedText.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((match) => match[1] ?? '')
  const fromSheet = [...sheetText.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((match) => match[1] ?? '')
  return [...fromShared, ...fromSheet].join(' ')
}

/** docx：正文都在 word/document.xml，按段落断开再抽文字 */
async function readDocx(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer)
  const doc = zip.file('word/document.xml')
  if (!doc) return ''
  const xml = await doc.async('string')
  return xml
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:tab[^>]*\/>/g, ' ')
    .replace(/<[^>]*>/g, '')
}

/** 读一个文件的内容；读不了就返回空串，绝不让单个坏文件打断整次扫描 */
export async function extractFileContent(absPath: string, ext: string | null): Promise<string> {
  if (!ext) return ''
  try {
    if (ext === 'xlsx') return await readXlsx(await readFile(absPath))
    if (ext === 'docx') return await readDocx(await readFile(absPath))
    if (PLAIN_EXTS.includes(ext)) {
      const buffer = await readFile(absPath)
      return buffer.subarray(0, 64 * 1024).toString('utf8')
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
