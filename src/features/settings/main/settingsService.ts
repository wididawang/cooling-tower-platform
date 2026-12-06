import { mkdir, rm, writeFile } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { app } from 'electron'
import { DEFAULT_BACKUP_KEEP, DEFAULT_LIBRARY_ROOT, DEFAULT_ROOT_DIR } from '@shared/constants'
import type { Settings, SettingsPatch } from '@shared/types'
import { getAllSettings, setSetting } from '@features/settings/main/settingsRepo'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'

const KEY_ROOT_DIR = 'rootDir'
const KEY_BACKUP_KEEP = 'backupKeep'
const KEY_LIBRARY_ROOT = 'libraryRoot'
const KEY_MATERIAL_DIR = 'materialExportDir'

function parseBackupKeep(stored: string | undefined): number {
  const value = Number.parseInt(stored ?? '', 10)
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_BACKUP_KEEP
}

/** 单台用料 Excel 默认存到「文档\冷却塔单台用料」，用户可在设置里改到共享盘 */
function defaultMaterialDir(): string {
  return path.join(app.getPath('documents'), '冷却塔单台用料')
}

export function getSettings(): Settings {
  const stored = getAllSettings()
  const storedRootDir = stored[KEY_ROOT_DIR]?.trim()
  const rootDir = storedRootDir && storedRootDir.length > 0 ? storedRootDir : DEFAULT_ROOT_DIR
  const storedLibraryRoot = stored[KEY_LIBRARY_ROOT]?.trim()
  const libraryRoot =
    storedLibraryRoot && storedLibraryRoot.length > 0 ? storedLibraryRoot : DEFAULT_LIBRARY_ROOT
  const storedMaterialDir = stored[KEY_MATERIAL_DIR]?.trim()
  const materialExportDir =
    storedMaterialDir && storedMaterialDir.length > 0 ? storedMaterialDir : defaultMaterialDir()
  return { rootDir, libraryRoot, backupKeep: parseBackupKeep(stored[KEY_BACKUP_KEEP]), materialExportDir }
}

/**
 * 探测目录是否可创建且可写：能建目录并成功写入一个临时文件即视为可用。
 * 临时文件带随机后缀，且在 finally 里强制清理，避免异常或崩溃残留脏文件。
 */
async function isDirUsable(dir: string): Promise<boolean> {
  if (!path.isAbsolute(dir)) return false
  const probe = path.join(dir, `.cp-write-test-${process.pid}-${Date.now()}`)
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(probe, 'ok', 'utf8')
    return true
  } catch {
    return false
  } finally {
    await rm(probe, { force: true }).catch(() => undefined)
  }
}

/** 把目录设为资料根目录前先验证可写；不可写就给出明确提示 */
export async function updateSettings(patch: SettingsPatch): Promise<Settings> {
  if (patch.rootDir !== undefined) {
    const rootDir = patch.rootDir.trim()
    if (!rootDir) throw new AppError('资料根目录不能为空')
    if (!path.isAbsolute(rootDir)) throw new AppError('资料根目录必须是绝对路径，例如 D:\\冷却塔资料')
    const usable = await isDirUsable(rootDir)
    if (!usable) throw new AppError('该目录不可创建或不可写，请换一个目录（例如 D 盘或“文档”目录下）')
    setSetting(KEY_ROOT_DIR, rootDir)
  }
  if (patch.backupKeep !== undefined) {
    if (!Number.isInteger(patch.backupKeep) || patch.backupKeep < 1 || patch.backupKeep > 365) {
      throw new AppError('备份保留份数需为 1 到 365 之间的整数')
    }
    setSetting(KEY_BACKUP_KEEP, String(patch.backupKeep))
  }
  if (patch.libraryRoot !== undefined) {
    const libraryRoot = patch.libraryRoot.trim()
    if (!libraryRoot) throw new AppError('资料库目录不能为空')
    if (!path.isAbsolute(libraryRoot)) throw new AppError('资料库目录必须是绝对路径，例如 G:\\lc')
    if (!existsSync(libraryRoot)) throw new AppError('该目录不存在，请选择一个已存在的文件夹')
    setSetting(KEY_LIBRARY_ROOT, libraryRoot)
  }
  if (patch.materialExportDir !== undefined) {
    const materialExportDir = patch.materialExportDir.trim()
    if (!materialExportDir) throw new AppError('单台用料保存目录不能为空')
    if (!path.isAbsolute(materialExportDir)) {
      throw new AppError('单台用料保存目录必须是绝对路径，例如 G:\\lc\\AI产出\\单台用料')
    }
    // 目录可以还不存在，这里顺手建出来并试写，提前发现盘符不存在/无权限
    const usable = await isDirUsable(materialExportDir)
    if (!usable) throw new AppError('该目录不可创建或不可写，请换一个目录')
    setSetting(KEY_MATERIAL_DIR, materialExportDir)
  }
  return getSettings()
}

/**
 * 取一个“当前可写”的资料根目录。
 * 只有当用户从未自定义过（仍是默认的 D:\冷却塔资料）时，才自动回退到“文档\冷却塔资料”并持久化；
 * 用户自定义过的目录若临时不可用，直接报错引导去设置页，绝不悄悄改掉用户设好的路径。
 */
export async function getWritableRootDir(): Promise<string> {
  const configured = getSettings().rootDir
  if (await isDirUsable(configured)) return configured

  if (configured !== DEFAULT_ROOT_DIR) {
    throw new AppError(`资料根目录 ${configured} 当前不可用，请到“设置”里重新选择`)
  }

  const fallback = path.join(app.getPath('documents'), '冷却塔资料')
  if (await isDirUsable(fallback)) {
    setSetting(KEY_ROOT_DIR, fallback)
    logger.info(`未检测到默认资料盘，已将根目录回退到：${fallback}`)
    return fallback
  }
  throw new AppError('找不到可写的资料根目录，请到“设置”里选择一个可写的文件夹')
}
