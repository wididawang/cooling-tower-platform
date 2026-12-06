import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { app } from 'electron'
import Database from 'better-sqlite3'
import type { BackupInspect, BackupSummary, RestoreStatus } from '@shared/types'
import { closeDb } from '@main/db'
import { maxMigrationVersion } from '@main/db/migrate'
import { isInside } from '@main/utils/dir'
import { logger } from '@main/utils/logger'
import { getBackupDir, getDbPath } from '@main/utils/paths'
import { AppError } from '@main/utils/result'
import { stampOf } from '@main/utils/time'

/**
 * 从备份恢复数据。
 *
 * 设计取舍：绝不在运行中替换数据库文件——正在使用的连接、prepared statement 缓存、
 * WAL 文件都会让“热替换”变成随时可能丢数据的操作。所以这里走两步：
 * 1. 界面点「恢复」只校验备份文件、写一个 pending-restore.json 标记；
 * 2. 下次启动、`initDb()` 之前，在主进程还没打开任何连接时做文件级替换。
 * 替换前一定先把当前库 VACUUM INTO 成 `app-<时间>-pre-restore.db`，恢复错了还能再恢复回来。
 */

const BACKUP_FILE_PATTERN = /^app-\d{8}-\d{6}(-pre-restore)?\.db$/

function markerPath(): string {
  return path.join(app.getPath('userData'), 'pending-restore.json')
}

async function readMarker(): Promise<RestoreStatus | null> {
  try {
    const raw = await readFile(markerPath(), 'utf8')
    const parsed = JSON.parse(raw) as Partial<RestoreStatus>
    if (!parsed.file || typeof parsed.file !== 'string') return null
    return {
      file: parsed.file,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : '',
      requestedAt: typeof parsed.requestedAt === 'string' ? parsed.requestedAt : ''
    }
  } catch {
    return null
  }
}

/** 校验：只认备份目录里、平台自己命名的、能被 SQLite 打开且带迁移表的文件 */
async function verifyBackupFile(file: string): Promise<BackupInspect> {
  const resolved = path.resolve(file)
  const backupRoot = path.resolve(getBackupDir())
  if (!isInside(backupRoot, resolved) || !BACKUP_FILE_PATTERN.test(path.basename(resolved))) {
    throw new AppError('只能恢复平台自己生成的备份文件')
  }
  let info
  try {
    info = await stat(resolved)
  } catch {
    throw new AppError('备份文件不存在，可能已经被清理了')
  }
  if (!info.isFile() || info.size < 4096) {
    throw new AppError('备份文件不完整（体积过小），换一个再试')
  }
  let probe: Database.Database | null = null
  let summary: BackupSummary = { cards: 0, materials: 0, orders: 0 }
  try {
    probe = new Database(resolved, { readonly: true, fileMustExist: true })
    const integrity = probe.pragma('integrity_check', { simple: true })
    if (integrity !== 'ok') throw new Error(`integrity_check = ${String(integrity)}`)
    const row = probe.prepare('SELECT coalesce(max(version), 0) AS v FROM schema_migrations').get() as {
      v: number
    }
    // 备份比当前程序还新，说明是降级恢复：表结构可能多出当前代码不认识的列，宁可拒绝
    const codeVersion = await maxMigrationVersion()
    if (row.v > codeVersion) {
      logger.warn(`备份数据版本 v${row.v} 高于当前程序 v${codeVersion}：${resolved}`)
      throw new AppError(`这个备份来自更新版本的平台（数据版本 v${row.v}），当前程序只到 v${codeVersion}，请先升级程序再恢复`)
    }
    summary = {
      cards: countRows(probe, 'SELECT count(*) AS n FROM material_cards WHERE deleted_at IS NULL'),
      materials: countRows(probe, 'SELECT count(*) AS n FROM materials'),
      orders: countRows(probe, 'SELECT count(*) AS n FROM purchase_orders')
    }
  } catch (error) {
    if (error instanceof AppError) throw error
    logger.warn(`备份文件校验未通过：${resolved}`, error)
    throw new AppError('这个备份文件打不开，或者不是本平台的数据，换一个再试')
  } finally {
    try {
      probe?.close()
    } catch {
      /* 关不掉不影响判断 */
    }
  }
  return { file: resolved, sizeBytes: info.size, summary }
}

/** 老版本备份可能没有某张表，查不到就算 0，不要因此拒绝整份备份 */
function countRows(db: Database.Database, sql: string): number {
  try {
    const row = db.prepare(sql).get() as { n: number } | undefined
    return row?.n ?? 0
  } catch {
    return 0
  }
}

/** 只做检查、不写标记：界面点「恢复」后先把“会回到什么状态”摆给用户看 */
export async function inspectBackup(file: string): Promise<BackupInspect> {
  const verified = await verifyBackupFile(file)
  return { file: verified.file, sizeBytes: verified.sizeBytes, summary: verified.summary }
}

