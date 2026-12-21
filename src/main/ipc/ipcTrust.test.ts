import { afterEach, describe, expect, it } from 'vitest'
import { evaluateIpcCall, setTrustedRenderer, verifyTrustedSender } from '@main/ipc/ipcTrust'
import {
  assertNotFatal,
  enterFatalMode,
  FATAL_BLOCK_MESSAGE,
  isFatalMode,
  recordUnhandledRejection,
  resetFatalStateForTest
} from '@main/utils/fatalState'

const packagedConfig = {
  webContentsId: 7,
  devServerUrl: null,
  rendererFileUrl: 'file:///C:/app/resources/app.asar/out/renderer/index.html'
}

afterEach(() => {
  resetFatalStateForTest()
  setTrustedRenderer({ webContentsId: 0, devServerUrl: null, rendererFileUrl: '' })
})

describe('TASK-10 IPC 可信调用者校验', () => {
  it('只接受当前主窗口 mainFrame 的精确 allowlist 地址', () => {
    setTrustedRenderer(packagedConfig)
    expect(
      verifyTrustedSender({
        senderId: 7,
        senderDestroyed: false,
        isMainFrame: true,
        frameUrl: packagedConfig.rendererFileUrl
      }).ok
    ).toBe(true)

    // 非主窗口
    expect(
      verifyTrustedSender({
        senderId: 8,
        senderDestroyed: false,
        isMainFrame: true,
        frameUrl: packagedConfig.rendererFileUrl
      }).ok
    ).toBe(false)
    // 子 frame
    expect(
      verifyTrustedSender({
        senderId: 7,
        senderDestroyed: false,
        isMainFrame: false,
        frameUrl: packagedConfig.rendererFileUrl
      }).ok
    ).toBe(false)
    // 任意同源/其他页面地址
    expect(
      verifyTrustedSender({
        senderId: 7,
        senderDestroyed: false,
        isMainFrame: true,
        frameUrl: 'file:///C:/evil/index.html'
      }).ok
    ).toBe(false)
    expect(
      verifyTrustedSender({
        senderId: 7,
        senderDestroyed: false,
        isMainFrame: true,
        frameUrl: `${packagedConfig.rendererFileUrl}?x=1`
      }).ok
    ).toBe(false)
    // hash 前端路由：文件路径不变，必须允许，否则切换任何页面后 IPC 都会被拒
    expect(
      verifyTrustedSender({
        senderId: 7,
        senderDestroyed: false,
        isMainFrame: true,
        frameUrl: `${packagedConfig.rendererFileUrl}#/tasks`
      }).ok
    ).toBe(true)
  })

  it('开发模式允许 dev server 精确地址，路径不同拒绝', () => {
    const config = {
      webContentsId: 3,
      devServerUrl: 'http://localhost:5173/',
      rendererFileUrl: packagedConfig.rendererFileUrl
    }
    const base = { senderId: 3, senderDestroyed: false, isMainFrame: true }
    expect(verifyTrustedSender({ ...base, frameUrl: 'http://localhost:5173/' }, config).ok).toBe(true)
    expect(verifyTrustedSender({ ...base, frameUrl: 'http://localhost:5173/evil' }, config).ok).toBe(false)
    expect(verifyTrustedSender({ ...base, frameUrl: 'http://localhost:5174/' }, config).ok).toBe(false)
  })
})

describe('TASK-06 fatal 故障安全', () => {
  it('uncaughtException 进入 fatal 后阻断 IPC 和写操作，unhandledRejection 只记诊断', () => {
    setTrustedRenderer(packagedConfig)
    const sender = {
      senderId: 7,
      senderDestroyed: false,
      isMainFrame: true,
      frameUrl: packagedConfig.rendererFileUrl
    }
    expect(evaluateIpcCall(sender)).toBeNull()

    const rejection = recordUnhandledRejection(new Error('minor reject'))
    expect(rejection.count).toBe(1)
    expect(isFatalMode()).toBe(false)

    enterFatalMode(new Error('boom'))
    expect(isFatalMode()).toBe(true)
    expect(() => assertNotFatal()).toThrow(FATAL_BLOCK_MESSAGE)
    expect(evaluateIpcCall(sender)).toBe(FATAL_BLOCK_MESSAGE)
    // 再次进入不会覆盖首次原因
    enterFatalMode(new Error('second'))
    expect(isFatalMode()).toBe(true)
  })
})