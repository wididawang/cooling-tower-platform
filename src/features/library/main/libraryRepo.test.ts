import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown as ShimDb }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import {
  addLibraryFileVersion,
  countFolderFiles,
  createFolder,
  deleteFolder,
  getFolder,
  getLibraryFile,
  getLibraryFileContentState,
  getLibraryFileVersions,
  listAllLibraryFiles,
  listFolderSummaries,
  listFolders,
  listLibraryFiles,
  moveFolder,
  registerImportedFile,
  renameFolder
} from '@features/library/main/libraryRepo'

let dir: string
let dbPath: string

function openDb(): ShimDb {
  const db = new ShimDb(dbPath)
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
  return db
}

function registerSampleFile(folderId: string, name = '方案.pdf', fileId = 'file-11111111-1111-1111-1111-111111111111') {
  return registerImportedFile({
    fileId,
    folderId,
    name,
    extension: 'pdf',
    mimeType: 'application/pdf',
    fileSize: 1024,
    checksum: 'a'.repeat(64),
    storageKey: `files/${fileId}/v1.pdf`
  })
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-library-repo-'))
  dbPath = path.join(dir, 'test.db')
  openDb()
})

afterEach(() => {
  try {
    holder.db?.close()
  } catch {
    /* ignore */
  }
  rmSync(dir, { recursive: true, force: true })
})

