import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('stream/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('stream/promises')>()
  return {
    ...actual,
    pipeline: async () => {
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
    }
  }
})

import { storeImportedFile } from '@features/library/main/libraryStorage'

let dir: string
let rootDir: string
let sourceDir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-library-diskfull-'))
  rootDir = path.join(dir, 'data', 'library')
  sourceDir = path.join(dir, 'sources')
  mkdirSync(sourceDir, { recursive: true })
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('第 9 阶段任务 E：复制/导入过程中磁盘空间不足', () => {
  it('ENOSPC 时导入失败并清理暂存，不留下受管半成品，原文件保持完整', async () => {
    const source = path.join(sourceDir, '大文件.txt')
    writeFileSync(source, 'original-content', 'utf8')
    await expect(storeImportedFile(source, { rootDir })).rejects.toThrow(/导入文件失败.*ENOSPC|ENOSPC/)
    const filesRoot = path.join(rootDir, 'files')
    const leftovers = existsSync(filesRoot) ? readdirSync(filesRoot, { recursive: true }).filter((name) => !String(name).includes('.')) : []
    expect(leftovers).toEqual([])
    expect(existsSync(filesRoot) ? readdirSync(filesRoot, { recursive: true }).filter((entry) => String(entry).endsWith('.txt')) : []).toEqual([])
    const staging = path.join(rootDir, '.staging')
    expect(existsSync(staging) ? readdirSync(staging) : []).toEqual([])
    expect(readFileSync(source, 'utf8')).toBe('original-content')
  })
})