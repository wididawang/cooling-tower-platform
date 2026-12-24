import path from 'path'
import { DEFAULT_BACKUP_KEEP } from '@shared/constants'
import type { Settings, SettingsPatch } from '@shared/types'
import { getAllSettings, setSetting } from '@features/settings/main/settingsRepo'
import { getActiveStorageProfile } from '@main/storage/storageProfile'
import { AppError } from '@main/utils/result'

const KEY_BACKUP_KEEP = 'backupKeep'
const KEY_OFFSITE_BACKUP_DIR = 'offsiteBackupDir'

function parseBackupKeep(stored: string | undefined): number {
  const value = Number.parseInt(stored ?? '', 10)
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_BACKUP_KEEP
}

function parseOffsiteBackupDir(stored: string | undefined): string {
  const text = (stored ?? '').trim()
  if (!text || !path.isAbsolute(text)) return ''
  return path.resolve(text)
}

function isSameOrInside(parent: string, child: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/**
 * 校验异盘备份目录：空字符串表示关闭；非空必须是绝对路径、与备份目录/数据目录互不包含，
 * 并且和备份目录不在同一块盘（盘符不同）。返回规范化后的路径。
 */
export function validateOffsiteBackupDir(raw: string, context: { backupDir: string; dataDir: string }): string {
  const text = (raw ?? '').trim()
  if (!text) return ''
  if (text.length > 500) throw new AppError('异盘备份目录路径过长')
  if (text.includes('\0')) throw new AppError('异盘备份目录不合法')
  if (!path.isAbsolute(text)) throw new AppError('异盘备份目录必须是绝对路径')
  const target = path.resolve(text)
  const backupDir = path.resolve(context.backupDir)
  const dataDir = path.resolve(context.dataDir)
  if (isSameOrInside(backupDir, target) || isSameOrInside(dataDir, target) || isSameOrInside(target, backupDir) || isSameOrInside(target, dataDir)) {
    throw new AppError('异盘备份目录不能与备份目录或数据目录相同，也不能互相包含')
  }
  if (path.parse(target).root.toLowerCase() === path.parse(backupDir).root.toLowerCase()) {
    throw new AppError('异盘备份目录必须位于另一块磁盘（和备份目录不能是同一个盘符）')
  }
  return target
}

/**
 * 第 10 阶段：资料统一由内置资料库管理，设置只保留应用自身行为参数（备份保留份数、异盘备份目录）。
 * 旧版本的外部目录配置（rootDir / libraryRoot / cadLibraryDir / inventorDir / 导出目录）
 * 原样保留在设置表中作为历史数据，不再读取外部目录、不再对外暴露、不再写入或清空。
 */
export function getSettings(): Settings {
  const stored = getAllSettings()
  return {
    backupKeep: parseBackupKeep(stored[KEY_BACKUP_KEEP]),
    offsiteBackupDir: parseOffsiteBackupDir(stored[KEY_OFFSITE_BACKUP_DIR])
  }
}

export async function updateSettings(patch: SettingsPatch): Promise<Settings> {
  for (const key of Object.keys(patch)) {
    if (key !== 'backupKeep' && key !== 'offsiteBackupDir') {
      throw new AppError('外部目录设置已停用，资料统一由内置资料库管理')
    }
  }
  if (patch.backupKeep !== undefined) {
    if (!Number.isInteger(patch.backupKeep) || patch.backupKeep < 1 || patch.backupKeep > 365) {
      throw new AppError('备份保留份数需为 1 到 365 之间的整数')
    }
    setSetting(KEY_BACKUP_KEEP, String(patch.backupKeep))
  }
  if (patch.offsiteBackupDir !== undefined) {
    if (typeof patch.offsiteBackupDir !== 'string') throw new AppError('异盘备份目录必须是字符串')
    const profile = getActiveStorageProfile()
    let normalized: string
    if (profile) {
      normalized = validateOffsiteBackupDir(patch.offsiteBackupDir, { backupDir: profile.backupDir, dataDir: profile.dataDir })
    } else {
      // 未初始化存储配置的单测环境只做基本格式校验；正式运行时 profile 必然存在
      const text = patch.offsiteBackupDir.trim()
      if (text && !path.isAbsolute(text)) throw new AppError('异盘备份目录必须是绝对路径')
      normalized = text ? path.resolve(text) : ''
    }
    setSetting(KEY_OFFSITE_BACKUP_DIR, normalized)
  }
  return getSettings()
}