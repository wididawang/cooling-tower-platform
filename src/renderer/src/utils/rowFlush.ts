/**
 * 行内编辑的“立刻保存”登记表。
 * 放在渲染层根上，这样不管当前停在哪个页面，关窗前都能把所有在编辑的行落库。
 */
const flushers = new Set<() => Promise<void>>()

export function registerRowFlusher(fn: () => Promise<void>): () => void {
  flushers.add(fn)
  return () => {
    flushers.delete(fn)
  }
}

/** 逐个调用，任何一个失败都不影响其它行；调用方拿到的一定是 settled 的 promise */
export async function flushAllRows(): Promise<void> {
  await Promise.all([...flushers].map((fn) => fn().catch(() => undefined)))
}
