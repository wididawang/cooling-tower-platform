import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ShimDb } from '../../test/sqliteShim'

const hooks = vi.hoisted(() => ({
  failCp: null as null | ((src: string, dest: string) => boolean),
  corruptLibraryAfterCp: false,
  failRename: null as null | ((from: string, to: string) => boolean),
  failSaveProfile: false
}))

const state = vi.hoisted(() => ({
  old: null as null | Record<string, unknown>,
  bootstrapPath: ''
}))

vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>()
  return {
    ...actual,
    cp: async (...args: Parameters<typeof actual.cp>) => {
      const src = String(args[0])
      const dest = String(args[1])
      if (hooks.failCp?.(src, dest)) throw new Error('ENOSPC: no space left on device (injected)')
      await actual.cp(...args)
      if (hooks.corruptLibraryAfterCp && dest.includes('library') && dest.includes('.migrate-staging-')) {
        const target = path.join(dest, 'files', 'f1', 'v1.txt')
        if (existsSync(target)) writeFileSync(target, 'tampered-after-copy', 'utf8')
      }
    },
    rename: async (...args: Parameters<typeof actual.rename>) => {
      const from = String(args[0])
      const to = String(args[1])
      if (hooks.failRename?.(from, to)) throw new Error('rename failure (injected)')
      return actual.rename(...args)
    }
  }
})

vi.mock('@main/storage/storageProfile', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@main/storage/storageProfile')>()
  return {
    ...actual,
    getActiveStorageProfile: () => state.old as never,
    getBootstrapConfigPath: () => state.bootstrapPath,
    profileBlockReason: () => null,
    saveStoredProfile: (profile: unknown) => {
      if (hooks.failSaveProfile) throw new Error('bootstrap write failure (injected)')
      writeFileSync(state.bootstrapPath, JSON.stringify(profile), 'utf8')
    }
  }
})

import { migrateDataLocation } from '@main/storage/storageMigration'
import { customProfile } from '@main/storage/storageProfile'

let dir: string
let oldProfile: Record<string, string>
let oldLibraryDir: string
let projectDir: string
let cadDir: string

function fileTree(rootDir: string): Record<string, string> {
  const result: Record<string, string> = {}
  const fs = require('fs') as typeof import('fs')
  const stack = [rootDir]
  while (stack.length > 0) {
    const current = stack.pop()!
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile()) result[path.relative(rootDir, full).replaceAll('\\', '/')] = readFileSync(full).toString('base64')
    }
  }
  return result
}

beforeEach(() => {
  hooks.failCp = null
  hooks.corruptLibraryAfterCp = false
  hooks.failRename = null
  hooks.failSaveProfile = false
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-storage-migration-integrity-'))
  const oldBase = path.join(dir, 'old')
  oldProfile = customProfile(oldBase) as unknown as Record<string, string>
  state.old = oldProfile
  state.bootstrapPath = path.join(dir, 'bootstrap-storage.json')
  writeFileSync(state.bootstrapPath, JSON.stringify(oldProfile), 'utf8')
  mkdirSync(path.dirname(oldProfile.dbPath), { recursive: true })
  const db = new ShimDb(oldProfile.dbPath)
  db.exec(`
    CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
    INSERT INTO schema_migrations (version, name, applied_at) VALUES (44, '0044_library_usage_snapshots.sql', '2026-12-23T00:00:00.000Z');
    CREATE TABLE projects (id TEXT PRIMARY KEY);
    CREATE TABLE purchase_orders (id TEXT PRIMARY KEY);
    CREATE TABLE library_files (id TEXT PRIMARY KEY);
    CREATE TABLE legacy_library_files (id TEXT PRIMARY KEY);
    CREATE TABLE cooling_products (id TEXT PRIMARY KEY);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `)
  db.prepare('INSERT INTO projects (id) VALUES (?)').run('p1')
  db.prepare('INSERT INTO library_files (id) VALUES (?)').run('file-row-1')
  oldLibraryDir = path.join(oldProfile.dataDir!, 'library')
  projectDir = path.join(dir, 'source-project-data')
  cadDir = path.join(dir, 'source-cad-library')
  mkdirSync(path.join(oldLibraryDir, 'files', 'f1'), { recursive: true })
  mkdirSync(path.join(oldLibraryDir, 'derived'), { recursive: true })
  mkdirSync(path.join(projectDir, 'sub'), { recursive: true })
  mkdirSync(cadDir, { recursive: true })
  writeFileSync(path.join(oldLibraryDir, 'files', 'f1', 'v1.txt'), 'managed v1 content', 'utf8')
  writeFileSync(path.join(oldLibraryDir, 'derived', 'f1.txt'), 'derived text content', 'utf8')
  writeFileSync(path.join(projectDir, 'plan.txt'), 'project plan', 'utf8')
  writeFileSync(path.join(projectDir, 'sub', 'detail.txt'), 'project detail', 'utf8')
  writeFileSync(path.join(cadDir, 'legacy.dwg'), 'legacy cad bytes', 'utf8')
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('rootDir', projectDir)
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('cadLibraryDir', cadDir)
  db.close()
})

afterEach(() => {
  state.old = null
  rmSync(dir, { recursive: true, force: true })
})

