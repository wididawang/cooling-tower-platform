import { readFile } from 'fs/promises'
import JSZip from 'jszip'
import { loadExcelJs } from '@main/utils/excelRuntime'
import { AppError } from '@main/utils/result'
import {
  buildDerivedKey,
  normalizeStorageKey,
  resolveLibraryStorageRoot,
  resolveStoragePath
} from './libraryPaths'
import {
  assertStoredFileValid,
  removeStoredFileQuietly,
  writeDerivedText
} from './libraryStorage'
import {
  claimNextPendingParseJob,
  markLibraryParseCompleted,
  markLibraryParseFailed,
  markLibraryParseUnsupported,
  recoverInterruptedParseJobs
} from './libraryRepo'
import { syncLibrarySearchFile } from './librarySearch'
import type { LibraryParseJob } from './libraryParserTypes'
import type { LibraryFileContentStatus, LibraryParseEvent } from '../types'

export type { LibraryParseJob }

/**
 * 资料库异步文本解析（第 4 阶段）：
 * - 任务状态持久化在 library_file_contents（pending / processing / completed / failed / unsupported）；
 * - 单并发队列，进程重启时把 processing 恢复为 pending 并继续处理；
 * - 解析结果写入 derived/<fileId>.<checksum>.txt，并与当前文件版本 checksum 绑定；
 * - 解析失败只记录状态和原因，不删除已导入文件；不支持的自由格式给出明确提示。
 */

export const MAX_PARSE_FILE_BYTES = 50 * 1024 * 1024
const DEFAULT_PARSE_TIMEOUT_MS = 15000
const MAX_TEXT_CHARS = 2_000_000
const MAX_EXCEL_ROWS_PER_SHEET = 5000
const MAX_EXCEL_COLS = 80

export interface LibraryParserOptions {
  getRootDir: () => string
  onUpdate?: (event: LibraryParseEvent) => void
  onLog?: (message: string, error?: unknown) => void
  timeoutMs?: number
}

let configured: LibraryParserOptions | null = null
let runningPromise: Promise<void> | null = null
let scheduled = false
let parseTimeoutMs = DEFAULT_PARSE_TIMEOUT_MS

export function configureLibraryParser(options: LibraryParserOptions): void {
  configured = options
  parseTimeoutMs = options.timeoutMs ?? DEFAULT_PARSE_TIMEOUT_MS
}

/** 测试辅助：清空队列运行态（不删数据库任务），避免用例间串状态 */
export function resetLibraryParserStateForTest(): void {
  configured = null
  runningPromise = null
  scheduled = false
  parseTimeoutMs = DEFAULT_PARSE_TIMEOUT_MS
}

function requireRootDir(): string {
  if (!configured) throw new AppError('资料库解析服务尚未初始化')
  return resolveLibraryStorageRoot(configured.getRootDir())
}

function notifyUpdate(event: LibraryParseEvent): void {
  try {
    configured?.onUpdate?.(event)
  } catch {
    /* 事件通知失败不影响解析任务本身 */
  }
}

function logError(message: string, error?: unknown): void {
  try {
    configured?.onLog?.(message, error)
  } catch {
    /* ignore */
  }
}

export type ParsedTextOutcome =
  | { status: 'completed'; parser: string; text: string }
  | { status: 'unsupported'; message: string }
  | { status: 'failed'; message: string }

const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'csv', 'json', 'log', 'xml', 'ini', 'yaml', 'yml'])
const LEGACY_OFFICE_EXTENSIONS = new Set(['doc', 'xls', 'ppt'])
const CAD_EXTENSIONS = new Set(['dwg', 'dxf', 'step', 'stp', 'stl', 'iam', 'ipt', 'sldprt', 'sldasm'])
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg', 'tif', 'tiff'])
const ARCHIVE_EXTENSIONS = new Set(['zip', 'rar', '7z', 'tar', 'gz'])

function normalizedExt(extension: string | null | undefined): string {
  return (extension ?? '').trim().replace(/^\./, '').toLowerCase()
}

