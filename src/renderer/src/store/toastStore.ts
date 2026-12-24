import { create } from 'zustand'
import { currentPageTarget, reportIssue } from './issueStore'
import type { IssueTarget } from './issueStore'

type ToastType = 'success' | 'error' | 'warning'

interface ToastItem {
  id: number
  type: ToastType
  text: string
}

interface ToastState {
  items: ToastItem[]
  push: (type: ToastType, text: string) => void
  dismiss: (id: number) => void
}

let nextId = 1
const MAX_TOASTS = 5

export const useToastStore = create<ToastState>()((set, get) => ({
  items: [],
  push: (type, text) => {
    const ttl = type === 'error' ? 5000 : type === 'warning' ? 6000 : 3000
    // 同一句话连着来（比如连点两下按钮），不叠一摞，只把原来那条的计时续上
    const same = get().items.find((item) => item.type === type && item.text === text)
    if (same) {
      window.setTimeout(() => {
        get().dismiss(same.id)
      }, ttl)
      return
    }
    const id = nextId
    nextId += 1
    set((state) => ({ items: [...state.items, { id, type, text }].slice(-MAX_TOASTS) }))
    window.setTimeout(() => {
      get().dismiss(id)
    }, ttl)
  },
  dismiss: (id) => {
    set((state) => ({ items: state.items.filter((item) => item.id !== id) }))
  }
}))

export function toastSuccess(text: string): void {
  useToastStore.getState().push('success', text)
}

/** 非阻断提醒：业务结果不受影响，只是提醒另一件事（例如审计记录已排队补写） */
export function toastWarning(text: string): void {
  useToastStore.getState().push('warning', text)
}

/**
 * 错误不再飘一条会自动消失的 toast，统一交给最上层问题弹窗。
 * target 传字符串时表示当前页面的锚点；跨页面定位时传 { path, anchorId, label }。
 */
export function toastError(text: string, target?: string | IssueTarget): void {
  const resolved = typeof target === 'string' ? currentPageTarget(target) : (target ?? currentPageTarget())
  reportIssue({ message: text, target: resolved })
}
