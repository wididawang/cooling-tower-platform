import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@shared/constants', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/constants')>()
  const nodeOs = await import('node:os')
  const nodePath = await import('node:path')
  const root = nodePath.join(nodeOs.tmpdir(), 'kelde-storage-const-fixture')
  return {
    ...actual,
    APP_DB_DIR: nodePath.join(root, 'database'),
    APP_DATA_ROOT: nodePath.join(root, 'data'),
    APP_BACKUP_DIR: nodePath.join(root, 'backups'),
    APP_TEMP_DIR: nodePath.join(root, 'temp')
  }
})

import {
  customProfile,
  getBootstrapDir,
  initializeStorageProfile,
  legacyProfile,
  persistChosenProfile,
  portableProfile,
  profileBlockReason,
  resetStorageProfileForTest,
  resolveStorageProfile,
  saveStoredProfile
} from '@main/storage/storageProfile'

const CONST_ROOT = path.join(os.tmpdir(), 'kelde-storage-const-fixture')
let dir: string
let bootstrapDir: string
let savedBootstrap: string | undefined
let savedAppData: string | undefined

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-storage-test-'))
  bootstrapDir = path.join(dir, 'bootstrap')
  rmSync(CONST_ROOT, { recursive: true, force: true })
  mkdirSync(CONST_ROOT, { recursive: true })
  savedBootstrap = process.env.KELDE_BOOTSTRAP_DIR
  savedAppData = process.env.APPDATA
  delete process.env.KELDE_BOOTSTRAP_DIR
  process.env.APPDATA = path.join(dir, 'appdata')
  resetStorageProfileForTest()
})

afterEach(() => {
  resetStorageProfileForTest()
  if (savedBootstrap === undefined) delete process.env.KELDE_BOOTSTRAP_DIR
  else process.env.KELDE_BOOTSTRAP_DIR = savedBootstrap
  if (savedAppData === undefined) delete process.env.APPDATA
  else process.env.APPDATA = savedAppData
  rmSync(dir, { recursive: true, force: true })
})

afterAll(() => {
  rmSync(CONST_ROOT, { recursive: true, force: true })
})

function createDbFile(file: string): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, 'fake-db')
}

