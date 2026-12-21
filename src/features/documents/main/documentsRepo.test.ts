import { existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TechDocumentInput } from '@features/documents/types'
import { AppError } from '@main/utils/result'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as repo from './documentsRepo'

let dir: string
let db: ShimDb
let pdfFile: string
let docxFile: string
let dwgFile: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-docs-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
  repo.clearDocumentFileStateCacheForTest()
  const files = path.join(dir, 'files')
  mkdirSync(files, { recursive: true })
  pdfFile = path.join(files, 'KBL-350T 总装图.pdf')
  docxFile = path.join(files, '菲律宾合同.docx')
  dwgFile = path.join(files, 'KEDK-500T.dwg')
  writeFileSync(pdfFile, 'pdf-content-1234567890')
  writeFileSync(docxFile, 'docx-content-12345')
  writeFileSync(dwgFile, 'dwg-content')
})

afterEach(() => {
  holder.db = null
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function input(filePath: string, partial: Partial<TechDocumentInput> = {}): TechDocumentInput {
  return {
    docCode: null,
    title: path.basename(filePath, path.extname(filePath)),
    category: '设计图纸',
    productModel: null,
    projectId: null,
    filePath,
    version: null,
    status: 'valid',
    docDate: null,
    source: '本机归档',
    owner: null,
    note: null,
    ...partial
  }
}

const META_PDF = { ext: 'pdf', size: 20 }
const META_DOCX = { ext: 'docx', size: 17 }
const META_DWG = { ext: 'dwg', size: 10 }

describe('资料分类', () => {
  it('迁移内置 12 个分类，可按需新增并可扩展计数', async () => {
    const builtin = repo.listDocCategories()
    expect(builtin.map((item) => item.name)).toContain('设计图纸')
    expect(builtin.map((item) => item.name)).toContain('其他资料')
    expect(builtin).toHaveLength(12)
    expect(builtin.every((item) => item.builtin)).toBe(true)

    const after = repo.addDocCategory(' 项目资料专用 ')
    const created = after.find((item) => item.name === '项目资料专用')
    expect(created).toMatchObject({ builtin: false, count: 0 })
    expect(after).toHaveLength(13)
    expect(after[after.length - 1]?.name).toBe('项目资料专用')

    await repo.saveDocument(input(pdfFile, { category: '项目资料专用' }), META_PDF)
    expect(repo.listDocCategories().find((item) => item.name === '项目资料专用')?.count).toBe(1)

    expect(() => repo.addDocCategory('项目资料专用')).toThrow(AppError)
    expect(() => repo.addDocCategory('   ')).toThrow(AppError)
    expect(() => repo.addDocCategory('一二三四五六七八九十一二三四五六七八九十一')).toThrow(AppError)
  })
})

describe('登记归档与编辑', () => {
  it('新登记：写档案、文件存在标记、create 日志；路径唯一、文件必须存在', async () => {
    const saved = await repo.saveDocument(
      input(pdfFile, {
        docCode: 'KLD-DWG-350T-001',
        title: 'KBL-350T 总装图',
        category: '设计图纸',
        productModel: 'KBL-350T',
        version: 'V1.0',
        owner: '张工'
      }),
      META_PDF,
      '张工'
    )
    expect(saved).toMatchObject({
      docCode: 'KLD-DWG-350T-001',
      title: 'KBL-350T 总装图',
      category: '设计图纸',
      productModel: 'KBL-350T',
      filePath: pdfFile,
      fileExt: 'pdf',
      fileSize: 20,
      version: 'V1.0',
      status: 'valid',
      owner: '张工',
      fileExists: true,
      updatedBy: '张工',
      deletedAt: null
    })
    expect(saved.createdAt).toBeTruthy()

    const logs = repo.listDocumentLogs(saved.id)
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ action: 'create', operator: '张工', detail: '登记归档' })

    await expect(repo.saveDocument(input(pdfFile, { title: '重复登记' }), META_PDF)).rejects.toThrow(/该文件已归档/)
    await expect(repo.saveDocument(input(path.join(dir, '不存在.pdf')), META_PDF)).rejects.toThrow(/文件不存在/)
    await expect(repo.saveDocument(input(docxFile, { title: '  ' }), META_DOCX)).rejects.toThrow(/资料名称不能为空/)
    await expect(repo.saveDocument(input(docxFile, { category: '' }), META_DOCX)).rejects.toThrow(/请选择资料分类/)
  })

  it('编辑档案：更新字段并写 update 日志；改到已归档路径会被拒绝；空值保存为 NULL', async () => {
    const first = await repo.saveDocument(input(pdfFile, { note: '初版备注', version: 'V1.0' }), META_PDF)
    const second = await repo.saveDocument(input(docxFile, { category: '采购技术协议' }), META_DOCX)

    const updated = await repo.saveDocument(
      {
        ...input(pdfFile, {
          docCode: 'KLD-DWG-350T-002',
          title: 'KBL-350T 总装图（改）',
          category: '工艺文件',
          version: 'V2.0',
          status: 'void',
          note: null
        }),
        id: first.id
      },
      { ext: 'pdf', size: 999 },
      '李工'
    )
    expect(updated).toMatchObject({
      id: first.id,
      docCode: 'KLD-DWG-350T-002',
      title: 'KBL-350T 总装图（改）',
      category: '工艺文件',
      version: 'V2.0',
      status: 'void',
      note: null,
      fileSize: 999,
      updatedBy: '李工'
    })
    const logs = repo.listDocumentLogs(first.id)
    expect(logs[0]).toMatchObject({ action: 'update', operator: '李工' })
    expect(logs).toHaveLength(2)

    await expect(repo.saveDocument({ ...input(pdfFile), id: second.id }, { ext: 'pdf', size: 20 })).rejects.toThrow(
      /该文件已归档/
    )
    await expect(repo.saveDocument({ ...input(pdfFile), id: 999999 }, META_PDF)).rejects.toThrow(/不存在或已被移除/)
  })

  it('作废 / 恢复有效：写对应日志，状态重复时不重复写日志', async () => {
    const saved = await repo.saveDocument(input(pdfFile), META_PDF)
    const voided = await repo.setDocumentStatus(saved.id, 'void', '王工')
    expect(voided.status).toBe('void')
    expect(repo.listDocumentLogs(saved.id)[0]).toMatchObject({ action: 'void', operator: '王工' })

    const restored = await repo.setDocumentStatus(saved.id, 'valid')
    expect(restored.status).toBe('valid')
    expect(repo.listDocumentLogs(saved.id)[0]).toMatchObject({ action: 'restore' })

    const before = repo.listDocumentLogs(saved.id).length
    await repo.setDocumentStatus(saved.id, 'valid')
    expect(repo.listDocumentLogs(saved.id)).toHaveLength(before)
  })
})

