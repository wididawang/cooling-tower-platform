import { mkdtemp, open, readFile, rm, stat, writeFile } from 'fs/promises'
import { spawn } from 'child_process'
import os from 'os'
import path from 'path'
import zlib from 'zlib'
import { collectOcrInputs, readByOcr } from './ocrReader'
import { countChinese } from './fieldExtractor'
import { loadExcelJs } from '@features/purchase/main/excelBase'

/**
 * 统一文档读取：
 * - 数字 PDF 走 PDF.js 精确抽文字层（带 CMap，中文不乱码）
 * - 扫描 PDF/图片走 Windows OCR
 * - docx/xlsx/doc/txt 走本地解析
 * - 不依赖 Electron，主进程和测试脚本都能用
 */

const MAX_TEXT = 200000
const PDF_MAX_PAGES = 80
/** TASK-11 内容提取上限：防超大文件/压缩炸弹/超长表格把主进程内存和界面拖死 */
export const DOCUMENT_MAX_PDF_BYTES = 80 * 1024 * 1024
export const DOCUMENT_MAX_OFFICE_BYTES = 30 * 1024 * 1024
export const DOCUMENT_MAX_TEXT_BYTES = 2 * 1024 * 1024
export const DOCUMENT_MAX_IMAGE_BYTES = 50 * 1024 * 1024
export const DOCUMENT_MAX_PAGES_HARD_CAP = 300
export const DOCUMENT_MAX_TEXT_HARD_CAP = 1_000_000
export const DOCUMENT_ZIP_MAX_ENTRIES = 500
export const DOCUMENT_ZIP_MAX_UNCOMPRESSED_BYTES = 64 * 1024 * 1024
export const DOCUMENT_ZIP_MAX_XML_CHARS = 16 * 1024 * 1024
export const DOCUMENT_MAX_SHEETS = 20
export const DOCUMENT_MAX_ROWS_PER_SHEET = 20000
export const DOCUMENT_MAX_CELL_CHARS = 20000
export const DOCUMENT_MAX_LEGACY_STREAMS = 2000
const LEGACY_INFLATE_MAX_BYTES = 8 * 1024 * 1024

function maxInputBytesFor(ext: string): number {
  if (ext === '.pdf') return DOCUMENT_MAX_PDF_BYTES
  if (['.docx', '.docm', '.xlsx', '.xlsm', '.doc', '.wps', '.rtf'].includes(ext)) return DOCUMENT_MAX_OFFICE_BYTES
  if (['.txt', '.md', '.csv', '.json', '.xml', '.ini', '.yml', '.yaml', '.html', '.htm'].includes(ext)) {
    return DOCUMENT_MAX_TEXT_BYTES
  }
  if (isImageFile(ext)) return DOCUMENT_MAX_IMAGE_BYTES
  return DOCUMENT_MAX_PDF_BYTES
}

interface ZipLikeEntry {
  _data?: { uncompressedSize?: number }
}

function assertZipEntriesSafe(entries: unknown[]): void {
  if (entries.length > DOCUMENT_ZIP_MAX_ENTRIES) throw new Error('压缩包条目过多，已跳过')
  let total = 0
  for (const item of entries) {
    const size = (item as ZipLikeEntry | null)?._data?.uncompressedSize
    if (typeof size === 'number') {
      if (size > DOCUMENT_ZIP_MAX_UNCOMPRESSED_BYTES) throw new Error('压缩包条目解压后过大，已跳过')
      total += size
      if (total > DOCUMENT_ZIP_MAX_UNCOMPRESSED_BYTES) throw new Error('压缩包解压后总大小超限，已跳过')
    }
  }
}

async function readFileHead(file: string, maxBytes: number): Promise<string> {
  const info = await stat(file)
  const length = Math.min(info.size, maxBytes)
  if (length <= 0) return ''
  const handle = await open(file, 'r')
  try {
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, 0)
    return buffer.toString('utf8')
  } finally {
    await handle.close()
  }
}

type TextSource = 'text' | 'ocr' | 'none'

