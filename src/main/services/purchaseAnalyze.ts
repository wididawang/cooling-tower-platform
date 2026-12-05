import { readFile } from 'fs/promises'
import path from 'path'
import zlib from 'zlib'
import type { AnalysisCandidate, AnalysisFileResult } from '../../shared/types'

// exceljs 体积大，按需加载
function loadExcelJs(): typeof import('exceljs') {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require('exceljs') as typeof import('exceljs')
}

/** docx 解包用 jszip（exceljs 的传递依赖，已提升到顶层 node_modules） */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const JSZip = require('jszip') as {
  loadAsync: (data: Buffer) => Promise<{ files: Record<string, { async: (type: 'string') => Promise<string> }> }>
}

const MAX_TEXT = 200000

async function readXlsx(file: string): Promise<string> {
  const ExcelJS = loadExcelJs()
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(file)
  const parts: string[] = []
  wb.eachSheet((sheet) => {
    sheet.eachRow((row) => {
      const cells: string[] = []
      row.eachCell((cell) => {
        const value = cell.value
        if (value === null || value === undefined) return
        if (typeof value === 'object' && value !== null && 'text' in value) {
          cells.push(String((value as { text: unknown }).text))
        } else if (typeof value === 'object' && value !== null && 'richText' in value) {
          const rich = (value as { richText: { text: string }[] }).richText
          cells.push(rich.map((item) => item.text).join(''))
        } else {
          cells.push(String(value))
        }
      })
      if (cells.length > 0) parts.push(cells.join(' | '))
    })
    parts.push('')
  })
  return parts.join('\n')
}

