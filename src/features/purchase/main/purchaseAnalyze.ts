import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import os from 'os'
import path from 'path'
import zlib from 'zlib'
import { getDb } from '@main/db'
import { ocrImage } from '@features/purchase/main/purchaseOcr'
import type { AnalysisCandidate, AnalysisFileResult } from '@shared/types'

// exceljs 体积大，按需加载
function loadExcelJs(): typeof import('exceljs') {
  // 优先用 out/vendor/exceljs.cjs（依赖已内联，不依赖 asar 里的 node_modules）
  try {
    return require(path.join(__dirname, '../vendor/exceljs.cjs')) as typeof import('exceljs')
  } catch {
    return require('exceljs') as typeof import('exceljs')
  }
}

/** docx 解包用 jszip（exceljs 的传递依赖，已提升到顶层 node_modules） */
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
  const raw =
    ext === '.xlsx' || ext === '.xlsm'
      ? await readXlsx(file)
      : ext === '.docx'
        ? await readDocx(file)
        : ext === '.pdf'
          ? await readPdf(file)
          : ext === '.doc'
            ? await readDoc(file)
            : ext === '.txt'
              ? await readFile(file, 'utf8')
              : ''
  // 几十兆的 word/pdf 会产出很长一串文本，正则和 OCR 都会拖慢；识别用不到这么多字，统一截断
  return raw.length > MAX_TEXT ? raw.slice(0, MAX_TEXT) : raw
}

/** 手机扫描、扫描 App 生成的 PDF，正文基本是一张 DCTDecode 的 JPEG，直接抽出来喂 OCR */
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.bmp'])
const IMAGE_MIN_AREA = 160000
/**
 * 扫描合同动辄五六页：型号常在首页、台数常在后几页，只读最大的 2 张很容易漏。
 * 改成按 PDF 里出现顺序最多读 6 页，并且认全型号+台数就提前收手。
 */
const OCR_MAX_IMAGES = 6
/** 每页还要试两档放大，页数一多会明显变慢；给个总预算，超了就拿已读到的结果 */
const OCR_BUDGET_MS = 45000
/** Windows OCR 对放大倍数很敏感（1.5 倍反而会读错），两档交替试，命中型号就收 */
const OCR_SCALES = [2, 1.25]

interface PdfImage {
  data: Buffer
  width: number
  height: number
}

function extractPdfImages(buffer: Buffer): PdfImage[] {
  const raw = buffer.toString('latin1')
  const streamRe = /stream\r?\n([\s\S]*?)endstream/g
  const images: PdfImage[] = []
  let match: RegExpExecArray | null
  while ((match = streamRe.exec(raw)) !== null) {
    const dict = raw.slice(Math.max(0, match.index - 800), match.index)
    if (!/\/Subtype\s*\/Image/.test(dict) || !/\/DCTDecode/.test(dict)) continue
    const width = Number((/\/Width\s+(\d+)/.exec(dict) ?? [])[1] ?? 0)
    const height = Number((/\/Height\s+(\d+)/.exec(dict) ?? [])[1] ?? 0)
    if (width * height < IMAGE_MIN_AREA) continue
    images.push({ data: Buffer.from(match[1] ?? '', 'latin1'), width, height })
  }
  // 保持 PDF 里的出现顺序（近似页序），不再按像素面积排序：大图不一定有正文
  return images
}

/** 判断有没有可读的中文文字层：二进制乱码、扫描件水印都过不了这一关 */
function countChinese(text: string): number {
  return (text.match(/[\u4e00-\u9fff]/g) ?? []).length
}

/** 待 OCR 的图统一落成文件：PDF 抽图，图片直接用自己的路径 */
async function collectOcrInputs(file: string, ext: string): Promise<{ files: string[]; dir: string | null } | null> {
  if (IMAGE_EXT.has(ext)) return { files: [file], dir: null }
  if (ext !== '.pdf') return null
  const images = extractPdfImages(await readFile(file)).slice(0, OCR_MAX_IMAGES)
  if (images.length === 0) return null
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cooling-ocr-'))
  const files: string[] = []
  for (let index = 0; index < images.length; index++) {
    const target = path.join(dir, `p${index}.jpg`)
    const image = images[index]
    if (!image) continue
    await writeFile(target, image.data)
    files.push(target)
  }
  return { files, dir }
}