export interface ReadDocumentOptions {
  /** 已知型号，用来让 OCR 选页时优先命中 */
  knownModels?: string[]
  /** 默认 true；资料库索引用 false，避免扫描 15000 份文件时把 CPU 打满 */
  allowOcr?: boolean
  maxChars?: number
  maxPages?: number
}

export interface ReadDocumentResult {
  text: string
  source: TextSource
  pages: number
  ocrPages: number
  truncated: boolean
  warnings: string[]
}

interface PdfTextItem {
  str?: string
  transform?: number[]
  width?: number
  hasEOL?: boolean
}

interface PdfPageProxy {
  getTextContent: () => Promise<{ items: PdfTextItem[] }>
  cleanup: () => void
}

interface PdfDocumentProxy {
  numPages: number
  getPage: (pageNumber: number) => Promise<PdfPageProxy>
  cleanup: () => Promise<void> | void
}

interface PdfLoadingTask {
  promise: Promise<PdfDocumentProxy>
}

interface PdfJsModule {
  getDocument: (options: Record<string, unknown>) => PdfLoadingTask
}

let pdfWarningDepth = 0
let originalConsoleLog = console.log
let originalConsoleWarn = console.warn

function suppressCanvasWarnings(): () => void {
  if (pdfWarningDepth === 0) {
    originalConsoleLog = console.log
    originalConsoleWarn = console.warn
    const shouldHide = (text: string): boolean => /Cannot polyfill|Cannot find module 'canvas'/.test(text)
    console.warn = (...args: unknown[]): void => {
      const text = args.map((item) => String(item)).join(' ')
      if (shouldHide(text)) return
      originalConsoleWarn(...args)
    }
    console.log = (...args: unknown[]): void => {
      const text = args.map((item) => String(item)).join(' ')
      if (shouldHide(text)) return
      originalConsoleLog(...args)
    }
  }
  pdfWarningDepth += 1
  return () => {
    pdfWarningDepth -= 1
    if (pdfWarningDepth === 0) {
      console.log = originalConsoleLog
      console.warn = originalConsoleWarn
    }
  }
}

function loadPdfJs(): { pdfjs: PdfJsModule; root: string } {
  // 先按包路径定位 cmaps / standard_fonts；打包进 asar 后 require.resolve 仍能返回包内路径
  const packageJson = require.resolve('pdfjs-dist/package.json')
  const root = path.dirname(packageJson)
  const pdfjs = require(path.join(root, 'legacy', 'build', 'pdf.js')) as PdfJsModule
  return { pdfjs, root }
}

/** PDF 文字项按 y 坐标还原行，列间距大的地方补 tab，保留合同表格的横向关系 */
function itemsToLines(items: PdfTextItem[]): string[] {
  const lines: string[] = []
  let current = ''
  let lastY: number | null = null
  let lastX = 0
  for (const item of items) {
    const text = typeof item.str === 'string' ? item.str : ''
    if (!text) continue
    const transform = item.transform ?? []
    const x = Number(transform[4] ?? 0)
    const y = Number(transform[5] ?? 0)
    if (lastY !== null && Math.abs(y - lastY) > 2.5) {
      if (current.trim()) lines.push(current.trim())
      current = ''
      lastX = 0
    }
    if (current && x - lastX > 7) current += '\t'
    current += text
    lastX = x + Number(item.width ?? 0)
    lastY = y
    if (item.hasEOL) {
      if (current.trim()) lines.push(current.trim())
      current = ''
      lastX = 0
      lastY = null
    }
  }
  if (current.trim()) lines.push(current.trim())
  return lines
}

