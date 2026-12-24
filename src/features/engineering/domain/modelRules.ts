/** 塔型相关的小规则：开/闭式初值与自然排序（从旧采购模块拆出，只保留工程资料库用到的两个函数） */

/** 老数据没有 kind 时按型号给个初值；界面上可以随时改 */
export function guessCardKind(towerModel: string): 'open' | 'closed' {
  return towerModel.toUpperCase().includes('KBL') ? 'closed' : 'open'
}

/** 塔型名自然排序：KBL-100T 排在 KBL-1000T 前面 */
export function compareTowerModel(left: string, right: string): number {
  return left.localeCompare(right, 'zh-CN', { numeric: true, sensitivity: 'base' })
}