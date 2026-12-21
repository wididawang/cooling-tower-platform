import { existsSync, realpathSync } from 'fs'
import { mkdir, rename } from 'fs/promises'
import path from 'path'
import {
  PROJECT_CODE_MAX_LENGTH,
  PROJECT_CODE_PATTERN,
  PROJECT_SUB_DIRS
} from '@shared/constants'
import { AppError } from '@main/utils/result'
import { logger } from '@main/utils/logger'

/** 项目编号就是目录名，先卡死字符集，避免带路径分隔符 */
function assertSafeSegment(value: string, label: string): void {
  if (!value) throw new AppError(`${label}不能为空`)
  if (value.length > PROJECT_CODE_MAX_LENGTH)
    throw new AppError(`${label}长度不能超过 ${PROJECT_CODE_MAX_LENGTH} 个字符`)
  if (!PROJECT_CODE_PATTERN.test(value)) throw new AppError(`${label}只能包含中文、字母、数字和短横线`)
}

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

function resolveProjectDir(rootDir: string, code: string): string {
  assertSafeSegment(code, '项目编号')
  const projectDir = path.resolve(rootDir, code)
  if (!isInside(rootDir, projectDir)) throw new AppError('项目目录超出资料根目录，已阻止')
  return projectDir
}

/** 给调用方算项目目录用；字符集和穿越检查与创建目录时完全一致 */
export function projectDirPath(rootDir: string, code: string): string {
  return resolveProjectDir(rootDir, code)
}

/**
 * 项目编号改名时同步改目录名。
 * 只允许在同一父目录下改，避免把项目挪到别的盘；目标目录已存在时直接拒绝，
 * 防止把两个项目的文件混进一个目录。
 */
export async function renameProjectDir(oldDir: string, newDir: string): Promise<string> {
  const oldAbs = path.resolve(oldDir)
  const newAbs = path.resolve(newDir)
  if (oldAbs === newAbs) return newAbs
  if (path.dirname(oldAbs) !== path.dirname(newAbs)) {
    throw new AppError('项目目录只能在原来的父目录下改名')
  }
  assertSafeSegment(path.basename(newAbs), '项目编号')
  if (!isInside(path.dirname(oldAbs), newAbs)) throw new AppError('项目目录超出资料根目录，已阻止')
  if (!existsSync(oldAbs)) throw new AppError('原项目目录不存在，无法按新编号改名；请先确认目录是否被移动或删除')
  if (existsSync(newAbs)) throw new AppError('新编号对应的项目目录已存在，请换一个编号或先处理该目录')
  try {
    await rename(oldAbs, newAbs)
  } catch (error) {
    const errCode = (error as NodeJS.ErrnoException).code
    logger.error(`项目目录改名失败 ${oldAbs} → ${newAbs}`, error)
    if (errCode === 'EPERM' || errCode === 'EACCES' || errCode === 'EBUSY') {
      throw new AppError('项目目录改名失败，可能文件夹里有文件正被 Inventor/CAD 打开，请关闭后重试')
    }
    if (errCode === 'ENOENT') throw new AppError('原项目目录不存在，无法按新编号改名')
    throw new AppError('项目目录改名失败，请检查磁盘权限后重试，具体原因见日志')
  }
  return newAbs
}

/**
 * 按目录规范在资料根目录下建 <编号> 及 7 个固定子目录。
 * 目录已存在直接复用，不报错（重建项目/手工建过都走这里）。
 */
export async function ensureProjectDirs(rootDir: string, code: string): Promise<string> {
  const projectDir = resolveProjectDir(rootDir, code)
  try {
    await mkdir(projectDir, { recursive: true })
    for (const subDir of PROJECT_SUB_DIRS) {
      await mkdir(path.join(projectDir, subDir), { recursive: true })
    }
  } catch (error) {
    logger.error(`创建项目目录失败 ${projectDir}`, error)
    const errCode = (error as NodeJS.ErrnoException).code
    if (errCode === 'ENOENT') {
      throw new AppError('资料根目录所在磁盘不存在或不可写，请到“设置”里修改资料根目录')
    }
    if (errCode === 'EACCES' || errCode === 'EPERM') {
      throw new AppError('没有权限在资料根目录里建文件夹，请换个目录或联系管理员')
    }
    throw new AppError('创建项目目录失败，请检查磁盘空间或权限，具体原因见日志')
  }
  return projectDir
}
