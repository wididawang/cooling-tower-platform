import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import os from 'os'
import path from 'path'
import zlib from 'zlib'
import { getDb } from '@main/db'
import { ocrImage } from '@features/purchase/main/purchaseOcr'
import { extractDocumentWithAi } from '@features/purchase/main/aiExtract'
import { getAiEndpoint } from '@features/settings/main/aiSettings'
import type { AiEndpoint } from '@features/settings/main/aiClient'
import { toErrorMessage } from '@main/utils/result'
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
/** 一次拖一整个文件夹时，在线调用只做前几份，避免一份 60 秒把整批拖成几十分钟 */
const AI_MAX_FILES = 6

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
      const score = (findModels(normalized, known)[0]?.score ?? 0) + (findQtys(normalized)[0]?.score ?? 0)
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
  零: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  壹: 1,
  贰: 2,
  叁: 3,
  肆: 4,
  伍: 5,
  陆: 6,
  柒: 7,
  捌: 8,
  玖: 9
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
  const match = /(?:循环水量|循环水流量|水量)\s*[:：]?\s*(?:m3\/h|m³\/h|吨\/h|T\/h)?\s*[:：]?\s*(\d+(?:\.\d+)?)/i.exec(
    compact
  )
  if (match) return { value: match[1] ?? '', score: 0, snippet: snippetAround(compact, match.index) }
  return null
}

/** 合同里的甲方/买方标签，只认买方的称呼，不抓乙方、供方、供货单位 */
const CUSTOMER_LABEL_RE =
  /(甲\s*方|需\s*方|买\s*方|采\s*购\s*方|采\s*购\s*单\s*位|订\s*货\s*方|订\s*购\s*方|客\s*户|委\s*托\s*方|建\s*设\s*单\s*位|发\s*包\s*方|发\s*包\s*单\s*位|使\s*用\s*单\s*位|单\s*位\s*名\s*称)(?:单位名称|单位|名称)?(?!代表|签字|盖章|联系|电话|地址|开户|税号|日期|意见|签章)/

/** 单位名称的尾巴，按长的先匹配，避免「XX集团有限公司」只截到「XX集团」 */
const ORG_NAME_RE =
  /([\u4e00-\u9fa5A-Za-z0-9（）()·-]{2,40}?(?:有限责任公司|股份有限公司|集团有限公司|集团公司|有限公司|分公司|公司|集团|研究院|设计院|学院|大学|学校|医院|中心|事务所|合作社|经营部|商行|酒店|饭店|政府|委员会|管理局|局|厂|办事处|项目部|指挥部))/