async function readDocx(file: string): Promise<string> {
  const zip = await JSZip.loadAsync(await readFile(file))
  const entry = zip.files['word/document.xml']
  if (!entry) return ''
  const xml = await entry.async('string')
  return xml
    .replace(/<w:p[ >]/g, '\n<w:p ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
}

/** 简易 PDF 文本提取：解压内容流后取括号里的字符串，遇到 CID 字体可能读不出，只作兜底 */
async function readPdf(file: string): Promise<string> {
  const buffer = await readFile(file)
  const raw = buffer.toString('latin1')
  const parts: string[] = []
  const streamRe = /stream\r?\n([\s\S]*?)endstream/g
  let match: RegExpExecArray | null
  while ((match = streamRe.exec(raw)) !== null) {
    const chunk = Buffer.from(match[1] ?? '', 'latin1')
    let text = ''
    try {
      text = zlib.inflateSync(chunk).toString('latin1')
    } catch {
      text = match[1] ?? ''
    }
    const pieces = text.match(/\((?:\\.|[^\\()])*\)/g)
    if (pieces) {
      parts.push(
        pieces
          .map((piece) => piece.slice(1, -1).replace(/\\([()\\])/g, '$1'))
          .join('')
          .replace(/\s+/g, ' ')
      )
    }
  }
  return parts.join('\n')
}

/** 老 .doc 是二进制，没有可靠解析；按 utf16/ascii 双路粗扫，能抓到型号就够了 */
async function readDoc(file: string): Promise<string> {
  const buffer = await readFile(file)
  const utf16 = buffer.toString('utf16le')
  const ascii = buffer.toString('latin1').replace(/[^\x20-\x7E\u4e00-\u9fa5]+/g, ' ')
  return `${utf16}\n${ascii}`
}

async function readText(file: string): Promise<string> {
  const ext = path.extname(file).toLowerCase()
  if (ext === '.xlsx' || ext === '.xlsm') return readXlsx(file)
  if (ext === '.docx') return readDocx(file)
  if (ext === '.pdf') return readPdf(file)
  if (ext === '.doc') return readDoc(file)
  if (ext === '.txt') return (await readFile(file, 'utf8')).slice(0, MAX_TEXT)
  return ''
}

interface Match {
  value: string
  snippet: string
}

function findModel(text: string): Match | null {
  const compact = text.replace(/\s+/g, ' ')
  const kbl = /KBL[\s-]*(\d{2,4})\s*[Tt]/i.exec(compact)
  if (kbl) {
    const tonnage = kbl[1]
    return { value: `KBL-${tonnage}T`, snippet: snippetAround(compact, kbl.index) }
  }
  const kStyle = /(\d{2,4})\s*K(?:[\s-]*[A-Z])?/.exec(compact)
  if (kStyle) {
    return { value: `${kStyle[1]}K`, snippet: snippetAround(compact, kStyle.index) }
  }
  const ton = /(\d{2,4})\s*(?:吨|T(?!\d))/i.exec(compact)
  if (ton) {
    return { value: `KBL-${ton[1]}T`, snippet: snippetAround(compact, ton.index) }
  }
  return null
}

function findQty(text: string): Match | null {
  const compact = text.replace(/\s+/g, ' ')
  const labelled = /(?:数量|台数)\s*[:：]?\s*(\d{1,2})\s*台?/.exec(compact)
  if (labelled) return { value: labelled[1], snippet: snippetAround(compact, labelled.index) }
  const tai = /(\d{1,2})\s*台/.exec(compact)
  if (tai) return { value: tai[1], snippet: snippetAround(compact, tai.index) }
  return null
}

function findCirculation(text: string): Match | null {
  const compact = text.replace(/\s+/g, ' ')
  // 单位 m3/h 里带数字 3，必须先吃掉单位再取数值，否则会抓到 3
  const match = /(?:循环水量|循环水流量|水量)\s*[:：]?\s*(?:m3\/h|m³\/h|吨\/h|T\/h)?\s*[:：]?\s*(\d+(?:\.\d+)?)/i.exec(compact)
  if (match) return { value: match[1], snippet: snippetAround(compact, match.index) }
  return null
}

function snippetAround(text: string, index: number): string {
  const from = Math.max(0, index - 40)
  return text.slice(from, Math.min(text.length, index + 60)).trim()
}

export async function analyzeFile(file: string): Promise<AnalysisFileResult> {
  const ext = path.extname(file).toLowerCase()
  const warnings: string[] = []
  let text = ''
  try {
    text = await readText(file)
  } catch (error) {
    warnings.push(`读取失败：${error instanceof Error ? error.message : String(error)}`)
  }
  if (!text.trim()) warnings.push(ext === '.pdf' ? 'PDF 没能读出文字（可能是扫描件或特殊字体），需要人工看' : '文件里没读到文字')

  const model = findModel(text)
  const qty = findQty(text)
  const circulation = findCirculation(text)
  if (model) warnings.push(`型号识别：${model.value}（原文：${model.snippet}）`)
  if (qty) warnings.push(`台数识别：${qty.value} 台（原文：${qty.snippet}）`)

  return {
    path: file,
    name: path.basename(file),
    ext,
    charCount: text.length,
    model: model?.value ?? null,
    towerQty: qty ? Number(qty.value) : null,
    circulation: circulation?.value ?? null,
    snippets: [model?.snippet, qty?.snippet, circulation?.snippet].filter((item): item is string => Boolean(item)),
    warnings
  }
}

export async function analyzeFiles(files: string[]): Promise<AnalysisCandidate> {
  const results: AnalysisFileResult[] = []
  for (const file of files) results.push(await analyzeFile(file))

  const withModel = results.find((item) => item.model)
  const withQty = results.find((item) => item.towerQty)
  const conflicts = results.filter((item) => item.model && withModel && item.model !== withModel.model)
  const notes: string[] = []
  if (!withModel) notes.push('没识别出型号，需要手动填或把文件发我解析')
  const qtys = results.filter((item) => item.towerQty !== null)
  const qtyDiff = qtys.length > 1 && new Set(qtys.map((item) => item.towerQty)).size > 1
  if (qtyDiff) {
    notes.push(
      `多份文件台数不一致：${qtys.map((item) => `${item.name} → ${item.towerQty} 台`).join('；')}，请按实际订单核对`
    )
  }
  if (!withQty) notes.push('没识别出台数，默认按 1 台')
  if (conflicts.length > 0) notes.push(`多份文件型号不一致：${conflicts.map((item) => `${item.name} → ${item.model}`).join('；')}`)

  return {
    model: withModel?.model ?? null,
    towerQty: withQty?.towerQty ?? 1,
    circulation: results.find((item) => item.circulation)?.circulation ?? null,
    files: results,
    notes
  }
}