export function parserKindForExtension(extension: string | null | undefined): string | null {
  const ext = normalizedExt(extension)
  if (ext === 'pdf') return 'pdf'
  if (ext === 'docx') return 'docx'
  if (ext === 'pptx') return 'pptx'
  if (ext === 'xlsx' || ext === 'xlsm') return 'xlsx'
  if (TEXT_EXTENSIONS.has(ext)) return 'text'
  return null
}

export function unsupportedReasonForExtension(extension: string | null | undefined): string {
  const ext = normalizedExt(extension)
  if (LEGACY_OFFICE_EXTENSIONS.has(ext)) return '旧版 Office 格式（.doc/.xls/.ppt）暂不支持在线预览与文本解析，请下载或使用系统程序打开。'
  if (CAD_EXTENSIONS.has(ext)) return 'CAD / 三维模型文件暂不支持在线预览与文本解析，请下载或使用系统程序打开。'
  if (IMAGE_EXTENSIONS.has(ext)) return '图片文件不参与文本解析，可直接在预览面板查看。'
  if (ARCHIVE_EXTENSIONS.has(ext)) return '压缩包文件暂不支持在线预览与文本解析，请下载或使用系统程序打开。'
  return ext ? `该文件类型（.${ext}）暂不支持在线预览与文本解析，请下载或使用系统程序打开。` : '未知文件类型暂不支持在线预览与文本解析，请下载或使用系统程序打开。'
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
}

function decodeTextBuffer(buffer: Buffer): { text: string; encoding: string } {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(buffer.subarray(3)), encoding: 'utf-8' }
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(buffer.subarray(2)), encoding: 'utf-16le' }
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(buffer.subarray(2)), encoding: 'utf-16be' }
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), encoding: 'utf-8' }
  } catch {
    /* 不是 UTF-8，尝试中文 Windows 常见编码 GB18030 */
  }
  try {
    return { text: new TextDecoder('gb18030', { fatal: true }).decode(buffer), encoding: 'gb18030' }
  } catch {
    return { text: buffer.toString('utf8'), encoding: 'utf-8' }
  }
}

function clipText(text: string): string {
  if (text.length <= MAX_TEXT_CHARS) return text
  return `${text.slice(0, MAX_TEXT_CHARS)}\n\n[内容过长，已截断，仅保留前 ${MAX_TEXT_CHARS} 个字符]`
}

async function parseTextFile(buffer: Buffer): Promise<ParsedTextOutcome> {
  const decoded = decodeTextBuffer(buffer)
  return { status: 'completed', parser: `text:${decoded.encoding}`, text: clipText(decoded.text) }
}

interface PdfTextItemLike {
  str?: string
  hasEOL?: boolean
}
interface PdfPageLike {
  getTextContent(): Promise<{ items: PdfTextItemLike[] }>
}
interface PdfDocLike {
  numPages: number
  getPage(pageNumber: number): Promise<PdfPageLike>
  destroy?: () => Promise<void>
}
interface PdfModuleLike {
  getDocument(options: Record<string, unknown>): { promise: Promise<PdfDocLike> }
}

function loadPdfJs(): PdfModuleLike {
  return require('pdfjs-dist/legacy/build/pdf.js') as PdfModuleLike
}

async function parsePdfFile(buffer: Buffer): Promise<ParsedTextOutcome> {
  if (buffer.length === 0) return { status: 'failed', message: 'PDF 文件为空，无法解析' }
  const pdfjs = loadPdfJs()
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    disableWorker: true,
    useWorkerFetch: false,
    isEvalSupported: false,
    verbosity: 0
  })
  const doc = await loadingTask.promise
  try {
    const pages: string[] = []
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      const page = await doc.getPage(pageNumber)
      const content = await page.getTextContent()
      const parts: string[] = []
      for (const item of content.items) {
        if (typeof item.str === 'string') parts.push(item.str)
        if (item.hasEOL) parts.push('\n')
      }
      const pageText = parts.join('').trim()
      pages.push(pageText ? `--- 第 ${pageNumber} 页 ---\n${pageText}` : `--- 第 ${pageNumber} 页（无可提取文本）---`)
    }
    const text = pages.join('\n\n').trim()
    return { status: 'completed', parser: 'pdf', text: clipText(text) }
  } finally {
    try {
      await doc.destroy?.()
    } catch {
      /* ignore destroy error */
    }
  }
}

