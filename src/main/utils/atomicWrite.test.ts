import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { writeFileAtomic, writeWorkbookAtomic } from '@main/utils/atomicWrite'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-atomic-write-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('V1.16 O4 原子写盘工具', () => {
  it('写函数中途失败时保留原目标内容且不残留临时文件', async () => {
    const target = path.join(dir, 'export.xlsx')
    writeFileSync(target, 'old-content', 'utf8')
    await expect(
      writeFileAtomic(target, async (tempPath) => {
        writeFileSync(tempPath, 'partial-new-content', 'utf8')
        throw new Error('模拟写入中断')
      })
    ).rejects.toThrow(/模拟写入中断/)
    expect(readFileSync(target, 'utf8')).toBe('old-content')
    expect(readdirSync(dir).filter((name) => name !== 'export.xlsx')).toEqual([])
  })

  it('成功时替换目标内容且不残留临时文件', async () => {
    const target = path.join(dir, 'export.xlsx')
    writeFileSync(target, 'old-content', 'utf8')
    await writeFileAtomic(target, async (tempPath) => {
      writeFileSync(tempPath, 'new-content', 'utf8')
    })
    expect(readFileSync(target, 'utf8')).toBe('new-content')
    expect(readdirSync(dir)).toEqual(['export.xlsx'])
  })

  it('连续两次调用生成的临时路径不同，互不覆盖', async () => {
    const target = path.join(dir, 'export.xlsx')
    const temps: string[] = []
    for (const content of ['first', 'second']) {
      await writeFileAtomic(target, async (tempPath) => {
        temps.push(tempPath)
        expect(existsSync(tempPath)).toBe(false)
        writeFileSync(tempPath, content, 'utf8')
      })
    }
    expect(temps).toHaveLength(2)
    expect(temps[0]).not.toBe(temps[1])
    expect(readFileSync(target, 'utf8')).toBe('second')
  })

  it('工作簿写入失败区分占用、无权限与磁盘空间不足并保留原文件', async () => {
    const target = path.join(dir, 'book.xlsx')
    writeFileSync(target, 'old-book', 'utf8')
    const failing = (code: string) => ({
      xlsx: {
        writeFile: async (tempPath: string) => {
          writeFileSync(tempPath, 'broken', 'utf8')
          throw Object.assign(new Error(`模拟失败 ${code}`), { code })
        }
      }
    })
    await expect(writeWorkbookAtomic(failing('EBUSY'), target)).rejects.toThrow(/占用/)
    await expect(writeWorkbookAtomic(failing('EACCES'), target)).rejects.toThrow(/权限/)
    await expect(writeWorkbookAtomic(failing('ENOSPC'), target)).rejects.toThrow(/磁盘空间不足/)
    expect(readFileSync(target, 'utf8')).toBe('old-book')
    expect(readdirSync(dir)).toEqual(['book.xlsx'])
  })
})