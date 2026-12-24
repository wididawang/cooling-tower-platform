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
vi.mock('@main/utils/logger', () => ({ logger: { info: () => {}, warn: () => {}, error: () => {} } }))
vi.mock('@main/utils/paths', () => ({
  getBackupDir: () => state.backupDir,
  getDbPath: () => state.dbPath,
  getLibraryStorageDir: () => path.join(state.dataDir, 'library')
}))
vi.mock('@features/settings/main/settingsService', () => ({
  getSettings: () => ({}),
  getLegacyPathSettings: () => ({ libraryRoot: '', cadLibraryDir: '' })
}))

import { recoverRestoreTransaction } from '@features/settings/main/restoreService'
import type { RestoreTransactionJournal } from '@features/settings/main/restoreService'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-restore-recovery-'))
  state.root = path.join(dir, 'userData')
  state.dbPath = path.join(dir, 'database', 'app.db')
  state.dataDir = path.join(dir, 'data')
  state.backupDir = path.join(dir, 'backups')
  mkdirSync(state.root, { recursive: true })
  mkdirSync(path.dirname(state.dbPath), { recursive: true })
  mkdirSync(state.dataDir, { recursive: true })
  mkdirSync(state.backupDir, { recursive: true })
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function writeJournal(journal: RestoreTransactionJournal): void {
  writeFileSync(path.join(state.root, 'restore-transaction.json'), JSON.stringify(journal, null, 2), 'utf8')
}

function baseJournal(): RestoreTransactionJournal {
  const inboxStaging = path.join(state.root, '.inbox-restore-tx')
  const inboxKept = path.join(state.root, 'inbox-files.pre-restore-tx')
  const inboxCurrent = path.join(state.root, 'inbox-files')
  return {
    version: 1,
    transactionId: 'tx-ambiguous',
    backupFile: path.join(state.backupDir, 'app-20261223-000000.db'),
    markerPath: path.join(state.root, 'pending-restore.json'),
    phase: 'committing',
    dbPath: state.dbPath,
    stagingDbPath: `${state.dbPath}.restoring`,
    retiredDbPath: `${state.dbPath}.old`,
    db: { oldExisted: true, status: 'old-moved' },
    inbox: { stagingDir: inboxStaging, currentDir: inboxCurrent, keptDir: inboxKept, oldExisted: true, status: 'old-moved' },
    library: null,
    safetyBackupPath: null,
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
}

describe('第 9 阶段任务 B：恢复事务状态不明确时禁止自动覆盖', () => {
  it('旧数据库既不在正式路径也不在 retired 路径：返回 ambiguous，不改动任何现有目录/日志文件', async () => {
    const journal = baseJournal()
    writeJournal(journal)
    writeFileSync(journal.markerPath, '{"file":"x"}', 'utf8')
    // 当前 inbox 保持旧数据，但数据库文件缺失，状态无法判断
    mkdirSync(journal.inbox!.currentDir, { recursive: true })
    writeFileSync(path.join(journal.inbox!.currentDir, 'old.txt'), 'old-inbox', 'utf8')
    const result = await recoverRestoreTransaction()
    expect(result).toMatchObject({ kind: 'ambiguous' })
    expect(existsSync(journal.markerPath)).toBe(true)
    expect(existsSync(path.join(state.root, 'restore-transaction.json'))).toBe(true)
    expect(readFileSync(path.join(journal.inbox!.currentDir, 'old.txt'), 'utf8')).toBe('old-inbox')
    expect(existsSync(state.dbPath)).toBe(false)
    expect(existsSync(journal.retiredDbPath)).toBe(false)
  })

  it('修复后的部分切换状态可回滚：数据库恢复为旧数据、附件保持旧目录并归档事务状态', async () => {
    const journal = baseJournal()
    journal.inbox!.status = 'pending'
    writeJournal(journal)
    writeFileSync(journal.markerPath, '{"file":"x"}', 'utf8')
    writeFileSync(journal.retiredDbPath, 'old-db', 'utf8')
    writeFileSync(state.dbPath, 'new-db', 'utf8')
    mkdirSync(journal.inbox!.currentDir, { recursive: true })
    writeFileSync(path.join(journal.inbox!.currentDir, 'old.txt'), 'old-inbox', 'utf8')
    mkdirSync(journal.inbox!.stagingDir, { recursive: true })
    writeFileSync(path.join(journal.inbox!.stagingDir, 'new.txt'), 'new-inbox', 'utf8')
    const result = await recoverRestoreTransaction()
    expect(result).toMatchObject({ kind: 'rolled-back' })
    expect(readFileSync(state.dbPath, 'utf8')).toBe('old-db')
    expect(readFileSync(path.join(journal.inbox!.currentDir, 'old.txt'), 'utf8')).toBe('old-inbox')
    expect(existsSync(journal.inbox!.stagingDir)).toBe(false)
    expect(existsSync(journal.markerPath)).toBe(false)
    expect(existsSync(path.join(state.root, 'restore-transaction.json'))).toBe(false)
  })
})