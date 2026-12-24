import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assertOpenPathAllowed } from './openPathGuard'
import type { OpenPathPolicy } from './openPathGuard'

let dir: string
let dataDir: string
let logsDir: string
let backupDir: string
let rootDir: string
let libraryDir: string
let policy: OpenPathPolicy

function touch(file: string): string {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, 'x', 'utf8')
  return file
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-openpath-'))
  dataDir = path.join(dir, 'data')
  logsDir = path.join(dataDir, 'logs')
  backupDir = path.join(dir, 'backups')
  rootDir = path.join(dir, 'lc-root')
  libraryDir = path.join(dataDir, 'library')
  for (const item of [logsDir, backupDir, rootDir, path.join(libraryDir, '.pending'), path.join(libraryDir, '.staging'), path.join(dataDir, 'audit', 'pending')]) {
    mkdirSync(item, { recursive: true })
  }
  policy = {
    recursiveRoots: [logsDir, backupDir],
    exactPaths: [dataDir],
    deniedRoots: [path.join(libraryDir, '.pending'), path.join(libraryDir, '.staging'), path.join(dataDir, 'audit', 'pending')]
  }
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const REJECT = /只允许打开平台自己的数据\/日志\/备份目录/

describe('第 10 阶段：app.openPath 只允许平台自身必要目录，历史外部路径不再放行', () => {
  it('平台自身必要目录：日志目录和备份目录内文件允许，数据目录只允许目录本身', () => {
    const logFile = touch(path.join(logsDir, 'app-2026-12-24.log'))
    const backupFile = touch(path.join(backupDir, 'app-20261224-000000.db'))
    expect(assertOpenPathAllowed(logFile, policy)).toBe(path.resolve(logFile))
    expect(assertOpenPathAllowed(backupFile, policy)).toBe(path.resolve(backupFile))
    expect(assertOpenPathAllowed(dataDir, policy)).toBe(path.resolve(dataDir))
    // 数据目录下的普通子目录文件不能从 openPath 直接打开
    const dbFile = touch(path.join(dataDir, 'database', 'app.db'))
    expect(() => assertOpenPathAllowed(dbFile, policy)).toThrow(REJECT)
  })

  it('外部资料目录、历史订单/工程文件快照与历史 CAD/Inventor 路径全部拒绝', () => {
    const legacyOrderFile = touch(path.join(rootDir, '订单快照', 'a.pdf'))
    const legacyCadFile = touch(path.join(rootDir, '历史CAD', '总装.iam'))
    const normalRootFile = touch(path.join(rootDir, '业务资料', '报价单.xlsx'))
    expect(() => assertOpenPathAllowed(legacyOrderFile, policy)).toThrow(REJECT)
    expect(() => assertOpenPathAllowed(legacyCadFile, policy)).toThrow(REJECT)
    expect(() => assertOpenPathAllowed(normalRootFile, policy)).toThrow(REJECT)
    expect(() => assertOpenPathAllowed(rootDir, policy)).toThrow(REJECT)
  })

  it('拒绝 .. 路径穿越、空字符和非法片段', () => {
    touch(path.join(dir, 'secret.txt'))
    expect(() => assertOpenPathAllowed(`${logsDir}/../../secret.txt`, policy)).toThrow(/非法片段/)
    expect(() => assertOpenPathAllowed(`${logsDir}/../secret.txt`, policy)).toThrow(/非法片段/)
    expect(() => assertOpenPathAllowed(`${logsDir}\\sub\\..\\..\\secret.txt`, policy)).toThrow(/非法片段/)
    expect(() => assertOpenPathAllowed(`${logsDir}\0/app.log`, policy)).toThrow(/非法字符/)
  })

  it('符号链接/junction 逃逸：日志目录里的链接指向外部目录时，按真实路径判断并拒绝', () => {
    const outside = path.join(dir, 'outside')
    const outsideFile = touch(path.join(outside, 'secret.txt'))
    const junction = path.join(logsDir, 'escape')
    try {
      symlinkSync(outside, junction, 'junction')
    } catch {
      return
    }
    expect(() => assertOpenPathAllowed(path.join(junction, 'secret.txt'), policy)).toThrow(REJECT)
    expect(outsideFile).toBeTruthy()
  })

  it('目录边界：仅前缀相同的兄弟目录不会被当成允许目录', () => {
    const sibling = touch(path.join(dir, 'logs-evil', 'x.log'))
    expect(() => assertOpenPathAllowed(sibling, policy)).toThrow(REJECT)
  })

  it('大小写差异：Windows 下允许目录内文件大小写变化仍按同一路径判断', () => {
    const logFile = touch(path.join(logsDir, 'APP.log'))
    if (process.platform === 'win32') {
      expect(assertOpenPathAllowed(logFile.toUpperCase(), policy)).toBe(path.resolve(logFile.toUpperCase()))
    } else {
      expect(assertOpenPathAllowed(logFile, policy)).toBe(path.resolve(logFile))
    }
  })

  it('.pending / .staging 等内部目录任何情况下都不允许通过普通文件入口访问', () => {
    const pendingFile = touch(path.join(libraryDir, '.pending', 'task-1.json'))
    const stagingFile = touch(path.join(libraryDir, '.staging', 'a.part'))
    const auditPending = touch(path.join(dataDir, 'audit', 'pending', 'x.json'))
    expect(() => assertOpenPathAllowed(pendingFile, policy)).toThrow(/内部目录/)
    expect(() => assertOpenPathAllowed(stagingFile, policy)).toThrow(/内部目录/)
    expect(() => assertOpenPathAllowed(auditPending, policy)).toThrow(/内部目录/)
    // 即使资料库目录被误配成递归允许根，内部目录仍然拒绝
    const loose: OpenPathPolicy = { ...policy, recursiveRoots: [...policy.recursiveRoots, libraryDir] }
    expect(() => assertOpenPathAllowed(pendingFile, loose)).toThrow(/内部目录/)
    expect(() => assertOpenPathAllowed(stagingFile, loose)).toThrow(/内部目录/)
  })
})