async function readPdfText(
  file: string,
  maxPages: number,
  maxChars: number
): Promise<{ text: string; pages: number; truncated: boolean }> {
  const restoreWarnings = suppressCanvasWarnings()
  try {
    const info = await stat(file)
    if (info.size > DOCUMENT_MAX_PDF_BYTES) throw new Error('PDF 文件过大，已跳过文本解析')
    const { pdfjs, root } = loadPdfJs()
    const data = new Uint8Array(await readFile(file))
    const loading = pdfjs.getDocument({
      data,
      cMapUrl: path.join(root, 'cmaps') + path.sep,
      cMapPacked: true,
      standardFontDataUrl: path.join(root, 'standard_fonts') + path.sep,
      disableFontFace: true,
      useSystemFonts: false,
      verbosity: 0
    })
    const doc = await loading.promise
    const totalPages = doc.numPages
    const pages = Math.min(totalPages, maxPages, DOCUMENT_MAX_PAGES_HARD_CAP)
    const parts: string[] = []
    let chars = 0
    let truncated = totalPages > pages
    try {
      for (let pageNumber = 1; pageNumber <= pages; pageNumber += 1) {
        if (chars >= maxChars) {
          truncated = true
          break
        }
        const page = await doc.getPage(pageNumber)
        try {
          const content = await page.getTextContent()
          const pageText = itemsToLines(content.items).join('\n')
          if (pageText.trim()) {
            const remaining = maxChars - chars
            const piece = pageText.length > remaining ? pageText.slice(0, remaining) : pageText
            parts.push(piece)
            chars += piece.length
            if (pageText.length > remaining) truncated = true
          }
        } finally {
          page.cleanup()
        }
      }
    } finally {
      await doc.cleanup()
    }
    return {
      text: parts.join('\n\f\n').slice(0, maxChars),
      pages: totalPages,
      truncated
    }
  } finally {
    restoreWarnings()
  }
}

/** 简易 PDF 文本提取：PDF.js 异常时兜底，遇到 CID 字体可能读不出 */
async function readPdfLegacy(file: string, maxChars = MAX_TEXT): Promise<string> {
  const info = await stat(file)
  if (info.size > DOCUMENT_MAX_PDF_BYTES) return ''
  const buffer = await readFile(file)
  const raw = buffer.toString('latin1')
  const parts: string[] = []
  let chars = 0
  let streams = 0
  const streamRe = /stream\r?\n([\s\S]*?)endstream/g
  let match: RegExpExecArray | null
  while ((match = streamRe.exec(raw)) !== null) {
    streams += 1
    if (streams > DOCUMENT_MAX_LEGACY_STREAMS || chars >= maxChars) break
    const chunk = Buffer.from(match[1] ?? '', 'latin1')
    let text = ''
    try {
      text = zlib.inflateSync(chunk, { maxOutputLength: LEGACY_INFLATE_MAX_BYTES }).toString('latin1')
    } catch {
      text = match[1] ?? ''
    }
    const pieces = text.match(/\((?:\\.|[^\\()])*\)/g)
    if (pieces) {
      const joined = pieces
        .map((piece) => piece.slice(1, -1).replace(/\\([()\\])/g, '$1'))
        .join('')
        .replace(/\s+/g, ' ')
      const piece = joined.slice(0, Math.max(0, maxChars - chars))
      if (piece) {
        parts.push(piece)
        chars += piece.length
      }
    }
  }
  return parts.join('\n').slice(0, maxChars)
}

/** Word 表格里每个格子常被拆成单独一行；先把格子内的段落压成空格，让一行对应一条表格记录 */
function flattenDocxTables(xml: string): string {
  return xml.replace(/<w:tbl\b[\s\S]*?<\/w:tbl>/g, (table) =>
    table
      .replace(/<w:p\b[^>]*>/g, '<w:table-p>')
      .replace(/<\/w:p>/g, ' ')
      .replace(/<w:br[^>]*\/>/g, ' ')
      .replace(/<w:tab[^>]*\/>/g, ' ')
  )
}

async function readDocx(file: string): Promise<string> {
  const info = await stat(file)
  if (info.size > DOCUMENT_MAX_OFFICE_BYTES) throw new Error('Word 文件过大，已跳过')
  const JSZip = require('jszip') as {
    loadAsync: (data: Buffer) => Promise<{
      files: Record<string, { async: (type: 'string') => Promise<string> }>
    }>
  }
  const zip = await JSZip.loadAsync(await readFile(file))
  assertZipEntriesSafe(Object.values(zip.files))
  const entry = zip.files['word/document.xml']
  if (!entry) return ''
  const xml = flattenDocxTables((await entry.async('string')).slice(0, DOCUMENT_ZIP_MAX_XML_CHARS))
  return xml
    .replace(/<w:p[ >]/g, '\n<w:p ')
    .replace(/<w:tab[^>]*\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:tc>/g, '\t')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .slice(0, DOCUMENT_MAX_TEXT_HARD_CAP)
}

