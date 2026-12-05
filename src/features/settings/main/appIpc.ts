import { stat } from 'fs/promises'
import path from 'path'
import { app, shell } from 'electron'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type { AppInfo, BackupInfo } from '@shared/types'
import { backupNow, listBackups } from '@features/settings/main/backupService'
import { isInside } from '@main/utils/dir'
import { getSettings } from '@features/settings/main/settingsService'
import { getBackupDir, getDataDir, getDbPath } from '@main/utils/paths'
import { AppError } from '@main/utils/result'
import { handle } from '@main/ipc/registerIpc'

const emptySchema = z.undefined()

export function registerAppIpc(): void {
  handle(CHANNELS.app.info, emptySchema, (): AppInfo => {
    return {
      version: app.getVersion(),
      dbPath: getDbPath(),
      dataDir: getDataDir(),
      backupDir: getBackupDir(),
      rootDir: getSettings().rootDir
    }
  })

  handle(CHANNELS.app.backupNow, emptySchema, (): Promise<BackupInfo> => backupNow())

  handle(CHANNELS.app.backupList, emptySchema, (): Promise<BackupInfo[]> => listBackups())

  handle(CHANNELS.app.openPath, z.string().trim().min(1, '路径不能为空'), async (absPath): Promise<void> => {
    // 只允许打开平台自己的数据目录、备份目录、项目资料目录，避免被用来打开任意路径
    const target = path.resolve(absPath)
    const allowedRoots = [getDataDir(), getBackupDir(), getSettings().rootDir, getSettings().libraryRoot]
    const allowed = allowedRoots.some((root) => isInside(root, target))
    if (!allowed) throw new AppError('只允许打开平台数据目录或项目资料目录')
    try {
      await stat(target)
    } catch {
      throw new AppError('路径不存在或无法访问')
    }
    const failure = await shell.openPath(target)
    if (failure.length > 0) throw new AppError(`打开失败：${failure}`)
  })
}