async function parseDocxFile(buffer: Buffer): Promise<ParsedTextOutcome> {
  if (buffer.length === 0) return { status: 'failed', message: 'DOCX 文件为空，无法解析' }
  const zip = await JSZip.loadAsync(buffer)
  const entry = zip.file('word/document.xml')
  if (!entry) return { status: 'failed', message: 'DOCX 文件结构不完整：缺少 word/document.xml' }
  const xml = await entry.async('string')
  const text = xml
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
  return { status: 'completed', parser: 'docx', text: clipText(decodeXmlEntities(text).replace(/\n{3,}/g, '\n\n').trim()) }
}

async function parsePptxFile(buffer: Buffer): Promise<ParsedTextOutcome> {
  if (buffer.length === 0) return { status: 'failed', message: 'PPTX 文件为空，无法解析' }
  const zip = await JSZip.loadAsync(buffer)
  const slideEntries = Object.keys(zip.files)
    .map((name) => {
      const matched = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(name)
      return matched ? { name, number: Number.parseInt(matched[1] ?? '0', 10) } : null
    })
    .filter((item): item is { name: string; number: number } => item !== null)
    .sort((left, right) => left.number - right.number)
  if (slideEntries.length === 0) return { status: 'failed', message: 'PPTX 文件结构不完整：未找到幻灯片内容' }
  const slides: string[] = []
  for (const slide of slideEntries) {
    const file = zip.file(slide.name)
    if (!file) continue
    const xml = await file.async('string')
    const texts = [...xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)].map((match) => decodeXmlEntities(match[1] ?? ''))
    slides.push(`--- 幻灯片 ${slide.number} ---\n${texts.join('\n').trim()}`)
  }
  return { status: 'completed', parser: 'pptx', text: clipText(slides.join('\n\n').trim()) }
}

function excelCellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (typeof record.text === 'string') return record.text
    if ('result' in record) return excelCellText(record.result)
    if (Array.isArray(record.richText)) {
      return record.richText.map((part) => (part && typeof part === 'object' && 'text' in part ? String((part as { text: unknown }).text) : '')).join('')
    }
  }
  return ''
}

async function parseXlsxFile(buffer: Buffer): Promise<ParsedTextOutcome> {
  if (buffer.length === 0) return { status: 'failed', message: 'Excel 文件为空，无法解析' }
  const ExcelJS = loadExcelJs()
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer)
  const sections: string[] = []
  for (const worksheet of workbook.worksheets) {
    const lines: string[] = []
    const rowCount = Math.min(worksheet.rowCount || 0, MAX_EXCEL_ROWS_PER_SHEET)
    const colCount = Math.min(worksheet.columnCount || 0, MAX_EXCEL_COLS)
    for (let rowIndex = 1; rowIndex <= rowCount; rowIndex += 1) {
      const row = worksheet.getRow(rowIndex)
      const values: string[] = []
      for (let colIndex = 1; colIndex <= colCount; colIndex += 1) {
        values.push(excelCellText(row.getCell(colIndex).value))
      }
      const line = values.join('\t').replace(/\t+$/g, '').trimEnd()
      if (line.length > 0) lines.push(line)
    }
    if (worksheet.rowCount > MAX_EXCEL_ROWS_PER_SHEET) {
      lines.push(`[工作表行数超过 ${MAX_EXCEL_ROWS_PER_SHEET} 行，仅提取前 ${MAX_EXCEL_ROWS_PER_SHEET} 行]`)
    }
    sections.push(`## 工作表：${worksheet.name}\n${lines.join('\n') || '（空工作表）'}`)
  }
  return { status: 'completed', parser: 'xlsx', text: clipText(sections.join('\n\n').trim()) }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`解析超时（超过 ${Math.round(timeoutMs / 1000)} 秒）`)), timeoutMs)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  }) as Promise<T>
}

