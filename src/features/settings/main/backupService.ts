import { mkdir, readdir, rm, stat } from 'fs/promises'
import path from 'path'
import type { BackupInfo } from '@shared/types'
import { getDb } from '@main/db'
import { getBackupDir } from '@main/utils/paths'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'
import { stampOf } from '@main/utils/time'
import { getSettings } from '@features/settings/main/settingsService'

/** 日常备份 app-YYYYMMDD-HHMMSS.db；从备份恢复前自动留的安全网是 app-...-pre-restore.db */
const BACKUP_PATTERN = /^app-\d{8}-\d{6}(-pre-restore)?\.db$/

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

/** 恢复前自动留的安全网：它不是“今天的备份”，清老备份时也不能连着它一起清 */
function isRestoreSafety(file: string): boolean {
  return path.basename(file).includes('-pre-restore')
}

/** 安全网单独留最近 3 份：恢复错了还能往回倒两次 */
const KEEP_RESTORE_SAFETY = 3

async function pruneBackups(keep: number): Promise<void> {
  const backups = await listBackups()
  const daily = backups.filter((item) => !isRestoreSafety(item.file))
  const safety = backups.filter((item) => isRestoreSafety(item.file))
  // 顺手也清掉安全网自己的溢出，但绝不把最新那份（刚恢复前留的）算进日常备份的配额里
  const overflow = [...daily.slice(keep), ...safety.slice(KEEP_RESTORE_SAFETY)]
  for (const item of overflow) {
    try {
      await rm(item.file, { force: true })
      logger.info(`清理过期备份：${item.file}`)
    } catch (error) {
      logger.warn(`清理过期备份失败：${item.file}`, error)
    }
  }
}

/** 每天首次启动备一次；当天已有备份就跳过（恢复前自动留的安全网不算今日备份） */
export async function ensureDailyBackup(): Promise<BackupInfo | null> {
  const prefix = `app-${stampOf(new Date()).slice(0, 8)}-`
  const backups = await listBackups()
  const hasToday = backups.some(
    (item) => path.basename(item.file).startsWith(prefix) && !isRestoreSafety(item.file)
  )
  if (hasToday) {
    logger.info('今日已有备份，跳过自动备份')
    return null
  }
  return backupNow()
}
