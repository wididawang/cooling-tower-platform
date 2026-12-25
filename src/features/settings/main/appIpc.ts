import { open, readdir, stat } from 'fs/promises'
import path from 'path'
import { app, BrowserWindow, clipboard, dialog, shell } from 'electron'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type {
  AppInfo,
  AppLogTail,
  AuditStatus,
  BackupFilesRestoreResult,
  BackupInfo,
  BackupInspect,
  BackupVerifyResult,
  RestoreStatus,
  StorageMigrationSummary,
  TowerLibraryProbeResult,
  TowerLibrarySaveResult
} from '@shared/types'
import { backupNow, listBackups, verifyBackupFull } from '@features/settings/main/backupService'
import {
  cancelRestore,
  copyBackupFilesToNewDir,
  getRestoreStatus,
  inspectBackup,
  scheduleRestore
} from '@features/settings/main/restoreService'
import { closeDbGracefully } from '@main/db'
import { getActiveStorageProfile } from '@main/storage/storageProfile'
import { migrateDataLocation } from '@main/storage/storageMigration'
import { assertOpenPathAllowed } from '@features/settings/main/openPathGuard'
import { getBackupDir, getDataDir, getDbPath, getLibraryStorageDir, getLogDir } from '@main/utils/paths'
import { logger } from '@main/utils/logger'
import { getAuditStatus } from '@main/utils/auditLog'
import { getTowerLibraryDir, probeTowerLibrary, resolveSkillCadFile } from '@main/skillProtocol'
import { readTowersSyncSnapshot, saveTowerLibraryData } from '@main/towerLibrarySync'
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

