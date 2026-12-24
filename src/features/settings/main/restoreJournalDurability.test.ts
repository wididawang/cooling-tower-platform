import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  root: '',
  dbPath: '',
  dataDir: '',
  backupDir: ''
}))

vi.mock('electron', () => ({ app: { getPath: () => state.root } }))
vi.mock('better-sqlite3', async () => ({
  default: (await import('../../../test/fakeBetterSqlite3')).FakeDatabase
}))
vi.mock('@main/db', () => ({ closeDb: () => undefined }))
vi.mock('@main/db/migrate', () => ({ maxMigrationVersion: async () => 47 }))
vi.mock('@main/utils/logger', () => ({ logger: { info: () => undefined, warn: () => undefined, error: () => undefined } }))
vi.mock('@main/utils/paths', () => ({
  getBackupDir: () => state.backupDir,
  getDbPath: () => state.dbPath,
  getLibraryStorageDir: () => path.join(state.dataDir, 'library')
}))
vi.mock('@features/settings/main/settingsService', () => ({
  getSettings: () => ({}),
  getLegacyPathSettings: () => ({ libraryRoot: '', cadLibraryDir: '' })
}))

import { recoverRestoreTransaction, writeRestoreJournal } from '@features/settings/main/restoreService'
import type { RestoreTransactionJournal } from '@features/settings/main/restoreService'

let dir: string
let journalFile: string
let prevFile: string
let nextFile: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-restore-journal-'))
  state.root = path.join(dir, 'userData')
  state.dbPath = path.join(dir, 'database', 'app.db')
  state.dataDir = path.join(dir, 'data')
  state.backupDir = path.join(dir, 'backups')
  for (const item of [state.root, path.dirname(state.dbPath), state.dataDir, state.backupDir]) {
    mkdirSync(item, { recursive: true })
  }
  journalFile = path.join(state.root, 'restore-transaction.json')
  prevFile = `${journalFile}.prev`
  nextFile = `${journalFile}.next`
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function baseJournal(phase: RestoreTransactionJournal['phase']): RestoreTransactionJournal {
  return {
    version: 1,
    transactionId: `tx-${phase}`,
    backupFile: path.join(state.backupDir, 'app-20261224-000000.db'),
    markerPath: path.join(state.root, 'pending-restore.json'),
    phase,
    dbPath: state.dbPath,
    stagingDbPath: `${state.dbPath}.restoring`,
    retiredDbPath: `${state.dbPath}.old`,
    db: { oldExisted: true, status: 'pending' },
    inbox: null,
    library: null,
    safetyBackupPath: null,
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
}

describe('第 9.1 阶段：恢复事务 journal 原子写入与 .prev 回退', () => {
  it('每次写入都原子替换主文件并保留上一版 .prev；不残留 .next', async () => {
    const journal = baseJournal('staging')
    await writeRestoreJournal(journal)
    expect(existsSync(journalFile)).toBe(true)
    expect(existsSync(prevFile)).toBe(false)

    journal.phase = 'committing'
    await writeRestoreJournal(journal)
    expect(existsSync(nextFile)).toBe(false)
    expect(JSON.parse(readFileSync(prevFile, 'utf8')).phase).toBe('staging')
    expect(JSON.parse(readFileSync(journalFile, 'utf8')).phase).toBe('committing')
    expect(JSON.parse(readFileSync(journalFile, 'utf8')).transactionId).toBe('tx-staging')
  })

  it('写入中断残留半截 .next：主文件仍是完整状态，恢复按主文件继续并清理残留', async () => {
    const journal = baseJournal('staging')
    await writeRestoreJournal(journal)
    // 模拟新状态写到 .next 一半时进程中断
    writeFileSync(nextFile, '{"version":1,"transactionId":"tx-half', 'utf8')
    writeFileSync(journal.stagingDbPath, 'partial-staging-db', 'utf8')

    const result = await recoverRestoreTransaction()
    expect(result).toMatchObject({ kind: 'staging-cleaned' })
    expect(existsSync(journal.stagingDbPath)).toBe(false)
    expect(existsSync(journalFile)).toBe(false)
    expect(existsSync(nextFile)).toBe(false)
  })

  it('主状态文件损坏时回退 .prev 继续判断，回退成功后清理全部状态文件', async () => {
    const journal = baseJournal('staging')
    await writeRestoreJournal(journal)
    journal.phase = 'committing'
    await writeRestoreJournal(journal)
    // 主文件被截断成半截 JSON（例如外部中断导致的损坏）
    writeFileSync(journalFile, '{"version":1,"transactionId":"tx-committ', 'utf8')
    writeFileSync(journal.stagingDbPath, 'partial-staging-db', 'utf8')

    const result = await recoverRestoreTransaction()
    expect(result).toMatchObject({ kind: 'staging-cleaned' })
    expect(existsSync(journalFile)).toBe(false)
    expect(existsSync(prevFile)).toBe(false)
    expect(existsSync(journal.stagingDbPath)).toBe(false)
  })

  it('主文件缺失（替换中断）但 .prev 完整时，按上一版状态恢复', async () => {
    const journal = baseJournal('staging')
    await writeRestoreJournal(journal)
    journal.phase = 'committing'
    await writeRestoreJournal(journal)
    rmSync(journalFile, { force: true })
    writeFileSync(journal.stagingDbPath, 'partial-staging-db', 'utf8')

    const result = await recoverRestoreTransaction()
    expect(result).toMatchObject({ kind: 'staging-cleaned' })
    expect(existsSync(journal.stagingDbPath)).toBe(false)
    expect(existsSync(prevFile)).toBe(false)
  })

  it('主文件和 .prev 都损坏：拒绝自动恢复、不覆盖任何现有数据、保留坏文件现场', async () => {
    mkdirSync(path.dirname(state.dbPath), { recursive: true })
    writeFileSync(state.dbPath, 'existing-db-content', 'utf8')
    const stagingDbPath = `${state.dbPath}.restoring`
    writeFileSync(stagingDbPath, 'staged-db', 'utf8')
    writeFileSync(journalFile, '{"version":1,"transactionId":', 'utf8')
    writeFileSync(prevFile, '{"version":1,"broken":true}', 'utf8')

    await expect(recoverRestoreTransaction()).rejects.toThrow(/损坏的恢复事务状态文件/)
    // 坏文件与现有数据原样保留，没有做任何自动覆盖或删除
    expect(readFileSync(state.dbPath, 'utf8')).toBe('existing-db-content')
    expect(existsSync(stagingDbPath)).toBe(true)
    expect(readFileSync(journalFile, 'utf8')).toBe('{"version":1,"transactionId":')
    expect(readFileSync(prevFile, 'utf8')).toBe('{"version":1,"broken":true}')
  })

  it('主文件完整时优先使用主文件（不被损坏的 .prev 干扰）', async () => {
    const journal = baseJournal('staging')
    await writeRestoreJournal(journal)
    writeFileSync(prevFile, 'not-json', 'utf8')
    writeFileSync(journal.stagingDbPath, 'partial-staging-db', 'utf8')
    const result = await recoverRestoreTransaction()
    expect(result).toMatchObject({ kind: 'staging-cleaned' })
    expect(existsSync(prevFile)).toBe(false)
  })
})