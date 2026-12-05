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
