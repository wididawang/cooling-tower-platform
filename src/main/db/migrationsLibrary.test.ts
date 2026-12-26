import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyMigrationBatch,
  ensureSchemaMigrationsTable,
  readAppliedVersions,
  runMigrationsWithOptions,
  validateMigrationFiles
} from '@main/db/migrationCore'
import type { MigrationFile } from '@main/db/migrationCore'
import { MIGRATIONS_DIR } from '../../test/migrateForTest'
import { ShimDb } from '../../test/sqliteShim'

const MIGRATION_PATTERN = /^(\d+)_[A-Za-z0-9_-]+\.sql$/

function loadAllMigrationFiles(): MigrationFile[] {
  const files: MigrationFile[] = []
  for (const name of readdirSync(MIGRATIONS_DIR)) {
    const matched = MIGRATION_PATTERN.exec(name)
    if (!matched) continue
    const version = Number.parseInt(matched[1] ?? '', 10)
    if (!Number.isInteger(version)) continue
    files.push({ version, name, sql: readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8') })
  }
  return validateMigrationFiles(files)
}

function applyUpTo(db: ShimDb, maxVersion: number): void {
  const all = loadAllMigrationFiles().filter((file) => file.version <= maxVersion)
  ensureSchemaMigrationsTable(db)
  const applied = readAppliedVersions(db)
  applyMigrationBatch(
    db,
    all.filter((file) => !applied.has(file.version))
  )
}

function seedLegacyLibrary(db: ShimDb): void {
  const now = new Date().toISOString()
  const insertFile = db.prepare(
    `INSERT INTO library_files (path, dir, name, ext, size_bytes, modified_at, scanned_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
  insertFile.run('G:\\lc\\旧资料\\a.pdf', 'G:\\lc\\旧资料', 'a.pdf', 'pdf', 123, now, now)
  insertFile.run('G:\\lc\\旧资料\\b.dwg', 'G:\\lc\\旧资料', 'b.dwg', 'dwg', 456, now, now)
  const insertDir = db.prepare(
    `INSERT INTO library_dirs (path, generation_id, parent, name, direct_files, total_files, total_bytes)
     VALUES (?, 0, ?, ?, ?, ?, ?)`
  )
  insertDir.run('G:\\lc\\旧资料', 'G:\\lc', '旧资料', 2, 2, 579)
  const insertGen = db.prepare(
    `INSERT INTO library_scan_generations (status, started_at, finished_at, file_count, dir_count)
     VALUES ('active', ?, ?, 2, 1)`
  )
  insertGen.run(now, now)
}

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-migrate-library-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
})

afterEach(() => {
  try {
    db.close()
  } catch {
    /* ignore */
  }
  rmSync(dir, { recursive: true, force: true })
})

describe('0042 独立资料库迁移', () => {
  it('旧 library_* 归档为 legacy_*，行数一致，新建资料库表结构完整', () => {
    applyUpTo(db, 41)
    seedLegacyLibrary(db)
    const before = {
      files: Number((db.prepare('SELECT COUNT(*) AS n FROM library_files').get() as { n: number }).n),
      dirs: Number((db.prepare('SELECT COUNT(*) AS n FROM library_dirs').get() as { n: number }).n),
      gens: Number((db.prepare('SELECT COUNT(*) AS n FROM library_scan_generations').get() as { n: number }).n)
    }
    expect(before).toEqual({ files: 2, dirs: 1, gens: 1 })

    const ran = applyMigrationBatch(
      db,
      loadAllMigrationFiles().filter((file) => file.version === 42)
    )
    expect(ran).toEqual(['0042_library_module.sql'])

    expect(Number((db.prepare('SELECT COUNT(*) AS n FROM legacy_library_files').get() as { n: number }).n)).toBe(2)
    expect(Number((db.prepare('SELECT COUNT(*) AS n FROM legacy_library_dirs').get() as { n: number }).n)).toBe(1)
    expect(
      Number((db.prepare('SELECT COUNT(*) AS n FROM legacy_library_scan_generations').get() as { n: number }).n)
    ).toBe(1)
    expect(
      (db.prepare('SELECT path FROM legacy_library_files ORDER BY path').all() as { path: string }[]).map((row) => row.path)
    ).toEqual(['G:\\lc\\旧资料\\a.pdf', 'G:\\lc\\旧资料\\b.dwg'])
    expect(Number((db.prepare('SELECT COUNT(*) AS n FROM library_files').get() as { n: number }).n)).toBe(0)

    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((row) => row.name)
    expect(tables).toEqual(
      expect.arrayContaining([
        'library_folders',
        'library_files',
        'library_file_versions',
        'library_file_contents',
        'project_library_bindings',
        'legacy_library_files',
        'legacy_library_dirs',
        'legacy_library_scan_generations'
      ])
    )
    const oldTables = tables.filter((name) => ['library_dirs', 'library_scan_generations'].includes(name))
    expect(oldTables).toEqual([])

    const columnsOf = (table: string): string[] =>
      (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name)
    expect(columnsOf('library_files')).toEqual(
      expect.arrayContaining(['folder_id', 'name', 'extension', 'mime_type', 'file_size', 'checksum', 'storage_key'])
    )
    expect(columnsOf('library_files')).not.toContain('path')
    expect(columnsOf('project_library_bindings')).toEqual([
      'id',
      'project_id',
      'folder_id',
      'include_subfolders',
      'created_at'
    ])
  })

  it('旧库升级前会自动生成 pre-migrate-v41 备份，备份里保留旧 library_files 数据', async () => {
    applyUpTo(db, 41)
    seedLegacyLibrary(db)
    const backupDir = path.join(dir, 'backups')
    const ran = await runMigrationsWithOptions({
      db,
      files: loadAllMigrationFiles(),
      backupDir,
      backup: async (target) => {
        db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`)
      },
      now: () => new Date('2026-12-23T08:00:00Z')
    })
    expect(ran).toEqual([
      '0042_library_module.sql',
      '0043_library_parse_tasks.sql',
      '0044_library_usage_snapshots.sql',
      '0045_library_search_fts.sql',
      '0046_library_import_jobs.sql',
      '0047_library_search_ids.sql',
      '0048_drop_configurations.sql',
      '0049_material_import_review.sql'
    ])
    const backups = readdirSync(backupDir).filter((name) => /^pre-migrate-v41-.*\.db$/.test(name))
    expect(backups).toHaveLength(1)
    const probe = new ShimDb(path.join(backupDir, backups[0]!))
    try {
      const maxVersion = probe.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number }
      expect(Number(maxVersion.v)).toBe(41)
      const legacy = probe.prepare('SELECT COUNT(*) AS n FROM library_files').get() as { n: number }
      expect(Number(legacy.n)).toBe(2)
    } finally {
      probe.close()
    }
    expect(Number((db.prepare('SELECT COUNT(*) AS n FROM legacy_library_files').get() as { n: number }).n)).toBe(2)
  })

  it('0042 迁移中途失败时整批回滚：旧 library_files 原名原数据还在，legacy_* 与新表都不留', async () => {
    applyUpTo(db, 41)
    seedLegacyLibrary(db)
    const files = loadAllMigrationFiles()
    const broken = files.map((file) =>
      file.version === 42
        ? {
            ...file,
            sql: `${file.sql}\nINSERT INTO definitely_missing_table_0042 (id) VALUES ('boom');`
          }
        : file
    )
    await expect(
      runMigrationsWithOptions({
        db,
        files: broken,
        backupDir: path.join(dir, 'backups-rollback'),
        backup: async (target) => {
          db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`)
        }
      })
    ).rejects.toThrow(/0042_library_module\.sql/)
    const versions = (db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as { version: number }[]).map(
      (row) => Number(row.version)
    )
    expect(Math.max(...versions)).toBe(41)
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((row) => row.name)
    expect(tables).toContain('library_files')
    expect(tables).toContain('library_dirs')
    expect(tables).toContain('library_scan_generations')
    expect(tables).not.toContain('legacy_library_files')
    expect(tables).not.toContain('library_folders')
    const columns = (db.prepare('PRAGMA table_info(library_files)').all() as { name: string }[]).map((row) => row.name)
    expect(columns).toContain('path')
    expect(Number((db.prepare('SELECT COUNT(*) AS n FROM library_files').get() as { n: number }).n)).toBe(2)
  })
})

describe('0042 迁移文件备份安全', () => {
  it('没有待执行迁移时不重复备份', async () => {
    applyUpTo(db, 49)
    const backupDir = path.join(dir, 'backups-noop')
    const ran = await runMigrationsWithOptions({ db, files: loadAllMigrationFiles(), backupDir })
    expect(ran).toEqual([])
    expect(existsSync(backupDir)).toBe(false)
  })
})

describe('0043 资料库解析任务持久化迁移', () => {
  it('旧解析状态 ready 转为 completed，绑定到对应版本，旧记录一条不丢', () => {
    applyUpTo(db, 42)
    const now = '2026-12-23T08:00:00.000Z'
    db.prepare(
      `INSERT INTO library_folders (id, parent_id, name, created_at, updated_at, deleted_at)
       VALUES ('folder-1', NULL, '旧资料', ?, ?, NULL)`
    ).run(now, now)
    db.prepare(
      `INSERT INTO library_files (id, folder_id, name, extension, mime_type, file_size, checksum, storage_key, created_at, updated_at, deleted_at)
       VALUES ('file-1', 'folder-1', '方案.pdf', 'pdf', 'application/pdf', 12, ?, 'files/file-1/v1.pdf', ?, ?, NULL)`
    ).run('a'.repeat(64), now, now)
    db.prepare(
      `INSERT INTO library_files (id, folder_id, name, extension, mime_type, file_size, checksum, storage_key, created_at, updated_at, deleted_at)
       VALUES ('file-2', 'folder-1', '备注.txt', 'txt', 'text/plain', 3, ?, 'files/file-2/v1.txt', ?, ?, NULL)`
    ).run('b'.repeat(64), now, now)
    db.prepare(
      `INSERT INTO library_file_versions (id, file_id, version_number, checksum, storage_key, file_size, created_at)
       VALUES ('version-1', 'file-1', 1, ?, 'files/file-1/v1.pdf', 12, ?)`
    ).run('a'.repeat(64), now)
    db.prepare(
      `INSERT INTO library_file_versions (id, file_id, version_number, checksum, storage_key, file_size, created_at)
       VALUES ('version-2', 'file-2', 1, ?, 'files/file-2/v1.txt', 3, ?)`
    ).run('b'.repeat(64), now)
    db.prepare(
      `INSERT INTO library_file_contents (file_id, checksum, status, parser, derived_key, char_count, error_message, parsed_at, updated_at)
       VALUES ('file-1', ?, 'ready', 'pdf', 'derived/file-1.txt', 42, NULL, ?, ?)`
    ).run('a'.repeat(64), now, now)
    db.prepare(
      `INSERT INTO library_file_contents (file_id, checksum, status, parser, derived_key, char_count, error_message, parsed_at, updated_at)
       VALUES ('file-2', ?, 'pending', NULL, NULL, NULL, NULL, NULL, ?)`
    ).run('b'.repeat(64), now)

    const ran = applyMigrationBatch(
      db,
      loadAllMigrationFiles().filter((file) => file.version === 43)
    )
    expect(ran).toEqual(['0043_library_parse_tasks.sql'])

    const rows = db
      .prepare('SELECT * FROM library_file_contents ORDER BY file_id')
      .all() as unknown as Record<string, unknown>[]
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      file_id: 'file-1',
      file_version_id: 'version-1',
      version_number: 1,
      checksum: 'a'.repeat(64),
      status: 'completed',
      parser: 'pdf',
      derived_key: 'derived/file-1.txt',
      char_count: 42,
      attempt_count: 1,
      completed_at: now,
      parsed_at: now
    })
    expect(rows[1]).toMatchObject({
      file_id: 'file-2',
      file_version_id: 'version-2',
      version_number: 1,
      status: 'pending',
      attempt_count: 0,
      completed_at: null
    })
    // 新 CHECK 允许 processing
    db.prepare("UPDATE library_file_contents SET status = 'processing' WHERE file_id = 'file-2'").run()
    expect(() =>
      db.prepare("UPDATE library_file_contents SET status = 'ready' WHERE file_id = 'file-2'").run()
    ).toThrow(/CHECK/)
  })
})

describe('0044 业务资料使用快照迁移', () => {
  function seedExistingOrder(): void {
    const now = '2026-12-23T08:00:00.000Z'
    db.prepare(
      `INSERT INTO customer_orders (id, customer_name, note, status, tower_qty, configuration_id, created_at, updated_at)
       VALUES ('legacy-order-1', '旧客户', '旧订单', 'confirmed', 2, 'cfg-legacy', ?, ?)`
    ).run(now, now)
    db.prepare(
      `INSERT INTO order_snapshots (id, order_id, configuration_id, calculation_snapshot_json, library_version, created_at)
       VALUES ('legacy-snapshot-1', 'legacy-order-1', 'cfg-legacy', '{}', '4.0 / schema v43', ?)`
    ).run(now)
  }

  it('v43 旧库升级到 v44：订单与快照数据一条不丢，新表可用且旧数据不受影响', () => {
    applyUpTo(db, 43)
    seedExistingOrder()
    const beforeOrders = db.prepare('SELECT * FROM customer_orders ORDER BY id').all()
    const beforeSnapshots = db.prepare('SELECT * FROM order_snapshots ORDER BY id').all()

    const ran = applyMigrationBatch(
      db,
      loadAllMigrationFiles().filter((file) => file.version === 44)
    )
    expect(ran).toEqual(['0044_library_usage_snapshots.sql'])
    expect(db.prepare('SELECT * FROM customer_orders ORDER BY id').all()).toEqual(beforeOrders)
    expect(db.prepare('SELECT * FROM order_snapshots ORDER BY id').all()).toEqual(beforeSnapshots)

    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((row) => row.name)
    expect(tables).toEqual(expect.arrayContaining(['scheme_generations', 'library_usage_refs']))
    const columnsOf = (table: string): string[] =>
      (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name)
    expect(columnsOf('library_usage_refs')).toEqual(
      expect.arrayContaining([
        'business_type',
        'business_id',
        'configuration_id',
        'file_id',
        'file_version_id',
        'version_number',
        'file_name',
        'checksum',
        'parse_status',
        'content_used',
        'used_at'
      ])
    )
    expect(Number((db.prepare('SELECT COUNT(*) AS n FROM scheme_generations').get() as { n: number }).n)).toBe(0)
    expect(Number((db.prepare('SELECT COUNT(*) AS n FROM library_usage_refs').get() as { n: number }).n)).toBe(0)
  })

  it('0044 中途失败整批回滚：旧订单保留，schema 仍停在 v43，不留下新表', async () => {
    applyUpTo(db, 43)
    seedExistingOrder()
    const broken = loadAllMigrationFiles().map((file) =>
      file.version === 44
        ? {
            ...file,
            sql: `${file.sql}\nINSERT INTO definitely_missing_table_0044 (id) VALUES ('boom');`
          }
        : file
    )
    await expect(
      runMigrationsWithOptions({
        db,
        files: broken,
        backupDir: path.join(dir, 'backups-rollback-44'),
        backup: async (target) => {
          db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`)
        }
      })
    ).rejects.toThrow(/0044_library_usage_snapshots\.sql/)
    const versions = readAppliedVersions(db)
    expect(Math.max(...versions)).toBe(43)
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((row) => row.name)
    expect(tables).not.toContain('scheme_generations')
    expect(tables).not.toContain('library_usage_refs')
    expect(Number((db.prepare('SELECT COUNT(*) AS n FROM customer_orders').get() as { n: number }).n)).toBe(1)
    expect(
      (db.prepare('SELECT id FROM customer_orders').get() as { id: string }).id
    ).toBe('legacy-order-1')
  })
})