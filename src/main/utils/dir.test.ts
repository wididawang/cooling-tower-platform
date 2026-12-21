import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isInside, realpathBestEffort } from '@main/utils/dir'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-dir-test-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('TASK-11 isInside 与 realpath', () => {
  it('普通路径、子路径允许，同级前缀和 .. 穿越拒绝', () => {
    const root = path.join(dir, 'root')
    mkdirSync(root, { recursive: true })
    expect(isInside(root, root)).toBe(true)
    expect(isInside(root, path.join(root, 'a', 'b.txt'))).toBe(true)
    expect(isInside(root, path.join(root, '..', 'root2', 'a.txt'))).toBe(false)
    expect(isInside(root, path.join(dir, 'root-evil', 'a.txt'))).toBe(false)
    expect(isInside(root, path.join(dir, 'other.txt'))).toBe(false)
  })

  it('不存在的目标沿父目录解析真实路径', () => {
    const root = path.join(dir, 'root')
    mkdirSync(root, { recursive: true })
    const future = path.join(root, 'new-dir', 'new.txt')
    expect(realpathBestEffort(future).toLowerCase()).toContain(path.basename(root).toLowerCase())
    expect(isInside(root, future)).toBe(true)
    expect(isInside(root, path.join(root, '..', 'escape', 'new.txt'))).toBe(false)
  })

  it('父目录是指向外部目录的 junction/符号链接时按真实位置拒绝越界', () => {
    const root = path.join(dir, 'root')
    const outside = path.join(dir, 'outside')
    mkdirSync(root, { recursive: true })
    mkdirSync(outside, { recursive: true })
    writeFileSync(path.join(outside, 'secret.txt'), 'secret', 'utf8')
    const link = path.join(root, 'link-out')
    try {
      symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir')
    } catch {
      // 当前机器不允许建链接时跳过（核心判断仍由前两条覆盖）
      return
    }
    expect(isInside(root, path.join(link, 'secret.txt'))).toBe(false)
    expect(isInside(root, path.join(link, 'not-exist.txt'))).toBe(false)
  })
})