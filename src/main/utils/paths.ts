import { app } from 'electron'
import path from 'path'

/** 程序数据总目录：%APPDATA%\CoolingPlatform */
export function getAppDataRoot(): string {
  return app.getPath('userData')
}

/** 数据库目录 */
export function getDataDir(): string {
  return path.join(getAppDataRoot(), 'data')
}

/** 数据库文件 app.db（WAL 模式，同目录还会有 -wal / -shm） */
export function getDbPath(): string {
  return path.join(getDataDir(), 'app.db')
}

/** 备份目录 */
export function getBackupDir(): string {
  return path.join(getAppDataRoot(), 'backups')
}

/** 日志目录 */
export function getLogDir(): string {
  return path.join(getAppDataRoot(), 'logs')
}
