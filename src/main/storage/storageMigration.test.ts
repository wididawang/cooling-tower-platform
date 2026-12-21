import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ old: null as null | Record<string, unknown> }))

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
vi.mock('@main/utils/logger', () => ({ logger: { info: () => {}, warn: () => {}, error: () => {} } }))
vi.mock('@main/storage/storageInspect', () => ({
  inspectDbFile: () => ({ schemaVersion: 35, counts: { projects: 0, purchaseOrders: 0, libraryFiles: 0, coolingProducts: 0 } })
}))
vi.mock('@main/storage/storageProfile', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@main/storage/storageProfile')>()
  return { ...actual, getActiveStorageProfile: () => state.old as never }
})

import { migrateDataLocation } from '@main/storage/storageMigration'

let dir: string
let oldProfile: Record<string, string>

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-storage-migration-test-'))
  oldProfile = {
    profileVersion: '1',
    mode: 'custom',
    dbPath: path.join(dir, 'old', '冷却塔平台数据库', 'app.db'),
    dataDir: path.join(dir, 'old', '冷却塔平台数据'),
    backupDir: path.join(dir, 'old', '冷却塔平台备份'),
    tempDir: path.join(dir, 'old', '冷却塔平台临时')
  }
  mkdirSync(path.join(dir, 'old', '冷却塔平台数据库'), { recursive: true })
  writeFileSync(oldProfile.dbPath, 'old-db-placeholder', 'utf8')
  state.old = oldProfile
})

afterEach(() => {
  state.old = null
  rmSync(dir, { recursive: true, force: true })
})

describe('V1.17 存储迁移守卫与故障注入', () => {
  it('未初始化数据位置、相对路径、原位置、已有数据库均明确拒绝', async () => {
    state.old = null
    await expect(migrateDataLocation(path.join(dir, 'target-a'))).rejects.toThrow(/尚未初始化/)
    state.old = oldProfile
    await expect(migrateDataLocation('relative-target')).rejects.toThrow(/绝对路径/)
    await expect(migrateDataLocation(path.join(dir, 'old'))).rejects.toThrow(/无需迁移|相同/)
    const occupied = path.join(dir, 'target-occupied')
    mkdirSync(path.join(occupied, '冷却塔平台数据库'), { recursive: true })
    writeFileSync(path.join(occupied, '冷却塔平台数据库', 'app.db'), 'occupied', 'utf8')
    await expect(migrateDataLocation(occupied)).rejects.toThrow(/已存在数据库/)
  })

  it('目标位置不可写（数据库目录被同名文件占用）时在复制前拒绝', async () => {
    const target = path.join(dir, 'target-unwritable')
    mkdirSync(target, { recursive: true })
    writeFileSync(path.join(target, '冷却塔平台数据库'), 'not-a-directory', 'utf8')
    await expect(migrateDataLocation(target)).rejects.toThrow(/不可写/)
  })
})