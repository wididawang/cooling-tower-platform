import type { DraftPreviewRow, ItemSource, PurchaseGroup } from '@shared/types'
export const MATERIAL_ALIAS: Record<string, string> = { 冷却器管: '冷却器', 水泵: '循环水泵', 其他: '五金件' }
/** 手工加行默认落到「自定义材料」，不再默认板件；名称/规格/数量留空给用户填 */
export const CUSTOM_MATERIAL_CATEGORY = '自定义材料'
export function aliasCategory(category: string): string {
  return MATERIAL_ALIAS[category] ?? category
}
export const SOURCE_LABEL: Record<ItemSource, string> = {
  template: '模板',
  history: '历史',
  library: '资料库',
  contract: '合同',
  ai: '智能分析',
  manual: '手工'
}
export interface NewItemForm {
  category: string
  spec: string
  qty: string
  note: string
}
export const EMPTY_FORM: NewItemForm = { category: '板件', spec: '', qty: '1', note: '' }
/** 确认窗里可编辑的一行：数量先用文本收着，进清单确认窗时再统一校验成数字 */
export interface DraftRowEdit {
  key: string
  category: string
  spec: string
  name: string
  unit: string
  qty: string
  note: string
  materialId: string
  evidence: string
  /** 和单台用料算出来的原值对比，保存时用来标「本单手工调整」 */
  baseline: string
}
let draftRowSeed = 0
export function nextRowKey(): string {
  draftRowSeed += 1
  return `row-${draftRowSeed}`
}
export function rowSignature(row: { spec: string; name: string; unit: string; qty: string }): string {
  return [row.spec, row.name, row.unit, row.qty].join('\u0001')
}
export function toRowEdit(row: DraftPreviewRow): DraftRowEdit {
  const edit: DraftRowEdit = {
    key: nextRowKey(),
    category: row.category,
    spec: row.spec,
    name: row.name,
    unit: row.unit,
    qty: String(row.qty),
    note: row.note ?? '',
    materialId: row.materialId ?? '',
    evidence: row.evidence,
    baseline: ''
  }
  edit.baseline = rowSignature(edit)
  return edit
}
/** 组件分组：先铺单台用料卡里的顺序，手加的新组件补在后面 */
export function groupListFor(groups: PurchaseGroup[], rows: { category: string }[]): PurchaseGroup[] {
  const list: PurchaseGroup[] = []
  const known = new Set<string>()
  for (const group of groups) {
    if (known.has(group.key)) continue
    known.add(group.key)
    list.push({ ...group })
  }
  for (const row of rows) {
    if (known.has(row.category)) continue
    known.add(row.category)
    list.push({ key: row.category, name: row.category })
  }
  return list
}
/** 把确认窗里敲的组件备注合并进分组；没备注的组不传空串，避免库里多一堆空字段 */
export function groupsWithNotes(groups: PurchaseGroup[], notes: Record<string, string>): PurchaseGroup[] {
  return groups.map((group) => {
    const note = notes[group.key]?.trim()
    return note ? { ...group, note } : { key: group.key, name: group.name }
  })
}
/** 纯逻辑测试用：重置手工行自增键不影响外部行为 */
