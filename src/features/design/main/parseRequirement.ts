import { existsSync, readFileSync } from 'node:fs'
import { extname, basename } from 'node:path'
import { chat, parseJsonObject } from '@features/settings/main/aiClient'
import { getAiEndpoint } from '@features/settings/main/aiSettings'
import { loadExcelJs } from '@features/purchase/main/excelBase'
import type { DesignParsedRequirement, ElbowParamKey } from '@features/design/types'
import { AppError } from '@main/utils/result'
import { logger } from '@main/utils/logger'

type Extracted = { texts: string[]; images: string[]; fileNotes: string[] }

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp'])
const TEXT_EXT = new Set(['.txt', '.json', '.csv', '.md', '.log'])
const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp'
}

/** 每个文件截断到这么长，避免整张采购表灌进提示词 */
const MAX_TEXT = 3000
const MAX_IMAGES = 4

function imageMime(file: string): string {
  return MIME[extname(file).toLowerCase()] ?? 'image/png'
}

/** Excel 只取第一个工作表的前若干行，拼成竖线分隔的文本 */
async function readExcel(file: string): Promise<string> {
  const ExcelJS = loadExcelJs()
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(file)
  const ws = wb.worksheets[0]
  if (!ws) return ''
  const rows: string[] = []
  ws.eachRow({ includeEmpty: false }, (row, index) => {
    if (index > 60) return
    const cells: string[] = []
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      if (col > 12) return
      const value = cell.text ?? ''
      cells.push(String(value).trim())
    })
    const line = cells.join(' | ').trim()
    if (line.replace(/\|/g, '').trim()) rows.push(line)
  })
  return `【${basename(file)} 前 ${rows.length} 行】\n${rows.join('\n')}`
}

