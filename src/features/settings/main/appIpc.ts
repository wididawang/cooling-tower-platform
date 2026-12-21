import { open, readdir, stat } from 'fs/promises'
import path from 'path'
import { app, BrowserWindow, dialog, shell } from 'electron'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type {
  AppInfo,
  AppLogTail,
  BackupFilesRestoreResult,
  BackupInfo,
  BackupInspect,
  RestoreStatus,
  StorageMigrationSummary
} from '@shared/types'
import { backupNow, listBackups } from '@features/settings/main/backupService'
import {
  cancelRestore,
  copyBackupFilesToNewDir,
  getRestoreStatus,
  inspectBackup,
  scheduleRestore
} from '@features/settings/main/restoreService'
import { closeDbGracefully, getDb } from '@main/db'
import { getActiveStorageProfile } from '@main/storage/storageProfile'
import { migrateDataLocation } from '@main/storage/storageMigration'
import { isInside } from '@main/utils/dir'
import { getSettings } from '@features/settings/main/settingsService'
import { getBackupDir, getDataDir, getDbPath, getLogDir } from '@main/utils/paths'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'
import { handle } from '@main/ipc/registerIpc'

const emptySchema = z.undefined()

/** 日志随时间能长到几百 MB，只读每个文件最后 1 MB，够看上下文又不拖慢界面 */
const LOG_READ_LIMIT = 1024 * 1024
const LOG_TAIL_PATTERN = /^app-\d{4}-\d{2}-\d{2}\.log$/

/** 从文件尾部读一段文本；截断从中间开始时第一行是半截，扔掉 */
async function readFileTail(file: string): Promise<string> {
  const info = await stat(file)
  const length = Math.min(info.size, LOG_READ_LIMIT)
  const handle = await open(file, 'r')
  try {
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, info.size - length)
    const text = buffer.toString('utf8')
    if (info.size <= length) return text
    const firstBreak = text.indexOf('\n')
    return firstBreak === -1 ? '' : text.slice(firstBreak + 1)
  } finally {
    await handle.close()
  }
}

/** 最近两天的日志尾部接起来：今天还没写东西时也能看到昨天最后发生了什么；按时间先后拼，最后一行才是最新的 */
async function readLogTail(maxLines: number): Promise<AppLogTail> {
  const dir = getLogDir()
  const names = (await readdir(dir).catch(() => [] as string[])).filter((name) => LOG_TAIL_PATTERN.test(name))
  names.sort()
  const recent = names.slice(-2)
  const lines: string[] = []
  for (const name of recent) {
    const tail = await readFileTail(path.join(dir, name)).catch(() => '')
    if (!tail) continue
    lines.push(...tail.split(/\r?\n/).filter((line) => line.trim().length > 0))
    // 两天的文件加起来可能有几十万行，只留末尾够用的部分
    if (lines.length > maxLines * 3) lines.splice(0, lines.length - maxLines * 3)
  }
  return { dir, file: recent[recent.length - 1] ?? '', lines: lines.slice(-maxLines) }
}