describe('第 8 阶段：数据位置迁移完整性校验与失败回滚', () => {
  it('第 10 阶段真实复制迁移：数据库、受管资料库、派生文件逐文件校验一致；不读取/不复制外部项目目录与旧 CAD 目录，旧目录保留', async () => {
    const targetBase = path.join(dir, 'target')
    const result = await migrateDataLocation(targetBase)
    const next = customProfile(targetBase)
    expect(result.schemaVersion).toBe(44)
    expect(result.copiedProjects).toBe(0)
    expect(result.copiedCadFiles).toBe(0)
    expect(result.rowCounts).toMatchObject({ projects: 1, libraryFiles: 1 })
    expect(existsSync(next.dbPath)).toBe(true)
    expect(existsSync(next.dataDir + '/library')).toBe(true)
    expect(fileTree(path.join(next.dataDir, 'library'))).toEqual(fileTree(oldLibraryDir))
    // 外部项目/CAD 目录不再被迁移流程读取或复制
    expect(existsSync(path.join(next.dataDir, 'attachments', 'project-data'))).toBe(false)
    expect(existsSync(path.join(next.dataDir, 'attachments', 'cad-library'))).toBe(false)
    expect(existsSync(projectDir)).toBe(true)
    expect(existsSync(cadDir)).toBe(true)
    expect(JSON.parse(readFileSync(state.bootstrapPath, 'utf8')).dbPath).toBe(next.dbPath)
    // 旧位置数据不能因为迁移成功而被删除
    expect(readFileSync(path.join(oldLibraryDir, 'files', 'f1', 'v1.txt'), 'utf8')).toBe('managed v1 content')
    expect(readFileSync(oldProfile.dbPath, 'utf8').length).toBeGreaterThan(0)
  })

  it('复制过程中断/磁盘空间不足（cp 抛 ENOSPC）：清理目标暂存与产物，旧 data 与 bootstrap 不变', async () => {
    const targetBase = path.join(dir, 'target-fail-cp')
    const oldBootstrap = readFileSync(state.bootstrapPath, 'utf8')
    hooks.failCp = (_src, dest) => dest.includes('library')
    await expect(migrateDataLocation(targetBase)).rejects.toThrow(/迁移数据位置失败/)
    expect(readFileSync(state.bootstrapPath, 'utf8')).toBe(oldBootstrap)
    expect(readFileSync(path.join(oldLibraryDir, 'files', 'f1', 'v1.txt'), 'utf8')).toBe('managed v1 content')
    const next = customProfile(targetBase)
    expect(existsSync(next.dbPath)).toBe(false)
    expect(existsSync(path.join(next.dataDir, 'library'))).toBe(false)
  })

  it('复制后文件内容不一致（SHA-256 校验失败）：拒绝切换，目标产物清理，旧数据不变', async () => {
    const targetBase = path.join(dir, 'target-fail-checksum')
    const oldBootstrap = readFileSync(state.bootstrapPath, 'utf8')
    hooks.corruptLibraryAfterCp = true
    await expect(migrateDataLocation(targetBase)).rejects.toThrow(/校验失败|SHA-256/)
    expect(readFileSync(state.bootstrapPath, 'utf8')).toBe(oldBootstrap)
    expect(readFileSync(path.join(oldLibraryDir, 'files', 'f1', 'v1.txt'), 'utf8')).toBe('managed v1 content')
    const next = customProfile(targetBase)
    expect(existsSync(next.dbPath)).toBe(false)
    expect(existsSync(path.join(next.dataDir, 'library'))).toBe(false)
    expect(existsSync(path.join(next.dataDir, 'attachments'))).toBe(false)
  })

  it('数据库切换（rename 到正式 db）失败：回滚目标目录，旧库和 bootstrap 仍可用', async () => {
    const targetBase = path.join(dir, 'target-fail-db-switch')
    const oldBootstrap = readFileSync(state.bootstrapPath, 'utf8')
    hooks.failRename = (_from, to) => to.endsWith('app.db')
    await expect(migrateDataLocation(targetBase)).rejects.toThrow(/迁移数据位置失败/)
    expect(readFileSync(state.bootstrapPath, 'utf8')).toBe(oldBootstrap)
    expect(readFileSync(path.join(oldLibraryDir, 'files', 'f1', 'v1.txt'), 'utf8')).toBe('managed v1 content')
    const next = customProfile(targetBase)
    expect(existsSync(next.dbPath)).toBe(false)
    expect(existsSync(path.join(next.dataDir, 'library'))).toBe(false)
    expect(existsSync(path.join(next.dataDir, 'attachments'))).toBe(false)
  })

  it('最终提交 bootstrap 配置失败：恢复旧 bootstrap、清理新目录，旧数据完好', async () => {
    const targetBase = path.join(dir, 'target-fail-final-commit')
    const oldBootstrap = readFileSync(state.bootstrapPath, 'utf8')
    hooks.failSaveProfile = true
    await expect(migrateDataLocation(targetBase)).rejects.toThrow(/迁移数据位置失败/)
    expect(readFileSync(state.bootstrapPath, 'utf8')).toBe(oldBootstrap)
    const next = customProfile(targetBase)
    expect(existsSync(next.dbPath)).toBe(false)
    expect(existsSync(path.join(next.dataDir, 'library'))).toBe(false)
    expect(readFileSync(path.join(oldLibraryDir, 'files', 'f1', 'v1.txt'), 'utf8')).toBe('managed v1 content')
  })
})