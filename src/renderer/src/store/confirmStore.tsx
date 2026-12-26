import { useEffect, useState, type ReactNode } from 'react'
import type { ConfirmLevel } from '@renderer/utils/uiGuards'

export interface ConfirmOptions {
  /** 三级分级：normal 可逆 / caution 影响草稿 / danger 删除取消难恢复。缺省 normal */
  level?: ConfirmLevel
  title: string
  description?: ReactNode
  impact?: ReactNode
  confirmLabel?: string
}

interface ConfirmState {
  id: number
  options: ConfirmOptions
}

let pending: ((value: boolean) => void) | null = null
let current: ConfirmState | null = null
let seed = 0
const listeners = new Set<(state: ConfirmState | null) => void>()

function emit(): void {
  for (const listener of listeners) listener(current)
}

/** 统一确认框：任何页面都能 await，不再用浏览器原生 confirm */
export function askConfirm(options: ConfirmOptions): Promise<boolean> {
  // 上一个没关掉就先按取消处理，避免挂住
  if (pending) {
    const previous = pending
    pending = null
    previous(false)
  }
  return new Promise<boolean>((resolve) => {
    pending = resolve
    seed += 1
    current = { id: seed, options }
    emit()
  })
}

export function resolveConfirm(value: boolean): void {
  const resolve = pending
  pending = null
  current = null
  emit()
  resolve?.(value)
}

export function useConfirmState(): ConfirmState | null {
  const [state, setState] = useState<ConfirmState | null>(current)
  useEffect(() => {
    listeners.add(setState)
    setState(current)
    return () => {
      listeners.delete(setState)
    }
  }, [])
  return state
}