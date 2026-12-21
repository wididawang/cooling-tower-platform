import { create } from 'zustand'

export interface IssueTarget {
  /** 目标页面，对应 hash 路由，如 /projects */
  path: string
  /** 页面里的定位锚点，对应 data-issue-anchor */
  anchorId?: string
  /** 按钮和弹窗里展示的位置说明 */
  label?: string
}

export interface IssueInput {
  title?: string
  message: string
  target?: IssueTarget
}

export interface IssueItem {
  id: number
  title: string
  message: string
  target?: IssueTarget
}

interface IssueState {
  items: IssueItem[]
  report: (input: IssueInput) => void
  dismiss: () => void
  clear: () => void
}

let nextId = 1
const MAX_ITEMS = 10
const DEDUPE_MS = 3000

/** 同一句话 + 同一位置，3 秒内不重复入队，避免连点或并发失败刷屏 */
let lastKey = ''
let lastAt = 0

const ROUTE_LABELS: Record<string, string> = {
  '/': '仪表盘',
  '/projects': '项目台账',
  '/bom': '采购清单',
  '/unit-materials': '单台用料',
  '/inventory': '库存材料',
  '/library': '资料库',
  '/workspace': '冷却塔项目文件',
  '/design': '设计工作台',
  '/parts': '板件清单',
  '/cut-batches': '切割批次',
  '/assembly': '组装核对',
  '/settings': '设置'
}

/** hash 路由下的当前路径；不在浏览器里（单元测试）时退回首页 */
export function currentPath(): string {
  if (typeof window === 'undefined') return '/'
  const raw = window.location.hash.replace(/^#/, '')
  const path = raw.split('?')[0]?.split('#')[0] || '/'
  return path.startsWith('/') ? path : '/'
}

export function routeLabel(path: string): string {
  const clean = path.split('?')[0] || '/'
  const exact = ROUTE_LABELS[clean]
  if (exact) return exact
  if (/^\/projects\/[^/]+$/.test(clean)) return '项目详情'
  return '当前页面'
}

export function currentPageTarget(anchorId?: string): IssueTarget {
  const path = currentPath()
  return { path, anchorId, label: routeLabel(path) }
}

export const useIssueStore = create<IssueState>()((set) => ({
  items: [],
  report: (input) => {
    const message = input.message.trim() || '有一步操作没成功，请重试'
    const title = input.title?.trim() || '操作没完成'
    const target = input.target
    const key = `${title}|${message}|${target?.path ?? ''}|${target?.anchorId ?? ''}`
    const now = Date.now()
    if (key === lastKey && now - lastAt < DEDUPE_MS) return
    lastKey = key
    lastAt = now

    const item: IssueItem = { id: nextId, title, message, target }
    nextId += 1
    set((state) => {
      const next = [...state.items, item]
      return { items: next.length > MAX_ITEMS ? next.slice(-MAX_ITEMS) : next }
    })
  },
  dismiss: () => set((state) => ({ items: state.items.slice(1) })),
  clear: () => {
    lastKey = ''
    lastAt = 0
    set({ items: [] })
  }
}))

export function reportIssue(input: IssueInput): void {
  useIssueStore.getState().report(input)
}