/** 按扩展名把受管文件字节解析为文本（纯函数，供队列和测试直接调用） */
export async function parseLibraryBuffer(
  buffer: Buffer,
  options: { extension: string | null; fileName?: string; timeoutMs?: number }
): Promise<ParsedTextOutcome> {
  const ext = normalizedExt(options.extension)
  if (buffer.length > MAX_PARSE_FILE_BYTES) {
    return {
      status: 'failed',
      message: `文件过大（${(buffer.length / 1024 / 1024).toFixed(1)} MB），超过文本解析上限 ${MAX_PARSE_FILE_BYTES / 1024 / 1024} MB`
    }
  }
  if (IMAGE_EXTENSIONS.has(ext)) {
    return { status: 'completed', parser: 'image', text: '' }
  }
  if (parserKindForExtension(ext) === null) {
    return { status: 'unsupported', message: unsupportedReasonForExtension(ext) }
  }
  if (buffer.length === 0) {
    if (TEXT_EXTENSIONS.has(ext)) return { status: 'completed', parser: 'text:utf-8', text: '' }
    return { status: 'failed', message: '文件内容为空，无法解析' }
  }
  const timeoutMs = options.timeoutMs ?? parseTimeoutMs
  try {
    switch (parserKindForExtension(ext)) {
      case 'pdf':
        return await withTimeout(parsePdfFile(buffer), timeoutMs)
      case 'docx':
        return await withTimeout(parseDocxFile(buffer), timeoutMs)
      case 'pptx':
        return await withTimeout(parsePptxFile(buffer), timeoutMs)
      case 'xlsx':
        return await withTimeout(parseXlsxFile(buffer), timeoutMs)
      case 'text':
        return await withTimeout(parseTextFile(buffer), timeoutMs)
      default:
        return { status: 'unsupported', message: unsupportedReasonForExtension(ext) }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    let friendly: string
    if (/密码|password|encrypted/i.test(message)) {
      friendly = '文档已加密或受密码保护，无法提取文本'
    } else if (/超时/.test(message)) {
      friendly = message
    } else if (/Invalid PDF|PDF structure|Missing PDF|Invalid PDF structure/i.test(message)) {
      friendly = 'PDF 文件损坏或格式无效，无法提取文本'
    } else if (/end of central directory|Can't find|corrupt|zip|invalid file|central directory/i.test(message)) {
      friendly = '文档已损坏或不是有效的 Office 文件，无法提取文本'
    } else {
      friendly = `文档解析失败：${message}`
    }
    return { status: 'failed', message: friendly }
  }
}

/** 解析状态更新后同步全文索引正文；索引异常只记日志，不影响解析任务状态与受管文件 */
function syncSearchBody(fileId: string, body: string): void {
  try {
    syncLibrarySearchFile(fileId, { body })
  } catch (error) {
    logError('同步资料库全文索引失败（原始文件与解析记录不受影响）', error)
  }
}

async function processParseJob(job: LibraryParseJob): Promise<void> {
  const root = requireRootDir()
  notifyUpdate({ fileId: job.fileId, status: 'processing', error: null, versionNumber: job.versionNumber })
  try {
    await assertStoredFileValid(job.storageKey, { fileSize: job.fileSize, checksum: job.checksum }, root)
    if (job.fileSize > MAX_PARSE_FILE_BYTES) {
      const message = `文件过大（${(job.fileSize / 1024 / 1024).toFixed(1)} MB），超过文本解析上限 ${MAX_PARSE_FILE_BYTES / 1024 / 1024} MB`
      const updated = markLibraryParseFailed({ fileId: job.fileId, checksum: job.checksum, errorMessage: message })
      if (updated) syncSearchBody(job.fileId, '')
      notifyUpdate({ fileId: job.fileId, status: 'failed', error: message, versionNumber: job.versionNumber })
      return
    }
    const storagePath = resolveStoragePath(normalizeStorageKey(job.storageKey), root)
    const buffer = await readFile(storagePath)
    const outcome = await parseLibraryBuffer(buffer, {
      extension: job.extension,
      fileName: job.name,
      timeoutMs: parseTimeoutMs
    })
    if (outcome.status === 'unsupported') {
      const updated = markLibraryParseUnsupported({ fileId: job.fileId, checksum: job.checksum, message: outcome.message })
      if (updated) syncSearchBody(job.fileId, '')
      notifyUpdate({
        fileId: job.fileId,
        status: 'unsupported',
        error: outcome.message,
        versionNumber: job.versionNumber
      })
      return
    }
    if (outcome.status === 'failed') {
      const updated = markLibraryParseFailed({ fileId: job.fileId, checksum: job.checksum, errorMessage: outcome.message })
      if (updated) syncSearchBody(job.fileId, '')
      notifyUpdate({ fileId: job.fileId, status: 'failed', error: outcome.message, versionNumber: job.versionNumber })
      return
    }
    const derivedKey = buildDerivedKey(job.fileId, job.checksum)
    await writeDerivedText(derivedKey, outcome.text, root)
    const updated = markLibraryParseCompleted({
      fileId: job.fileId,
      checksum: job.checksum,
      parser: outcome.parser,
      derivedKey,
      charCount: outcome.text.length
    })
    if (!updated) {
      // 解析期间文件版本已变化或被删除：丢弃本次旧版本结果，避免覆盖新版本的 pending 状态
      await removeStoredFileQuietly(derivedKey, root)
      return
    }
    // 只把当前有效版本的正文写入全文索引
    syncSearchBody(job.fileId, outcome.text)
    notifyUpdate({ fileId: job.fileId, status: 'completed', error: null, versionNumber: job.versionNumber })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const friendly = `解析失败：${message}`
    logError(`资料库解析任务失败（${job.fileId} V${job.versionNumber}）`, error)
    try {
      const updated = markLibraryParseFailed({ fileId: job.fileId, checksum: job.checksum, errorMessage: friendly })
      if (updated) {
        syncSearchBody(job.fileId, '')
        notifyUpdate({ fileId: job.fileId, status: 'failed', error: friendly, versionNumber: job.versionNumber })
      }
    } catch (markError) {
      logError('写入解析失败状态时出错', markError)
    }
  }
}

/** 串行处理所有 pending 任务；并发调用复用同一个运行中的 Promise，不会重复领取同一任务 */
export function processLibraryParseQueue(): Promise<void> {
  if (runningPromise) return runningPromise
  // 注意：.finally 的回调在微任务中执行，确保下面的 runningPromise 赋值先完成；
  // 否则空队列同步结束会把 runningPromise 重新赋成已完成的 Promise，导致后续任务永远不再被处理。
  const promise = (async () => {
    while (true) {
      const job = claimNextPendingParseJob()
      if (!job) break
      await processParseJob(job)
    }
  })().finally(() => {
    runningPromise = null
  })
  runningPromise = promise
  return promise
}

function scheduleLibraryParseQueue(): void {
  if (scheduled || runningPromise) return
  scheduled = true
  setImmediate(() => {
    scheduled = false
    void processLibraryParseQueue().catch((error) => {
      logError('资料库解析队列异常', error)
    })
  })
}

/** 把某个文件的 pending 任务唤醒；同一文件版本重复调用不会创建重复任务或重复并行执行 */
export function enqueueLibraryParse(fileId: string): void {
  if (!configured) return
  scheduleLibraryParseQueue()
  // fileId 仅用于日志意图，真实领取由数据库 pending 状态原子决定（防重复任务）
  void fileId
}

/** 启动时恢复：processing -> pending，再在后台继续处理 */
export function startLibraryParser(): void {
  if (!configured) return
  try {
    const recovered = recoverInterruptedParseJobs()
    if (recovered > 0) {
      logError(`资料库解析：已恢复 ${recovered} 个上次被中断的任务`)
    }
    scheduleLibraryParseQueue()
  } catch (error) {
    logError('资料库解析队列启动恢复失败', error)
  }
}

/** 测试/诊断：当前是否有队列在运行 */
export function isLibraryParseQueueRunning(): boolean {
  return runningPromise !== null
}

export type { LibraryFileContentStatus }