import { create } from 'zustand'

export type ToastType = 'success' | 'error'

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

export const useToastStore = create<ToastState>()((set, get) => ({
  items: [],
  push: (type, text) => {
    const id = nextId
    nextId += 1
    set((state) => ({ items: [...state.items, { id, type, text }] }))
    window.setTimeout(() => {
      get().dismiss(id)
    }, type === 'error' ? 5000 : 3000)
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
