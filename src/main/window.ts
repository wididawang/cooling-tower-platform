import path from 'path'
import { appendFileSync, existsSync } from 'fs'
import { pathToFileURL } from 'url'
import { app, BrowserWindow, ipcMain, screen, shell } from 'electron'
import { APP_NAME } from '@shared/constants'
import { CHANNELS } from '@shared/channels'
import { logger } from '@main/utils/logger'
import { clearTrustedRenderer, setTrustedRenderer } from '@main/ipc/ipcTrust'
import { getSetting, setSetting } from '@features/settings/main/settingsRepo'

let mainWindow: BrowserWindow | null = null

/**
 * 是否按开发服务器模式运行：正常情况下看 !app.isPackaged；
 * 如果执行环境强制 ELECTRON_FORCE_IS_PACKAGED=true，但 out/renderer/index.html 不存在且提供了 ELECTRON_RENDERER_URL，仍按开发模式处理，避免误加载不存在的文件白屏。
 */
export function isDevServerRuntime(): boolean {
  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  if (!rendererUrl) return false
  if (!app.isPackaged) return true
  return !existsSync(path.join(__dirname, '../renderer/index.html'))
}

/** 记住上次窗口大小和位置，下次打开还是原样 */
const KEY_BOUNDS = 'windowBounds'
const DEFAULT_WIDTH = 1360
const DEFAULT_HEIGHT = 860

interface SavedBounds {
  width: number
  height: number
  x?: number
  y?: number
}

function readBounds(): SavedBounds {
  const fallback: SavedBounds = { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }
  try {
    const raw = getSetting(KEY_BOUNDS)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<SavedBounds>
    const width = Math.max(1000, Math.round(Number(parsed.width) || DEFAULT_WIDTH))
    const height = Math.max(640, Math.round(Number(parsed.height) || DEFAULT_HEIGHT))
    const result: SavedBounds = { width, height }
    // 只有位置确实落在某块屏幕里才恢复，否则交给系统居中，免得窗口跑到屏幕外看不见
    if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
      const visible = screen.getAllDisplays().some((display) => {
        const area = display.workArea
        return (
          parsed.x! >= area.x - 40 &&
          parsed.y! >= area.y - 40 &&
          parsed.x! < area.x + area.width - 80 &&
          parsed.y! < area.y + area.height - 80
        )
      })
      if (visible) {
        result.x = parsed.x
        result.y = parsed.y
      }
    }
    return result
  } catch {
    // 读设置失败（库没起来/旧值坏了）就用默认尺寸，不能拦住开窗
    return fallback
  }
}

function saveBounds(window: BrowserWindow): void {
  try {
    if (window.isDestroyed()) return
    const bounds = window.isMaximized() || window.isFullScreen() ? window.getNormalBounds() : window.getBounds()
    const data: SavedBounds = { width: bounds.width, height: bounds.height, x: bounds.x, y: bounds.y }
    setSetting(KEY_BOUNDS, JSON.stringify(data))
  } catch {
    /* 记不住尺寸不影响使用 */
  }
}

/** 关窗链路留痕：只写个小文件，排查“点了关闭要等两秒”这类问题时直接看 */
function traceClose(line: string): void {
  try {
    appendFileSync(path.join(app.getPath('userData'), 'close-trace.log'), `${Date.now()} ${line}\n`, 'utf8')
  } catch {
    /* 诊断日志失败不影响关闭 */
  }
}

/** 关窗前留给渲染层落库的时间，超时就强关，不能让用户关不掉窗口 */
const CLOSE_FLUSH_TIMEOUT = 1500

export function focusMainWindow(): void {
  if (!mainWindow) {
    createMainWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

export function createMainWindow(): BrowserWindow {
  if (mainWindow) {
    focusMainWindow()
    return mainWindow
  }

  const bounds = readBounds()
  const window = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    ...(bounds.x === undefined || bounds.y === undefined ? {} : { x: bounds.x, y: bounds.y }),
    minWidth: 1000,
    // 1366×768 的笔记本上 760 就顶到任务栏了，留出标题栏和任务栏
    minHeight: 640,
    show: false,
    title: APP_NAME,
    backgroundColor: '#081522',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      // 启动动画是纯视频轨，窗口不在前台时 Chromium 会暂停它省电；关闭后台节流保证启动动画正常播放
      backgroundThrottling: false,
      devTools: !app.isPackaged || isDevServerRuntime()
    }
  })

  // 在窗口销毁前记住 webContents id：closed 事件里再读 window.webContents.id 会抛 "Object has been destroyed"
  const trustedWebContentsId = window.webContents.id
  window.on('ready-to-show', () => {
    window.show()
  })

  /**
   * 关窗前先让渲染层把在编辑的行落库。
   * 只拦一次：超时或渲染层回了 flush-done 就放行，绝不把窗口卡死。
   */
  let flushing = false
  let allowClose = false
  let flushTimer: NodeJS.Timeout | null = null

  const finishClose = (reason: string): void => {
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    logger.info(`关窗：${reason}`)
    traceClose(`finishClose ${reason}`)
    flushing = false
    allowClose = true
    // destroy 而不是 close：close 会再走一遍 close 事件，多绕一圈还容易卡在 2 秒兜底上
    if (!window.isDestroyed()) window.destroy()
  }

  const onFlushDone = (event: Electron.IpcMainEvent): void => {
    traceClose(`flushDone 收到，sender 匹配=${event.sender === window.webContents}，flushing=${flushing}`)
    if (event.sender !== window.webContents) return
    if (!flushing) return
    finishClose('渲染层已落库')
  }
  ipcMain.on(CHANNELS.app.flushDone, onFlushDone)

  window.on('close', (event) => {
    traceClose(`close 事件 allowClose=${allowClose} flushing=${flushing} destroyed=${window.isDestroyed()}`)
    saveBounds(window)
    if (allowClose || window.isDestroyed()) return
    event.preventDefault()
    if (flushing) return
    flushing = true
    window.webContents.send(CHANNELS.app.beforeClose)
    flushTimer = setTimeout(() => finishClose('等待渲染层超时，强制关闭'), CLOSE_FLUSH_TIMEOUT)
  })

  window.on('closed', () => {
    ipcMain.removeListener(CHANNELS.app.flushDone, onFlushDone)
    clearTrustedRenderer(trustedWebContentsId)
    if (flushTimer) clearTimeout(flushTimer)
    mainWindow = null
  })

  // 站外链接交给系统浏览器，绝不在应用窗口里打开
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  // 阻止窗口被导航到别的地址；站外 http(s) 链接改由系统浏览器打开
  window.webContents.on('will-navigate', (event, url) => {
    const currentUrl = window.webContents.getURL()
    if (url === currentUrl) return
    event.preventDefault()
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url)
    }
  })

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  const rendererFile = path.join(__dirname, '../renderer/index.html')
  const devServerUrl = isDevServerRuntime() && rendererUrl ? rendererUrl : null
  // 只信任当前主窗口 mainFrame，URL 走精确 allowlist（dev server 或打包后的 index.html）
  setTrustedRenderer({
    webContentsId: window.webContents.id,
    devServerUrl,
    rendererFileUrl: pathToFileURL(rendererFile).href
  })
  if (devServerUrl) {
    void window.loadURL(devServerUrl)
  } else {
    void window.loadFile(rendererFile)
  }

  mainWindow = window
  logger.info('主窗口已创建')
  return window
}