async function extract(paths: string[]): Promise<Extracted> {
  const texts: string[] = []
  const images: string[] = []
  const fileNotes: string[] = []
  for (const file of paths) {
    if (!existsSync(file)) {
      fileNotes.push(`${basename(file)} 打不开，已跳过`)
      continue
    }
    const ext = extname(file).toLowerCase()
    try {
      if (IMAGE_EXT.has(ext)) {
        if (images.length >= MAX_IMAGES) {
          fileNotes.push(`${basename(file)} 超过 ${MAX_IMAGES} 张，未送入识别`)
          continue
        }
        const data = readFileSync(file).toString('base64')
        images.push(`data:${imageMime(file)};base64,${data}`)
        fileNotes.push(`图片：${basename(file)}`)
      } else if (TEXT_EXT.has(ext)) {
        const body = readFileSync(file, 'utf8').slice(0, MAX_TEXT)
        texts.push(`【${basename(file)}】\n${body}`)
        fileNotes.push(`文本：${basename(file)}`)
      } else if (ext === '.xlsx') {
        texts.push((await readExcel(file)).slice(0, MAX_TEXT))
        fileNotes.push(`表格：${basename(file)}`)
      } else {
        fileNotes.push(`${basename(file)} 格式不支持（支持图片 / txt / json / csv / md / xlsx）`)
      }
    } catch (error) {
      fileNotes.push(`${basename(file)} 读取失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { texts, images, fileNotes }
}

const RANGE: Record<ElbowParamKey, [number, number]> = {
  od: [20, 2000],
  wall: [0.5, 100],
  rb: [5, 3000],
  leg: [1, 2000],
  sockD: [10, 2000],
  sockDepth: [5, 1000]
}

const LABEL: Record<ElbowParamKey, string> = {
  od: '外径',
  wall: '壁厚',
  rb: '弯曲半径',
  leg: '直段长',
  sockD: '承口内径',
  sockDepth: '承插深度'
}

/** 数字字段统一过一遍：字符串转数字、越界丢弃、缺失即不回填 */
function pickNumbers(source: Record<string, unknown>, notes: string[]): Partial<Record<ElbowParamKey, number>> {
  const out: Partial<Record<ElbowParamKey, number>> = {}
  for (const key of Object.keys(RANGE) as ElbowParamKey[]) {
    const raw = source[key]
    if (raw === null || raw === undefined || raw === '') continue
    const value = Number(raw)
    const [min, max] = RANGE[key]
    if (!Number.isFinite(value)) {
      notes.push(`${LABEL[key]} 读出来的不是数字（${String(raw)}），未回填`)
      continue
    }
    if (value < min || value > max) {
      notes.push(`${LABEL[key]} 读出来是 ${value}，超出常见范围（${min}~${max}），未回填`)
      continue
    }
    out[key] = value
  }
  return out
}

const SYSTEM_PROMPT = [
  '你是冷却塔管件参数抽取助手。从用户给的材料（参数表照片、Excel、型号文本）里抽取承插弯头的几何参数。',
  '规则：',
  '1) 单位统一毫米；表格里若写 cm 或 inch 要换算。',
  '2) 只写材料里明确写出的值；读不到就写 null，绝对不要按经验补一个数。',
  '3) 字段含义：od=管身外径（厂家表常写 D2 或 De），wall=本体壁厚，rb=中心线弯曲半径，leg=两端直段长度，sockD=承口内径（常写 D1 或插口外径），sockDepth=承插深度（常写 L1）。',
  '4) spec 写材料上的型号与标准原文，例如 PVC-U De160 DN150 GB/T 10002.2。',
  '5) tonnage 是冷却塔吨位（如 100T）时才填，model 是塔型代号，plate 是板材厚度，size 是箱体长×宽×高（写成 "3.5 × 2.5 × 3.2"，单位米；原文是毫米就除以 1000），没有就 null。',
  '6) notes 用中文逐条写你判断的依据，例如「按参数表 DN150 行取 D2=184」。',
  '7) 材料是多行参数表时，只用与型号里 DN/De 一致的那一行，并在 notes 里写明取自哪一行；型号里没写清就全部写 null、notes 里说明无法定位。',
  '只输出一个 JSON 对象，不要额外解释：',
  '{"spec":"","od":null,"wall":null,"rb":null,"leg":null,"sockD":null,"sockDepth":null,"tonnage":null,"model":null,"plate":null,"size":null,"notes":[]}'
].join('\n')

/** 从一段文本里取「标签后面的第一个数字」，参数表常见 D1/D2/D3/L1 写法 */
function numberAfter(label: string, text: string): number | null {
  const pattern = new RegExp(`${label}\\s*[：:=]?\\s*(\\d+(?:\\.\\d+)?)`, 'i')
  const hit = pattern.exec(text)
  if (!hit) return null
  const value = Number(hit[1])
  return Number.isFinite(value) ? value : null
}

/** 取文本里「最后一次」出现的标签数字：型号通常写在表头之后或表尾 */
function lastNumberAfter(label: string, text: string): number | null {
  const pattern = new RegExp(`${label}\\s*[：:=]?\\s*(\\d+(?:\\.\\d+)?)`, 'gi')
  let value: number | null = null
  for (const hit of text.matchAll(pattern)) {
    const num = Number(hit[1])
    if (Number.isFinite(num)) value = num
  }
  return value
}

/** 型号 / 规格行里出现的 DN 与 De，用来判断整张表该取哪一行 */
function targetTokens(text: string): { dn: number | null; de: number | null } {
  const strongLines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /型号|规格|选用|牌号/.test(line))
  const source = strongLines.length > 0 ? strongLines.join('\n') : text
  return { dn: lastNumberAfter('DN', source), de: lastNumberAfter('De', source) }
}

/** 一行里能认出 D1/D2/D3/L1 的，当作参数表的一行 */
function candidateRows(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /D1|D2|D3|L1/i.test(line) && /\d/.test(line))
}

/**
 * 整表参数按「型号里的 DN/De」定位到具体一行；
 * 定位不到又有多行时返回 null，宁可让用户手填也不猜。
 */
function pickRow(text: string): { row: string; label: string } | null | 'ambiguous' {
  const rows = candidateRows(text)
  if (rows.length === 0) return null
  if (rows.length === 1) return { row: rows[0], label: '唯一参数行' }
  const { dn, de } = targetTokens(text)
  if (dn !== null) {
    const hit = rows.find((row) => numberAfter('DN', row) === dn)
    if (hit) return { row: hit, label: `DN${dn} 行` }
  }
  if (de !== null) {
    // De 是公称外径，跟 D1(承口内径)/D3(主体内径) 差得很小，用 2mm 容差比
    const hit = rows.find((row) => {
      const near = ['D1', 'D2', 'D3'].some((key) => {
        const value = numberAfter(key, row)
        return value !== null && Math.abs(value - de) <= 2
      })
      return near
    })
    if (hit) return { row: hit, label: `De${de} 行` }
  }
  return 'ambiguous'
}

/** 没配在线模型时的兜底：按参数表常见标签做确定性解析，不猜没写的尺寸 */
function localParse(texts: string[], files: string[]): DesignParsedRequirement {
  const joined = texts.join('\n')
  const notes: string[] = []
  const elbow: Partial<Record<ElbowParamKey, number>> = {}

  const picked = pickRow(joined)
  const scope = picked && picked !== 'ambiguous' ? picked.row : joined
  if (picked && picked !== 'ambiguous') notes.push(`尺寸取自${picked.label}`)
  if (picked === 'ambiguous') {
    notes.push('材料里有多行 DN 参数，型号里没写清用哪一行，尺寸没有回填，请手工确认')
  }

  const d1 = picked === 'ambiguous' ? null : numberAfter('D1', scope)
  const d2 = picked === 'ambiguous' ? null : numberAfter('D2', scope)
  const d3 = picked === 'ambiguous' ? null : numberAfter('D3', scope)
  const l1 = picked === 'ambiguous' ? null : numberAfter('L1', scope)
  const de = numberAfter('De', joined)

  const od = d2 ?? de
  if (od && picked !== 'ambiguous') {
    elbow.od = od
    notes.push(`外径取 ${d2 ? 'D2' : 'De'} = ${od}`)
  }
  if (d1) {
    elbow.sockD = d1
    notes.push(`承口内径取 D1 = ${d1}`)
  }
  if (l1) {
    elbow.sockDepth = l1
    notes.push(`承插深度取 L1 = ${l1}`)
  }
  if (d2 && d3 && d2 > d3) {
    const wall = Number(((d2 - d3) / 2).toFixed(2))
    elbow.wall = wall
    notes.push(`壁厚按 (D2−D3)/2 = (${d2}−${d3})/2 = ${wall}`)
  }
  if (picked !== 'ambiguous' && !elbow.rb) notes.push('弯曲半径 / 直段长在参数表里查不到，请按图纸手工填')
  if (!joined.trim()) notes.push('没有可读的文本材料；只有图片时必须在设置页启用在线模型才能识别')

  const specPatterns = [
    /(PVC[-\s]?U[\s\S]{0,60}?GB[/\s]?T?\s*\d{4,}[\d.]*)/i,
    /(PVC[-\s]?U[^\n，。；]{0,40})/i
  ]
  let spec = ''
  for (const pattern of specPatterns) {
    const hit = pattern.exec(joined)
    if (hit) {
      spec = hit[1].replace(/\s+/g, ' ').trim()
      break
    }
  }
  if (!spec && de) spec = `PVC-U De${de}`

  const tower: DesignParsedRequirement['tower'] = {}
  const modelHit = /(\d{2,4}T[-A-Za-z0-9]*)/.exec(joined)
  if (modelHit) tower.model = modelHit[1]
  const tonnageHit = /(\d{1,4})\s*(?:T|吨)(?![A-Za-z])/.exec(joined)
  if (tonnageHit) {
    tower.tonnage = tonnageHit[1]
    notes.push(`吨位取 ${tonnageHit[1]}T`)
  }
  const plateHit = /板材厚度\s*[：:=]?\s*(\d+(?:\.\d+)?)/.exec(joined)
  if (plateHit) tower.plate = plateHit[1]

  // 外形尺寸：3500×2500×3200（毫米）或 3.5×2.5×3.2（米），统一成米、保留两位内
  const sizeHit = /(\d+(?:\.\d+)?)\s*[×xX*]\s*(\d+(?:\.\d+)?)\s*[×xX*]\s*(\d+(?:\.\d+)?)/.exec(joined)
  if (sizeHit) {
    const dims = [sizeHit[1], sizeHit[2], sizeHit[3]].map((raw) => Number(raw))
    if (dims.every((value) => Number.isFinite(value) && value > 0)) {
      const asMeter = dims.every((value) => value >= 1000) ? dims.map((value) => value / 1000) : dims
      const text = asMeter.map((value) => String(Number(value.toFixed(3)))).join(' × ')
      tower.size = text
      notes.push(`外形尺寸取 ${text} m`)
    }
  }

  return { files, elbow, spec, tower, notes, raw: '', usedAi: false }
}

export async function importRequirement(paths: string[]): Promise<DesignParsedRequirement> {
  if (!paths.length) throw new AppError('先选材料：参数表照片、Excel 或型号文本')
  const { texts, images, fileNotes } = await extract(paths)
  const endpoint = getAiEndpoint()
  if (!endpoint) {
    const fallback = localParse(texts, paths)
    fallback.notes.unshift(...fileNotes)
    return fallback
  }

  const userText = [
    texts.length ? `材料文本：\n${texts.join('\n\n')}` : '材料里没有文本，只有图片。',
    images.length ? `共 ${images.length} 张图片，请看图抽取参数。` : ''
  ]
    .filter(Boolean)
    .join('\n\n')

  const parts: ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[] = [
    { type: 'text', text: userText }
  ]
  for (const url of images) parts.push({ type: 'image_url', image_url: { url } })

  const reply = await chat(endpoint, [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: parts }
  ])
  logger.info(`设计工作台：需求识别完成（${paths.length} 个文件）`)

  let parsed: Record<string, unknown>
  try {
    parsed = parseJsonObject(reply)
  } catch (error) {
    throw new AppError(error instanceof Error ? `${error.message}（原文：${reply.slice(0, 120)}）` : '识别结果解析失败')
  }

  const notes: string[] = [...fileNotes]
  const elbow = pickNumbers(parsed, notes)
  for (const raw of Array.isArray(parsed.notes) ? parsed.notes : []) {
    if (typeof raw === 'string' && raw.trim()) notes.push(raw.trim())
  }
  const tower: DesignParsedRequirement['tower'] = {}
  if (typeof parsed.model === 'string' && parsed.model.trim()) tower.model = parsed.model.trim()
  if (typeof parsed.tonnage === 'string' || typeof parsed.tonnage === 'number') {
    tower.tonnage = String(parsed.tonnage).replace(/\D+$/, '')
  }
  if (typeof parsed.plate === 'string' || typeof parsed.plate === 'number') {
    tower.plate = String(parsed.plate).replace(/[^\d.]/g, '')
  }
  if (typeof parsed.size === 'string' && parsed.size.trim()) {
    tower.size = parsed.size.replace(/\s+/g, ' ').replace(/\s*[xX×*]\s*/g, ' × ').trim()
  }

  return {
    files: paths,
    elbow,
    spec: typeof parsed.spec === 'string' ? parsed.spec.trim() : '',
    tower,
    notes,
    raw: reply.slice(0, 600),
    usedAi: true
  }
}
