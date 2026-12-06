import { mkdir } from 'fs/promises'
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

/** 防 .. 穿越：目标必须落在根目录之内 */
export function isInside(rootDir: string, target: string): boolean {
  const rootAbs = path.resolve(rootDir)
  const targetAbs = path.resolve(target)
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
