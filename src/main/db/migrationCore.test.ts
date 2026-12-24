import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrationsWithOptions } from '@main/db/migrationCore'
import type { MigrationFile } from '@main/db/migrationCore'
import { ShimDb } from '../../test/sqliteShim'

let dir: string
let db: ShimDb
let backupDir: string

const V1: MigrationFile = {
  version: 1,
  name: '0001_init.sql',
  sql: 'CREATE TABLE demo_items (id INTEGER PRIMARY KEY, name TEXT NOT NULL);'
}
const V2: MigrationFile = {
  version: 2,
  name: '0002_add_note.sql',
  sql: 'ALTER TABLE demo_items ADD COLUMN note TEXT;'
}

function tableColumns(table: string): string[] {
  return (db.pragma(`table_info('${table}')`) as unknown as { name: string }[]).map((row) => row.name)
}

async function fakeBackup(target: string): Promise<void> {
  // 纯 Node 测试里不用 better-sqlite3 backup，写一个非空文件模拟成功备份
  writeFileSync(target, 'valid-backup-content', 'utf8')
}

async function realSqliteBackup(target: string): Promise<void> {
  const quoted = target.replace(/'/g, "''")
  db.exec(`VACUUM INTO '${quoted}'`)
}

beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-migrate-core-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  backupDir = path.join(dir, 'backups')
  await runMigrationsWithOptions({ db, files: [V1] })
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('TASK-02 migration 前备份与版本保护', () => {
  it('备份抛错时阻断升级，不执行任何 SQL', async () => {
    await expect(
      runMigrationsWithOptions({
        db,
        files: [V1, V2],
        backupDir,
        backup: async () => {
          throw new Error('磁盘已满')
        }
      })
    ).rejects.toThrow(/备份失败/)
    expect(tableColumns('demo_items')).toEqual(['id', 'name'])
    const versions = (db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as unknown as { version: number }[]).map(
      (row) => row.version
    )
    expect(versions).toEqual([1])
    expect(readdirSync(backupDir).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('备份文件为空或校验失败时阻断升级', async () => {
    await expect(
      runMigrationsWithOptions({
        db,
        files: [V1, V2],
        backupDir,
        backup: async (target) => {
          writeFileSync(target, '', 'utf8')
        }
      })
    ).rejects.toThrow(/备份失败/)
    expect(tableColumns('demo_items')).toEqual(['id', 'name'])

    await expect(
      runMigrationsWithOptions({
        db,
        files: [V1, V2],
        backupDir,
        backup: fakeBackup,
        validateBackup: async () => {
          throw new Error('integrity_check 未通过')
        }
      })
    ).rejects.toThrow(/备份失败/)
    expect(tableColumns('demo_items')).toEqual(['id', 'name'])
  })

  it('备份并校验通过后才执行迁移，生成正式备份文件并清理 tmp', async () => {
    let receivedVersion = -1
    const ran = await runMigrationsWithOptions({
      db,
      files: [V1, V2],
      backupDir,
      backup: fakeBackup,
      validateBackup: async (_file, expectedVersion) => {
        receivedVersion = expectedVersion
      },
      now: () => new Date('2026-12-18T01:02:03Z')
    })
    expect(ran).toEqual(['0002_add_note.sql'])
    expect(receivedVersion).toBe(1)
    expect(tableColumns('demo_items')).toEqual(['id', 'name', 'note'])
    const backups = readdirSync(backupDir).filter((name) => name.endsWith('.db'))
    expect(backups).toHaveLength(1)
    expect(backups[0]).toMatch(/^pre-migrate-v1-/)
    expect(statSync(path.join(backupDir, backups[0]!)).size).toBeGreaterThan(0)
  })

  it('数据库版本高于当前程序支持版本时拒绝打开', async () => {
    db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      99,
      '0099_future.sql',
      new Date().toISOString()
    )
    await expect(runMigrationsWithOptions({ db, files: [V1, V2], backupDir, backup: fakeBackup })).rejects.toThrow(
      /高于当前程序支持的版本/
    )
    expect(tableColumns('demo_items')).toEqual(['id', 'name'])
  })
})

describe('V1.16 O1 迁移整批原子化与前置校验', () => {
  function appliedVersions(): number[] {
    return (db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as unknown as { version: number }[]).map(
      (row) => Number(row.version)
    )
  }

  it('重复版本号在写入和备份前被拒绝', async () => {
    let backedUp = false
    await expect(
      runMigrationsWithOptions({
        db,
        files: [V1, V2, { ...V2, name: '0002_duplicate.sql' }],
        backupDir,
        backup: async (target) => {
          backedUp = true
          await fakeBackup(target)
        }
      })
    ).rejects.toThrow(/版本重复.*v2/)
    expect(backedUp).toBe(false)
    expect(appliedVersions()).toEqual([1])
    expect(tableColumns('demo_items')).toEqual(['id', 'name'])
  })

  it('缺号与非正版本号在写入前被拒绝', async () => {
    let backedUp = false
    await expect(
      runMigrationsWithOptions({
        db,
        files: [V1, { version: 3, name: '0003_bad.sql', sql: 'CREATE TABLE demo_v3 (id INTEGER PRIMARY KEY);' }],
        backupDir,
        backup: async (target) => {
          backedUp = true
          await fakeBackup(target)
        }
      })
    ).rejects.toThrow(/缺少 v2/)
    expect(backedUp).toBe(false)
    expect(appliedVersions()).toEqual([1])
    expect(tableColumns('demo_items')).toEqual(['id', 'name'])

    await expect(
      runMigrationsWithOptions({
        db,
        files: [{ version: 0, name: '0000_zero.sql', sql: 'CREATE TABLE demo_zero (id INTEGER);' }],
        backupDir,
        backup: fakeBackup
      })
    ).rejects.toThrow(/版本号不合法/)
    expect(appliedVersions()).toEqual([1])
  })

  it('v2 成功、v3 报错时整批回滚，v1 数据与备份完好且不写成功日志', async () => {
    db.prepare('INSERT INTO demo_items (id, name) VALUES (1, ?)').run('keep-me')
    const logs: string[] = []
    const v3: MigrationFile = {
      version: 3,
      name: '0003_broken.sql',
      sql: 'CREATE TABLE demo_v3 (id INTEGER PRIMARY KEY); INSERT INTO missing_table (id) VALUES (1);'
    }
    await expect(
      runMigrationsWithOptions({
        db,
        files: [V1, V2, v3],
        backupDir,
        backup: realSqliteBackup,
        onLog: (message) => logs.push(message)
      })
    ).rejects.toThrow(/0003_broken\.sql/)
    expect(appliedVersions()).toEqual([1])
    expect(tableColumns('demo_items')).toEqual(['id', 'name'])
    const v3Table = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'demo_v3'")
      .get() as unknown
    expect(v3Table).toBeUndefined()
    expect(db.prepare('SELECT name FROM demo_items WHERE id = 1').get()).toMatchObject({ name: 'keep-me' })
    expect(logs.some((line) => line.includes('已执行'))).toBe(false)

    const backups = readdirSync(backupDir).filter((name) => name.endsWith('.db'))
    expect(backups).toHaveLength(1)
    const backupFile = path.join(backupDir, backups[0]!)
    expect(statSync(backupFile).size).toBeGreaterThan(0)
    const probe = new ShimDb(backupFile)
    try {
      expect(probe.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }])
      expect(probe.prepare('SELECT version FROM schema_migrations').all()).toMatchObject([{ version: 1 }])
    } finally {
      probe.close()
    }
  })

  it('提交前完整性检查失败时整批回滚，旧结构与 migration 版本保持不变', async () => {
    const failingDb = {
      exec: (sql: string) => db.exec(sql),
      prepare: (sql: string) => db.prepare(sql),
      transaction: <T,>(fn: () => T) => db.transaction(fn),
      pragma: (text: string) =>
        text === 'integrity_check' ? [{ integrity_check: 'corrupted' }] : db.pragma(text)
    }
    await expect(
      runMigrationsWithOptions({
        db: failingDb,
        files: [V1, V2],
        backupDir: path.join(dir, 'backups-integrity-fail'),
        backup: fakeBackup
      })
    ).rejects.toThrow(/迁移后完整性检查未通过/)
    const versions = (db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as unknown as { version: number }[]).map(
      (row) => Number(row.version)
    )
    expect(versions).toEqual([1])
    expect(tableColumns('demo_items')).toEqual(['id', 'name'])
  })

  it('含 BEGIN 的失败夹具报错可定位到文件名且整批回滚', async () => {
    const v3: MigrationFile = {
      version: 3,
      name: '0003_with_begin.sql',
      sql: 'BEGIN; CREATE TABLE demo_v3 (id INTEGER PRIMARY KEY); COMMIT;'
    }
    await expect(
      runMigrationsWithOptions({ db, files: [V1, V2, v3], backupDir, backup: fakeBackup })
    ).rejects.toThrow(/0003_with_begin\.sql/)
    expect(appliedVersions()).toEqual([1])
    expect(tableColumns('demo_items')).toEqual(['id', 'name'])
  })

  it('新库一次执行多个迁移全部成功，记录数与文件数一致', async () => {
    const fresh = new ShimDb(path.join(dir, 'fresh.db'))
    try {
      const v3: MigrationFile = {
        version: 3,
        name: '0003_demo_table.sql',
        sql: 'CREATE TABLE demo_v3 (id INTEGER PRIMARY KEY);'
      }
      const ran = await runMigrationsWithOptions({ db: fresh, files: [V1, V2, v3] })
      expect(ran).toEqual(['0001_init.sql', '0002_add_note.sql', '0003_demo_table.sql'])
      const rows = fresh.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as unknown as {
        version: number
      }[]
      expect(rows.map((row) => Number(row.version))).toEqual([1, 2, 3])
      expect(rows).toHaveLength(ran.length)
    } finally {
      fresh.close()
    }
  })
})