/** 把「甲方：XXX公司 地址：...」清成公司名；宁可不填，也不把地址、人名当单位 */
function cleanCustomerName(raw: string): string | null {
  // OCR 经常把中文逐字拆成「福 州 聚 利 泰...」，先去掉空格再认公司名
  let value = raw
    .replace(/[\s\u00a0\u3000]+/g, '')
    .replace(/^[\s:：|｜·•、,，;；\-—_]+/, '')
    .replace(
      /^[（(]\s*(?:甲方?|乙方?|需方?|供方?|买方?|卖方?|采购方?|供货方?|盖章|签字|公章|签章)\s*[）)]\s*[:：]?\s*/,
      ''
    )
    .replace(/^(?:单位名称|名称|单位)\s*[:：]?\s*/, '')
  // 「甲方（盖章）：」后面跟的是签字页，不能拿来当单位名称
  if (/^[（(]?\s*(?:盖章|签字|公章|签章)/.test(value)) return null
  value = value.split(/[|｜\n\r\t]/)[0] ?? ''
  value =
    value.split(
      /(?:乙\s*方|供\s*方|卖\s*方|承\s*包\s*方|受\s*托\s*方|代\s*理\s*方|地\s*址|联\s*系\s*人|联\s*系\s*电\s*话|电\s*话|传\s*真|开\s*户\s*行|账\s*号|税\s*号|统\s*一\s*社\s*会\s*信\s*用\s*代\s*码|法\s*定\s*代\s*表\s*人|委\s*托\s*代\s*表\s*人|盖\s*章|签\s*字|日\s*期|邮\s*编)/
    )[0] ?? ''
  value = value
    .replace(/^[\s:：|｜·•、,，;；\-—_]+/, '')
    .replace(/[（(]\s*(?:盖章|签字|公章|签章)\s*[）)]/g, '')
    .trim()
  const org = ORG_NAME_RE.exec(value)
  if (!org) return null
  const name = (org[1] ?? '').trim()
  return name.length >= 3 ? name : null
}

/** 从合同正文里抓甲方单位名称；以后面得到的具体公司名优先，泛泛的「单位名称」兜底 */
export function findCustomer(text: string): Match | null {
  const lines = text.split(/\r?\n/)
  const found: Match[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const label = CUSTOMER_LABEL_RE.exec(line)
    if (!label) continue
    const labelText = (label[1] ?? '').replace(/\s+/g, '')
    const before = line.slice(Math.max(0, label.index - 8), label.index)
    // 「供货单位名称」「销售单位名称」是卖方，不能当甲方
    if (labelText === '单位名称' && /供货|供应|销售|乙方|供方/.test(before)) continue
    const rest = line.slice(label.index + label[0].length)
    let value = cleanCustomerName(rest)
    if (!value) {
      // 甲方单独占一行/一格，名字在紧挨着的下一两行；遇到乙方就停，别串行
      for (let next = index + 1; next < Math.min(lines.length, index + 3); next += 1) {
        const candidate = (lines[next] ?? '').trim()
        if (!candidate) continue
        if (CUSTOMER_LABEL_RE.test(candidate)) break
        if (/(?:乙\s*方|供\s*方|卖\s*方|承\s*包\s*方|受\s*托\s*方)/.test(candidate)) break
        value = cleanCustomerName(candidate)
        if (value) break
      }
    }
    if (!value) continue
    const score = /甲方/.test(labelText)
      ? 95
      : /需方|买方|采购|订购|订货|建设|发包|使用/.test(labelText)
        ? 85
        : /客户|委托/.test(labelText)
          ? 75
          : 60
    found.push({ value, score, snippet: line.trim().slice(0, 100) })
  }
  return found.sort((left, right) => right.score - left.score)[0] ?? null
}

/** 一个方案里可能有好几个塔型；只认「方案 / 设备型号 / 塔型」明确标出来的型号 */
export function findTowerModels(text: string, known: string[]): { model: string; qty: number }[] {
  const lines = text.split(/\r?\n/)
  const found: { model: string; qty: number; at: number }[] = []
  const labelRe = /(?:方案\s*[一二三四五六七八九十0-9]+|设备型号|产品型号|塔型)/

  const canonical = (model: string): string | null => {
    const compact = model.replace(/[\s\-_]/g, '').toUpperCase()
    const kbl = /KBL(\d{2,4})(?:T|型)?/.exec(compact)
    if (kbl) return `KBL-${kbl[1]}T`
    const open = /^(\d{2,4})K(?:-([A-Z]))?$/.exec(compact)
    if (open) return `${open[1]}K${open[2] ? `-${open[2]}` : ''}`
    return null
  }

  const pickModel = (segment: string): string | null => {
    const hit = findModels(segment, known)[0]
    if (hit) {
      const value = canonical(hit.value)
      if (value) return value
    }
    const kbl = /K\s*B\s*L\s*-\s*(\d{2,4})\s*(?:T|型)?/i.exec(segment)
    if (kbl) return `KBL-${kbl[1]}T`
    const open = /\b(\d{2,4})\s*K\s*(?:-\s*([A-Z]))?\b/i.exec(segment)
    if (open) return `${open[1]}K${open[2] ? `-${open[2].toUpperCase()}` : ''}`
    return null
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const label = labelRe.exec(line)
    if (!label) continue
    let model = pickModel(line.slice(label.index + label[0].length))
    if (!model) {
      // 表格里「设备型号」和型号经常分两行/两格
      for (let next = index + 1; next < Math.min(lines.length, index + 3); next += 1) {
        const candidate = (lines[next] ?? '').trim()
        if (!candidate) continue
        if (labelRe.test(candidate)) break
        model = pickModel(candidate)
        if (model) break
      }
    }
    if (!model) continue
    // 每台塔的台数默认 1；文档里的「3KW*4台」是风机数量，不能拿来当塔数
    const tail = line.slice(label.index + label[0].length)
    const explicit = /^[\s、,，:：|]*(\d{1,3})\s*台/.exec(tail)
    const qty = explicit ? Number(explicit[1]) : 1
    if (qty < 1 || qty > 1000) continue
    found.push({ model, qty, at: index })
  }

  const unique = new Map<string, { model: string; qty: number; at: number }>()
  for (const item of found) {
    if (!unique.has(item.model)) unique.set(item.model, item)
  }
  return [...unique.values()].map(({ model, qty }) => ({ model, qty }))
}

interface FileAnalysis {
  result: AnalysisFileResult
  models: Match[]
  qtys: Match[]
}

async function analyzeFile(file: string, known: string[], aiEndpoint: AiEndpoint | null): Promise<FileAnalysis> {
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
      warnings.push(ext === '.pdf' ? 'PDF 没能读出文字（可能是扫描件或特殊字体），需要人工看' : '文件里没读到文字')
    }
  }

  const normalized = normalizeText(text)
  const models = findModels(normalized, known)
  const qtys = findQtys(normalized)
  const circulation = findCirculation(normalized)
  const customer = findCustomer(normalized)
  const towerList = findTowerModels(normalized, known)
  const multiTower = towerList.length >= 2
  if (multiTower) {
    warnings.push(`识别到 ${towerList.length} 个塔型：${towerList.map((tower) => tower.model).join('、')}；每型台数先按 1 台，请在确认窗核对`)
  } else if (models[0]) {
    warnings.push(`型号识别：${models[0].value}（原文：${models[0].snippet}）`)
  }
  if (!multiTower && qtys[0]) warnings.push(`台数识别：${qtys[0].value} 台（原文：${qtys[0].snippet}）`)
  if (customer) warnings.push(`甲方单位识别：${customer.value}（原文：${customer.snippet}）`)

  const result: AnalysisFileResult = {
    path: file,
    name: path.basename(file),
    ext,
    charCount: text.length,
    textSource,
    ocrPages: ocrPages > 0 ? ocrPages : undefined,
    model: multiTower ? towerList[0]?.model ?? null : models[0]?.value ?? null,
    towerQty: multiTower ? null : qtys[0] ? Number(qtys[0].value) : null,
    towers: multiTower ? towerList : undefined,
    customer: customer?.value ?? null,
    circulation: circulation?.value ?? null,
    snippets: [],
    warnings,
    modelOptions: models.slice(0, 4).map((item) => item.value),
    qtyOptions: multiTower ? [] : qtys.slice(0, 3).map((item) => Number(item.value))
  }

  // 只有真的读到文字才值得发在线模型；扫描件先用本机 OCR 转成文字，原文件不出本机
  if (aiEndpoint && text.trim().length >= 20) {
    try {
      const online = await extractDocumentWithAi(aiEndpoint, {
        name: result.name,
        text,
        knownModels: known
      })
      result.online = online.insight
      // 在线模型能读懂甲方/需方字段，优先用它；它没给就保留本机规则认出的单位
      if (online.insight.customer?.trim()) result.customer = online.insight.customer.trim()
      const confidence = online.insight.confidence
      if (online.towerModel && !multiTower) {
        result.model = online.towerModel
        result.modelOptions = [online.towerModel, ...online.modelOptions, ...result.modelOptions]
        if (!models.some((item) => normalizeModel(item.value) === normalizeModel(online.towerModel ?? ''))) {
          models.push({
            value: online.towerModel,
            score: 85 + Math.round(confidence * 15),
            snippet: online.insight.summary || `在线识别：${online.towerModel}`
          })
        }
      }
      if (online.towerQty !== null && !multiTower) {
        result.towerQty = online.towerQty
        result.qtyOptions = [online.towerQty, ...result.qtyOptions]
        if (!qtys.some((item) => Number(item.value) === online.towerQty)) {
          qtys.push({
            value: String(online.towerQty),
            score: 85 + Math.round(confidence * 15),
            snippet: online.insight.summary || `在线识别：${online.towerQty} 台`
          })
        }
      }
      if (online.circulation && !result.circulation) result.circulation = online.circulation
      result.modelOptions = [...new Set(result.modelOptions)].slice(0, 6)
      result.qtyOptions = [...new Set(result.qtyOptions)].slice(0, 5)
      warnings.push(`在线识别：${online.insight.docType}${online.insight.summary ? `，${online.insight.summary}` : ''}`)
    } catch (error) {
      warnings.push(`在线识别没成功：${toErrorMessage(error, '请检查设置页的接口和密钥')}；已保留本机识别结果`)
    }
  } else if (aiEndpoint) {
    warnings.push('在线识别跳过：这份文件没读到可用文字')
  }

  const snippets: string[] = []
  for (const item of [models[0], qtys[0], circulation, customer]) {
    if (item && !snippets.includes(item.snippet)) snippets.push(item.snippet)
  }
  result.snippets = snippets

  return { result, models, qtys }
}

