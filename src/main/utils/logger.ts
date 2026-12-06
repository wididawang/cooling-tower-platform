import { appendFile, mkdir, readdir, stat, unlink } from 'fs/promises'
import path from 'path'
import { getLogDir } from '@main/utils/paths'
import { describeError } from '@main/utils/result'

type LogLevel = 'INFO' | 'WARN' | 'ERROR'

/** 日志按天分文件，超过这个天数就删掉，早期日志一直堆着只会占盘 */
const KEEP_DAYS = 30
const LOG_FILE_PATTERN = /^app-\d{4}-\d{2}-\d{2}\.log$/

function pad(value: number, width = 2): string {
  return `${value}`.padStart(width, '0')
}

function fileNameOf(date: Date): string {
  return `app-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.log`
}

/** 行内时间戳也用本地时间，跟文件名对得上，看日志时不用再换算时区 */
function stampOf(date: Date): string {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
  return `${day} ${time}`
}

function formatLine(level: LogLevel, message: string, detail?: unknown): string {
  const extra = detail === undefined ? '' : ` | ${describeError(detail)}`
  return `[${stampOf(new Date())}] [${level}] ${message}${extra}\n`
}

// 目录建一次就够，不用每条日志都 mkdir；轮转也只跑一次
let dirReady: Promise<void> | null = null
let rotated = false

async function ensureDir(dir: string): Promise<void> {
  if (!dirReady) {
    dirReady = mkdir(dir, { recursive: true })
      .then(() => undefined)
      .catch(() => undefined)
  }
  await dirReady
}

async function rotate(dir: string): Promise<void> {
  if (rotated) return
  rotated = true
  try {
    const names = (await readdir(dir)).filter((name) => LOG_FILE_PATTERN.test(name)).sort()
    const deadline = Date.now() - KEEP_DAYS * 86400000
    for (const name of names) {
      const full = path.join(dir, name)
      const info = await stat(full).catch(() => null)
      if (info && info.mtimeMs < deadline) await unlink(full).catch(() => undefined)
    }
  } catch {
    // 轮转失败不影响写日志
  }
}

/** 日志失败不能反过来打断业务，所以这里吞掉写盘异常 */
function write(level: LogLevel, message: string, detail?: unknown): void {
  const dir = getLogDir()
  const file = path.join(dir, fileNameOf(new Date()))
  const content = formatLine(level, message, detail)
  void ensureDir(dir)
    .then(() => rotate(dir))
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
