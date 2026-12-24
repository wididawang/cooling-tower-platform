import path from 'path'
import {
  appDataRoamingDir,
  getActiveStorageProfile,
  StorageUnavailableError
} from '@main/storage/storageProfile'
import type { StorageProfile } from '@main/storage/storageProfile'

/**
 * 统一路径出口（TASK-01）。
 * 所有业务路径都从进程内唯一 StorageProfile 读取；初始化后不再动态探测/切换目录。
 */

export function getPortableRoot(): string {
  return path.join(appDataRoamingDir(), 'KeldeCoolingPlatform')
}

export function isPortableMode(): boolean {
  return getActiveStorageProfile()?.mode === 'portable'
}

function requireProfile(): StorageProfile {
  const profile = getActiveStorageProfile()
  if (!profile) {
    throw new StorageUnavailableError('数据存储位置尚未初始化，程序不能继续访问数据目录')
  }
  return profile
}

/** 日志目录：极端早期（profile 尚未初始化）暂存引导配置目录，初始化后固定到数据目录 */
export function getLogDir(): string {
  const profile = getActiveStorageProfile()
  if (!profile) return path.join(appDataRoamingDir(), 'KeldeCoolingPlatform', 'bootstrap-logs')
  return path.join(profile.dataDir, 'logs')
}

export function getDataDir(): string {
  return requireProfile().dataDir
}

export function getDbPath(): string {
  return requireProfile().dbPath
}

export function getDbDir(): string {
  return path.dirname(requireProfile().dbPath)
}

export function getBackupDir(): string {
  return requireProfile().backupDir
}

export function getTempDir(): string {
  return requireProfile().tempDir
}

/** 受管资料库存储根目录：放在永久数据目录下，不使用临时缓存目录；软件更新替换客户端目录不会清空 */
export function getLibraryStorageDir(): string {
  return path.join(getDataDir(), 'library')
}

export function getDefaultRootDir(): string {
  return requireProfile().defaultRootDir
}

export function getDefaultLibraryRoot(): string {
  return requireProfile().defaultLibraryRoot
}

export function getDefaultPurchaseDir(): string {
  return requireProfile().defaultPurchaseDir
}

export function getDefaultInventoryDir(): string {
  return requireProfile().defaultInventoryDir
}

export function getDefaultCadDir(): string {
  return requireProfile().defaultCadDir
}

export function getStorageMode(): StorageProfile['mode'] | 'uninitialized' {
  return getActiveStorageProfile()?.mode ?? 'uninitialized'
}