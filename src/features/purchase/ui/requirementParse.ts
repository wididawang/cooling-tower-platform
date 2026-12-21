import type { MaterialCard } from '@shared/types'
import { CATEGORY_ORDER, normalizeCategory } from '@features/purchase/main/categories'

/** 客户要求的一句话解析结果；只做本地规则，不联网、不猜卡。 */
export interface RequirementParseResult {
  raw: string
  /** 文本里读到的塔型线索，如 600T / KBL-600T */
  modelHint: string | null
  /** 点名的组件，如 冷却器、弯头；没点名就是空数组，表示整张卡 */
  categories: string[]
  /** 唯一命中时直接给出卡片；多张候选或没卡时为空 */
  card: MaterialCard | null
  /** 同吨位命中多张卡时，交给用户选，不替用户猜 */
  candidates: MaterialCard[]
  /** 给人看的提示；能直接读取时为空 */
  message: string | null
}

const CATEGORY_WORDS = [
  ...CATEGORY_ORDER,
  // 旧写法也要能认，最后统一归到标准组件
  '冷却器管',
  '水泵'
].sort((left, right) => right.length - left.length)

function compact(value: string): string {
  return value
    .replace(/[\s\-_－·]/g, '')
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .toUpperCase()
}

/** 型号只比较数字和字母，避免 KBL-600T / KBL 600T / 600T 被当成不同塔型 */
function sameTowerModel(left: string, right: string): boolean {
  const a = compact(left)
  const b = compact(right)
  if (a === b) return true
  const aDigits = a.match(/\d{2,4}/)?.[0]
  const bDigits = b.match(/\d{2,4}/)?.[0]
  return Boolean(aDigits && bDigits && aDigits === bDigits)
}

function detectCategories(raw: string): string[] {
  const normalized = raw.replace(/\s/g, '')
  const hits: { start: number; end: number; category: string }[] = []
  for (const word of CATEGORY_WORDS) {
    let from = 0
    while (from < normalized.length) {
      const index = normalized.indexOf(word, from)
      if (index < 0) break
      hits.push({ start: index, end: index + word.length, category: normalizeCategory(word) })
      from = index + word.length
    }
  }
  // 同一段文字被「喷淋水泵 / 水泵」「冷却器管 / 冷却器」同时命中时，只保留更长、更具体的说法
  hits.sort((left, right) => left.start - right.start || right.end - left.end)
  const accepted: typeof hits = []
  for (const hit of hits) {
    if (accepted.some((item) => hit.start < item.end && hit.end > item.start)) continue
    accepted.push(hit)
  }
  const categories: string[] = []
  for (const hit of accepted) {
    if (!categories.includes(hit.category)) categories.push(hit.category)
  }
  return categories
}

/** 从文本中提 600T / 600吨 / KBL-600T 这类塔型线索，按吨位匹配卡片 */
function candidateCards(raw: string, cards: MaterialCard[]): { modelHint: string | null; matched: MaterialCard[] } {
  const text = compact(raw)
  // 先认完整型号（带 KBL 前缀），避免 600T 误命中 KBL-1600T
  const exact = cards.filter((card) => {
    const model = compact(card.towerModel)
    return model.length >= 6 && text.includes(model)
  })
  if (exact.length > 0) {
    return { modelHint: exact[0].towerModel, matched: exact }
  }

  const tokenRegex = /(?:KBL\s*[-－]?\s*)?(\d{2,4})\s*(?:T|吨)/gi
  const numbers = new Set<string>()
  let token: RegExpExecArray | null
  let firstToken = ''
  while ((token = tokenRegex.exec(raw)) !== null) {
    numbers.add(token[1])
    if (!firstToken)
      firstToken = token[0]
        .replace(/[Kk][Bb][Ll]\s*[-－]?\s*/, '')
        .replace(/\s/g, '')
        .toUpperCase()
  }
  if (numbers.size === 0) {
    // 用户直接写了 KBL600T 这种完整型号，但不带 T/吨单位时也认
    const exactWithoutUnit = cards.filter((card) => {
      const model = compact(card.towerModel)
      return model.length >= 6 && text.includes(model)
    })
    return {
      modelHint: exactWithoutUnit[0]?.towerModel ?? null,
      matched: exactWithoutUnit
    }
  }

  const matched = cards.filter((card) => {
    const cardNumber = compact(card.towerModel).match(/\d{2,4}/)?.[0]
    return cardNumber ? numbers.has(cardNumber) : false
  })
  return { modelHint: firstToken || Array.from(numbers)[0] + 'T', matched }
}

/**
 * 解析客户要求：文本里的型号 + 组件 + 是否要替换。
 * 只有唯一命中一张卡时才可直接读；没卡/多卡都返回提示，不静默选一张。
 */
export function parseRequirement(raw: string, cards: MaterialCard[]): RequirementParseResult {
  const text = raw.trim()
  const base: RequirementParseResult = {
    raw: text,
    modelHint: null,
    categories: detectCategories(text),
    card: null,
    candidates: [],
    message: null
  }
  if (!text) return base

  if (cards.length === 0) {
    return { ...base, message: '资料库里还没有单台用料卡，先去「单台用料」页建一张。' }
  }

  const found = candidateCards(text, cards)
  base.modelHint = found.modelHint
  base.candidates = found.matched

  if (found.matched.length === 0) {
    return {
      ...base,
      message: found.modelHint
        ? `没找到「${found.modelHint}」对应的单台用料卡，先去「单台用料」页建一张。`
        : '没识别到塔型，写成「使用 600T 的冷却器材料」这种格式再试。'
    }
  }
  if (found.matched.length > 1) {
    return {
      ...base,
      message: `「${found.modelHint ?? '这个型号'}」同时匹配 ${found.matched.length} 张卡，请先选是哪一张。`
    }
  }

  const card = found.matched[0]
  if (base.categories.length > 0) {
    base.card = card
    return base
  }
  // 没点名组件时读整张卡；调用方必须在核对窗里再让用户确认，不能直接替换
  return {
    ...base,
    card,
    message: `识别到 ${card.towerModel}，但没点名要替换哪个组件；核对时会按整张卡列出。`
  }
}

export function sameTower(a: string, b: string): boolean {
  return sameTowerModel(a, b)
}
