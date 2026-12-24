import Database from 'better-sqlite3'
import type { DbInspectResult } from '@main/storage/storageProfile'

/** 只读查看一个数据库文件：schema 版本 + 关键表记录数，用于双库并存时给用户提供判断依据 */
export function inspectDbFile(file: string): DbInspectResult | null {
  let db: Database.Database | null = null
  try {
    db = new Database(file, { readonly: true, fileMustExist: true, timeout: 2000 })
    let schemaVersion = 0
    try {
      const row = db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get() as { v: number }
      schemaVersion = Number(row.v)
    } catch {
      schemaVersion = 0
    }
    const count = (table: string): number => {
      try {
        const row = db?.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number } | undefined
        return Number(row?.n ?? 0)
      } catch {
        return 0
      }
    }
    return {
      schemaVersion,
      counts: {
        projects: count('projects'),
        purchaseOrders: count('purchase_orders'),
        libraryFiles: count('library_files') + count('legacy_library_files'),
        coolingProducts: count('cooling_products')
      }
    }
  } catch {
    return null
  } finally {
    try {
      db?.close()
    } catch {
      /* ignore */
    }
  }
}