async function readXlsx(file: string): Promise<string> {
  const info = await stat(file)
  if (info.size > DOCUMENT_MAX_OFFICE_BYTES) throw new Error('Excel 文件过大，已跳过')
  const buffer = Buffer.from(await readFile(file))
  // 先用 JSZip 看中央目录的解压后大小，防止压缩炸弹交给 ExcelJS 展开
  const JSZip = require('jszip') as {
    loadAsync: (data: Buffer) => Promise<{ files: Record<string, unknown> }>
  }
  const probe = await JSZip.loadAsync(buffer)
  assertZipEntriesSafe(Object.values(probe.files))

  const ExcelJS = loadExcelJs()
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer as unknown as Parameters<typeof wb.xlsx.load>[0])
  const parts: string[] = []
  let totalChars = 0
  let sheetCount = 0
  wb.eachSheet((sheet) => {
    sheetCount += 1
    if (sheetCount > DOCUMENT_MAX_SHEETS || totalChars >= DOCUMENT_MAX_TEXT_HARD_CAP) return
    let rowCount = 0
    sheet.eachRow((row) => {
      rowCount += 1
      if (rowCount > DOCUMENT_MAX_ROWS_PER_SHEET || totalChars >= DOCUMENT_MAX_TEXT_HARD_CAP) return
      const cells: string[] = []
      row.eachCell((cell) => {
        const value = cell.value
        if (value === null || value === undefined) return
        let text = ''
        if (typeof value === 'object' && value !== null && 'text' in value) {
          text = String((value as { text: unknown }).text)
        } else if (typeof value === 'object' && value !== null && 'richText' in value) {
          const rich = (value as { richText: { text: string }[] }).richText
          text = rich.map((item) => item.text).join('')
        } else {
          text = String(value)
        }
        cells.push(text.slice(0, DOCUMENT_MAX_CELL_CHARS))
      })
      if (cells.length > 0) {
        const line = cells.join(' | ').slice(0, DOCUMENT_MAX_CELL_CHARS * 4)
        parts.push(line)
        totalChars += line.length + 1
      }
    })
    parts.push('')
  })
  return parts.join('\n').slice(0, DOCUMENT_MAX_TEXT_HARD_CAP)
}

async function readDoc(file: string): Promise<string> {
  const info = await stat(file)
  if (info.size > DOCUMENT_MAX_OFFICE_BYTES) throw new Error('Word 97 文件过大，已跳过')
  const converted = await convertDocWithWord(file)
  if (converted && converted.trim()) return converted
  // Word 不可用时只提取二进制里的可读文字，不再把整段 UTF-16 垃圾当正文，避免把乱码当型号
  return extractReadableDocText(await readFile(file))
}

