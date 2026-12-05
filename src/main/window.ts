import path from 'path'
import { app, BrowserWindow, shell } from 'electron'
import { APP_NAME } from '@shared/constants'
import { logger } from '@main/utils/logger'

let mainWindow: BrowserWindow | null = null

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

  const window = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1200,
    minHeight: 760,
    show: false,
    title: APP_NAME,
    backgroundColor: '#f5f6f8',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !app.isPackaged
    }
  })

  window.on('ready-to-show', () => {
    window.show()
  })

  window.on('closed', () => {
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
  if (!app.isPackaged && rendererUrl) {
    void window.loadURL(rendererUrl)
  } else {
    void window.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  mainWindow = window
  logger.info('主窗口已创建')
  return window
}
