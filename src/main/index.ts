import path from 'path'
import { app, BrowserWindow, Menu, session } from 'electron'
import { closeDb, initDb } from '@main/db'
import { registerAllIpc } from '@main/ipc/registerIpc'
import { ensureDailyBackup } from '@features/settings/main/backupService'
import { logger } from '@main/utils/logger'
import { createMainWindow, focusMainWindow } from '@main/window'

// 先定数据目录再碰 app 的任何路径 API，保证 db/备份/日志都落在同一个根下
app.setName('CoolingPlatform')
app.setPath('userData', path.join(app.getPath('appData'), 'CoolingPlatform'))
app.setAppUserModelId('com.kelde.coolingplatform')

async function bootstrap(): Promise<void> {
  await app.whenReady()
  logger.info('应用已就绪，开始初始化')

  if (app.isPackaged) {
    Menu.setApplicationMenu(null)
    // 打包版加 CSP；如打包后出现白屏，可把 script-src 放宽为 'self' 'unsafe-inline' 再排查
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self' data:; connect-src 'self'"
          ]
        }
      })
    })
  }

  // 初始化失败也要让窗口起来，用户至少能看到错误提示
  try {
    await initDb()
    await ensureDailyBackup()
  } catch (error) {
    logger.error('启动初始化失败（数据库或备份）', error)
  }

  registerAllIpc()
  createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  // 禁止渲染层挂载 webview
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => {
      event.preventDefault()
    })
  })

  app.on('second-instance', () => {
    focusMainWindow()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    closeDb()
  })

  void bootstrap()
}
logger.info('进程启动')
