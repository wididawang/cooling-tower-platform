import { resolve } from 'path'
import { defineConfig } from 'vitest/config'
import { resolveTestAppDataRoot } from './src/test/testAppDataRoot'

/** 只测纯函数：不起 Electron、不连库，跑一次一两秒 */
export default defineConfig({
  resolve: {
    alias: {
      '@main': resolve(__dirname, 'src/main'),
      '@shared': resolve(__dirname, 'src/shared'),
      '@features': resolve(__dirname, 'src/features'),
      '@renderer': resolve(__dirname, 'src/renderer/src')
    }
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    reporters: 'basic',
    // 第 11B 前置修复：测试进程使用独立临时 APPDATA，绝不写入真实用户 Roaming 目录
    env: { APPDATA: resolveTestAppDataRoot() },
    globalSetup: ['./src/test/globalSetup.ts']
  }
})