describe('资料库文件夹与文件元数据', () => {
  it('支持多级文件夹、重命名、移动，同名校验与防环生效', () => {
    const root = createFolder({ name: '项目资料' })
    const child = createFolder({ name: '图纸', parentId: root.id })
    const grand = createFolder({ name: 'CAD', parentId: child.id })
    expect(listFolders().map((folder) => folder.name)).toEqual(['CAD', '图纸', '项目资料'])
    expect(getFolder(grand.id).parentId).toBe(child.id)

    expect(() => createFolder({ name: '图纸', parentId: root.id })).toThrow(/同名文件夹/)
    const renamed = renameFolder(grand.id, 'CAD图纸')
    expect(renamed.name).toBe('CAD图纸')

    expect(() => moveFolder(root.id, grand.id)).toThrow(/自己的子文件夹/)
    expect(() => moveFolder(root.id, root.id)).toThrow(/它自己/)
    const moved = moveFolder(grand.id, root.id)
    expect(moved.parentId).toBe(root.id)

    const other = createFolder({ name: '其他' })
    expect(() => moveFolder(grand.id, other.id)).not.toThrow()
    expect(getFolder(grand.id).parentId).toBe(other.id)
  })

  it('删除空文件夹直接成功；删除非空文件夹必须二次确认并返回内部资料数量，软删除子树', () => {
    const root = createFolder({ name: '根目录' })
    const sub = createFolder({ name: '子目录', parentId: root.id })
    const empty = createFolder({ name: '空目录' })
    const emptyDelete = deleteFolder(empty.id)
    expect(emptyDelete.deletedFileCount).toBe(0)
    expect(() => getFolder(empty.id)).toThrow(/不存在或已删除/)

    registerSampleFile(sub.id, 'A.pdf', 'file-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
    registerSampleFile(root.id, 'B.pdf', 'file-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')
    expect(countFolderFiles(root.id)).toBe(1)
    expect(countFolderFiles(root.id, { includeSubfolders: true })).toBe(2)

    expect(() => deleteFolder(root.id)).toThrow(/还有 2 个资料/)
    const result = deleteFolder(root.id, { confirmNonEmpty: true })
    expect(result.deletedFileCount).toBe(2)
    expect(result.deletedFolderIds.sort()).toEqual([root.id, sub.id].sort())
    expect(listFolders()).toEqual([])
    expect(() => listLibraryFiles(root.id)).toThrow(/不存在或已删除/)
  })

  it('文件元数据入库：V1 版本 + pending 解析状态；同目录重名自动加序号；名称与存储键分离', () => {
    const folder = createFolder({ name: '文档' })
    const first = registerSampleFile(folder.id)
    expect(first.file.name).toBe('方案.pdf')
    expect(first.file.extension).toBe('pdf')
    expect(first.file.fileSize).toBe(1024)
    expect(first.file.storageKey).toBe(`files/${first.file.id}/v1.pdf`)
    expect(first.version.versionNumber).toBe(1)
    expect(first.version.checksum).toBe('a'.repeat(64))
    expect(first.content.status).toBe('pending')

    const second = registerSampleFile(folder.id, '方案.pdf', 'file-22222222-2222-2222-2222-222222222222')
    expect(second.file.name).toBe('方案 (1).pdf')
    expect(second.file.storageKey).toContain('file-22222222')
    expect(listLibraryFiles(folder.id).map((file) => file.name)).toEqual(['方案 (1).pdf', '方案.pdf'])
  })

  it('文件新版本：版本号连续递增、主表校验值/storage_key 更新、解析状态重置为 pending', () => {
    const folder = createFolder({ name: '文档' })
    const { file } = registerSampleFile(folder.id)
    holder.db
      .prepare("UPDATE library_file_contents SET status = 'completed', parser = 'pdf', derived_key = ?, parsed_at = ? WHERE file_id = ?")
      .run('derived/x.txt', new Date().toISOString(), file.id)

    const v2 = addLibraryFileVersion({
      fileId: file.id,
      versionNumber: 2,
      checksum: 'b'.repeat(64),
      storageKey: `files/${file.id}/v2.pdf`,
      fileSize: 2048
    })
    expect(v2.versionNumber).toBe(2)
    expect(getLibraryFile(file.id)).toMatchObject({
      checksum: 'b'.repeat(64),
      storageKey: `files/${file.id}/v2.pdf`,
      fileSize: 2048
    })
    expect(getLibraryFileVersions(file.id).map((v) => v.versionNumber)).toEqual([2, 1])
    expect(getLibraryFileContentState(file.id)).toMatchObject({
      checksum: 'b'.repeat(64),
      status: 'pending',
      parser: null,
      derivedKey: null
    })

    expect(() =>
      addLibraryFileVersion({
        fileId: file.id,
        versionNumber: 4,
        checksum: 'c'.repeat(64),
        storageKey: `files/${file.id}/v4.pdf`,
        fileSize: 4096
      })
    ).toThrow(/连续递增/)
  })

  it('软件重启（关闭数据库重新打开）后资料库元数据仍然存在', () => {
    const folder = createFolder({ name: '持久化测试' })
    const { file } = registerSampleFile(folder.id)
    holder.db.close()

    openDb()
    expect(getFolder(folder.id).name).toBe('持久化测试')
    expect(getLibraryFile(file.id).name).toBe('方案.pdf')
    expect(listFolders()).toHaveLength(1)
    expect(listLibraryFiles(folder.id)).toHaveLength(1)
  })

  it('目录树统计：直属数量、含子目录总数量、全部资料列表都来自真实有效记录', () => {
    const root = createFolder({ name: '项目资料' })
    const sub = createFolder({ name: '图纸', parentId: root.id })
    const other = createFolder({ name: '报价' })
    registerSampleFile(root.id, '主合同.pdf', 'file-11111111-1111-1111-1111-111111111111')
    registerSampleFile(sub.id, 'CAD.pdf', 'file-22222222-2222-2222-2222-222222222222')
    registerSampleFile(sub.id, 'CAD-2.pdf', 'file-33333333-3333-3333-3333-333333333333')
    registerSampleFile(other.id, '报价单.pdf', 'file-44444444-4444-4444-4444-444444444444')

    const summaries = listFolderSummaries()
    const rootSummary = summaries.find((item) => item.id === root.id)
    const subSummary = summaries.find((item) => item.id === sub.id)
    expect(rootSummary).toMatchObject({ directFileCount: 1, totalFileCount: 3 })
    expect(subSummary).toMatchObject({ directFileCount: 2, totalFileCount: 2 })
    expect(summaries.find((item) => item.id === other.id)).toMatchObject({ directFileCount: 1, totalFileCount: 1 })

    expect(listAllLibraryFiles().map((file) => file.name)).toEqual(['CAD-2.pdf', 'CAD.pdf', '主合同.pdf', '报价单.pdf'])

    deleteFolder(root.id, { confirmNonEmpty: true })
    const afterDelete = listFolderSummaries()
    expect(afterDelete.some((item) => item.id === root.id || item.id === sub.id)).toBe(false)
    expect(listAllLibraryFiles().map((file) => file.name)).toEqual(['报价单.pdf'])
  })
})