/**
 * 逐页 OCR：每页先 2× 再 1.25×，取分高的那版；
 * 每读完一页就把累计文本重新跑一遍型号/台数，两样都够稳就提前停，后面的页不读了。
 */
export async function readByOcr(
  files: string[],
  known: string[]
): Promise<{ text: string; pages: number; truncated: boolean } | null> {
  const startedAt = Date.now()
  const parts: string[] = []
  let pages = 0
  let truncated = false
  const limited = files.length > OCR_MAX_IMAGES
  for (const file of files.slice(0, OCR_MAX_IMAGES)) {
    // 已经读到东西、又超了总预算：不再往下读，但把已经读到的交出去
    if (parts.length > 0 && Date.now() - startedAt > OCR_BUDGET_MS) {
      truncated = true
      break
    }
    let pageText = ''
    let pageScore = -1
    for (const scale of OCR_SCALES) {
      const result = await ocrImage(file, scale)
      const candidate = result?.text ?? ''
      if (!candidate.trim()) continue
      const normalized = normalizeText(candidate)
      const score =
        (findModels(normalized, known)[0]?.score ?? 0) + (findQtys(normalized)[0]?.score ?? 0)
      if (score > pageScore) {
        pageScore = score
        pageText = candidate
      }
      // 这一页型号和台数都认准了，不用再换放大倍数重读
      if ((findModels(normalized, known)[0]?.score ?? 0) >= 60 && findQtys(normalized).length > 0) {
        break
      }
    }
    if (pageText) {
      parts.push(pageText)
      pages += 1
    }
    if (parts.length > 0) {
      const joined = normalizeText(parts.join('\n'))
      const models = findModels(joined, known)
      const qtys = findQtys(joined)
      if ((models[0]?.score ?? 0) >= 70 && qtys.length > 0) break
    }
  }
  if (parts.length === 0) return null
  // 页数超过上限、又没因为“已经认全”提前收手：告诉用户只读了前几页
  if (limited && pages >= OCR_MAX_IMAGES) truncated = true
  return { text: parts.join('\n'), pages, truncated }
}

export interface Match {
  value: string
  score: number
  snippet: string
}

/** 合同里常有全角字符、各种横线、字间空格；先统一成半角，规则才好写 */
function normalizeText(input: string): string {
  return input
    .replace(/[\u00AD\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\u2010-\u2015\u2212\uFE63]/g, '-')
    .replace(/[\u00A0\u2007\u202F\u3000]/g, ' ')
}

function normalizeModel(value: string): string {
  return value
    .replace(/[\s]+/g, '')
    .replace(/[\u2010-\u2015\u2212\uFE63]/g, '-')
    .replace(/-{2,}/g, '-')
    .toUpperCase()
}

function snippetAround(text: string, index: number): string {
  const from = Math.max(0, index - 40)
  return text.slice(from, Math.min(text.length, index + 60)).trim()
}

/** 已入库的型号是金标准：合同里出现这些串，直接认它们 */
function loadKnownModels(): string[] {
  try {
    const rows = getDb()
      .prepare(
        `SELECT DISTINCT model AS m FROM purchase_orders WHERE model <> ''
         UNION SELECT DISTINCT m.tower_model FROM materials m
           LEFT JOIN material_cards c ON c.id = m.card_id
           WHERE m.tower_model <> '' AND (c.id IS NULL OR c.deleted_at IS NULL)`
      )
      .all() as { m: string }[]
    return rows.map((row) => row.m).filter(Boolean)
  } catch {
    return []
  }
}