/** 界面确认「恢复」：校验一遍再写标记，真正的替换在下次启动前 */
export async function scheduleRestore(file: string, createdAt = ''): Promise<RestoreStatus> {
  const verified = await verifyBackupFile(file)
  const resolved = verified.file
  const existing = await readMarker()
  if (existing && path.resolve(existing.file) !== resolved) {
    logger.info(`覆盖之前的待恢复标记：${existing.file} → ${resolved}`)
  }
  const status: RestoreStatus = {
    file: resolved,
    sizeBytes: verified.sizeBytes,
    summary: verified.summary,
    createdAt,
    requestedAt: new Date().toISOString()
  }
  await mkdir(path.dirname(markerPath()), { recursive: true })
  await writeFile(markerPath(), JSON.stringify(status, null, 2), 'utf8')
  logger.info(`已安排下次启动时恢复：${resolved}`)
  return status
}

export async function getRestoreStatus(): Promise<RestoreStatus | null> {
  const marker = await readMarker()
  if (!marker) return null
  // 标记里的文件已经没了（比如被清理），顺手把标记也清掉，别让用户对着一个假提示
  if (!existsSync(marker.file)) {
    await rm(markerPath(), { force: true })
    return null
  }
  return marker
}

export async function cancelRestore(): Promise<void> {
  await rm(markerPath(), { force: true })
  logger.info('已取消待执行的数据库恢复')
}

/**
 * 启动前执行：在 initDb() 之前调用。
 * 返回实际恢复的备份文件名；没有待恢复任务时返回 null。
 * 任何一步失败都抛出，由调用方弹框告知，并保证原数据库不被破坏。
 */
export async function applyPendingRestore(): Promise<string | null> {
  const marker = await readMarker()
  if (!marker) return null

  const dbPath = getDbPath()
  const dbDir = path.dirname(dbPath)
  const staging = `${dbPath}.restoring`

  try {
    const target = (await verifyBackupFile(marker.file)).file
    await mkdir(dbDir, { recursive: true })
    await mkdir(getBackupDir(), { recursive: true })
    // 上次中断可能留下半成品，先清掉
    await rm(staging, { force: true })

    // 1) 当前库先留一份安全网。当前库打不开就直接中止，绝不盲目覆盖。
    if (existsSync(dbPath)) {
      const safeFile = path.join(getBackupDir(), `app-${stampOf(new Date())}-pre-restore.db`)
      await rm(safeFile, { force: true })
      const current = new Database(dbPath)
      try {
        current.exec(`VACUUM INTO '${safeFile.replace(/'/g, "''")}'`)
      } catch (error) {
        logger.error('恢复前备份当前数据库失败，已取消恢复', error)
        throw new AppError('当前数据库无法读取，已取消恢复以免丢数据')
      } finally {
        try {
          current.close()
        } catch {
          /* ignore */
        }
      }
      logger.info(`恢复前已备份当前数据库：${safeFile}`)
    }

    // 2) 先完整复制到临时文件，成功后再原子替换，避免“复制一半”把库搞坏
    await copyFile(target, staging)
    closeDb()
    // 3) 旧库先改名留一手，等新库就位再删。中途 rename 失败还能把旧库挪回去，
    //    不能出现「旧库已删、新库没上来」这种既丢数据又报「原库没动」的情况。
    const retired = `${dbPath}.old`
    await rm(retired, { force: true })
    let movedOld = false
    let rollbackOk = true
    if (existsSync(dbPath)) {
      await rename(dbPath, retired)
      movedOld = true
    }
    try {
      await rm(`${dbPath}-wal`, { force: true })
      await rm(`${dbPath}-shm`, { force: true })
      await rename(staging, dbPath)
    } catch (error) {
      if (movedOld) {
        try {
          await rm(dbPath, { force: true })
          await rename(retired, dbPath)
        } catch {
          rollbackOk = false
        }
      }
      // 回滚成功要明确说“原库没动”；回滚也失败则告诉人旧库在哪，别再给一句让人放心的假话
      if (error instanceof AppError) throw error
      throw new AppError(
        rollbackOk
          ? '恢复失败，原数据库已恢复原样，请换一个备份再试'
          : `恢复失败，原数据库暂时留在这里：${retired}；关掉程序后把该文件名改回 app.db 即可`
      )
    }
    await rm(retired, { force: true })
    await rm(markerPath(), { force: true })
    logger.info(`已从备份恢复数据库：${target}`)
    return path.basename(target)
  } catch (error) {
    // 把坏标记挪走，避免每次启动都卡在同一个备份上反复失败
    try {
      await rename(markerPath(), path.join(app.getPath('userData'), `pending-restore.failed-${Date.now()}.json`))
    } catch {
      /* ignore */
    }
    try {
      await rm(staging, { force: true })
    } catch {
      /* ignore */
    }
    if (error instanceof AppError) throw error
    logger.error('从备份恢复数据库失败', error)
    throw new AppError('恢复失败，请换一个备份再试；具体原因记在设置页的「运行日志」里')
  }
}
