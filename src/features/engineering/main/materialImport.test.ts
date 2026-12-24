import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import ExcelJS from 'exceljs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import { createFolder } from '@features/library/main/libraryRepo'
import { importLibraryFile } from '@features/library/main/libraryService'
import { parseMaterialImportBuffer, parseMaterialImportFromLibrary } from './materialImport'

let dir: string
let rootDir: string
let db: ShimDb

async function buildWorkbook(rows: Array<[string, string, number, string, string]>): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('采购清单')
  sheet.addRow(['型号：KBL-250T'])
  sheet.addRow(['数量：2台'])
  sheet.addRow(['序号', '组件名称', '型号规格', '采购数量', '单位', '备注'])
  rows.forEach((row, index) => sheet.addRow([index + 1, ...row]))
  const data = await workbook.xlsx.writeBuffer()
  return Buffer.from(data as ArrayBuffer)
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-material-import-'))
  rootDir = path.join(dir, 'library')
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

describe('第 10 阶段：采购清单导入统一走内置资料库，不依赖外部文件路径', () => {
  it('从内存字节解析采购清单，保留抬头与按台数折算结果', async () => {
    const buffer = await buildWorkbook([
      ['冷却器', '6×L-100', 12, '台', ''],
      ['板件', '1000×1000×2', 8, '件', '']
    ])
    const preview = await parseMaterialImportBuffer('rename-anywhere.xlsx', buffer)
    expect(preview.fileName).toBe('rename-anywhere.xlsx')
    expect(preview.towerModel).toBe('KBL-250T')
    expect(preview.headerQty).toBe(2)
    expect(preview.rows).toHaveLength(2)
    expect(preview.rows[0]).toMatchObject({ category: '冷却器', spec: '6×L-100', unit: '台', qtyPerTower: 6 })
    expect(preview.rows[1]).toMatchObject({ category: '板件', spec: '1000×1000×2', unit: '件', qtyPerTower: 4 })
    expect(preview.warnings.some((text) => text.includes('2 台'))).toBe(true)
  })

  it('从内置资料库读取受管副本；原始来源文件删除后仍能解析，复制件带 fileId', async () => {
    const folder = createFolder({ name: '采购清单导入' })
    const source = path.join(dir, '外部来源-采购清单.xlsx')
    writeFileSync(source, await buildWorkbook([['冷却器', '6×L-100', 12, '台', '']]))
    const imported = await importLibraryFile({ folderId: folder.id, sourcePath: source }, rootDir)
    // 删掉原始文件，证明后续解析只依赖资料库自己的受管副本
    rmSync(source)

    const preview = await parseMaterialImportFromLibrary(imported.file.id, rootDir)
    expect(preview.libraryFileId).toBe(imported.file.id)
    expect(preview.libraryFolderName).toBe('采购清单导入')
    expect(preview.rows[0]).toMatchObject({ spec: '6×L-100', qtyPerTower: 6 })
  })

  it('非 xlsx 或损坏文件直接拒绝，不写入资料库', async () => {
    await expect(parseMaterialImportBuffer('清单.xls', Buffer.from('x'))).rejects.toThrow(/不是 xlsx 文件/)
    await expect(parseMaterialImportBuffer('损坏.xlsx', Buffer.from('not-an-excel-file'))).rejects.toThrow(/打不开/)
  })
})