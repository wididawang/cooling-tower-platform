/**
 * 合同/方案字段抽取：纯函数，不依赖数据库与 Electron，可单独测试。
 * 所有文本先由 documentReader 统一取出，这里只负责型号、台数、客户、合同号与多塔型。
 */
import { TOWER_KINDS, towerKindForModel, towerKindLabel, type TowerGroup, type TowerKind } from '@shared/towerGroups'

export interface Match {
  value: string
  score: number
  snippet: string
}

export function countChinese(text: string): number {
  return (text.match(/[\u4e00-\u9fff]/g) ?? []).length
}

/** OCR 会把中文逐字分开，还会把「5」认成「巧」；先压掉空格并纠正几个高频误识别，再跑规则 */
export function compactOcrText(input: string): string {
  return repairOcrTowerModels(
    input
      .replace(/[ \t\u00a0\u3000]+/g, '')
      .replace(/[—–‐‑]/g, '-')
      .replace(/(?<=[A-Za-z0-9])一(?=[A-Za-z0-9])/g, '-')
      .replace(/×/g, 'X')
      .replace(/〈/g, '(')
      .replace(/〉/g, ')')
      .replace(/巧(?=\d{2,4}T?)/g, '5')
      .replace(/觌(?=格型号)/g, '规')
      .replace(/蚬(?=格型号)/g, '规')
      .replace(/申炉/g, '电炉')
  )
}

/**
 * Windows OCR 把 KBL-100T 读成 KBL-IOOT 是常见情况（I/O 代替 1/0）。
 * 只在 KBL/KEDB 等塔型前缀后面修数字段，避免把正文里的普通单词改坏。
 */
function repairOcrTowerModels(input: string): string {
  return input.replace(
    /(KBL|KEDB|KEDK|DFNL|DFPL|GDNT|KED|DFN|DFP)(-?)([0-9OIlZS]{2,5})(T|#|KW|K|W)?/gi,
    (all, family: string, _dash: string, body: string, suffix?: string) => {
      if (!/[OIlZS]/.test(body)) return all
      const digits = body.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/Z/g, '2')
      if (!/^\d{2,5}$/.test(digits)) return all
      return `${family.toUpperCase()}-${digits}${(suffix ?? '').toUpperCase()}`
    }
  )
}

/** 合同里常有全角字符、各种横线、字间空格；先统一成半角，规则才好写 */
export function normalizeText(input: string): string {
  return input
    .replace(/[\u00AD\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\u2010-\u2015\u2212\uFE63]/g, '-')
    .replace(/[\u00A0\u2007\u202F\u3000]/g, ' ')
}

