import { appendFile, mkdir } from 'fs/promises'
import path from 'path'
import { getLogDir } from '@main/utils/paths'
import { describeError } from '@main/utils/result'

type LogLevel = 'INFO' | 'WARN' | 'ERROR'

function fileNameOf(date: Date): string {
  const year = date.getFullYear()
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')
  return `app-${year}-${month}-${day}.log`
}

function formatLine(level: LogLevel, message: string, detail?: unknown): string {
  const time = new Date().toISOString()
  const extra = detail === undefined ? '' : ` | ${describeError(detail)}`
  return `[${time}] [${level}] ${message}${extra}\n`
}

/** 日志失败不能反过来打断业务，所以这里吞掉写盘异常 */
function write(level: LogLevel, message: string, detail?: unknown): void {
  const dir = getLogDir()
  const file = path.join(dir, fileNameOf(new Date()))
  const content = formatLine(level, message, detail)
  void mkdir(dir, { recursive: true })
    .then(() => appendFile(file, content, 'utf8'))
    .catch(() => undefined)
}

export const logger = {
  info(message: string, detail?: unknown): void {
    write('INFO', message, detail)
  },
  warn(message: string, detail?: unknown): void {
    write('WARN', message, detail)
  },
  error(message: string, detail?: unknown): void {
    write('ERROR', message, detail)
  }
}
