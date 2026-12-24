import { mkdirSync, rmSync } from 'fs'
import { resolveTestAppDataRoot } from './testAppDataRoot'

/** 整套测试开始前清空并创建隔离 APPDATA；结束后整目录删除，不在本机留下测试产物 */
export function setup(): void {
  const root = resolveTestAppDataRoot()
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root, { recursive: true })
}

export function teardown(): void {
  rmSync(resolveTestAppDataRoot(), { recursive: true, force: true })
}