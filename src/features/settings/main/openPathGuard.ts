import path from 'path'
import { isInside, realpathBestEffort } from '@main/utils/dir'
import { AppError } from '@main/utils/result'

/**
 * app.openPath 路径策略（第 10 阶段）：
 * - 只允许平台自身必要目录（日志目录、备份目录递归放行；数据目录仅允许目录本身）；
 * - 不再放行任何数据库登记的历史外部路径（订单来源、项目文件、历史资料索引、图纸登记等）；
 * - 所有判定都基于 realpath（解析符号链接/junction）后的真实路径，防链接逃逸；
 * - .pending / .staging 等内部目录任何情况下都拒绝访问。
 */
export interface OpenPathPolicy {
  /** 允许递归访问的平台目录（日志目录、备份目录） */
  recursiveRoots: string[]
  /** 只允许目录本身、不允许其下任意文件的路径（数据目录，用于设置页“打开数据目录”） */
  exactPaths: string[]
  /** 明确禁止访问的内部目录（.pending / .staging 等） */
  deniedRoots: string[]
}

function normalizeForCompare(value: string): string {
  const abs = path.resolve(value)
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

/** 校验并返回规范化后的绝对路径；不允许时抛 AppError（消息可直接给用户看） */
export function assertOpenPathAllowed(rawPath: string, policy: OpenPathPolicy): string {
  const text = (rawPath ?? '').trim()
  if (!text) throw new AppError('路径不能为空')
  if (text.includes('\0')) throw new AppError('路径包含非法字符，已拒绝访问')
  if (text.split(/[\\/]+/).some((segment) => segment === '..')) {
    throw new AppError('路径包含非法片段，已拒绝访问')
  }
  const target = path.resolve(text)
  for (const denied of policy.deniedRoots) {
    if (denied && isInside(denied, target)) {
      throw new AppError('这是资料库内部目录，不允许直接访问')
    }
  }
  for (const root of policy.recursiveRoots) {
    if (root && isInside(root, target)) return target
  }
  for (const exact of policy.exactPaths) {
    if (!exact) continue
    if (normalizeForCompare(realpathBestEffort(exact)) === normalizeForCompare(realpathBestEffort(target))) {
      return target
    }
  }
  throw new AppError('只允许打开平台自己的数据/日志/备份目录；历史外部路径与普通本地文件已停用，请从内置资料库打开受管文件')
}