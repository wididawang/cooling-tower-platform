import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as engineeringRepo from '@features/engineering/main/engineeringRepo'
import { assertAuthorizedLegacyPath, getFileSetDetail, scanFileSet } from './fileSetRepo'

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-fileset-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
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

function insertLegacyRows(configId: string): void {
  const now = new Date().toISOString()
  const setId = 'legacy-set-1'
  db.prepare(
    `INSERT INTO engineering_file_sets (
       id, configuration_id, revision_id, cad_directory, cad_main_file,
       inventor_directory, inventor_assembly_file, source_root, created_at, updated_at
     ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    setId,
    configId,
    'Z:\\已不存在的历史目录\\CAD',
    'Z:\\已不存在的历史目录\\CAD\\总图.dwg',
    'Z:\\已不存在的历史目录\\Inventor',
    'Z:\\已不存在的历史目录\\Inventor\\总装.iam',
    'Z:\\已不存在的历史目录',
    now,
    now
  )
  db.prepare(
    `INSERT INTO engineering_file_entries (
       id, file_set_id, relative_path, absolute_path, file_name, file_extension, file_role,
       file_size, modified_at, file_hash, exists_status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
  ).run(
    'legacy-entry-1',
    setId,
    'cad/总图.dwg',
    'Z:\\已不存在的历史目录\\CAD\\总图.dwg',
    '总图.dwg',
    'dwg',
    'cad_main',
    123,
    now,
    'exists',
    now,
    now
  )
}

describe('第 10 阶段：历史工程文件绑定仅作数据库归档，不访问本地路径', () => {
  it('getFileSetDetail 只读数据库归档记录，不 stat 不存在的历史路径，不改写状态', () => {
    const configId = seedConfig()
    insertLegacyRows(configId)

    const detail = getFileSetDetail(configId, { record: true, checkReferences: true })
    expect(detail.set?.cadDirectory).toBe('Z:\\已不存在的历史目录\\CAD')
    expect(detail.set?.cadMainFile).toBe('Z:\\已不存在的历史目录\\CAD\\总图.dwg')
    expect(detail.entries).toHaveLength(1)
    expect(detail.entries[0]?.relativePath).toBe('cad/总图.dwg')
    // 即使磁盘路径不存在，也保持保存时的归档状态，不产生实时检查错误
    expect(detail.entries[0]?.existsStatus).toBe('exists')
    expect(detail.issues).toEqual([])
  })

  it('没有历史绑定时返回空归档，不报错', () => {
    const configId = seedConfig()
    const detail = getFileSetDetail(configId)
    expect(detail.set).toBeNull()
    expect(detail.entries).toEqual([])
    expect(detail.issues).toEqual([])
  })

  it('历史外部目录扫描已停用', () => {
    const configId = seedConfig()
    insertLegacyRows(configId)
    expect(() => scanFileSet(configId)).toThrow(/历史外部目录扫描已停用/)
  })

  it('历史外部路径打开已停用，任何文件或目录都不再触发本地访问', () => {
    expect(() => assertAuthorizedLegacyPath('Z:\\任意路径\\总图.dwg', 'file')).toThrow(/历史外部路径仅作归档/)
    expect(() => assertAuthorizedLegacyPath('Z:\\任意路径', 'folder')).toThrow(/历史外部路径仅作归档/)
  })
})