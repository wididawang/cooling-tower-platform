/** 组件分类：模板 13 组的顺序、旧写法归一。放独立文件，避免 repo 与 service 互相引用 */

/** 与用户模板「冷却塔订单配置表」的组件顺序完全一致 */
export const CATEGORY_ORDER = [
  '板件',
  '风机',
  '填料',
  '冷却器',
  '弯头',
  '喷淋水泵',
  '循环水泵',
  '水箱',
  '电控柜',
  '五金件',
  '电加热管',
  'PVC板',
  '进出管径'
] as const

/** 旧资料里写法不一，统一归到模板组件名 */
const CATEGORY_ALIAS: Record<string, string> = {
  冷却器管: '冷却器',
  '冷却器管(闭式)': '冷却器',
  水泵: '循环水泵',
  其他: '五金件'
}

export function normalizeCategory(category: string): string {
  return CATEGORY_ALIAS[category] ?? category
}

export function categoryRank(category: string): number {
  const index = CATEGORY_ORDER.indexOf(normalizeCategory(category) as (typeof CATEGORY_ORDER)[number])
  return index === -1 ? CATEGORY_ORDER.length : index
}

/** 有固定计量单位的组件：喷淋水泵按台算，其余沿用录入时的单位 */
const UNIT_BY_CATEGORY: Record<string, string> = {
  喷淋水泵: '台'
}

/** 这个组件该用什么单位；没有约定的返回 null，由调用方自己定 */
export function unitOfCategory(category: string): string | null {
  return UNIT_BY_CATEGORY[normalizeCategory(category)] ?? null
}

/** 按件计的单位：数量只能是整数，填 1.5 件没有意义 */
const WHOLE_UNITS = new Set([
  '件',
  '张',
  '台',
  '个',
  '套',
  '只',
  '根',
  '块',
  '组',
  '副',
  '把',
  '片',
  '支',
  '座',
  '扇',
  '层',
  '条'
])

/** 长度/重量/体积这类可分割的单位：允许小数 */
const FRACTION_UNITS = new Set(['米', 'm', 'M', '千克', 'kg', 'KG', '公斤', '吨', 't', 'T', '立方米', 'm³', '平方米', 'm²'])

/** 这个单位要不要整数：认识的按表，不认识的一律宽松（不误拦） */
export function unitWantsWhole(unit: string): boolean {
  const text = unit.trim()
  if (WHOLE_UNITS.has(text)) return true
  if (FRACTION_UNITS.has(text)) return false
  return false
}

/**
 * 检查一行数量是否合规，返回给人看的中文原因；没问题返回 null。
 * 只做校验不改数——把 1.5 件悄悄改成 2 件比报错更坑。
 */
export function qtyProblem(unit: string, qty: number | null | undefined): string | null {
  if (qty === null || qty === undefined) return null
  // 文案要能同时用在「单台用料」和「采购明细」两处，别只写单台
  if (!Number.isFinite(qty)) return '数量要是数字'
  if (qty < 0) return '数量不能是负数'
  if (unitWantsWhole(unit) && !Number.isInteger(qty)) {
    return `单位是「${unit}」，只能填整数（现在是 ${qty}）`
  }
  return null
}

/**
 * 单位文本收口：去空格、空值兜底、过长截断。
 * 单位是给「件/台/米」这类短词用的，允许带一点修饰（如「kg/件」），但别让它变成一句话。
 */
export function sanitizeUnit(unit: string | null | undefined, fallback = '件'): string {
  const text = (unit ?? '').trim().replace(/\s+/g, ' ')
  if (!text) return fallback
  return text.slice(0, 6)
}

/**
 * 把界面上敲的数量文本转成数字并校验；空串按 0 处理。
 * 手工加行、改数量都走这一处，避免某个入口绕过单位校验。
 */
export function parseQtyInput(unit: string, text: string): { value: number; error: string | null } {
  const trimmed = text.trim()
  if (trimmed === '') return { value: 0, error: null }
  const value = Number(trimmed)
  if (!Number.isFinite(value)) return { value: 0, error: '数量要填数字，比如 4' }
  return { value, error: qtyProblem(unit, value) }
}