/** 已知型号可能被 PDF 拆成「K B L - 3 0 0 T」，逐字符允许空白/连字符 */
function knownPattern(model: string): RegExp {
  const body = normalizeModel(model)
    .split('')
    .map((ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[\\s-]*')
  return new RegExp(body, 'i')
}

/** 型号候选：已知型号 > 标签字段 > KBL 写法 > 400K 写法 > 冷却塔附近的编号 */
function findModels(text: string, known: string[]): Match[] {
  const found: Match[] = []
  const canonical = new Map(known.map((model) => [normalizeModel(model).replace(/-/g, ''), normalizeModel(model)]))
  const add = (raw: string, score: number, index: number): void => {
    const compact = normalizeModel(raw)
    const value = canonical.get(compact.replace(/-/g, '')) ?? compact
    if (!/[A-Z]/.test(value) || !/\d/.test(value) || value.length < 3) return
    found.push({ value, score, snippet: snippetAround(text, index) })
  }

  for (const model of known) {
    const match = knownPattern(model).exec(text)
    if (match) add(model, 100, match.index)
  }

  const labeled = /(?:型号|规格型号|产品型号|设备型号|塔型|冷却塔型号)\s*[:：]?\s*([A-Z0-9][A-Z0-9\-/]{1,24})/gi
  let match: RegExpExecArray | null
  while ((match = labeled.exec(text)) !== null) {
    add(match[1] ?? '', 70, match.index)
  }

  const kbl = /K\s*B\s*L\s*-?\s*(\d{2,4})\s*T?/gi
  while ((match = kbl.exec(text)) !== null) {
    add(`KBL-${match[1]}T`, 60, match.index)
  }

  const kstyle = /(\d{2,4})\s*K(?:\s*-\s*[A-Z])?(?![A-Z])/gi
  while ((match = kstyle.exec(text)) !== null) {
    add(`${match[1]}K`, 45, match.index)
  }

  const generic = /\b([A-Z]{2,6}\s*-?\s*\d{2,4}\s*[A-Z]?)\b/gi
  while ((match = generic.exec(text)) !== null) {
    const before = text.slice(Math.max(0, match.index - 30), match.index)
    if (!/(?:冷却塔|塔型|型号|规格)/.test(before)) continue
    add(match[1] ?? '', 30, match.index)
  }

  // 600吨 / 600T 这种写法，只有贴着「冷却塔」时才算型号
  const ton = /(\d{2,4})\s*(?:吨|T(?!\d))/gi
  while ((match = ton.exec(text)) !== null) {
    const around = text.slice(Math.max(0, match.index - 20), match.index + 20)
    if (!/(?:冷却塔|塔型|闭式|开式)/.test(around)) continue
    add(`KBL-${match[1]}T`, 25, match.index)
  }

  const best = new Map<string, Match>()
  for (const item of found) {
    const current = best.get(item.value)
    if (!current || item.score > current.score) best.set(item.value, item)
  }
  return [...best.values()].sort((left, right) => right.score - left.score)
}

const CN_DIGIT: Record<string, number> = {
  零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
  壹: 1, 贰: 2, 叁: 3, 肆: 4, 伍: 5, 陆: 6, 柒: 7, 捌: 8, 玖: 9
}

/** 只解析 1–99 的中文数字：十五、二十、二十三 */
function cnToNumber(token: string): number | null {
  if (!token) return null
  let total = 0
  let current = 0
  for (const ch of token) {
    if (CN_DIGIT[ch] !== undefined) {
      current = CN_DIGIT[ch]
      continue
    }
    if (ch === '十' || ch === '拾') {
      total += (current || 1) * 10
      current = 0
      continue
    }
    return null
  }
  return total + current
}

/** 把「贰台」「四套」先换成阿拉伯数字，后面统一按数字抓 */
function replaceChineseQty(text: string): string {
  return text.replace(/([零一二三四五六七八九十壹贰叁肆伍陆柒捌玖拾]{1,3})\s*(?=台|套)/g, (raw, token: string) => {
    const value = cnToNumber(token)
    return value === null ? raw : String(value)
  })
}

/** 台数候选：标签/分组算式优先，最后才是散落的「N 台」，并排掉水泵、风机这类干扰 */
export function findQtys(text: string): Match[] {
  const compact = replaceChineseQty(text.replace(/\s+/g, ' '))
  const found: Match[] = []
  const add = (value: number, score: number, index: number): void => {
    if (!Number.isInteger(value) || value < 1 || value > 1000 || score < 20) return
    found.push({ value: String(value), score, snippet: snippetAround(compact, index) })
  }

  let match: RegExpExecArray | null
  const grouped = /(\d{1,2})\s*台\s*\/\s*组\s*[×xX*]\s*(\d{1,2})\s*组/.exec(compact)
  if (grouped) add(Number(grouped[1]) * Number(grouped[2]), 95, grouped.index)

  const labelled = /(?:台数|数量|共|共计|总计|合计)\s*[:：]?\s*(\d{1,4})\s*(?:台|套)/g
  while ((match = labelled.exec(compact)) !== null) add(Number(match[1]), 90, match.index)

  const modelTimes = /\d{2,4}\s*[A-Z]?\s*[×xX*]\s*(\d{1,4})\s*(?:台|套)/g
  while ((match = modelTimes.exec(compact)) !== null) add(Number(match[1]), 80, match.index)

  const timesModel = /(\d{1,4})\s*[×xX*]\s*[A-Z]{0,4}[-－]?\d{2,4}\s*[A-Z]?/g
  while ((match = timesModel.exec(compact)) !== null) {
    const tail = compact.slice(match.index + match[0].length, match.index + match[0].length + 8)
    // 「4×1220×2440」「4×1220×2440×18」是板材/箱体尺寸，不是台数
    if (/^\s*[×xX*]\s*\d/.test(tail)) continue
    const head = compact.slice(Math.max(0, match.index - 10), match.index)
    if (/厚|宽|高|长|尺寸|mm|毫米|公分|cm/i.test(head)) continue
    add(Number(match[1]), 75, match.index)
  }

  const tai = /(\d{1,4})\s*(?:台|套)/g
  while ((match = tai.exec(compact)) !== null) {
    const before = compact.slice(Math.max(0, match.index - 14), match.index)
    add(Number(match[1]), /(?:水泵|泵|风机|电机|机组|阀门|控制柜)/.test(before) ? 10 : 40, match.index)
  }

  const best = new Map<string, Match>()
  for (const item of found) {
    const current = best.get(item.value)
    if (!current || item.score > current.score) best.set(item.value, item)
  }
  return [...best.values()].sort((left, right) => right.score - left.score)
}

function findCirculation(text: string): Match | null {
  const compact = text.replace(/\s+/g, ' ')
  // 单位 m3/h 里带数字 3，必须先吃掉单位再取数值，否则会抓到 3
  const match = /(?:循环水量|循环水流量|水量)\s*[:：]?\s*(?:m3\/h|m³\/h|吨\/h|T\/h)?\s*[:：]?\s*(\d+(?:\.\d+)?)/i.exec(compact)
  if (match) return { value: match[1] ?? '', score: 0, snippet: snippetAround(compact, match.index) }
  return null
}

interface FileAnalysis {
  result: AnalysisFileResult
  models: Match[]
  qtys: Match[]
}

async function analyzeFile(file: string, known: string[]): Promise<FileAnalysis> {
  const ext = path.extname(file).toLowerCase()
  const warnings: string[] = []
  let text = ''
  let textSource: 'text' | 'ocr' | 'none' = 'none'
  let ocrPages = 0
  try {
    text = await readText(file)
  } catch (error) {
    warnings.push(`读取失败：${error instanceof Error ? error.message : String(error)}`)
  }
  if (text.trim()) textSource = 'text'

  // 文字层没有中文（扫描件、图片、二进制乱码）就走本机 OCR
  if (countChinese(text) < 20) {
    const inputs = await collectOcrInputs(file, ext).catch(() => null)
    if (inputs) {
      try {
        const ocr = await readByOcr(inputs.files, known)
        if (ocr) {
          text = ocr.text
          textSource = 'ocr'
          ocrPages = ocr.pages
          warnings.push(
            `扫描件：用本机 OCR 读了 ${ocr.pages} 页（该文件共 ${inputs.files.length} 页），型号和台数请核对`
          )
          if (ocr.truncated) {
            warnings.push('这份扫描件页数较多，为控制等待时间只读了前几页；没识别到请手动翻到正文页')
          }
        } else if (!text.trim()) {
          warnings.push('这是扫描件或图片，本机 OCR 没读出文字，请手动填')
        }
      } finally {
        if (inputs.dir) await rm(inputs.dir, { recursive: true, force: true }).catch(() => undefined)
      }
    } else if (!text.trim()) {
      warnings.push(
        ext === '.pdf' ? 'PDF 没能读出文字（可能是扫描件或特殊字体），需要人工看' : '文件里没读到文字'
      )
    }
  }

  const normalized = normalizeText(text)
  const models = findModels(normalized, known)
  const qtys = findQtys(normalized)
  const circulation = findCirculation(normalized)
  if (models[0]) warnings.push(`型号识别：${models[0].value}（原文：${models[0].snippet}）`)
  if (qtys[0]) warnings.push(`台数识别：${qtys[0].value} 台（原文：${qtys[0].snippet}）`)

  const snippets: string[] = []
  for (const item of [models[0], qtys[0], circulation]) {
    if (item && !snippets.includes(item.snippet)) snippets.push(item.snippet)
  }

  return {
    result: {
      path: file,
      name: path.basename(file),
      ext,
      charCount: text.length,
      textSource,
      ocrPages: ocrPages > 0 ? ocrPages : undefined,
      model: models[0]?.value ?? null,
      towerQty: qtys[0] ? Number(qtys[0].value) : null,
      circulation: circulation?.value ?? null,
      snippets,
      warnings,
      modelOptions: models.slice(0, 4).map((item) => item.value),
      qtyOptions: qtys.slice(0, 3).map((item) => Number(item.value))
    },
    models,
    qtys
  }
}

/** 文件名带「合同/采购/销售」的，比「方案/图纸」更可信 */
function fileWeight(name: string): number {
  if (/合同|采购|销售|订单/.test(name)) return 30
  if (/方案|技术|图纸|报价/.test(name)) return 0
  return 10
}

export async function analyzeFiles(files: string[]): Promise<AnalysisCandidate> {
  const known = loadKnownModels()
  const analyses: FileAnalysis[] = []
  for (const file of files) analyses.push(await analyzeFile(file, known))

  const modelScores = new Map<string, number>()
  const modelCandidates: { value: string; score: number; file: string }[] = []
  for (const analysis of analyses) {
    const weight = fileWeight(analysis.result.name)
    analysis.models.forEach((item, index) => {
      const score = item.score + weight + (index === 0 ? 5 : 0)
      modelCandidates.push({ value: item.value, score, file: analysis.result.name })
      modelScores.set(item.value, Math.max(modelScores.get(item.value) ?? 0, score))
    })
  }
  const bestModel = modelCandidates.reduce<{ value: string; score: number; file: string } | null>(
    (best, item) => (!best || item.score > best.score ? item : best),
    null
  )

  const qtyScores = new Map<number, number>()
  const qtyCandidates: { value: number; score: number }[] = []
  for (const analysis of analyses) {
    const weight = fileWeight(analysis.result.name)
    analysis.qtys.forEach((item, index) => {
      const value = Number(item.value)
      const score =
        item.score + weight + (index === 0 ? 5 : 0) + (bestModel && analysis.result.name === bestModel.file ? 15 : 0)
      qtyCandidates.push({ value, score })
      qtyScores.set(value, Math.max(qtyScores.get(value) ?? 0, score))
    })
  }
  const bestQty = qtyCandidates.reduce<{ value: number; score: number } | null>(
    (best, item) => (!best || item.score > best.score ? item : best),
    null
  )

  const results = analyses.map((analysis) => analysis.result)
  const notes: string[] = []
  if (!bestModel) notes.push('没识别出型号，需要手动填或把文件发我解析')
  const withQty = results.filter((item) => item.towerQty !== null)
  const qtyDiff = withQty.length > 1 && new Set(withQty.map((item) => item.towerQty)).size > 1
  if (qtyDiff) {
    notes.push(
      `多份文件台数不一致：${withQty.map((item) => `${item.name} → ${item.towerQty} 台`).join('；')}，请按实际订单核对`
    )
  }
  if (!bestQty) notes.push('没识别出台数，默认按 1 台')
  const conflicts = results.filter((item) => item.model && bestModel && item.model !== bestModel.value)
  if (conflicts.length > 0) notes.push(`多份文件型号不一致：${conflicts.map((item) => `${item.name} → ${item.model}`).join('；')}`)

  const modelOptions = [...modelScores.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 4)
    .map(([value]) => value)
  const qtyOptions = [...qtyScores.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 3)
    .map(([value]) => value)

  return {
    model: bestModel?.value ?? null,
    towerQty: bestQty?.value ?? 1,
    circulation: results.find((item) => item.circulation)?.circulation ?? null,
    files: results,
    notes,
    modelOptions,
    qtyOptions
  }
}
