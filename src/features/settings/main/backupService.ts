import { mkdir, readdir, rm, stat } from 'fs/promises'
import path from 'path'
import type { BackupInfo } from '@shared/types'
import { getDb } from '@main/db'
import { getBackupDir } from '@main/utils/paths'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'
import { getSettings } from '@features/settings/main/settingsService'

const BACKUP_PATTERN = /^app-\d{8}-\d{6}\.db$/

function pad(value: number): string {
  return `${value}`.padStart(2, '0')
}

function stampOf(date: Date): string {
  const datePart = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
  const timePart = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return `${datePart}-${timePart}`
}

/**
 * 用 VACUUM INTO 生成一致快照：WAL 里没落盘的数据也会一起带上，
 * 比直接复制文件安全。
 * 注意：P0 只备份数据库一致性快照，不含项目资料目录（files/）。
 * 从 P1 起一旦启用附件，必须把附件目录一起纳入备份，否则备份会漏掉图纸/清单。
 */
export async function backupNow(): Promise<BackupInfo> {
  const dir = getBackupDir()
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, `app-${stampOf(new Date())}.db`)
  await rm(file, { force: true })
  try {
    getDb().exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`)
  } catch (error) {
    logger.error('数据库备份失败', error)
    throw new AppError('数据库备份失败，请检查磁盘空间后重试')
  }
  const info = await stat(file)
  await pruneBackups(getSettings().backupKeep)
  logger.info(`数据库备份完成：${file}`)
  return { file, sizeBytes: info.size, createdAt: info.mtime.toISOString() }
}

export async function listBackups(): Promise<BackupInfo[]> {
  const dir = getBackupDir()
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return []
  }
  const result: BackupInfo[] = []
  for (const entry of entries) {
    if (!BACKUP_PATTERN.test(entry)) continue
    const fullPath = path.join(dir, entry)
    try {
      const info = await stat(fullPath)
      result.push({ file: fullPath, sizeBytes: info.size, createdAt: info.mtime.toISOString() })
    } catch {
      continue
    }
  }
  result.sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  return result
}

async function pruneBackups(keep: number): Promise<void> {
  const backups = await listBackups()
  const overflow = backups.slice(keep)
  for (const item of overflow) {
    try {
      await rm(item.file, { force: true })
      logger.info(`清理过期备份：${item.file}`)
    } catch (error) {
      logger.warn(`清理过期备份失败：${item.file}`, error)
    }
  }
}

/** 每天首次启动备一次；当天已有备份就跳过 */
export async function ensureDailyBackup(): Promise<BackupInfo | null> {
  const prefix = `app-${stampOf(new Date()).slice(0, 8)}-`
  const backups = await listBackups()
  const hasToday = backups.some((item) => path.basename(item.file).startsWith(prefix))
  if (hasToday) {
    logger.info('今日已有备份，跳过自动备份')
    return null
  }
  return backupNow()
}
