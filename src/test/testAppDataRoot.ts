import { existsSync } from 'fs'
import os from 'os'
import path from 'path'

/**
 * 单元测试专用临时 APPDATA 根目录（第 11B 前置修复）：
 * 所有 vitest 用例通过 vitest.config.ts 的 test.env 把 APPDATA 指向这里，
 * 避免测试日志/引导配置落到真实用户的 %APPDATA%\KeldeCoolingPlatform。
 * 优先使用 D:\_ai_temp 临时区；其他机器没有该目录时退回系统临时目录。
 */
export function resolveTestAppDataRoot(): string {
  const override = process.env.KELDE_TEST_APPDATA_ROOT?.trim()
  if (override) return path.resolve(override)
  if (process.platform === 'win32' && existsSync('D:\\_ai_temp')) {
    return path.join('D:\\_ai_temp', 'kelde-vitest-appdata')
  }
  return path.join(os.tmpdir(), 'kelde-vitest-appdata')
}