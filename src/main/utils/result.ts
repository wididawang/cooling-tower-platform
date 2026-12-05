import type { Result } from '../../shared/types'

/**
 * 业务异常：message 会原样展示给用户，其它异常统一收敛成通用提示。
 */
export class AppError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AppError'
  }
}

export function ok<T>(data: T): Result<T> {
  return { ok: true, data }
}

export function fail(error: string): Result<never> {
  return { ok: false, error }
}

/** 只把能对用户说清楚的异常透出，其它一律给通用文案，细节写日志 */
export function toErrorMessage(error: unknown, fallback = '操作失败，请查看日志'): string {
  if (error instanceof AppError) return error.message
  return fallback
}

export function describeError(error: unknown): string {
  if (error instanceof Error) return error.stack ?? `${error.name}: ${error.message}`
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}
