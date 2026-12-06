import { mkdir } from 'fs/promises'
import path from 'path'
import Database from 'better-sqlite3'
import { runMigrations } from '@main/db/migrate'
import { getDbPath } from '@main/utils/paths'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'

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
    // 迁移失败就把连接关掉，别把坏库文件一直锁着（下次打开会报 database is locked）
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
  if (!instance) throw new AppError('数据库尚未初始化')
  return instance
}

export function closeDb(): void {
  if (!instance) return
  instance.close()
  instance = null
}