/** Windows 路径不区分大小写，比对前统一成解析后的绝对路径 */
function samePath(left: string, right: string): boolean {
  const a = path.resolve(left)
  const b = path.resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

/** 平台自己登记过的文件：合同来源、项目文件、资料库索引、图纸登记 */
function isTrackedPath(target: string): boolean {
  const db = getDb()
  const orders = db.prepare('SELECT source_files FROM purchase_orders').all() as {
    source_files: string | null
  }[]
  for (const row of orders) {
    if (!row.source_files) continue
    try {
      const files = JSON.parse(row.source_files) as unknown
      if (Array.isArray(files) && files.some((file) => typeof file === 'string' && samePath(file, target))) {
        return true
      }
    } catch {
      /* 存的 JSON 坏了就跳过这一单，不影响打开别的东西 */
    }
  }
  const lowered = target.toLowerCase()
  const probes = [
    'SELECT 1 FROM workspace_files WHERE lower(path) = ? LIMIT 1',
    'SELECT 1 FROM library_files WHERE lower(path) = ? LIMIT 1',
    'SELECT 1 FROM drawings WHERE file_path IS NOT NULL AND lower(file_path) = ? LIMIT 1'
  ]
  return probes.some((sql) => db.prepare(sql).get(lowered) !== undefined)
}

export function registerAppIpc(): void {
  handle(CHANNELS.app.info, emptySchema, async (): Promise<AppInfo> => {
    const profile = getActiveStorageProfile()
    const latestBackup = (await listBackups())[0]
    return {
      version: app.getVersion(),
      dbPath: getDbPath(),
      dataDir: getDataDir(),
      backupDir: getBackupDir(),
      rootDir: getSettings().rootDir,
      storageMode: profile?.mode,
      lastBackupPath: latestBackup?.file ?? null
    }
  })

  handle(CHANNELS.app.backupNow, emptySchema, (): Promise<BackupInfo> => backupNow())

  handle(CHANNELS.app.backupList, emptySchema, (): Promise<BackupInfo[]> => listBackups())

  handle(CHANNELS.app.restoreStatus, emptySchema, (): Promise<RestoreStatus | null> => getRestoreStatus())

  handle(
    CHANNELS.app.restoreInspect,
    z.object({ file: z.string().trim().min(1, '请选择要恢复的备份').max(400) }),
    (input): Promise<BackupInspect> => inspectBackup(input.file)
  )

  // 资料恢复只往用户新选的目录复制，不碰现有项目目录和 CAD 库
  handle(
    CHANNELS.app.restoreFiles,
    z.object({ file: z.string().trim().min(1, '请选择要恢复的备份').max(400) }),
    async (input): Promise<BackupFilesRestoreResult | null> => {
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const picked = await dialog.showOpenDialog(window, {
        title: '选择资料恢复目录（会新建“资料恢复-时间”文件夹，不覆盖现有文件）',
        properties: ['openDirectory', 'createDirectory']
      })
      if (picked.canceled || !picked.filePaths[0]) return null
      return copyBackupFilesToNewDir(input.file, picked.filePaths[0])
    }
  )

  handle(
    CHANNELS.app.restoreSchedule,
    z.object({
      file: z.string().trim().min(1, '请选择要恢复的备份').max(400),
      createdAt: z.string().max(40).optional()
    }),
    (input): Promise<RestoreStatus> => scheduleRestore(input.file, input.createdAt ?? '')
  )

  handle(CHANNELS.app.restoreCancel, emptySchema, (): Promise<void> => cancelRestore())

  // 重启让「待恢复」生效。先把库关干净再退出，避免 WAL 里最后的事务丢掉。
  handle(CHANNELS.app.relaunch, emptySchema, async (): Promise<void> => {
    logger.info('用户请求重启应用')
    await closeDbGracefully(5000)
    app.relaunch()
    setTimeout(() => app.exit(0), 300)
  })

  // 显式迁移数据存储位置：主进程选目标文件夹 -> staging 复制校验 -> 原子写引导配置 -> 需重启生效
  handle(CHANNELS.app.migrateStorage, emptySchema, async (): Promise<StorageMigrationSummary | null> => {
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = {
      title: '选择新的数据存放文件夹（程序会在其中新建 data / backups / temp 子目录）',
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
    }
    const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return null
    const previous = getActiveStorageProfile()
    const oldDbPath = previous?.dbPath ?? getDbPath()
    const result = await migrateDataLocation(picked.filePaths[0])
    logger.info(`数据位置迁移完成：${oldDbPath} → ${result.newProfile.dbPath}（重启后生效）`)
    return {
      oldDbPath,
      newDbPath: result.newProfile.dbPath,
      newDataDir: result.newProfile.dataDir,
      newBackupDir: result.newProfile.backupDir,
      copiedProjects: result.copiedProjects,
      copiedCadFiles: result.copiedCadFiles,
      schemaVersion: result.schemaVersion,
      rowCounts: result.rowCounts
    }
  })

  handle(
    CHANNELS.app.logTail,
    z.object({ lines: z.number().int().min(10).max(2000).optional() }),
    (input): Promise<AppLogTail> => readLogTail(input.lines ?? 200)
  )

  handle(CHANNELS.app.openPath, z.string().trim().min(1, '路径不能为空'), async (absPath): Promise<void> => {
    // 只允许打开平台自己的数据目录、备份目录、项目资料目录，避免被用来打开任意路径；
    // 另外放行平台自己记过的文件（合同来源、项目文件、资料库索引、图纸登记），
    // 否则用户从桌面/U 盘挑的合同，订单上一看「来源文件」反而打不开。
    const target = path.resolve(absPath)
    const allowedRoots = [getDataDir(), getBackupDir(), getSettings().rootDir, getSettings().libraryRoot].filter(
      (root) => root.length > 0
    )
    const allowed = allowedRoots.some((root) => isInside(root, target)) || isTrackedPath(target)
    if (!allowed) throw new AppError('这个文件不在平台的记录里，请从资料库或项目资料目录里打开')
    try {
      await stat(target)
    } catch {
      throw new AppError('路径不存在或无法访问')
    }
    const failure = await shell.openPath(target)
    if (failure.length > 0) throw new AppError(`打开失败：${failure}`)
  })
}