export function registerAppIpc(): void {
  handle(CHANNELS.app.info, emptySchema, async (): Promise<AppInfo> => {
    const profile = getActiveStorageProfile()
    const latestBackup = (await listBackups())[0]
    return {
      version: app.getVersion(),
      dbPath: getDbPath(),
      dataDir: getDataDir(),
      backupDir: getBackupDir(),
      rootDir: getLibraryStorageDir(),
      storageMode: profile?.mode,
      lastBackupPath: latestBackup?.file ?? null
    }
  })

  handle(CHANNELS.app.towerLibraryStatus, emptySchema, async (): Promise<TowerLibraryProbeResult> => {
    const probe = await probeTowerLibrary()
    if (!probe.available) return probe
    try {
      const snapshot = await readTowersSyncSnapshot(getTowerLibraryDir())
      return {
        ...probe,
        towersHash: snapshot.hash,
        towersUpdatedAt: snapshot.updatedAt,
        ...(snapshot.data ? { towersData: snapshot.data } : {})
      }
    } catch {
      // 文件读不出来时探测仍返回可用，页面自己决定是否回退到仅本机编辑
      return probe
    }
  })

  handle(
    CHANNELS.app.saveTowerLibraryData,
    z.object({
      data: z.unknown(),
      baseHash: z.string().trim().min(1, '缺少文件基线哈希').max(128, '文件基线哈希过长')
    }),
    async ({ data, baseHash }): Promise<TowerLibrarySaveResult> => {
      try {
        // 路径不接受页面传入：目标固定为当前 Skill 根目录下的 data/towers.json 与 templates/data/towers-data.js
        return await saveTowerLibraryData(getTowerLibraryDir(), { data, baseHash })
      } catch (error) {
        // 写回模块的业务错误要原样给页面（尤其回滚失败时两个文件的实际状态），不能被通用文案吞掉
        throw new AppError(error instanceof Error ? error.message : String(error))
      }
    }
  )

  handle(
    CHANNELS.app.openSkillCadFile,
    z.object({ fileName: z.string().trim().min(1, '缺少图纸文件名').max(260) }),
    async ({ fileName }): Promise<void> => {
      // 只允许打开独立副本 Skill 的 templates/cad/ 下真实存在的 .dwg；
      // 文件名白名单 + realpath 目录范围校验都在 resolveSkillCadFile 里做，不拼接任何命令。
      const found = await resolveSkillCadFile(getTowerLibraryDir(), fileName)
      if (!found.ok) throw new AppError(found.message)
      try {
        await stat(found.filePath)
      } catch {
        throw new AppError('图纸文件不存在或无法访问')
      }
      const failure = await shell.openPath(found.filePath)
      if (failure.length > 0) throw new AppError(`打开图纸失败：${failure}`)
    }
  )

  handle(
    CHANNELS.app.copySkillCadPath,
    z.object({ fileName: z.string().trim().min(1, '缺少图纸文件名').max(260) }),
    async ({ fileName }): Promise<string> => {
      // 与打开图纸同一套白名单校验；只把真实存在的 templates/cad/*.dwg 绝对路径写入剪贴板
      const found = await resolveSkillCadFile(getTowerLibraryDir(), fileName)
      if (!found.ok) throw new AppError(found.message)
      clipboard.writeText(found.filePath)
      return found.filePath
    }
  )

  handle(CHANNELS.app.backupNow, emptySchema, (): Promise<BackupInfo> => backupNow())

  handle(CHANNELS.app.backupList, emptySchema, (): Promise<BackupInfo[]> => listBackups())

  handle(
    CHANNELS.app.backupVerify,
    z.object({ file: z.string().trim().min(1, '请选择要校验的备份').max(400) }),
    (input): Promise<BackupVerifyResult> => verifyBackupFull(input.file)
  )

  handle(CHANNELS.app.pickOffsiteBackupDir, emptySchema, async (): Promise<string | null> => {
    const smokeDir =
      typeof __KELDE_SMOKE__ !== 'undefined' && __KELDE_SMOKE__ ? process.env.KELDE_SMOKE_OFFSITE_DIR : undefined
    if (smokeDir) return smokeDir
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options = {
      title: '选择异盘备份目录（必须与当前备份目录不在同一块磁盘）',
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
    }
    const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return null
    return picked.filePaths[0]
  })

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
      title: '选择新的数据存放文件夹（程序会在其中新建 冷却塔平台数据库 / 冷却塔平台数据 / 冷却塔平台备份 / 冷却塔平台临时）',
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
    }
    // 冒烟构建支持直接指定目标目录以跳过原生文件夹选择框；正式构建编译期消除
    const smokeTarget = typeof __KELDE_SMOKE__ !== 'undefined' && __KELDE_SMOKE__ ? process.env.KELDE_SMOKE_MIGRATE_TARGET : undefined
    const picked = smokeTarget
      ? { canceled: false, filePaths: [smokeTarget] }
      : window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return null
    const previous = getActiveStorageProfile()
    const oldDbPath = previous?.dbPath ?? getDbPath()
    const bootstrapDirOverride = typeof __KELDE_SMOKE__ !== 'undefined' && __KELDE_SMOKE__ ? process.env.KELDE_BOOTSTRAP_DIR : undefined
    const result = await migrateDataLocation(picked.filePaths[0], bootstrapDirOverride)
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

  handle(CHANNELS.app.logTail, z.object({ lines: z.number().int().min(10).max(2000).optional() }), (input): Promise<AppLogTail> =>
    readLogTail(input.lines ?? 200)
  )

  handle(CHANNELS.app.auditStatus, emptySchema, async (): Promise<AuditStatus> => getAuditStatus())

  handle(CHANNELS.app.openPath, z.string().trim().min(1, '路径不能为空').max(1000), async (absPath): Promise<void> => {
    // 第 10 阶段：只允许打开平台自身必要目录（运行日志、备份目录递归；数据目录仅目录本身）。
    // 不再放行任何数据库登记的历史外部文件路径；历史路径只保留为不可执行归档信息。
    const dataDir = getDataDir()
    const libraryStorageDir = getLibraryStorageDir()
    const target = assertOpenPathAllowed(absPath, {
      recursiveRoots: [getLogDir(), getBackupDir()],
      exactPaths: [dataDir],
      deniedRoots: [
        path.join(libraryStorageDir, '.pending'),
        path.join(libraryStorageDir, '.staging'),
        path.join(dataDir, 'audit', 'pending')
      ]
    })
    try {
      await stat(target)
    } catch {
      throw new AppError('路径不存在或无法访问')
    }
    const failure = await shell.openPath(target)
    if (failure.length > 0) throw new AppError(`打开失败：${failure}`)
  })
}
