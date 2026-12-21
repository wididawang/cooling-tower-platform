/**
 * 主进程致命故障状态（TASK-06）。
 * uncaughtException 后进入 fatal：阻断后续所有业务写操作（IPC 与 DB 写入口统一检查），
 * 尽力 checkpoint/关闭数据库后提示用户并退出；unhandledRejection 只记录诊断，不改变 fatal 状态。
 */

export const FATAL_BLOCK_MESSAGE = '程序刚刚遇到严重错误，已停止写入操作以保护数据，请重启程序'

let fatal = false
let fatalReason = ''
let rejectionCount = 0
let lastRejectionReason = ''

export function isFatalMode(): boolean {
  return fatal
}

export function getFatalReason(): string {
  return fatalReason
}

export function enterFatalMode(error: unknown): void {
  if (fatal) return
  fatal = true
  fatalReason = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}

export function assertNotFatal(): void {
  if (fatal) throw new Error(FATAL_BLOCK_MESSAGE)
}

export function recordUnhandledRejection(reason: unknown): { count: number; message: string } {
  rejectionCount += 1
  lastRejectionReason = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason)
  return { count: rejectionCount, message: lastRejectionReason }
}

export function getRejectionDiagnostics(): { count: number; last: string } {
  return { count: rejectionCount, last: lastRejectionReason }
}

export function resetFatalStateForTest(): void {
  fatal = false
  fatalReason = ''
  rejectionCount = 0
  lastRejectionReason = ''
}