describe('TASK-01 存储位置固定与阻断', () => {
  it('首次启动无库走引导；确认后写入固定配置，跨重启不变且进程内不能切换', () => {
    const first = resolveStorageProfile({ now: () => new Date('2026-12-18T00:00:00Z'), bootstrapDirOverride: bootstrapDir })
    expect(first.status).toBe('needs-first-run')

    const chosen = customProfile(path.join(dir, 'custom-data'))
    persistChosenProfile(chosen, undefined, bootstrapDir)

    // 模拟重启：清掉进程内单例，再解析
    resetStorageProfileForTest()
    const second = resolveStorageProfile({ bootstrapDirOverride: bootstrapDir })
    expect(second.status).toBe('ready')
    if (second.status !== 'ready') return
    expect(second.source).toBe('stored')
    expect(second.profile.mode).toBe('custom')
    expect(second.profile.dbPath).toBe(chosen.dbPath)

    initializeStorageProfile(second.profile)
    expect(() => initializeStorageProfile(chosen)).toThrow(/不能切换/)
  })

  it('旧库存在但所在盘符缺失：阻断启动，不在 AppData 新建空库', () => {
    // 找一个本机不存在的盘符，模拟 G 盘断开
    let missingDrive = ''
    for (const letter of 'ZYXWVUTSRQPONMLKJIHGFEDCBA') {
      if (!existsSync(`${letter}:\\`)) {
        missingDrive = `${letter}:\\`
        break
      }
    }
    if (!missingDrive) return
    const missing = customProfile(`${missingDrive}kelde-data`)
    saveStoredProfile(missing, bootstrapDir)
    const portableDb = portableProfile().dbPath
    const legacyDb = legacyProfile().dbPath

    const result = resolveStorageProfile({ bootstrapDirOverride: bootstrapDir })
    expect(result.status).toBe('blocked')
    if (result.status === 'blocked') {
      expect(result.reason).toBe('unavailable')
      expect(result.message).toContain('磁盘不可用')
    }
    expect(existsSync(portableDb)).toBe(false)
    expect(existsSync(legacyDb)).toBe(false)
  })

  it('两处数据库同时存在时必须人工选择；确认选择后不再重复弹窗', () => {
    const legacyDb = legacyProfile().dbPath
    const portableDb = portableProfile().dbPath
    createDbFile(legacyDb)
    createDbFile(portableDb)

    const first = resolveStorageProfile({ bootstrapDirOverride: bootstrapDir })
    expect(first.status).toBe('needs-choice')
    if (first.status !== 'needs-choice') return
    expect(first.reason).toBe('dual-db')
    expect(first.candidates.filter((item) => item.exists).map((item) => item.mode).sort()).toEqual(['legacy', 'portable'])

    // 选择旧版位置，并记录已确认另一份库
    const chosenProfile = legacyProfile()
    persistChosenProfile(chosenProfile, portableDb, bootstrapDir)
    resetStorageProfileForTest()
    const second = resolveStorageProfile({ bootstrapDirOverride: bootstrapDir })
    expect(second.status).toBe('ready')
    if (second.status === 'ready') expect(second.profile.dbPath).toBe(legacyDb)

    // 如果另一份库路径变了（出现新的双库未确认），仍要求选择
    persistChosenProfile(chosenProfile, undefined, bootstrapDir)
    resetStorageProfileForTest()
    expect(resolveStorageProfile({ bootstrapDirOverride: bootstrapDir }).status).toBe('needs-choice')
  })

  it('已有配置且无未确认双库时，启动探测不打开旧库/便携库的 SQLite 文件（不调用 inspectDb）', () => {
    const legacyDb = legacyProfile().dbPath
    createDbFile(legacyDb)
    const custom = customProfile(path.join(dir, 'custom-data'))
    saveStoredProfile(custom, bootstrapDir)
    const inspectDb = vi.fn(() => ({
      schemaVersion: 41,
      counts: { projects: 1, purchaseOrders: 0, libraryFiles: 0, coolingProducts: 0 }
    }))
    const result = resolveStorageProfile({ bootstrapDirOverride: bootstrapDir, inspectDb })
    expect(result.status).toBe('ready')
    if (result.status === 'ready') expect(result.profile.mode).toBe('custom')
    expect(inspectDb).not.toHaveBeenCalled()
  })

  it('备份目录不可写（被同名文件占用）或配置损坏时阻断', () => {
    const profile = customProfile(path.join(dir, 'custom-data'))
    createDbFile(profile.backupDir) // 用普通文件占住备份目录路径，导致 cannot write dir
    const reason = profileBlockReason(profile)
    expect(reason).toContain('备份目录不可写')

    saveStoredProfile(profile, bootstrapDir)
    const blocked = resolveStorageProfile({ bootstrapDirOverride: bootstrapDir })
    expect(blocked.status).toBe('blocked')
    if (blocked.status === 'blocked') expect(blocked.message).toContain('备份目录不可写')

    writeFileSync(path.join(bootstrapDir, 'bootstrap-storage.json'), '{bad json', 'utf8')
    resetStorageProfileForTest()
    const corrupt = resolveStorageProfile({ bootstrapDirOverride: bootstrapDir })
    expect(corrupt.status).toBe('blocked')
    if (corrupt.status === 'blocked') expect(corrupt.reason).toBe('config')
  })

  it('V1.16 O5：未传 bootstrapDirOverride 时完全不读取 KELDE_BOOTSTRAP_DIR 环境变量', () => {
    const poisonDir = path.join(dir, 'poison-bootstrap')
    const poisonProfile = customProfile(path.join(dir, 'poison-data'))
    saveStoredProfile(poisonProfile, poisonDir)
    process.env.KELDE_BOOTSTRAP_DIR = poisonDir

    // 环境变量指向的目录里虽有合法配置，但未传覆盖参数时应走默认 AppData 路径（不存在配置 -> 首次引导）
    expect(getBootstrapDir()).toBe(path.join(dir, 'appdata', 'KeldeCoolingPlatform'))
    expect(getBootstrapDir()).not.toBe(poisonDir)
    const result = resolveStorageProfile()
    expect(result.status).toBe('needs-first-run')

    // 显式传参才读取覆盖目录里的配置
    const explicit = resolveStorageProfile({ bootstrapDirOverride: poisonDir })
    expect(explicit.status).toBe('ready')
    if (explicit.status === 'ready') expect(explicit.profile.dbPath).toBe(poisonProfile.dbPath)
  })
})