import { mkdir, rm, writeFile } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { app } from 'electron'
import { DEFAULT_BACKUP_KEEP } from '@shared/constants'
import type { Settings, SettingsPatch } from '@shared/types'
import { getAllSettings, setSetting } from '@features/settings/main/settingsRepo'
import { logger } from '@main/utils/logger'
import {
  getDefaultCadDir,
  getDefaultInventoryDir,
  getDefaultLibraryRoot,
  getDefaultPurchaseDir,
  getDefaultRootDir
} from '@main/utils/paths'
import { AppError } from '@main/utils/result'

const KEY_ROOT_DIR = 'rootDir'
const KEY_BACKUP_KEEP = 'backupKeep'
const KEY_LIBRARY_ROOT = 'libraryRoot'
const KEY_LIBRARY_ROOTS = 'libraryRoots'
const KEY_MATERIAL_DIR = 'materialExportDir'
const KEY_PURCHASE_DIR = 'purchaseExportDir'
const KEY_INVENTORY_DIR = 'inventoryExportDir'
const KEY_CAD_DIR = 'cadLibraryDir'
const KEY_INVENTOR_DIR = 'inventorDir'

/** 旧版本只存了一个 libraryRoot，读的时候自动当成“一个来源目录” */
function parseRoots(storedRoots: string | undefined, fallback: string): string[] {
  if (storedRoots) {
    try {
      const parsed: unknown = JSON.parse(storedRoots)
      if (Array.isArray(parsed)) {
        return parsed
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter((item) => item.length > 0)
      }
    } catch {
      // 存坏了就当没有，回退到单目录，不让资料库整体打不开
    }
  }
  return [fallback]
}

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
  const rootDir = storedRootDir && storedRootDir.length > 0 ? storedRootDir : getDefaultRootDir()
  const storedLibraryRoot = stored[KEY_LIBRARY_ROOT]?.trim()
  const libraryRoot =
    storedLibraryRoot && storedLibraryRoot.length > 0 ? storedLibraryRoot : getDefaultLibraryRoot()
  const libraryRoots = parseRoots(stored[KEY_LIBRARY_ROOTS], libraryRoot)
  const storedMaterialDir = stored[KEY_MATERIAL_DIR]?.trim()
  const materialExportDir =
    storedMaterialDir && storedMaterialDir.length > 0 ? storedMaterialDir : defaultMaterialDir()
  const storedPurchaseDir = stored[KEY_PURCHASE_DIR]?.trim()
  const purchaseExportDir =
    storedPurchaseDir && storedPurchaseDir.length > 0 ? storedPurchaseDir : getDefaultPurchaseDir()
  const storedInventoryDir = stored[KEY_INVENTORY_DIR]?.trim()
  const inventoryExportDir =
    storedInventoryDir && storedInventoryDir.length > 0 ? storedInventoryDir : getDefaultInventoryDir()
  const storedCadDir = stored[KEY_CAD_DIR]?.trim()
  const cadLibraryDir = storedCadDir && storedCadDir.length > 0 ? storedCadDir : getDefaultCadDir()
  const inventorDir = stored[KEY_INVENTOR_DIR]?.trim() ?? ''
  return {
    rootDir,
    libraryRoot: libraryRoots[0] ?? '',
    libraryRoots,
    backupKeep: parseBackupKeep(stored[KEY_BACKUP_KEEP]),
    materialExportDir,
    purchaseExportDir,
    inventoryExportDir,
    cadLibraryDir,
    inventorDir
  }
}

/** Windows 下同一个目录可能写成 G:\lc 或 g:\LC，比较和去重都按小写绝对路径 */
function rootKey(value: string): string {
  return process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value)
}

/**
 * 保存来源目录列表：逐个校验是绝对路径且真实存在，去掉重复和被包含的子目录
 * （父目录已经扫了，再扫子目录只会出现重复条目）。
 */
