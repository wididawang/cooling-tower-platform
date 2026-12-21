import { mkdir } from 'fs/promises'
import path from 'path'
import Database from 'better-sqlite3'
import { runMigrations } from '@main/db/migrate'
import { getDbPath } from '@main/utils/paths'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'
import { assertNotFatal } from '@main/utils/fatalState'

let instance: Database.Database | null = null

/** 打开（或复用）数据库，启动阶段只调用一次 */
export async function initDb(): Promise<Database.Database> {
  if (instance) return instance
  const file = getDbPath()
  await mkdir(path.dirname(file), { recursive: true })
  const db = new Database(file)
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = NORMAL')
    db.pragma('foreign_keys = ON')
    db.pragma('busy_timeout = 5000')
    await runMigrations(db)
  } catch (error) {
    // 迁移/备份失败就把连接关掉，原库保持原样，别把数据库文件一直锁着
    try {
      db.close()
    } catch {
      /* 关不掉也没别的办法 */
    }
    throw error
  }
  instance = db
  logger.info(`数据库已就绪：${file}`)
  return db
}

export function getDb(): Database.Database {
  assertNotFatal()
  if (!instance) throw new AppError('数据库尚未初始化')
  return instance
}

export function closeDb(): void {
  if (!instance) return
  try {
    instance.close()
  } finally {
    instance = null
  }
}

/**
 * 致命故障退出前的收尾：带超时的 WAL checkpoint + close。
 * 超时或失败都吞掉，不能阻塞进程退出。
 */
export async function closeDbGracefully(timeoutMs = 5000): Promise<void> {
  const db = instance
  if (!db) return
  instance = null
  const task = new Promise<void>((resolve) => {
    try {
      try {
        db.pragma('wal_checkpoint(TRUNCATE)')
      } catch {
        /* checkpoint 失败仍尝试 close */
      }
      try {
        db.close()
      } catch {
        /* ignore */
      }
    } finally {
      resolve()
    }
  })
  await Promise.race([
    task,
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, timeoutMs)
      timer.unref?.()
    })
  ])
}