/** 文件名带「合同/采购/销售」的，比「方案/图纸」更可信 */
function fileWeight(name: string): number {
  if (/合同|采购|销售|订单/.test(name)) return 30
  if (/方案|技术|图纸|报价/.test(name)) return 0
  return 10
}

export async function analyzeFiles(files: string[], options?: { online?: boolean }): Promise<AnalysisCandidate> {
  const known = loadKnownModels()
  let aiEndpoint: AiEndpoint | null = null
  let onlineError: string | null = null
  if (options?.online) {
    try {
      aiEndpoint = getAiEndpoint()
      if (!aiEndpoint) onlineError = '联网识别还没配置好，已按本机规则识别；到设置页填接口、模型和密钥后可启用'
    } catch (error) {
      onlineError = `联网识别配置读取失败：${toErrorMessage(error)}；已按本机规则识别`
    }
  }
  const analyses: FileAnalysis[] = []
  let onlineAttempts = 0
  for (const file of files) {
    const useOnline = aiEndpoint && onlineAttempts < AI_MAX_FILES ? aiEndpoint : null
    if (useOnline) onlineAttempts += 1
    analyses.push(await analyzeFile(file, known, useOnline))
  }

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
  const towerMap = new Map<string, { model: string; qty: number }>()
  for (const item of results) {
    for (const tower of item.towers ?? []) {
      if (!towerMap.has(tower.model)) towerMap.set(tower.model, tower)
    }
  }
  const towers = towerMap.size >= 2 ? [...towerMap.values()] : undefined
  const onlineFiles = results.filter((item) => item.online).length
  const notes: string[] = []
  if (onlineError) notes.push(onlineError)
  else if (onlineFiles > 0) {
    notes.push(`已用在线模型识别 ${onlineFiles} 份文件：只发送本机抽出的文字，不上传原文件`)
  }
  if (aiEndpoint && files.length > AI_MAX_FILES) {
    notes.push(`这次拖了 ${files.length} 份文件，在线识别只处理前 ${AI_MAX_FILES} 份，其余按本机规则识别`)
  }
  if (!bestModel && !towers) notes.push('没识别出型号，需要手动填或把文件发我解析')
  if (towers) {
    notes.push(
      `识别到 ${towers.length} 个塔型：${towers.map((tower) => tower.model).join('、')}；每型台数先按 1 台，请在确认窗核对`
    )
  }
  const withQty = results.filter((item) => item.towerQty !== null)
  const qtyDiff = withQty.length > 1 && new Set(withQty.map((item) => item.towerQty)).size > 1
  if (qtyDiff) {
    notes.push(
      `多份文件台数不一致：${withQty.map((item) => `${item.name} → ${item.towerQty} 台`).join('；')}，请按实际订单核对`
    )
  }
  if (!bestQty && !towers) notes.push('没识别出台数，默认按 1 台')
  const conflicts = towers
    ? []
    : results.filter((item) => item.model && bestModel && item.model !== bestModel.value)
  if (conflicts.length > 0)
    notes.push(`多份文件型号不一致：${conflicts.map((item) => `${item.name} → ${item.model}`).join('；')}`)

  const modelOptions = [...modelScores.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 4)
    .map(([value]) => value)
  const qtyOptions = [...qtyScores.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 3)
    .map(([value]) => value)

  const pickMostCommon = (read: (item: (typeof results)[number]) => string | null | undefined): string | null => {
    const counts = new Map<string, number>()
    for (const item of results) {
      const value = read(item)?.trim()
      if (!value) continue
      counts.set(value, (counts.get(value) ?? 0) + 1)
    }
    let best: string | null = null
    let bestCount = 0
    for (const [value, count] of counts) {
      if (count > bestCount) {
        best = value
        bestCount = count
      }
    }
    return best
  }

  return {
    model: towers?.[0]?.model ?? bestModel?.value ?? null,
    towerQty: towers?.[0]?.qty ?? bestQty?.value ?? 1,
    towers: towers ?? [],
    circulation: results.find((item) => item.circulation)?.circulation ?? null,
    files: results,
    notes,
    modelOptions,
    qtyOptions,
    customer:
      pickMostCommon((item) => item.online?.customer) ?? pickMostCommon((item) => item.customer),
    projectName: pickMostCommon((item) => item.online?.projectName),
    contractNo: pickMostCommon((item) => item.online?.contractNo),
    onlineFiles
  }
}