describe('移除索引（软删除）与物理清理的区分', () => {
  it('移除索引保留记录和日志，磁盘原文件不动；可恢复，只有已移除记录才能彻底清理', async () => {
    const saved = await repo.saveDocument(input(pdfFile), META_PDF)
    repo.removeDocumentIndex(saved.id)
    expect(await repo.getDocument(saved.id)).toBeNull()
    const removed = await repo.getDocument(saved.id, { includeDeleted: true })
    expect(removed?.deletedAt).toBeTruthy()
    expect(repo.listDocumentLogs(saved.id)).toHaveLength(2)
    expect(existsSync(pdfFile)).toBe(true)
    expect((await repo.listDocuments()).total).toBe(0)
    expect((await repo.listDocuments({ lifecycle: 'removed' })).items.map((item) => item.id)).toEqual([saved.id])
    expect((await repo.listDocuments({ lifecycle: 'all' })).total).toBe(1)
    expect(() => repo.removeDocumentIndex(saved.id)).toThrow(/不存在或已被移除/)
    expect(() => repo.purgeDocument(saved.id)).not.toThrow()
    expect(await repo.getDocument(saved.id, { includeDeleted: true })).toBeNull()

    const another = await repo.saveDocument(input(docxFile), META_DOCX)
    expect(() => repo.purgeDocument(another.id)).toThrow(/只有已移除的档案才能永久清理/)
    repo.removeDocumentIndex(another.id)
    const restored = await repo.restoreDocumentIndex(another.id, '赵工')
    expect(restored.deletedAt).toBeNull()
    expect(restored.id).toBe(another.id)
  })
})

