import { mkdir, readdir, rename, rm, stat } from 'fs/promises'
import path from 'path'
import Database from 'better-sqlite3'
import { getDb } from '@main/db'
import { getBackupDir } from '@main/utils/paths'
import { AppError } from '@main/utils/result'
import { stampOf } from '@main/utils/time'

const PRE_IMPORT_KEEP = 5

/**
 * 产品 Excel 导入前的强制整库备份（TASK-03）。
 * 使用 SQLite 在线备份接口写 .tmp -> 校验 integrity_check 与 schema 版本 -> 原子改名为 .db。
 * 任何一步失败都抛 AppError，调用方不得继续写入。
 */
export async function createVerifiedImportBackup(): Promise<string> {
  const dir = getBackupDir()
  const stamp = stampOf(new Date())
  const suffix = `${Date.now() % 100000}`
  const finalFile = path.join(dir, `pre-import-${stamp}-${suffix}.db`)
  const tmp = path.join(dir, `pre-import-${stamp}-${suffix}.db.tmp`)
  let renamed = false
  try {
    await mkdir(dir, { recursive: true })
    const db = getDb() as unknown as { backup?: (file: string) => Promise<unknown> }
    if (typeof db.backup !== 'function') throw new Error('当前数据库连接不支持在线备份')
    const liveVersion = getDb().prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get() as {
      v: number
    }
    await db.backup(tmp)
    const info = await stat(tmp)
    if (!info.isFile() || info.size <= 0) throw new Error('备份文件为空')

    let probe: Database.Database | null = null
    try {
      probe = new Database(tmp, { readonly: true, fileMustExist: true })
      const integrity = probe.pragma('integrity_check', { simple: true })
      if (integrity !== 'ok') throw new Error(`备份 integrity_check 未通过：${String(integrity)}`)
      const row = probe.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get() as { v: number }
      if (Number(row.v) !== Number(liveVersion.v)) {
        throw new Error(`备份 schema 版本不一致：期望 v${liveVersion.v}，实际 v${row.v}`)
      }
    } finally {
      try {
        probe?.close()
      } catch {
        /* ignore */
      }
    }

    await rename(tmp, finalFile)
    renamed = true
    // 备份校验通过并落盘后，才按保留策略清理旧备份
    try {
      const names = (await readdir(dir)).filter((name) => name.startsWith('pre-import-') && name.endsWith('.db')).sort()
      for (const name of names.slice(0, Math.max(0, names.length - PRE_IMPORT_KEEP))) {
        if (path.join(dir, name) === finalFile) continue
        await rm(path.join(dir, name), { force: true }).catch(() => undefined)
      }
    } catch {
      /* 清理旧备份失败不影响本次导入 */
    }
    return finalFile
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined)
    if (renamed) await rm(finalFile, { force: true }).catch(() => undefined)
    const detail = error instanceof Error ? error.message : String(error)
    throw new AppError(`产品导入前备份失败，已取消导入，原数据没有改动：${detail}`)
  }
}