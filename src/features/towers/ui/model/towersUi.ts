import type { DragEvent } from 'react'
import type { Material, MaterialCard } from '@shared/types'
import { CATEGORY_ORDER } from '@features/purchase/main/categories'

export const UNIT_OPTIONS = ['张', '件', '套', '根', '台', '米', '个']

/** 列顺序：分类 / 规格 / 单台数量 / 单位 / 备注 / 状态 + 复制/删 */
export const ROW_GRID =
  'grid-cols-[132px_minmax(96px,1.5fr)_56px_40px_minmax(54px,1fr)_56px]'

/** 搜索和查重统一口径：全角转半角、乘号统一成 *、去掉所有空白、转小写 */
export function searchKey(text: string): string {
  return text
    .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\u3000\s]+/g, '')
    .replace(/[×✕✖]/g, '*')
    .toLowerCase()
}

/** 搜索框里的词：空格分隔，几个词要同时出现在卡片名（塔型）里 */
export function parseTokens(keyword: string): string[] {
  return keyword
    .split(/[\s\u3000]+/)
    .map((item) => searchKey(item))
    .filter((item) => item !== '')
}

/** 卡片名（塔型）本身就带上了所有搜索词：这张卡算命中 */
export function modelHitsAll(modelKey: string, tokens: string[]): boolean {
  return tokens.length > 0 && tokens.every((token) => modelKey.includes(token))
}

/** 按单位分别合计，避免把件和张加成一个假数 */
export function unitSummary(rows: Material[]): { text: string; missing: number; unitCount: number } {
  const byUnit = new Map<string, number>()
  let missing = 0
  for (const row of rows) {
    if (row.qtyPerTower === null) {
      missing += 1
      continue
    }
    const unit = row.unit || '件'
    byUnit.set(unit, (byUnit.get(unit) ?? 0) + row.qtyPerTower)
  }
  return {
    text: [...byUnit.entries()].map(([unit, total]) => `${unit} ${Number(total.toFixed(2))}`).join(' / '),
    missing,
    unitCount: byUnit.size
  }
}

/** 停下来多久自动存一次；失焦会立刻存，所以这只是兜底 */
export const AUTOSAVE_MS = 900

/**
 * 每一行把自己的「立刻保存」注册进来（登记表在 @renderer/utils/rowFlush）。
 * 导出/导入/关窗前先全部落库，否则刚敲的数字还没写进库。
 */

export function isClosed(model: string): boolean {
  return model.toUpperCase().includes('KBL')
}

/** 老卡没有 kind 时按型号猜一个，避免界面空着 */
export function kindOf(card: MaterialCard): 'open' | 'closed' {
  return card.kind === 'closed' || card.kind === 'open' ? card.kind : isClosed(card.towerModel) ? 'closed' : 'open'
}

export function rankOf(category: string, order: string[]): number {
  const custom = order.indexOf(category)
  if (custom >= 0) return custom
  const index = CATEGORY_ORDER.indexOf(category as (typeof CATEGORY_ORDER)[number])
  return order.length + (index === -1 ? CATEGORY_ORDER.length : index)
}

/** 分类按卡自己的顺序排；没拖过就按模板默认顺序；同一分类里按规格排（数字按数值比，1220*2 不会跑到 1220*10 后面） */
export function sortRows(rows: Material[], order: string[] = []): Material[] {
  return [...rows].sort(
    (a, b) =>
      rankOf(a.category, order) - rankOf(b.category, order) ||
      a.spec.localeCompare(b.spec, 'zh-CN', { numeric: true })
  )
}

export const cellInput =
  'w-full min-w-0 rounded border border-transparent bg-transparent px-1 py-0.5 text-[12px] text-slate-700 outline-none hover:border-line focus:border-brand focus:bg-white'

export interface Draft {
  category: string
  spec: string
  unit: string
  qty: string
  note: string
}

export function draftOf(row: Material): Draft {
  return {
    category: row.category,
    spec: row.spec,
    unit: row.unit,
    qty: row.qtyPerTower === null ? '' : String(row.qtyPerTower),
    note: row.note ?? ''
  }
}

export function sameDraft(left: Draft, right: Draft): boolean {
  return (
    left.category === right.category &&
    left.spec === right.spec &&
    left.unit === right.unit &&
    left.qty === right.qty &&
    left.note === right.note
  )
}

export type RowStatus = 'idle' | 'dirty' | 'saving' | 'error'

export interface RowDragProps {
  /** 这一行是不是某个分类的第一行：只有第一行显示拖拽把手 */
  handle: boolean
  onStart: (event: DragEvent<HTMLSpanElement>) => void
  onEnd: () => void
  onOver: (event: DragEvent<HTMLDivElement>) => void
  onLeave: () => void
  onDrop: (event: DragEvent<HTMLDivElement>) => void
  /** 拖到这一行上时的落点提示：插到这一行上面还是下面 */
  highlight: 'none' | 'before' | 'after'
}

export interface RowEditorProps {
  row: Material
  /** 保存成功：把新值替换回列表，不再整页刷新 */
  onSaved: (next: Material) => void
  /** 点了删除；返回 false 表示没删成，行还在，可以继续编辑 */
  onDeleted: (row: Material) => Promise<boolean>
  /** 拖动分类时由卡片传进来的把手与落点处理 */
  drag?: RowDragProps
  /** 复制这一行：弹出来预填，改个规格就是新行 */
  onCopy?: (row: Material) => void
}
