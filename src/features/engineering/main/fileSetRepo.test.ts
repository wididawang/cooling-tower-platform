import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as engineeringRepo from '@features/engineering/main/engineeringRepo'
import { getFileSetDetail, saveFileBinding, scanFileSet } from './fileSetRepo'

let dir: string
let db: ShimDb
let cadDir: string
let invDir: string
let sourceDir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-fileset-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db

  sourceDir = path.join(dir, '原始资料')
  cadDir = path.join(sourceDir, 'CAD图纸')
  invDir = path.join(sourceDir, 'Inventor模型')
  mkdirSync(path.join(cadDir, '总图'), { recursive: true })
  mkdirSync(invDir, { recursive: true })
  writeFileSync(path.join(cadDir, '主图.dwg'), 'fake-dwg-main')
  writeFileSync(path.join(cadDir, '总图', '部件.dxf'), 'fake-dxf-part')
  writeFileSync(path.join(invDir, '总装.iam'), Buffer.from('refs: 零件A.ipt 缺失零件.ipt', 'utf16le'))
  writeFileSync(path.join(invDir, '零件A.ipt'), 'fake-ipt')
})

afterEach(() => {
  holder.db = null
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function seedConfig(): string {
  const model = engineeringRepo.createModel({ modelCode: 'KBL-100T' })
  const cfg = engineeringRepo.createConfig({
    towerModelId: model.id,
    configurationCode: 'STD',
    configurationName: '标准配置',
    productCategory: 'closed'
  })
  return cfg.config.id
}

function bind(configId: string): void {
  saveFileBinding({
    configurationId: configId,
    sourceRoot: sourceDir,
    cadDirectory: cadDir,
    cadMainFile: path.join(cadDir, '主图.dwg'),
    inventorDirectory: invDir,
    inventorAssemblyFile: path.join(invDir, '总装.iam')
  })
}

describe('P3 工程文件索引', () => {
  it('保存绑定 + 只读扫描：索引 CAD/Inventor 文件并识别主图角色，原始文件不被改动、不新增副本', () => {
    const configId = seedConfig()
    const before = statSync(path.join(cadDir, '主图.dwg'))
    const filesBefore = readdirSync(sourceDir, { recursive: true }).map(String).sort()

    bind(configId)
    const scanned = scanFileSet(configId)

    expect(scanned.set?.cadDirectory).toBe(cadDir)
    expect(scanned.set?.inventorDirectory).toBe(invDir)
    const byPath = new Map(scanned.entries.map((entry) => [entry.relativePath, entry]))
    expect(byPath.get('cad/主图.dwg')?.fileRole).toBe('cad_main')
    expect(byPath.get('cad/总图/部件.dxf')?.fileRole).toBe('cad')
    expect(byPath.get('inventor/总装.iam')?.fileRole).toBe('iam')
    expect(byPath.get('inventor/零件A.ipt')?.fileRole).toBe('ipt')
    expect(scanned.entries.every((entry) => entry.existsStatus === 'exists')).toBe(true)
    expect(scanned.issues.filter((issue) => issue.level === 'error')).toEqual([])
    // 只有测试自己造的多余文件：不要出现“缺失零件.ipt”，它只被引用、没真正建出来
    expect(scanned.issues.map((issue) => issue.code)).toContain('INVENTOR_DEP_MISSING')
    const depIssue = scanned.issues.find((issue) => issue.code === 'INVENTOR_DEP_MISSING')
    expect(depIssue?.message).toContain('缺失零件.ipt')
    expect(depIssue?.message).not.toContain('零件A.ipt')

    // 原始文件没有被修改，也没有多出复制件
    const after = statSync(path.join(cadDir, '主图.dwg'))
    expect(after.mtimeMs).toBe(before.mtimeMs)
    expect(after.size).toBe(before.size)
    expect(readdirSync(sourceDir, { recursive: true }).map(String).sort()).toEqual(filesBefore)
  })

  it('绑定变更记入配置版本；相对路径与不存在的目录/文件直接报错，不写空数据', () => {
    const configId = seedConfig()
    const before = engineeringRepo.getConfigDetail(configId)
    expect(before.revisions).toHaveLength(1)

    bind(configId)
    const after = engineeringRepo.getConfigDetail(configId)
    expect(after.revisions).toHaveLength(2)
    expect(after.revisions.find((rev) => rev.id === after.config.currentRevisionId)?.note).toBe('工程文件绑定变更')
    expect(after.revisions.find((rev) => rev.id === after.config.currentRevisionId)?.status).toBe('published')

    expect(() =>
      saveFileBinding({ configurationId: configId, cadDirectory: '相对路径\\图纸' })
    ).toThrow(/绝对路径/)
    expect(() =>
      saveFileBinding({ configurationId: configId, inventorDirectory: path.join(dir, '不存在目录') })
    ).toThrow(/不存在或无法访问/)
    expect(() =>
      saveFileBinding({ configurationId: configId, cadMainFile: path.join(cadDir, '没有这张图.dwg') })
    ).toThrow(/不存在或无法访问/)

    // 原绑定没有被破坏
    expect(getFileSetDetail(configId).set?.cadDirectory).toBe(cadDir)
  })

  it('文件丢失：检查存在状态并在异常里报错；目录不可访问时扫描报错且保留原索引', () => {
    const configId = seedConfig()
    bind(configId)
    scanFileSet(configId)

    const part = path.join(cadDir, '总图', '部件.dxf')
    unlinkSync(part)
    const lost = getFileSetDetail(configId)
    expect(lost.entries.find((entry) => entry.fileName === '部件.dxf')?.existsStatus).toBe('missing')
    const missingIssue = lost.issues.find((issue) => issue.code === 'FILE_MISSING')
    expect(missingIssue?.level).toBe('error')
    expect(missingIssue?.message).toContain('部件.dxf')
    // 数据库里的存在状态同步为 missing
    const stored = getFileSetDetail(configId).entries.find((entry) => entry.fileName === '部件.dxf')
    expect(stored?.existsStatus).toBe('missing')

    // 主图丢失
    unlinkSync(path.join(cadDir, '主图.dwg'))
    const mainLost = getFileSetDetail(configId)
    expect(mainLost.issues.map((issue) => issue.code)).toContain('CAD_MAIN_MISSING')
    expect(mainLost.issues.find((issue) => issue.code === 'CAD_MAIN_MISSING')?.level).toBe('error')

    // 整个 CAD 目录不可访问：扫描报错，已有索引保留
    renameSync(cadDir, `${cadDir}-搬走`)
    expect(() => scanFileSet(configId)).toThrow(/不存在或无法访问/)
    const kept = getFileSetDetail(configId)
    expect(kept.entries.some((entry) => entry.relativePath === 'cad/主图.dwg')).toBe(true)
    expect(kept.issues.map((issue) => issue.code)).toContain('CAD_DIR_UNAVAILABLE')
    renameSync(`${cadDir}-搬走`, cadDir)
  })

  it('没有绑定不能扫描；空目录扫描得到空索引但不报错；保存绑定留下版本快照', () => {
    const configId = seedConfig()
    expect(() => scanFileSet(configId)).toThrow(/还没有绑定/)

    const emptyCad = path.join(dir, '空图纸目录')
    mkdirSync(emptyCad)
    saveFileBinding({ configurationId: configId, cadDirectory: emptyCad })
    const scanned = scanFileSet(configId)
    expect(scanned.entries).toEqual([])
    expect(scanned.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(['CAD_MAIN_UNBOUND', 'INVENTOR_DIR_UNBOUND', 'SOURCE_ROOT_UNBOUND'])
    )
    expect(scanned.issues.every((issue) => issue.level === 'warn')).toBe(true)
    expect(existsSync(path.join(emptyCad, 'anything'))).toBe(false)
  })
})