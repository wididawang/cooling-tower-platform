import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const state = vi.hoisted(() => ({
  db: null as unknown as ShimDb,
  roots: [] as string[],
  settings: {} as Record<string, string>
}))

vi.mock('@main/db', () => ({ getDb: () => state.db }))
vi.mock('@main/utils/logger', () => ({ logger: { info: () => {}, warn: () => {}, error: () => {} } }))
vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  shell: { openPath: async () => '', showItemInFolder: () => {} }
}))
vi.mock('@features/settings/main/settingsService', () => ({
  getSettings: () => ({ libraryRoots: state.roots, backupKeep: 5 }),
  saveLibraryRoots: (roots: string[]) => {
    state.roots = roots
    return roots
  }
}))
vi.mock('@features/settings/main/settingsRepo', () => ({
  getSetting: (key: string) => state.settings[key] ?? null
}))

import {
  activateGeneration,
  activeGenerationId,
  createScanGeneration,
  failGeneration,
  getActiveGeneration,
  insertFilesForGeneration
} from '@features/library/main/libraryRepo'
import {
  cancelLibraryScan,
  getLibraryStats,
  libraryTree,
  queryLibrary,
  scanLibrary
} from '@features/library/main/libraryService'

let dir: string

function touch(file: string): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, 'dwg-content', 'utf8')
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-library-scan-'))
  state.db = new ShimDb(path.join(dir, 'test.db'))
  state.db.pragma('foreign_keys = ON')
  applyMigrations(state.db)
  state.roots = []
  state.settings = {}
})

afterEach(() => {
  state.db.close()
  rmSync(dir, { recursive: true, force: true })
})

async function waitTick(ms = 30): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