/** .doc 是二进制格式，直接 toString 会得到乱码；有 Word 时先转成临时 docx，表格和正文都能保留 */
async function convertDocWithWord(file: string): Promise<string | null> {
  let dir: string | null = null
  try {
    dir = await mkdtemp(path.join(os.tmpdir(), 'cooling-doc-'))
    const out = path.join(dir, 'converted.docx')
    const script = path.join(dir, 'convert.ps1')
    await writeFile(script, WORD_CONVERT_SCRIPT, 'utf8')
    const ok = await runPowerShell(script, ['-Path', file, '-Out', out], 30000)
    if (!ok) return null
    const text = await readDocx(out)
    return text.trim() || null
  } catch {
    return null
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** Word 的 Documents.Open 用只读模式；用户已经开着 Word 时不退出它，避免影响未保存文档 */
const WORD_CONVERT_SCRIPT = [
  'param([string]$Path, [string]$Out)',
  "$ErrorActionPreference = 'Stop'",
  '$created = $false',
  '$word = $null',
  "try { $word = [System.Runtime.InteropServices.Marshal]::GetActiveObject('Word.Application') } catch { }",
  'if ($word -eq $null) {',
  '  $word = New-Object -ComObject Word.Application',
  '  $created = $true',
  '}',
  'if ($created) { $word.Visible = $false }',
  '$oldAlerts = $word.DisplayAlerts',
  '$word.DisplayAlerts = 0',
  '$doc = $word.Documents.Open($Path, $false, $true)',
  '$doc.SaveAs([ref]$Out, [ref]12)',
  '$doc.Close([ref]0)',
  'try { $word.DisplayAlerts = $oldAlerts } catch { }',
  'try { if ($created -and $word.Documents.Count -eq 0) { $word.Quit() } } catch { }',
  "Write-Output 'OK'"
].join('\r\n')

function runPowerShell(script: string, args: string[], timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const root = process.env.SystemRoot ?? 'C:\\Windows'
    const exe = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const child = spawn(
      exe,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args],
      {
        windowsHide: true
      }
    )
    let finished = false
    const finish = (value: boolean): void => {
      if (finished) return
      finished = true
      resolve(value)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(false)
    }, timeoutMs)
    child.on('error', () => {
      clearTimeout(timer)
      finish(false)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      finish(code === 0)
    })
  })
}

/** 没有 Word 时的兜底：只保留连续可读的中英文片段，宁可少读，不把二进制噪声当字段 */
function extractReadableDocText(buffer: Buffer): string {
  const utf16 = buffer.toString('utf16le')
  const ascii = buffer.toString('latin1')
  const pieces: string[] = []
  const utf16Re = /[\u4e00-\u9fa5A-Za-z0-9，。；：、（）()【】[\]\-+*/×%．.、,;: ]{4,}/g
  const asciiRe = /[A-Za-z0-9][A-Za-z0-9 \t,.;:()\-+/_#]{5,}/g
  for (const match of utf16.match(utf16Re) ?? []) {
    const text = match.trim()
    if (countChinese(text) >= 2 || /[A-Za-z]{3,}/.test(text)) pieces.push(text)
  }
  for (const match of ascii.match(asciiRe) ?? []) {
    const text = match.trim()
    if (/KBL|KED|DFN|DFP|型号|冷却塔/i.test(text)) pieces.push(text)
  }
  return [...new Set(pieces)].join('\n')
}

/** 文字层是否真的可用：扫描件水印只有「扫描全能王 创建」几个字，不能拿来当正文 */
function withoutScanWatermarkLines(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => !/^[\s\f]*(?:扫描全能王|全能扫描王|扫描王|CamScanner)[\s\f]*(?:创建)?[\s\f]*$/i.test(line))
    .join('\n')
}

export function isUsableText(text: string): boolean {
  const meaningful = withoutScanWatermarkLines(text)
  if (countChinese(meaningful) >= 20) return true
  const trimmed = meaningful.trim()
  if (trimmed.length < 120) return false
  const latin = (trimmed.match(/[A-Za-z]{3,}/g) ?? []).length
  return latin >= 4
}

function isImageFile(ext: string): boolean {
  return ['.jpg', '.jpeg', '.png', '.bmp', '.tif', '.tiff', '.webp'].includes(ext)
}

