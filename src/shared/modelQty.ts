/** 塔型文字里拆型号和台数：项目台账里常见「KBL-500T五台」「KBL-300T一台」，要还原成型号 + 台数 */

export interface ModelQty {
  model: string
  qty: number
}

const CN_DIGIT: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9
}

/** 中文数字转整数，支持「五」「十」「十二」「二十」「二十三」，最多两位 */
export function parseChineseNumber(text: string): number | null {
  const raw = text.trim()
  if (!raw) return null
  if (/^[0-9]+$/.test(raw)) return Number(raw)
  if (raw === '十') return 10
  const tenIndex = raw.indexOf('十')
  if (tenIndex >= 0) {
    const head = raw.slice(0, tenIndex)
    const tail = raw.slice(tenIndex + 1)
    if (head.length > 1 || tail.length > 1) return null
    const tens = head ? CN_DIGIT[head] : 1
    const ones = tail ? CN_DIGIT[tail] : 0
    if (tens === undefined || ones === undefined) return null
    return tens * 10 + ones
  }
  if (raw.length === 1) {
    const value = CN_DIGIT[raw]
    return value === undefined ? null : value
  }
  return null
}

const MODEL_QTY_TAIL = /^(.*?)([0-9]+|[零〇一二两三四五六七八九十]+)\s*台$/u

/** 解析「型号 + 台数」，认不出台数按 1 台算，型号原样保留 */
export function parseModelQty(raw: string): ModelQty {
  const text = raw.trim()
  if (!text) return { model: '', qty: 1 }
  const match = text.match(MODEL_QTY_TAIL)
  if (!match) return { model: text, qty: 1 }
  const model = match[1].trim()
  const qty = parseChineseNumber(match[2])
  if (!model || qty === null || qty < 1) return { model: text, qty: 1 }
  return { model, qty: Math.min(qty, 99) }
}

function splitText(text: string): string[] {
  return text
    .split(/[\s/、，,；;]+/u)
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

/** 把塔型组或塔型文字合并成「型号 → 台数」，同型号累加 */
export function flattenTowerModels(
  groups: { models: string[] }[] | null | undefined,
  fallback: string | null | undefined
): ModelQty[] {
  const raw: string[] = []
  if (groups && groups.length > 0) {
    for (const group of groups) raw.push(...group.models)
  } else if (fallback) {
    raw.push(...splitText(fallback))
  }
  // 「KBL-350T 2台」被空格拆开后，把单独的「2台」拼回前一个型号
  const mergedText: string[] = []
  for (const item of raw) {
    if (/^([0-9]+|[零〇一二两三四五六七八九十]+)\s*台$/u.test(item) && mergedText.length > 0) {
      mergedText[mergedText.length - 1] = `${mergedText[mergedText.length - 1]}${item}`
    } else {
      mergedText.push(item)
    }
  }
  const merged = new Map<string, number>()
  for (const item of mergedText) {
    const { model, qty } = parseModelQty(item)
    if (!model) continue
    merged.set(model, (merged.get(model) ?? 0) + qty)
  }
  return [...merged.entries()].map(([model, qty]) => ({ model, qty }))
}