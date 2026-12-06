import { create } from 'zustand'

type ToastType = 'success' | 'error'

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
    const ttl = type === 'error' ? 5000 : 3000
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

export function toastError(text: string): void {
  useToastStore.getState().push('error', text)
}
