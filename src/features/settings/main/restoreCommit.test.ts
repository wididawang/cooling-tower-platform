import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { rename, rm } from 'fs/promises'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
vi.mock('better-sqlite3', async () => ({
  default: (await import('../../../test/fakeBetterSqlite3')).FakeDatabase
}))
vi.mock('@main/db', () => ({ closeDb: () => undefined }))
vi.mock('@main/db/migrate', () => ({ maxMigrationVersion: async () => 47 }))
vi.mock('@main/utils/logger', () => ({ logger: { info: () => {}, warn: () => {}, error: () => {} } }))
vi.mock('@main/utils/paths', () => ({
  getBackupDir: () => '',
  getDbPath: () => '',
  getLibraryStorageDir: () => ''
}))
vi.mock('@features/settings/main/settingsService', () => ({
  getSettings: () => ({}),
  getLegacyPathSettings: () => ({ libraryRoot: '', cadLibraryDir: '' })
}))

import {
  commitRestoreTransaction,
  RestoreApplyError
} from '@features/settings/main/restoreService'
import type { RestoreCommitFs, RestoreCommitInput } from '@features/settings/main/restoreService'

let root: string
let dbPath: string
let retired: string
let staging: string
let marker: string
let currentInbox: string
let stagingInbox: string
let keptInbox: string

function baseInput(): RestoreCommitInput {
  return {
    dbPath,
    retiredDbPath: retired,
    stagingDbPath: staging,
    markerPath: marker,
    inbox: { stagingDir: stagingInbox, currentDir: currentInbox, keptDir: keptInbox }
  }
}