export function saveLibraryRoots(roots: string[]): string[] {
  const unique: string[] = []
  const keys: string[] = []
  for (const raw of roots) {
    const value = raw.trim()
    if (!value) continue
    if (!path.isAbsolute(value)) throw new AppError(`来源目录必须是绝对路径：${value}`)
    if (!existsSync(value)) throw new AppError(`来源目录不存在：${value}`)
    const key = rootKey(value)
    if (keys.includes(key)) continue
    const insideExisting = keys.some((item) => key.startsWith(item + path.sep))
    if (insideExisting) continue
    // 新目录是已有目录的父级：把被它包住的旧目录摘掉
    for (let index = keys.length - 1; index >= 0; index -= 1) {
      const existing = keys[index]
      if (existing && existing.startsWith(key + path.sep)) {
        keys.splice(index, 1)
        unique.splice(index, 1)
      }
    }
    keys.push(key)
    unique.push(path.resolve(value))
  }
  // 允许清空：界面上的来源记录可以全部关掉，磁盘文件不动，只是暂时不扫
  setSetting(KEY_LIBRARY_ROOTS, JSON.stringify(unique))
  // 旧的单目录配置同步成第一个，别让设置页显示成过时的路径
  setSetting(KEY_LIBRARY_ROOT, unique[0] ?? '')
  return unique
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
  if (patch.libraryRoots !== undefined) {
    saveLibraryRoots(patch.libraryRoots)
  }
  if (patch.libraryRoot !== undefined) {
    const libraryRoot = patch.libraryRoot.trim()
    if (!libraryRoot) throw new AppError('资料库目录不能为空')
    if (!path.isAbsolute(libraryRoot)) throw new AppError('资料库目录必须是绝对路径，例如 G:\\lc')
    if (!existsSync(libraryRoot)) throw new AppError('该目录不存在，请选择一个已存在的文件夹')
    // 设置页选的是“唯一来源”，会覆盖资料库页里加的多目录；资料库页的增删走 libraryRoots
    saveLibraryRoots([libraryRoot])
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
  if (patch.purchaseExportDir !== undefined) {
    const purchaseExportDir = patch.purchaseExportDir.trim()
    if (!purchaseExportDir) throw new AppError('采购清单保存目录不能为空')
    if (!path.isAbsolute(purchaseExportDir)) {
      throw new AppError('采购清单保存目录必须是绝对路径，例如 G:\\LC\\AI产出\\采购清单库')
    }
    // 和单台用料一样：目录可以还不存在，先建出来试写一次，提前发现盘符/权限问题
    const usable = await isDirUsable(purchaseExportDir)
    if (!usable) throw new AppError('该目录不可创建或不可写，请换一个目录')
    setSetting(KEY_PURCHASE_DIR, purchaseExportDir)
  }
  if (patch.inventoryExportDir !== undefined) {
    const inventoryExportDir = patch.inventoryExportDir.trim()
    if (!inventoryExportDir) throw new AppError('库存材料保存目录不能为空')
    if (!path.isAbsolute(inventoryExportDir)) {
      throw new AppError('库存材料保存目录必须是绝对路径，例如 G:\\LC\\AI产出\\库存材料库')
    }
    const usable = await isDirUsable(inventoryExportDir)
    if (!usable) throw new AppError('该目录不可创建或不可写，请换一个目录')
    setSetting(KEY_INVENTORY_DIR, inventoryExportDir)
  }
  if (patch.cadLibraryDir !== undefined) {
    const cadLibraryDir = patch.cadLibraryDir.trim()
    if (!cadLibraryDir) throw new AppError('CAD 图纸保存目录不能为空')
    if (!path.isAbsolute(cadLibraryDir)) {
      throw new AppError('CAD 图纸保存目录必须是绝对路径，例如 G:\\LC\\AI产出\\CAD图纸库')
    }
    const usable = await isDirUsable(cadLibraryDir)
    if (!usable) throw new AppError('该目录不可创建或不可写，请换一个目录')
    setSetting(KEY_CAD_DIR, cadLibraryDir)
  }
  if (patch.inventorDir !== undefined) {
    const inventorDir = patch.inventorDir.trim()
    if (!inventorDir) {
      setSetting(KEY_INVENTOR_DIR, '')
    } else {
      if (!path.isAbsolute(inventorDir)) {
        throw new AppError('Inventor 模型目录必须是绝对路径，例如 G:\\LC\\AI产出\\冷却塔零件装配库')
      }
      if (!existsSync(inventorDir)) throw new AppError('Inventor 模型目录不存在，请选择一个已存在的文件夹')
      setSetting(KEY_INVENTOR_DIR, inventorDir)
    }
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

  if (configured !== getDefaultRootDir()) {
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