export function normalizeModel(value: string): string {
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

/** 已知型号可能被 PDF 拆成「K B L - 3 0 0 T」，逐字符允许空白/连字符 */
function knownPattern(model: string): RegExp {
  const body = normalizeModel(model)
    .split('')
    .map((ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[\\s-]*')
  return new RegExp(body, 'i')
}

/** 型号候选：已知型号 > 标签字段 > KBL 写法 > 400K 写法 > 冷却塔附近的编号 */
export function findModels(text: string, known: string[]): Match[] {
  const found: Match[] = []
  const canonical = new Map(known.map((model) => [normalizeModel(model).replace(/-/g, ''), normalizeModel(model)]))
  const add = (raw: string, score: number, index: number): void => {
    const compact = normalizeModel(raw)
    const value = canonical.get(compact.replace(/-/g, '')) ?? compact
    if (!/[A-Z]/.test(value) || !/\d/.test(value) || value.length < 3) return
    if (MODEL_NOISE_RE.test(value)) return
    found.push({ value, score, snippet: snippetAround(text, index) })
  }

  for (const model of known) {
    const match = knownPattern(model).exec(text)
    if (match) add(model, 100, match.index)
  }

  let match: RegExpExecArray | null
  const selected =
    /(?:选用|选择|采用|配置|使用|采购|需要|要求)\s*(?:[^A-Za-z0-9\n]{0,12})?([A-Za-z]{2,8}\s*-?\s*\d{1,4}\s*(?:T|#|KW|K|W)?)/gi
  while ((match = selected.exec(text)) !== null) {
    add(match[1] ?? '', 88, match.index)
  }

  const labeled = /(?:型号|规格型号|产品型号|设备型号|塔型|冷却塔型号)\s*[:：]?\s*([A-Z0-9][A-Z0-9\-/#]{1,24})/gi
  while ((match = labeled.exec(text)) !== null) {
    add(match[1] ?? '', 70, match.index)
  }

  const kbl = /K\s*B\s*L\s*-?\s*(\d{1,4})\s*(T|#|型|KW|K|W)?/gi
  while ((match = kbl.exec(text)) !== null) {
    const suffix = (match[2] ?? '').toUpperCase()
    if (suffix === '#') add(`KBL-${match[1]}#`, 60, match.index)
    else if (suffix === 'KW') add(`KBL-${match[1]}KW`, 60, match.index)
    else if (suffix === 'K' || suffix === 'W') add(`KBL-${match[1]}${suffix}`, 60, match.index)
    else add(`KBL-${match[1]}T`, 60, match.index)
  }

  const family = /(?:KBL|KEDB|KEDK|DFNL|DFPL|GDNT|KED|DFN|DFP)\s*-?\s*\d{1,4}\s*(?:T|#|KW|K|W)?/gi
  while ((match = family.exec(text)) !== null) {
    add(match[0] ?? '', 55, match.index)
  }

  const kstyle = /(\d{2,4})\s*K(?:\s*-\s*[A-Z])?(?![A-Z])/gi
  while ((match = kstyle.exec(text)) !== null) {
    add(`${match[1]}K`, 45, match.index)
  }

  const generic = /\b([A-Z]{2,6})\s*-?\s*(\d{2,4})\s*[A-Z]?\b/gi
  while ((match = generic.exec(text)) !== null) {
    const before = text.slice(Math.max(0, match.index - 30), match.index)
    if (!/(?:冷却塔|塔型|型号|规格)/.test(before)) continue
    const name = match[1] ?? ''
    const number = match[2] ?? ''
    if (BRAND_NOISE_RE.test(name) || isYearToken(number)) continue
    add(match[0] ?? '', 30, match.index)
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

  // 「选用 KBL-250T … 3 台」「冷却…选用 … 1 台」这种选型句，台数最可信
  const selected =
    /(?:选用|选择|采用|配置|使用|采购|需要|要求)\s*(?:[^。；\n]{0,40}?)(\d{1,3}|[零一二三四五六七八九十壹贰叁肆伍陆柒捌玖拾]{1,3})\s*(?:台|套)/g
  while ((match = selected.exec(compact)) !== null) {
    const whole = match[0]
    if (!/(?:冷却塔|闭式|开式|塔型|型号|KBL|KEDB|KEDK|DFN|DFP|GDNT)/i.test(whole)) continue
    const value = /\d/.test(match[1] ?? '') ? Number(match[1]) : cnToNumber(match[1] ?? '')
    if (value !== null) add(value, 85, match.index)
  }

  // 合同表格里「数量」和数字常被 OCR 拆成两格，单位「台」又容易丢；只有数字时也认
  const tableQty = /(?:台数|数量)\s*[:：]?\s*(\d{1,4})(?![0-9])/g
  while ((match = tableQty.exec(compact)) !== null) {
    const around = compact.slice(Math.max(0, match.index - 120), match.index + 20)
    if (/(?:风机|水泵|循环泵|提升泵|喷淋|电机|控制柜|阀门|功率)/.test(around)) continue
    if (!/(?:规格型号|产品名称|产品型号|型号|冷却塔|塔型|设备|单位)/.test(around)) continue
    add(Number(match[1]), 70, match.index)
  }

  const modelTimes = /\d{2,4}\s*[A-Z]?\s*[×xX*]\s*(\d{1,4})\s*(?:台|套)/g
  while ((match = modelTimes.exec(compact)) !== null) {
    const before = compact.slice(Math.max(0, match.index - 18), match.index)
    if (/(?:kw|风机|风量|电机|水泵|循环泵|提升泵|喷淋|控制柜|阀门|功率)/i.test(before)) {
      add(Number(match[1]), 10, match.index)
    } else {
      add(Number(match[1]), 80, match.index)
    }
  }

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
    const before = compact.slice(Math.max(0, match.index - 18), match.index)
    add(
      Number(match[1]),
      /(?:kw|风机|风量|电机|水泵|循环泵|提升泵|泵|喷淋|控制柜|阀门|功率|机组)/i.test(before) ? 10 : 40,
      match.index
    )
  }

  const best = new Map<string, Match>()
  for (const item of found) {
    const current = best.get(item.value)
    if (!current || item.score > current.score) best.set(item.value, item)
  }
  return [...best.values()].sort((left, right) => right.score - left.score)
}

export function findCirculation(text: string): Match | null {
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

/** 合同编号标签；编号通常以字母/数字开头，避免把“见附件”当编号 */
const CONTRACT_NO_RE =
  /(?:合同(?:编号|编码|号码|号)|协议(?:编号|号)|Contract\s*(?:No\.?|Number)?)\s*[:：]?\s*([A-Za-z0-9][A-Za-z0-9\-_/.]{2,40})/i

/** 从合同正文里抓合同编号，识别不到返回 null；宁可空着也不乱填 */
export function findContractNo(text: string): Match | null {
  for (const line of text.split(/\r?\n/)) {
    const sources = [line, line.replace(/[ \t\u00a0\u3000]+/g, '')]
    for (const source of sources) {
      const match = CONTRACT_NO_RE.exec(source)
      if (!match) continue
      const value = (match[1] ?? '')
        .replace(/[。，,；;:：]+$/g, '')
        .replace(/^xS(?=\d)/i, 'XS')
        .trim()
      if (value.length < 3) continue
      return { value, score: 95, snippet: line.trim().slice(0, 100) }
    }
  }
  return null
}

/** 一个方案里可能有好几个塔型；先认明确的选型句，再退回型号表 / 全文候选 */
export interface TowerModelEntry {
  model: string
  qty: number
  qtySource: 'explicit' | 'default'
  score: number
}

const TOWER_MODEL_FAMILY = /(?:KBL|KEDB|KEDK|DFNL|DFPL|GDNT|KED|DFN|DFP)\s*-?\s*\d{1,4}\s*(?:T|#|KW|K|W)?/gi
const OPEN_MODEL_RE = /\b\d{2,4}\s*K(?:-[A-Z])?\b/gi
const MODEL_NOISE_RE =
  /^(?:DN|IP|IE|KW|W|V|HZ|MM|M3|MPA|DB|RPM|PN|SUS|PVC|ABS|GB|JB|ISO|ASTM|DIN|EN|UL|CE|TOC|DOC|H)(?![A-Z])/i
/** 封面页眉的品牌名不是塔型，避免被泛型规则当成型号 */
const BRAND_NOISE_RE = /^(?:KEERDE|科尔德)$/i
/** 19xx / 20xx 是年份，不是型号数字段 */
function isYearToken(number: string): boolean {
  return /^(?:19|20)\d{2}$/.test(number)
}
const TOWER_FAMILY_RE = /^(KBL|KEDB|KEDK|DFNL|DFPL|GDNT|KED|DFN|DFP)\s*-?\s*(\d{1,4})\s*(T|#|KW|K|W)?$/
const GENERIC_FAMILY_RE = /^([A-Z]{2,8})\s*-?\s*(\d{1,4})\s*(T|#|KW|K|W)?$/

function canonicalTowerModel(raw: string, known: string[]): string | null {
  const compact = normalizeModel(raw).replace(/型$/g, '')
  if (MODEL_NOISE_RE.test(compact)) return null
  const exact = known.find((item) => normalizeModel(item) === compact)
  if (exact) return normalizeModel(exact)

  const family = TOWER_FAMILY_RE.exec(compact)
  if (family) {
    const name = (family[1] ?? '').toUpperCase()
    const number = family[2] ?? ''
    const suffix = (family[3] ?? '').toUpperCase()
    if (name === 'KBL') {
      if (suffix === '#') return `KBL-${number}#`
      if (suffix === 'KW') return `KBL-${number}KW`
      if (suffix === 'K' || suffix === 'W') return `KBL-${number}${suffix}`
      return `KBL-${number}T`
    }
    if (name === 'KEDB' || name === 'KEDK') {
      if (suffix === '#') return `${name}-${number}#`
      return `${name}-${number}${suffix || 'T'}`
    }
    return `${name}-${number}${suffix}`
  }

  const open = /^(\d{2,4})K(?:-([A-Z]))?$/.exec(compact)
  if (open) return `${open[1]}K${open[2] ? `-${open[2]}` : ''}`

  const generic = GENERIC_FAMILY_RE.exec(compact)
  if (generic && !MODEL_NOISE_RE.test(generic[1] ?? '')) {
    const name = (generic[1] ?? '').toUpperCase()
    const number = generic[2] ?? ''
    const suffix = (generic[3] ?? '').toUpperCase()
    if (BRAND_NOISE_RE.test(name) || isYearToken(number)) return null
    // 纯字母+数字且不带 T/#/KW/K/W 后缀的，多为品牌/年份/部件号，不当塔型
    if (!suffix) return null
    return `${name}-${number}${suffix}`
  }
  return null
}

/** 同型号的 T / KW / 无后缀变体归到同一个采购塔型，保留证据更强的写法 */
function modelKey(model: string): string {
  return model.replace(/-(?:T|KW|K|W)$/i, '').toUpperCase()
}

function lineModelHits(line: string, known: string[]): { model: string; start: number; end: number }[] {
  const hits: { model: string; start: number; end: number }[] = []
  const seen = new Set<string>()
  const collect = (re: RegExp): void => {
    re.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = re.exec(line)) !== null) {
      const model = canonicalTowerModel(match[0], known)
      if (!model || seen.has(modelKey(model))) continue
      // 风机、水泵、电机型号不能当塔型
      const before = line.slice(Math.max(0, match.index - 24), match.index)
      if (/(?:风机|水泵|循环泵|提升泵|喷淋泵|电机|控制柜|阀门|制冷机)/.test(before)) {
        const after = line.slice(match.index, match.index + 80)
        const towerWord =
          /(?:冷却塔|塔型|设备型号|产品型号|规格型号)/.test(before) || /(?:冷却塔|闭式|开式|塔型)/.test(after)
        if (!towerWord) continue
      }
      seen.add(modelKey(model))
      hits.push({ model, start: match.index, end: match.index + match[0].length })
    }
  }
  collect(new RegExp(TOWER_MODEL_FAMILY.source, 'gi'))
  collect(new RegExp(OPEN_MODEL_RE.source, 'gi'))
  return hits.sort((left, right) => left.start - right.start)
}

function qtyAfterModel(
  line: string,
  hit: { start: number; end: number },
  lines: string[],
  lineIndex: number
): { qty: number; source: 'explicit' } | null {
  const tail = line.slice(hit.end, hit.end + 90)
  const match = /(\d{1,3}|[零一二三四五六七八九十壹贰叁肆伍陆柒捌玖拾]{1,3})[ \t|｜]*\s*(?:台|套|座|组)/.exec(tail)
  if (match) {
    const prefix = tail.slice(0, match.index)
    // 「风机 4kw×5台」「水泵 2台」「3KW*4台」不是塔数
    if (/(?:kw|风机|风量|电机|水泵|循环泵|提升泵|喷淋|控制柜|阀门|机组|功率)/i.test(prefix)) {
      return null
    }
    const qty = /\d/.test(match[1] ?? '') ? Number(match[1]) : cnToNumber(match[1] ?? '')
    if (qty !== null && Number.isInteger(qty) && qty >= 1 && qty <= 1000) return { qty, source: 'explicit' }
  }

  // 型号在表格上一格、数量在下一格：看后面 3 行，先认「数量/台数」，再认独立的 N台
  const next = lines.slice(lineIndex + 1, lineIndex + 4).join(' ')
  const labelled = /(?:数量|台数)\s*[:：]?\s*(\d{1,4})(?![0-9])/.exec(next)
  if (labelled) {
    const qty = Number(labelled[1])
    if (Number.isInteger(qty) && qty >= 1 && qty <= 1000) return { qty, source: 'explicit' }
  }
  const following = /(\d{1,3}|[零一二三四五六七八九十壹贰叁肆伍陆柒捌玖拾]{1,3})[ \t|｜]*\s*(?:台|套|座|组)/.exec(next)
  if (following) {
    const prefix = next.slice(0, following.index)
    if (/(?:kw|风机|风量|电机|水泵|循环泵|提升泵|喷淋|控制柜|阀门|机组|功率)/i.test(prefix)) return null
    const qty = /\d/.test(following[1] ?? '') ? Number(following[1]) : cnToNumber(following[1] ?? '')
    if (qty !== null && Number.isInteger(qty) && qty >= 1 && qty <= 1000) return { qty, source: 'explicit' }
  }
  return null
}

/** 合并：选型句允许同一型号多段相加；型号表只补缺，不把参数表的重复行重复计台 */
function mergeTowerEntries(selected: TowerModelEntry[], table: TowerModelEntry[]): TowerModelEntry[] {
  const result: TowerModelEntry[] = []
  const indexes = new Map<string, number>()
  const add = (entry: TowerModelEntry, sumExplicit: boolean): void => {
    const key = modelKey(entry.model)
    const index = indexes.get(key)
    if (index === undefined) {
      indexes.set(key, result.length)
      result.push({ ...entry })
      return
    }
    const current = result[index]
    if (!current) return
    if (entry.qtySource === 'explicit') {
      if (current.qtySource === 'explicit' && sumExplicit) {
        const sum = current.qty + entry.qty
        if (sum <= 1000) current.qty = sum
      } else {
        current.qty = entry.qty
        current.qtySource = 'explicit'
      }
    }
    if (entry.score > current.score) {
      current.score = entry.score
      current.model = entry.model
    }
  }
  selected.forEach((entry) => add(entry, true))
  // 已经有明确选型句时，参数表里的标题型号/笔误不再追加，避免把「1.1 KBL-120T …」这种标题当成第二台塔
  if (selected.length === 0) table.forEach((entry) => add(entry, false))
  return result
}

/** 扫描件表格列被 OCR 拆开时，产品名列和型号列不在同一行；按「闭式冷却塔 / 开式冷却塔」各补一个型号 */
function labeledKindEntries(
  lines: string[],
  known: string[],
  hasClosedTower: boolean,
  hasOpenTower: boolean
): TowerModelEntry[] {
  const entries: TowerModelEntry[] = []
  const addedKinds = new Set<TowerKind>()
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    for (const hit of lineModelHits(line, known)) {
      const kind = towerKindForModel(hit.model)
      if (kind !== 'closed' && kind !== 'open') continue
      if (addedKinds.has(kind)) continue
      if ((kind === 'closed' && !hasClosedTower) || (kind === 'open' && !hasOpenTower)) continue
      const qtyInfo = qtyAfterModel(line, hit, lines, index)
      entries.push({
        model: hit.model,
        qty: qtyInfo?.qty ?? 1,
        qtySource: qtyInfo?.source ?? 'default',
        score: 70
      })
      addedKinds.add(kind)
    }
  }
  return entries
}

function towerKindRank(model: string): number {
  const kind = towerKindForModel(model)
  return kind === 'closed' ? 0 : kind === 'open' ? 1 : 2
}

export function findTowerPlan(text: string, known: string[] = []): TowerModelEntry[] {
  const lines = text.split(/\r?\n/)
  const selected: TowerModelEntry[] = []
  const table: TowerModelEntry[] = []
  const hasClosedTower = /闭式冷却塔|闭式塔|闭塔/.test(text)
  const hasOpenTower = /开式冷却塔|开式塔|开塔/.test(text)
  const selectionRe = /(?:选用|选择|采用|配置|使用|采购|需要|要求)/i
  const tableLabelRe =
    /(?:方\s*案\s*[一二三四五六七八九十0-9]+|设\s*备\s*型\s*号|产\s*品\s*型\s*号|规\s*格\s*型\s*号|冷\s*却\s*塔\s*型\s*号|塔\s*型|型\s*号)/i

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const hits = lineModelHits(line, known)
    if (hits.length === 0) {
      // 「设备型号」和型号经常分两行/两格；标签行本身没型号时往后看几行
      if (tableLabelRe.test(line)) {
        for (let next = index + 1; next < Math.min(lines.length, index + 4); next += 1) {
          const nextLine = lines[next] ?? ''
          if (!nextLine.trim()) continue
          if (tableLabelRe.test(nextLine)) break
          const nextHits = lineModelHits(nextLine, known)
          if (nextHits.length === 0) {
            if (/(?:数量|台数|单价|金额|备注|产品名称|合计)/.test(nextLine)) break
            continue
          }
          for (const hit of nextHits) {
            const qtyInfo = qtyAfterModel(nextLine, hit, lines, next)
            table.push({
              model: hit.model,
              qty: qtyInfo?.qty ?? 1,
              qtySource: qtyInfo?.source ?? 'default',
              score: 75
            })
          }
          // 表格里可能连续几行都是型号（KBL-3# / KBL-8#），继续往后收，遇到数量/单价再停
        }
      }
      continue
    }
    const explicitQty = /(\d{1,3}|[零一二三四五六七八九十壹贰叁肆伍陆柒捌玖拾]{1,3})\s*(?:台|套|座|组)/.test(line)
    const isSelection =
      selectionRe.test(line) ||
      (explicitQty && /(?:冷却塔|闭式|开式|塔型)/.test(line) && !/单\s*台\s*参\s*数/.test(line))
    const isTable = tableLabelRe.test(line) || /(?:冷却塔|闭式塔|开式塔)/.test(line)
    if (!isSelection && !isTable) continue

    for (let hitIndex = 0; hitIndex < hits.length; hitIndex += 1) {
      const hit = hits[hitIndex]
      if (!hit) continue
      if (hitIndex > 0) {
        const previous = hits[hitIndex - 1]
        const gap = previous ? line.slice(previous.end, hit.start) : ''
        // 「KBL-1200T …（塔体由 2 台 KBL-600T 组成）」里的 KBL-600T 是组合件，不是独立塔型
        if (/(?:由|组成|塔体|组合|拼接|拆成|分为)/.test(gap)) continue
      }
      const qtyInfo = qtyAfterModel(line, hit, lines, index)
      const entry: TowerModelEntry = {
        model: hit.model,
        qty: qtyInfo?.qty ?? 1,
        qtySource: qtyInfo?.source ?? 'default',
        score: isSelection ? 90 : 75
      }
      if (isSelection) selected.push(entry)
      else table.push(entry)
    }
  }

  let result = mergeTowerEntries(selected, table)

  // 扫描合同的表格常被 OCR 拆成「产品名列」+「型号列」，上面的表格逻辑最多只看后 3 行；
  // 这里按闭式/开式各补第一个对应系列型号，避免只留下泵型号或只剩一半。
  if (hasClosedTower || hasOpenTower) {
    const labeled = labeledKindEntries(lines, known, hasClosedTower, hasOpenTower)
    for (const entry of labeled) {
      if (!result.some((item) => modelKey(item.model) === modelKey(entry.model))) {
        result.push(entry)
      }
    }
  }

  // 台账/采购默认先显示闭式塔，再开式塔，最后其他
  result.sort((left, right) => towerKindRank(left.model) - towerKindRank(right.model))

  // 只有「型号」两个字或纯标题时，用全文模型兜底，至少不把整份方案判成空
  if (result.length === 0) {
    const fallback: TowerModelEntry[] = []
    for (const model of findModels(text, known)) {
      const canonical = canonicalTowerModel(model.value, known)
      if (!canonical) continue
      // 文档已经明确写了闭式/开式，但只找到泵的 200K 这类偏门写法时，不拿它当塔型
      if ((hasClosedTower || hasOpenTower) && towerKindForModel(canonical) === 'other') continue
      if (fallback.some((item) => modelKey(item.model) === modelKey(canonical))) continue
      fallback.push({ model: canonical, qty: 1, qtySource: 'default', score: model.score })
    }
    result = fallback
  }

  result.sort((left, right) => towerKindRank(left.model) - towerKindRank(right.model))
  return result
}

/** 兼容旧调用：只返回型号和台数 */
export function findTowerModels(text: string, known: string[]): { model: string; qty: number }[] {
  return findTowerPlan(text, known).map(({ model, qty }) => ({ model, qty }))
}

/** 去掉公司名里的空格/全角括号，便于和已入库客户比对 */
function normalizedOrg(value: string): string {
  return normalizeText(value)
    .replace(/[\s\u00a0\u3000]+/g, '')
    .replace(/[（）()]/g, '')
    .replace(/[·•]/g, '')
    .toUpperCase()
}

function editDistance(left: string, right: string): number {
  if (left === right) return 0
  const rows = left.length + 1
  const cols = right.length + 1
  const dp: number[] = Array.from({ length: cols }, (_, index) => index)
  for (let row = 1; row < rows; row += 1) {
    let diagonal = dp[0] ?? 0
    dp[0] = row
    for (let col = 1; col < cols; col += 1) {
      const above = dp[col] ?? 0
      const cost = left[row - 1] === right[col - 1] ? 0 : 1
      const next = Math.min((dp[col - 1] ?? 0) + 1, above + 1, diagonal + cost)
      dp[col] = next
      diagonal = above
    }
  }
  return dp[cols - 1] ?? Math.max(left.length, right.length)
}

/**
 * 用已入库客户名纠正 OCR 错字：只接受“只差一个字”或已入库名称的前缀，
 * 不把明显不同的客户硬套成老客户。
 */
export function correctCustomerName(candidate: string, knownCustomers: string[]): string {
  const value = candidate.trim()
  if (!value || knownCustomers.length === 0) return value
  const normalized = normalizedOrg(value)
  if (!normalized) return value

  let best: { name: string; distance: number; ratio: number } | null = null
  for (const known of knownCustomers) {
    const knownValue = known.trim()
    if (!knownValue) continue
    const target = normalizedOrg(knownValue)
    if (target === normalized) return knownValue
    if (normalized.length >= 6 && target.startsWith(normalized)) {
      if (!best || target.length < normalizedOrg(best.name).length) best = { name: knownValue, distance: 0, ratio: 0 }
      continue
    }
    const distance = editDistance(normalized, target)
    const length = Math.max(normalized.length, target.length)
    const ratio = length > 0 ? distance / length : 1
    if (distance <= 1 && length >= 6 && (!best || distance < best.distance)) {
      best = { name: knownValue, distance, ratio }
    } else if (ratio <= 0.08 && length >= 8 && (!best || ratio < best.ratio)) {
      best = { name: knownValue, distance, ratio }
    }
  }
  return best?.name ?? value
}

/** 同一行/相邻行同时只出现闭式或开式时，按合同原文判塔型；两种都出现就交回型号前缀 */
function kindFromContext(text: string): TowerKind | null {
  const closed = /闭式冷却塔|闭式塔|闭塔|闭式/.test(text)
  const open = /开式冷却塔|开式塔|开塔|开式/.test(text)
  if (closed && !open) return 'closed'
  if (open && !closed) return 'open'
  return null
}

/** 型号在合同里出现在哪一行，就看那一行和前后各两行的产品名称，而不是只按前缀猜 */
function kindNearModel(text: string, model: string): TowerKind | null {
  const lines = text.split(/\r?\n/)
  const pattern = knownPattern(model)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (!pattern.test(line)) continue
    const direct = kindFromContext(line)
    if (direct) return direct
    const around: string[] = []
    let before = 0
    for (let prev = index - 1; prev >= 0 && before < 2; prev -= 1) {
      const value = (lines[prev] ?? '').trim()
      if (!value) continue
      around.push(value)
      before += 1
    }
    let after = 0
    for (let next = index + 1; next < lines.length && after < 2; next += 1) {
      const value = (lines[next] ?? '').trim()
      if (!value) continue
      around.push(value)
      after += 1
    }
    const nearby = kindFromContext(around.join(' '))
    if (nearby) return nearby
  }
  return null
}

/** 把识别出来的型号按闭式/开式分窗口；合同表格写了产品名称时以原文为准，前缀只做兜底 */
export function findTowerGroups(text: string, models: string[]): TowerGroup[] {
  const buckets: Record<TowerKind, string[]> = { closed: [], open: [], other: [] }
  const seen = new Set<string>()
  const hasClosedTower = /闭式冷却塔|闭式塔|闭塔/.test(text)
  const hasOpenTower = /开式冷却塔|开式塔|开塔/.test(text)
  for (const raw of models) {
    const model = raw.trim()
    if (!model) continue
    const key = model.toUpperCase()
    if (seen.has(key)) continue
    seen.add(key)
    let kind = kindNearModel(text, model) ?? towerKindForModel(model)
    if (kind === 'other') {
      if (hasClosedTower && !hasOpenTower) kind = 'closed'
      else if (hasOpenTower && !hasClosedTower) kind = 'open'
    }
    buckets[kind].push(model)
  }
  return TOWER_KINDS.filter((kind) => buckets[kind].length > 0).map((kind) => ({
    kind,
    label: towerKindLabel(kind),
    models: buckets[kind]
  }))
}

export interface ContractFields {
  models: Match[]
  qtys: Match[]
  circulation: Match | null
  customer: Match | null
  contractNo: Match | null
  towerList: { model: string; qty: number }[]
  multiTower: boolean
  /** 塔型分组：闭式塔 / 开式塔 / 其他；空数组表示没识别到型号 */
  towerGroups: TowerGroup[]
  /** 单塔方案的台数；多塔方案为 null，台数看 towerList */
  towerQty?: number | null
  towerQtySource?: 'explicit' | 'default' | null
}

/** 统一字段抽取入口：项目台账、采购清单、资料库都从这里拿同一套结果 */
export function extractContractFields(
  text: string,
  knownModels: string[] = [],
  knownCustomers: string[] = []
): ContractFields {
  const normalized = normalizeText(text)
  let models = findModels(normalized, knownModels)
  const baseQtys = findQtys(normalized)
  const circulation = findCirculation(normalized)
  const rawCustomer = findCustomer(normalized)
  const contractNo = findContractNo(normalized)
  const plan = findTowerPlan(normalized, knownModels)
  const towerList = plan.map(({ model, qty }) => ({ model, qty }))
  let qtys = baseQtys

  // 选型句/型号表里的台数优先于正文里散落的「风机 5 台」「2 用 1 备」；
  // 没有明确台数时保留正文候选，交给采购页决定“默认 1 台”还是正文总数
  if (plan.length === 1) {
    const tower = plan[0]
    if (tower && tower.qtySource === 'explicit') {
      const existing = qtys.find((item) => Number(item.value) === tower.qty)
      const planMatch: Match = {
        value: String(tower.qty),
        score: Math.max(95, existing?.score ?? 0),
        snippet: '选型句/型号表里的台数'
      }
      qtys = [planMatch, ...qtys.filter((item) => Number(item.value) !== tower.qty)]
    }
  }

  // 选型得到的型号放到最前面，采购页单塔默认取 models[0] 时不会取到风机/管径噪声
  const planModels = plan.map((tower) => ({
    value: tower.model,
    score: tower.score >= 90 ? 95 : 80,
    snippet: '选型句/型号表识别'
  }))
  const planKeys = new Set(plan.map((tower) => modelKey(tower.model)))
  models = [...planModels, ...models.filter((item) => !planKeys.has(modelKey(item.value)))].sort(
    (left, right) => right.score - left.score
  )

  let customer = rawCustomer
  if (customer) {
    const corrected = correctCustomerName(customer.value, knownCustomers)
    if (corrected !== customer.value) customer = { ...customer, value: corrected }
  }
  return {
    models,
    qtys,
    circulation,
    customer,
    contractNo,
    towerList,
    towerGroups: findTowerGroups(
      normalized,
      towerList.map((tower) => tower.model)
    ),
    multiTower: towerList.length > 1,
    towerQty: plan.length === 1 ? (plan[0]?.qty ?? null) : null,
    towerQtySource: plan.length === 1 ? (plan[0]?.qtySource ?? null) : null
  }
}