function baseFs(): RestoreCommitFs {
  return {
    exists: async (target) => existsSync(target),
    rename: (from, to) => rename(from, to),
    rm: (target, options) => rm(target, options)
  }
}

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'kelde-restore-commit-'))
  dbPath = path.join(root, 'database', 'app.db')
  retired = `${dbPath}.old`
  staging = `${dbPath}.restoring`
  marker = path.join(root, 'pending-restore.json')
  currentInbox = path.join(root, 'inbox-files')
  stagingInbox = path.join(root, '.inbox-restore-test')
  keptInbox = path.join(root, 'inbox-files.pre-restore-test')
  mkdirSync(path.dirname(dbPath), { recursive: true })
  writeFileSync(dbPath, 'old-db', 'utf8')
  writeFileSync(staging, 'new-db', 'utf8')
  writeFileSync(marker, '{"file":"app-20261219-000000.db"}', 'utf8')
  mkdirSync(currentInbox, { recursive: true })
  writeFileSync(path.join(currentInbox, 'old.txt'), 'old-attachment', 'utf8')
  mkdirSync(stagingInbox, { recursive: true })
  writeFileSync(path.join(stagingInbox, 'new.txt'), 'new-attachment', 'utf8')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('V1.16 O3 恢复提交编排', () => {
  it('附件切换失败时回滚数据库与附件，清理新库的 -wal/-shm', async () => {
    const fsOps = baseFs()
    const originalRename = fsOps.rename
    fsOps.rename = async (from, to) => {
      if (from === stagingInbox && to === currentInbox) {
        writeFileSync(`${dbPath}-wal`, 'new-wal', 'utf8')
        writeFileSync(`${dbPath}-shm`, 'new-shm', 'utf8')
        throw new Error('附件目录被占用')
      }
      return originalRename(from, to)
    }
    let caught: unknown
    try {
      await commitRestoreTransaction(baseInput(), fsOps)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(RestoreApplyError)
    const failure = caught as RestoreApplyError
    expect(failure.rolledBack).toBe(true)
    expect(failure.message).toContain('已回滚')
    expect(failure.message).toContain('原数据未变')
    expect(failure.message).not.toMatch(/原数据库没有改动|继续用原来的数据启动/)
    expect(readFileSync(dbPath, 'utf8')).toBe('old-db')
    expect(existsSync(retired)).toBe(false)
    expect(existsSync(`${dbPath}-wal`)).toBe(false)
    expect(existsSync(`${dbPath}-shm`)).toBe(false)
    expect(readFileSync(path.join(currentInbox, 'old.txt'), 'utf8')).toBe('old-attachment')
    expect(existsSync(keptInbox)).toBe(false)
    expect(existsSync(marker)).toBe(true)
  })

  it('回滚也失败时保留 retired 旧库路径并明确新库状态', async () => {
    const fsOps = baseFs()
    const originalRename = fsOps.rename
    fsOps.rename = async (from, to) => {
      if (from === stagingInbox && to === currentInbox) throw new Error('附件目录被占用')
      if (from === retired && to === dbPath) throw new Error('旧库文件被占用')
      return originalRename(from, to)
    }
    let caught: unknown
    try {
      await commitRestoreTransaction(baseInput(), fsOps)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(RestoreApplyError)
    const failure = caught as RestoreApplyError
    expect(failure.rolledBack).toBe(false)
    expect(failure.retiredDbPath).toBe(retired)
    expect(failure.message).toContain(retired)
    expect(failure.message).toContain('新数据库已启用')
    expect(failure.message).not.toMatch(/原数据库没有改动|继续用原来的数据启动/)
    expect(readFileSync(dbPath, 'utf8')).toBe('new-db')
    expect(readFileSync(retired, 'utf8')).toBe('old-db')
    expect(readFileSync(path.join(currentInbox, 'old.txt'), 'utf8')).toBe('old-attachment')
    expect(existsSync(marker)).toBe(true)
  })

  it('受管资料库目录切换失败时，数据库、附件和资料库全部回滚，不留半完成状态', async () => {
    const libraryCurrent = path.join(root, 'data', 'library')
    const libraryStaging = path.join(root, '.library-restore-test')
    const libraryKept = path.join(root, 'library.pre-restore-test')
    mkdirSync(path.join(libraryCurrent, 'files', 'old-file'), { recursive: true })
    writeFileSync(path.join(libraryCurrent, 'files', 'old-file', 'v1.txt'), 'old-library', 'utf8')
    mkdirSync(path.join(libraryStaging, 'files', 'new-file'), { recursive: true })
    writeFileSync(path.join(libraryStaging, 'files', 'new-file', 'v1.txt'), 'new-library', 'utf8')
    const fsOps = baseFs()
    const originalRename = fsOps.rename
    fsOps.rename = async (from, to) => {
      if (from === libraryStaging && to === libraryCurrent) throw new Error('资料库目录被占用')
      return originalRename(from, to)
    }
    let caught: unknown
    try {
      await commitRestoreTransaction(
        {
          ...baseInput(),
          library: { stagingDir: libraryStaging, currentDir: libraryCurrent, keptDir: libraryKept }
        },
        fsOps
      )
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(RestoreApplyError)
    expect((caught as RestoreApplyError).rolledBack).toBe(true)
    expect(readFileSync(dbPath, 'utf8')).toBe('old-db')
    expect(existsSync(retired)).toBe(false)
    expect(readFileSync(path.join(currentInbox, 'old.txt'), 'utf8')).toBe('old-attachment')
    expect(readFileSync(path.join(libraryCurrent, 'files', 'old-file', 'v1.txt'), 'utf8')).toBe('old-library')
    expect(existsSync(libraryKept)).toBe(false)
    expect(existsSync(path.join(libraryCurrent, 'files', 'new-file'))).toBe(false)
  })

  it('全部成功时先切附件再清理 retired、旧附件目录，恢复标记最后删除', async () => {
    const fsOps = baseFs()
    const originalRename = fsOps.rename
    const originalRm = fsOps.rm
    const ops: string[] = []
    fsOps.rename = async (from, to) => {
      const result = await originalRename(from, to)
      ops.push(`rename:${from}->${to}`)
      return result
    }
    fsOps.rm = async (target, options) => {
      const result = await originalRm(target, options)
      ops.push(`rm:${target}`)
      return result
    }
    const outcome = await commitRestoreTransaction(baseInput(), fsOps)
    expect(outcome.attachmentKeptDir).toBe(keptInbox)
    expect(readFileSync(dbPath, 'utf8')).toBe('new-db')
    expect(readFileSync(path.join(currentInbox, 'new.txt'), 'utf8')).toBe('new-attachment')
    expect(existsSync(retired)).toBe(false)
    expect(existsSync(keptInbox)).toBe(false)
    expect(existsSync(marker)).toBe(false)

    const inboxSwapAt = ops.indexOf(`rename:${stagingInbox}->${currentInbox}`)
    const cleanupOps = ops.slice(inboxSwapAt + 1)
    expect(cleanupOps).toEqual([
      `rm:${retired}`,
      `rm:${keptInbox}`,
      `rm:${marker}`
    ])
  })

  it('成功后的清理失败只记 warning，不把恢复报成失败', async () => {
    const fsOps = baseFs()
    const originalRm = fsOps.rm
    const warnings: string[] = []
    fsOps.rm = async (target, options) => {
      // 附件已切换说明数据库与附件都已提交，此时删除 retired 失败只应记 warning
      if (target === retired && existsSync(path.join(currentInbox, 'new.txt'))) throw new Error('文件被占用')
      return originalRm(target, options)
    }
    const outcome = await commitRestoreTransaction(
      { ...baseInput(), onWarn: (message) => warnings.push(message) },
      fsOps
    )
    expect(outcome.attachmentKeptDir).toBe(keptInbox)
    expect(warnings.some((line) => line.includes('旧数据库'))).toBe(true)
    expect(readFileSync(dbPath, 'utf8')).toBe('new-db')
    expect(existsSync(marker)).toBe(false)
  })
})