describe('检索、统计与索引检查', () => {
  it('按关键字（多词）/ 分类 / 状态 / 类型组 / 原文件状态筛选并分页', async () => {
    const a = await repo.saveDocument(
      input(pdfFile, {
        docCode: 'KLD-DWG-350T-001',
        title: 'KBL-350T 总装图',
        productModel: 'KBL-350T',
        category: '设计图纸'
      }),
      META_PDF
    )
    await repo.saveDocument(
      input(docxFile, {
        title: '菲律宾 KEDK 合同',
        category: '采购技术协议',
        productModel: 'KEDK-1200T',
        note: '含开塔参数'
      }),
      META_DOCX
    )
    const c = await repo.saveDocument(
      input(dwgFile, { title: 'KEDK-500T 外形图', category: '设计图纸', productModel: 'KEDK-500T' }),
      META_DWG
    )
    await repo.setDocumentStatus(c.id, 'void')

    expect((await repo.listDocuments()).total).toBe(3)
    expect((await repo.listDocuments({ keyword: 'KLD-DWG' })).items.map((item) => item.id)).toEqual([a.id])
    expect((await repo.listDocuments({ keyword: 'KEDK 合同' })).items.map((item) => item.title)).toEqual([
      '菲律宾 KEDK 合同'
    ])
    expect((await repo.listDocuments({ keyword: '含开塔参数' })).items.map((item) => item.title)).toEqual([
      '菲律宾 KEDK 合同'
    ])
    expect((await repo.listDocuments({ category: '设计图纸' })).total).toBe(2)
    expect((await repo.listDocuments({ status: 'void' })).items.map((item) => item.id)).toEqual([c.id])
    expect((await repo.listDocuments({ status: 'valid' })).total).toBe(2)
    expect((await repo.listDocuments({ extGroup: 'cad' })).items.map((item) => item.id)).toEqual([c.id])
    expect((await repo.listDocuments({ extGroup: 'word' })).items.map((item) => item.title)).toEqual(['菲律宾 KEDK 合同'])
    expect((await repo.listDocuments({ extGroup: 'pdf' })).items.map((item) => item.id)).toEqual([a.id])
    expect((await repo.listDocuments({ productModel: 'KBL-350T' })).total).toBe(1)

    // 分页：pageSize 下限 10
    const paged = await repo.listDocuments({ page: 2, pageSize: 2 })
    expect(paged).toMatchObject({ total: 3, page: 2, pageSize: 10 })
    expect(paged.items).toHaveLength(0)
  })

  it('原文件被移走/删除后：fileState 可筛选缺失，stats 与 checkIndex 如实反映', async () => {
    const a = await repo.saveDocument(input(pdfFile, { category: '设计图纸' }), META_PDF)
    await repo.saveDocument(input(docxFile, { category: '采购技术协议' }), META_DOCX)
    unlinkSync(pdfFile)

    const single = await repo.getDocument(a.id)
    expect(single?.fileExists).toBe(false)
    expect((await repo.listDocuments({ fileState: 'missing' })).items.map((item) => item.id)).toEqual([a.id])
    expect((await repo.listDocuments({ fileState: 'exists' })).total).toBe(1)

    const statsBefore = repo.documentStats()
    expect(statsBefore).toMatchObject({ total: 2, valid: 2, void: 0, missing: 1, lastCheckAt: null })
    expect(statsBefore.byCategory).toEqual({ 设计图纸: 1, 采购技术协议: 1 })

    const result = await repo.checkDocumentIndex()
    expect(result).toMatchObject({ total: 2, exists: 1, missing: 1 })
    expect(result.missingItems).toEqual([{ id: a.id, title: 'KBL-350T 总装图', filePath: pdfFile }])
    expect(result.checkedAt).toBeTruthy()

    const statsAfter = repo.documentStats()
    expect(statsAfter.lastCheckAt).toBe(result.checkedAt)
    expect(statsAfter.lastCheckMissing).toBe(1)

    // 原文件放回后再次检查恢复正常
    writeFileSync(pdfFile, 'pdf-content-1234567890')
    const recheck = await repo.checkDocumentIndex()
    expect(recheck).toMatchObject({ total: 2, exists: 2, missing: 0 })
    expect(repo.documentStats().lastCheckMissing).toBe(0)
  })

  it('修改日志写入失败时主数据事务回滚', async () => {
    db.exec(`
      CREATE TRIGGER fail_doc_log BEFORE INSERT ON technical_document_logs
      BEGIN
        SELECT RAISE(ABORT, 'log write failed');
      END;
    `)

    await expect(repo.saveDocument(input(pdfFile), META_PDF)).rejects.toThrow(/log write failed/)
    expect((db.prepare('SELECT COUNT(*) AS n FROM technical_documents').get() as { n: number }).n).toBe(0)
  })

  it('更新档案时修改日志写入失败，原档案字段不变', async () => {
    const saved = await repo.saveDocument(input(pdfFile, { title: '原名称', category: '设计图纸' }), META_PDF)
    db.exec(`
      CREATE TRIGGER fail_doc_update_log BEFORE INSERT ON technical_document_logs
      WHEN NEW.action = 'update'
      BEGIN
        SELECT RAISE(ABORT, 'update log failed');
      END;
    `)
    await expect(
      repo.saveDocument(
        { ...input(pdfFile, { title: '新名称', category: '工艺文件' }), id: saved.id },
        META_PDF
      )
    ).rejects.toThrow(/update log failed/)
    const after = await repo.getDocument(saved.id)
    expect(after).toMatchObject({ title: '原名称', category: '设计图纸' })
  })

  it('SQL 真实分页：页面大小、偏移和 COUNT 总数正确', async () => {
    for (let index = 0; index < 25; index += 1) {
      const file = path.join(dir, 'files', `page-${String(index).padStart(2, '0')}.dwg`)
      writeFileSync(file, 'x')
      await repo.saveDocument(input(file, { category: index % 2 === 0 ? '设计图纸' : '工艺文件' }), { ext: 'dwg', size: 1 })
    }
    const page1 = await repo.listDocuments({ page: 1, pageSize: 10 })
    expect(page1).toMatchObject({ total: 25, page: 1, pageSize: 10 })
    expect(page1.items).toHaveLength(10)
    const page3 = await repo.listDocuments({ page: 3, pageSize: 10 })
    expect(page3).toMatchObject({ total: 25, page: 3, pageSize: 10 })
    expect(page3.items).toHaveLength(5)
    const filtered = await repo.listDocuments({ page: 1, pageSize: 10, category: '设计图纸' })
    expect(filtered.total).toBe(13)
    expect(filtered.items).toHaveLength(10)
    expect(new Set([...page1.items, ...page3.items].map((item) => item.id)).size).toBe(15)
  })

  it('重复档案报告：同一路径被登记多次时能按 pathKey 分组列出', async () => {
    const a = await repo.saveDocument(input(pdfFile), META_PDF)
    const b = await repo.saveDocument(input(docxFile), META_DOCX)
    // 模拟旧数据/异常导入产生的重复有效档案：大小写/斜杠不同的同一路径绕过 UNIQUE(file_path)
    const variantPath = pdfFile.replace(/\\/g, '/').toUpperCase()
    const filePathKey = repo.normalizeDocumentPathKey(variantPath)
    db.prepare(
      `INSERT INTO technical_documents (title, category, file_path, file_path_key, file_ext, file_size, status, created_at, updated_at)
       VALUES ('重复档案', '设计图纸', ?, ?, 'pdf', 20, 'valid', ?, ?)`
    ).run(variantPath, filePathKey, new Date().toISOString(), new Date().toISOString())

    const duplicates = repo.findDuplicateDocuments()
    expect(duplicates).toHaveLength(1)
    expect(duplicates[0]?.count).toBe(2)
    expect(new Set(duplicates[0]?.documents.map((item) => item.id))).toEqual(new Set([a.id, expect.any(Number)]))
    expect(b.id).toBeTruthy()
  })
})