/**
 * 通知同步触发策略：运行时以各 ipc 注册处显式传入的 `{ syncNotification: true }` 为准，
 * 不再在 handle() 里按通道名字符串猜读写。
 */
export interface HandleOptions {
  /** 写操作成功后触发通知节流同步；纯查询不传，默认 false */
  syncNotification?: boolean
}

export function runNotifySyncAfterWrite(options: HandleOptions | undefined, schedule: () => void): void {
  if (options?.syncNotification) schedule()
}