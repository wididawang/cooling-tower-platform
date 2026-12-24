import path from 'path'
import { describe, expect, it } from 'vitest'
import { resolveTestAppDataRoot } from '../../test/testAppDataRoot'
import { getLogDir } from './paths'

describe('第 11B 前置修复：测试环境 APPDATA 与日志目录隔离', () => {
  it('测试进程的 APPDATA 指向独立临时目录，未初始化时的日志目录也落在该目录下', () => {
    const isolated = resolveTestAppDataRoot()
    expect(path.resolve(process.env.APPDATA ?? '')).toBe(isolated)
    expect(getLogDir()).toBe(path.join(isolated, 'KeldeCoolingPlatform', 'bootstrap-logs'))
    const realRoaming = path.join(process.env.USERPROFILE ?? '', 'AppData', 'Roaming')
    if (realRoaming.length > 'AppData\\Roaming'.length) {
      expect(isolated.toLowerCase()).not.toBe(realRoaming.toLowerCase())
    }
  })
})