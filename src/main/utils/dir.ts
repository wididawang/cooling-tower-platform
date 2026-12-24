import { realpathSync } from 'fs'
import path from 'path'

/**
 * 第 10 阶段：历史项目目录自动创建/改名辅助已移除（统一使用内置资料库）。
 * 本文件只保留路径边界工具，供受管资料库、备份恢复与打开路径校验使用。
 */

/**
 * 尽力解析符号链接/junction：目标不存在时沿父目录向上找到第一个存在的祖先做 realpath，再拼回剩余段。
 * 这样“新建但尚未落盘”的目标也能按真实位置判断，不会被符号链接父目录骗过。
 */
export function realpathBestEffort(value: string): string {
  const abs = path.resolve(value)
  try {
    return realpathSync.native(abs)
  } catch {
    /* 目标还不存在，继续向上找祖先 */
  }
  let current = abs
  const suffix: string[] = []
  for (;;) {
    const parent = path.dirname(current)
    if (parent === current) return abs
    suffix.unshift(path.basename(current))
    current = parent
    try {
      return path.join(realpathSync.native(current), ...suffix)
    } catch {
      /* 继续向上 */
    }
  }
}

function normalizeForCompare(value: string): string {
  return process.platform === 'win32' ? value.toLowerCase() : value
}

/** 防 .. 穿越：目标必须落在根目录之内（先按 realpath 解析符号链接/junction 再做词法判断） */
export function isInside(rootDir: string, target: string): boolean {
  const rootAbs = normalizeForCompare(realpathBestEffort(rootDir))
  const targetAbs = normalizeForCompare(realpathBestEffort(target))
  if (rootAbs === targetAbs) return true
  const relative = path.relative(rootAbs, targetAbs)
  return relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative)
}