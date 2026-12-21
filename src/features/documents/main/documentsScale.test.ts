import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as docs from '@features/documents/main/documentsRepo'
import {
  activateGeneration,
  createScanGeneration,
  listFiles
} from '@features/library/main/libraryRepo'

let dir: string
let db: ShimDb

const FILE_COUNT = 30_000

function ms(startedAt: number): number {
  return Math.round((performance.now() - startedAt) * 10) / 10
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-perf-30k-'))
  db = new ShimDb(path.join(dir, 'perf.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
})

afterEach(() => {
  holder.db = null
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('TASK-11 3 万条性能基线', () => {
  it('技术档案：SQL 分页、关键词搜索、COUNT 与全盘检查在基线内', async () => {
    const existing = path.join(dir, 'KBL-350T-总装图.pdf')
    writeFileSync(existing, 'pdf')
    const insert = db.prepare(
      `INSERT INTO technical_documents (title, category, product_model, file_path, file_path_key, file_ext, file_size, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pdf', 3, 'valid', ?, ?)`
    )
    const now = new Date().toISOString()
    db.transaction(() => {
      for (let index = 0; index < FILE_COUNT; index += 1) {
        const model = index % 10 === 0 ? 'KBL-350T' : index % 3 === 0 ? 'KEDK-500T' : 'KEDK-1200T'
        const filePath = path.join(dir, `doc-${String(index).padStart(5, '0')}-${model}.pdf`)
        insert.run(
          `${model} 冷却塔技术文件 ${index}`,
          index % 2 === 0 ? '设计图纸' : '工艺文件',
          model,
          // 前 100 条指向真实存在的同一个文件路径会被 UNIQUE 限制，因此只有第 0 条用真实路径，其余用唯一虚拟路径
          index === 0 ? existing : filePath,
          index === 0 ? docs.normalizeDocumentPathKey(existing) : docs.normalizeDocumentPathKey(filePath),
          now,
          now
        )
      }
    })()

    const tList = performance.now()
    const page = await docs.listDocuments({ page: 50, pageSize: 50 })
    const listMs = ms(tList)
    expect(page).toMatchObject({ total: FILE_COUNT, page: 50, pageSize: 50 })
    expect(page.items).toHaveLength(50)

    const tSearch = performance.now()
    const searched = await docs.listDocuments({ keyword: 'KBL-350T', page: 1, pageSize: 50 })
    const searchMs = ms(tSearch)
    expect(searched.total).toBe(3000)
    expect(searched.items).toHaveLength(50)

    const tCount = performance.now()
    const counted = await docs.listDocuments({ category: '设计图纸', page: 1, pageSize: 50 })
    const countMs = ms(tCount)
    expect(counted.total).toBe(15000)

    const tCheck = performance.now()
    const checked = await docs.checkDocumentIndex()
    const checkMs = ms(tCheck)
    expect(checked.total).toBe(FILE_COUNT)
    expect(checked.exists).toBe(1)
    expect(checked.missing).toBe(FILE_COUNT - 1)

    console.info(
      `[perf-baseline][documents-30000] list(page50/size50)=${listMs}ms search(KBL-350T)=${searchMs}ms count(filter)=${countMs}ms checkAll=${checkMs}ms`
    )
    expect(listMs).toBeLessThan(2000)
    expect(searchMs).toBeLessThan(3000)
    expect(countMs).toBeLessThan(2000)
    expect(checkMs).toBeLessThan(30_000)
  })

  it('资料索引：3 万文件分页列表、关键词搜索与目录统计在基线内', () => {
    const gen = createScanGeneration(new Date().toISOString())
    const root = path.join(dir, 'library-root')
    const insert = db.prepare(
      `INSERT INTO library_files
        (generation_id, path, dir, name, ext, size_bytes, modified_at, category, category_source, root, summary, keywords, scanned_at)
       VALUES (?, ?, ?, ?, 'dwg', 1024, ?, ?, 'auto', ?, '', '', ?)`
    )
    const modified = new Date().toISOString()
    db.transaction(() => {
      for (let index = 0; index < FILE_COUNT; index += 1) {
        const name =
          index % 10 === 0
            ? `KBL-350T-总装图-${index}.dwg`
            : index % 3 === 0
              ? `KEDK-500T-外形图-${index}.dwg`
              : `KEDK-1200T-基础图-${index}.dwg`
        const filePath = path.join(root, `sub-${index % 50}`, name)
        insert.run(gen, filePath, path.dirname(filePath), name, modified, index % 2 === 0 ? 'closed' : 'open', root, modified)
      }
    })()
    activateGeneration(gen, FILE_COUNT, 0, 1, false, 0, modified)

    const tList = performance.now()
    const page = listFiles({ page: 100, pageSize: 50 })
    const listMs = ms(tList)
    expect(page).toMatchObject({ total: FILE_COUNT, page: 100, pageSize: 50 })
    expect(page.items).toHaveLength(50)

    const tSearch = performance.now()
    const searched = listFiles({ keyword: 'KBL-350T', page: 1, pageSize: 50 })
    const searchMs = ms(tSearch)
    expect(searched.total).toBe(3000)
    expect(searched.items).toHaveLength(50)

    const tCat = performance.now()
    const category = listFiles({ category: 'closed', page: 1, pageSize: 50 })
    const catMs = ms(tCat)
    expect(category.total).toBe(15000)

    console.info(
      `[perf-baseline][library-30000] list(page100/size50)=${listMs}ms search(KBL-350T)=${searchMs}ms count(category)=${catMs}ms`
    )
    expect(listMs).toBeLessThan(2000)
    expect(searchMs).toBeLessThan(3000)
    expect(catMs).toBeLessThan(2000)
  })
})