describe('TASK-04 资料索引 staging + 原子切换', () => {
  it('扫描成功后 active generation、目录统计和文件列表同步更新', async () => {
    const root = path.join(dir, 'rootA')
    touch(path.join(root, 'a.dwg'))
    touch(path.join(root, 'sub', 'b.dwg'))
    state.roots = [root]

    const result = await scanLibrary()
    expect(result).toMatchObject({ totalFiles: 2, partial: false, skippedCount: 0 })
    expect(result.generationId).toBeTypeOf('number')
    const active = getActiveGeneration()
    expect(active?.status).toBe('active')
    expect(Number(active?.file_count)).toBe(2)
    expect(activeGenerationId()).toBe(result.generationId)

    const page = queryLibrary({})
    expect(page.total).toBe(2)
    expect(page.items.map((item) => item.name).sort()).toEqual(['a.dwg', 'b.dwg'])
    expect(queryLibrary({ keyword: 'a.dwg' }).total).toBe(1)

    const stats = getLibraryStats()
    expect(stats).toMatchObject({ totalFiles: 2, partial: false, skippedCount: 0, generationId: result.generationId })
    const tree = libraryTree('')
    expect(tree).toHaveLength(1)
    expect(tree[0]).toMatchObject({ path: path.join(root, 'sub'), directFiles: 1, totalFiles: 1 })
    expect(libraryTree(path.join(root, 'sub'))).toEqual([])
    expect(getActiveGeneration()?.finished_at).toBeTruthy()
  })

  it('取消扫描：丢弃 staging，旧索引保持不变', async () => {
    const root = path.join(dir, 'rootA')
    touch(path.join(root, 'keep1.dwg'))
    touch(path.join(root, 'keep2.dwg'))
    state.roots = [root]
    const first = await scanLibrary()
    const oldGen = first.generationId

    // 加很多文件让扫描在检查点停住
    for (let index = 0; index < 300; index += 1) touch(path.join(root, `bulk-${index}.dwg`))
    const pending = scanLibrary()
    let sawScanning = false
    for (let index = 0; index < 2000; index += 1) {
      if (getLibraryStats().scanning) {
        sawScanning = true
        break
      }
      await new Promise((resolve) => setImmediate(resolve))
    }
    expect(sawScanning).toBe(true)
    expect(cancelLibraryScan()).toBe(true)
    await expect(pending).rejects.toThrow(/扫描已取消，原有索引保持不变/)

    expect(activeGenerationId()).toBe(oldGen)
    expect(queryLibrary({}).total).toBe(2)
    expect(getLibraryStats()).toMatchObject({ generationId: oldGen, partial: false })
    const latest = state.db
      .prepare('SELECT status FROM library_scan_generations ORDER BY id DESC LIMIT 1')
      .get() as { status: string }
    expect(latest.status).toBe('cancelled')
    await waitTick()
  })

  it('任一来源目录不可访问：默认严格模式报错，显式允许部分扫描时保留该来源的旧索引', async () => {
    const rootA = path.join(dir, 'rootA')
    const rootB = path.join(dir, 'rootB')
    touch(path.join(rootA, 'a.dwg'))
    touch(path.join(rootA, 'b.dwg'))
    touch(path.join(rootB, 'c.dwg'))
    state.roots = [rootA, rootB]
    const first = await scanLibrary()
    expect(first.totalFiles).toBe(3)
    const gen = first.generationId

    // rootB 断链；rootA 新增 d.dwg
    rmSync(rootB, { recursive: true, force: true })
    touch(path.join(rootA, 'd.dwg'))

    await expect(scanLibrary()).rejects.toThrow(/来源目录不存在或无法访问/)
    expect(activeGenerationId()).toBe(gen)
    expect(queryLibrary({}).total).toBe(3)

    const partial = await scanLibrary({ allowPartial: true })
    expect(partial.partial).toBe(true)
    expect(partial.skippedCount).toBe(1)
    expect(partial.totalFiles).toBe(4)
    expect(partial.generationId).not.toBe(gen)

    const names = queryLibrary({}).items.map((item) => item.name).sort()
    expect(names).toEqual(['a.dwg', 'b.dwg', 'c.dwg', 'd.dwg'])
    // 未扫描 rootB 的旧索引 c.dwg 仍然保留
    expect(queryLibrary({ keyword: 'c.dwg' }).items[0]?.root).toBe(rootB)
    expect(getLibraryStats()).toMatchObject({ totalFiles: 4, partial: true, skippedCount: 1 })
    await waitTick()
  })

  it('全部来源目录都不可访问时即使允许部分扫描也报错，不激活空 generation', async () => {
    const root = path.join(dir, 'rootA')
    touch(path.join(root, 'a.dwg'))
    state.roots = [root]
    const first = await scanLibrary()

    rmSync(root, { recursive: true, force: true })
    await expect(scanLibrary({ allowPartial: true })).rejects.toThrow(/来源目录都不存在或不可访问/)
    expect(activeGenerationId()).toBe(first.generationId)
    expect(queryLibrary({}).total).toBe(1)
  })

  it('staging 写中断/行数校验失败不影响 active；失败标记后 staging 行被清理', async () => {
    const root = path.join(dir, 'rootA')
    touch(path.join(root, 'a.dwg'))
    state.roots = [root]
    const first = await scanLibrary()
    const oldGen = first.generationId!

    const staging = createScanGeneration(new Date().toISOString())
    insertFilesForGeneration(staging, [
      {
        path: path.join(root, 'staging.dwg'),
        dir: root,
        name: 'staging.dwg',
        ext: 'dwg',
        sizeBytes: 3,
        modifiedAt: new Date().toISOString(),
        category: 'other',
        categorySource: 'auto',
        root,
        summary: '',
        keywords: ''
      }
    ])
    // active 仍指向旧 generation，查询看不到 staging 行
    expect(activeGenerationId()).toBe(oldGen)
    expect(queryLibrary({}).items.map((item) => item.name)).toEqual(['a.dwg'])

    expect(() => activateGeneration(staging, 999, 1, 1, false, 0, new Date().toISOString())).toThrow(
      /staging 校验失败/
    )
    expect(activeGenerationId()).toBe(oldGen)
    expect(getActiveGeneration()?.status).toBe('active')

    failGeneration(staging, 'failed', '模拟扫描中断', 10)
    const row = state.db
      .prepare('SELECT status, error FROM library_scan_generations WHERE id = ?')
      .get(staging) as { status: string; error: string }
    expect(row).toMatchObject({ status: 'failed', error: '模拟扫描中断' })
    await waitTick()
    const remaining = state.db
      .prepare('SELECT COUNT(*) AS n FROM library_files WHERE generation_id = ?')
      .get(staging) as { n: number }
    expect(Number(remaining.n)).toBe(0)
    expect(queryLibrary({}).total).toBe(1)
  })
})