export async function readDocumentText(file: string, options: ReadDocumentOptions = {}): Promise<ReadDocumentResult> {
  const ext = path.extname(file).toLowerCase()
  const maxChars = Math.min(Math.max(1000, Math.trunc(options.maxChars ?? MAX_TEXT)), DOCUMENT_MAX_TEXT_HARD_CAP)
  const maxPages = Math.min(Math.max(1, Math.trunc(options.maxPages ?? PDF_MAX_PAGES)), DOCUMENT_MAX_PAGES_HARD_CAP)
  const warnings: string[] = []
  let nativeText = ''
  let pages = 0
  let nativeTruncated = false

  try {
    const info = await stat(file)
    if (!info.isFile()) throw new Error('不是普通文件')
    if (info.size > maxInputBytesFor(ext)) {
      warnings.push(`文件过大（${info.size} 字节），已跳过内容读取`)
      return { text: '', source: 'none', pages: 0, ocrPages: 0, truncated: true, warnings }
    }
  } catch (error) {
    warnings.push(`读取失败：${error instanceof Error ? error.message : String(error)}`)
    return { text: '', source: 'none', pages: 0, ocrPages: 0, truncated: false, warnings }
  }

  try {
    if (ext === '.pdf') {
      try {
        const result = await readPdfText(file, maxPages, maxChars)
        nativeText = result.text
        pages = result.pages
        nativeTruncated = result.truncated
      } catch (error) {
        warnings.push(`PDF 文字层解析失败，已回退：${error instanceof Error ? error.message : String(error)}`)
        nativeText = await readPdfLegacy(file, maxChars)
      }
    } else if (ext === '.docx' || ext === '.docm') {
      nativeText = await readDocx(file)
    } else if (ext === '.xlsx' || ext === '.xlsm') {
      nativeText = await readXlsx(file)
    } else if (ext === '.doc' || ext === '.wps' || ext === '.rtf') {
      nativeText = await readDoc(file)
    } else if (['.txt', '.md', '.csv', '.json', '.xml', '.ini', '.yml', '.yaml', '.html', '.htm'].includes(ext)) {
      nativeText = await readFileHead(file, Math.min(DOCUMENT_MAX_TEXT_BYTES, Math.max(64 * 1024, maxChars * 4)))
    }
  } catch (error) {
    warnings.push(`读取失败：${error instanceof Error ? error.message : String(error)}`)
  }

  if (nativeText.length > maxChars) {
    nativeText = nativeText.slice(0, maxChars)
    nativeTruncated = true
  }

  if (isUsableText(nativeText)) {
    return { text: nativeText, source: 'text', pages, ocrPages: 0, truncated: nativeTruncated, warnings }
  }

  if (!options.allowOcr) {
    if (nativeText.trim()) warnings.push('文字层内容过少，未做 OCR')
    return {
      text: nativeText,
      source: nativeText.trim() ? 'text' : 'none',
      pages,
      ocrPages: 0,
      truncated: nativeTruncated,
      warnings
    }
  }

  if (ext !== '.pdf' && !isImageFile(ext)) {
    return {
      text: nativeText,
      source: nativeText.trim() ? 'text' : 'none',
      pages,
      ocrPages: 0,
      truncated: nativeTruncated,
      warnings
    }
  }

  let inputs: { files: string[]; dir: string | null } | null = null
  try {
    inputs = await collectOcrInputs(file, ext)
    if (!inputs) {
      warnings.push('没有可 OCR 的页面（PDF 内嵌图与页面渲染都失败）')
      return {
        text: nativeText,
        source: nativeText.trim() ? 'text' : 'none',
        pages,
        ocrPages: 0,
        truncated: nativeTruncated,
        warnings
      }
    }
    const ocr = await readByOcr(inputs.files, options.knownModels ?? [])
    if (!ocr) {
      warnings.push('OCR 没有读到文字')
      return {
        text: nativeText,
        source: nativeText.trim() ? 'text' : 'none',
        pages,
        ocrPages: 0,
        truncated: nativeTruncated,
        warnings
      }
    }
    if (nativeText.trim()) warnings.push('文字层内容过少，已改用 OCR')
    warnings.push(`扫描件，已 OCR ${ocr.pages} 页${ocr.truncated ? '（页数超出上限，只读前几页）' : ''}`)
    return {
      text: ocr.text,
      source: 'ocr',
      pages: pages || ocr.pages,
      ocrPages: ocr.pages,
      truncated: nativeTruncated || ocr.truncated,
      warnings
    }
  } catch (error) {
    warnings.push(`OCR 失败：${error instanceof Error ? error.message : String(error)}`)
    return {
      text: nativeText,
      source: nativeText.trim() ? 'text' : 'none',
      pages,
      ocrPages: 0,
      truncated: nativeTruncated,
      warnings
    }
  } finally {
    if (inputs?.dir) {
      await rm(inputs.dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}
