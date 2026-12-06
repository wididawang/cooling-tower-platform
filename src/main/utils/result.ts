import type { Result } from '@shared/types'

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

/** 明显是技术细节/英文底层报错的，不给用户看 */
const TECH_PATTERN =
  /SQLITE|SqliteError|constraint|UNIQUE|EBUSY|EPERM|EACCES|ENOENT|ENOSPC|EMFILE|ENOTDIR|ENAMETOOLONG|Cannot read|Cannot find|is not a function|is not defined|Invalid|Unexpected token|TypeError|ReferenceError|SyntaxError/i

/** 文件系统错误尽量翻成人话，比「操作失败」有用 */
function fsHint(error: unknown): string | null {
  const code = (error as NodeJS.ErrnoException | null | undefined)?.code
  if (!code) return null
  if (code === 'ENOSPC' || code === 'EDQUOT') return '磁盘空间不足，清理一些文件后再试'
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') return '文件正被占用或没有写入权限'
  if (code === 'EMFILE' || code === 'ENFILE') return '打开的文件太多，稍等再试'
  return null
}

/**
 * 只把能对用户说清楚的异常透出，其它一律给通用文案，细节写日志。
 * AppError 原样透出；普通 Error 的中文业务文案也放行（历史代码里还有大量 throw new Error），
 * 但底层技术报错仍然收敛，免得界面上冒出 SQLITE_CONSTRAINT 这种东西。
 */
export function toErrorMessage(error: unknown, fallback = '操作失败，请查看日志'): string {
  if (error instanceof AppError) return error.message
  const hint = fsHint(error)
  if (hint) return hint
  if (error instanceof Error) {
    const message = error.message.trim()
    if (message && message.length <= 200 && !TECH_PATTERN.test(message)) return message
  }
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
