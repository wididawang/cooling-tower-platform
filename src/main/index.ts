import path from 'path'
import { app, BrowserWindow, dialog, Menu, session } from 'electron'
import { closeDb, initDb } from '@main/db'
import { registerAllIpc } from '@main/ipc/registerIpc'
import { ensureDailyBackup } from '@features/settings/main/backupService'
import { applyPendingRestore } from '@features/settings/main/restoreService'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'
import { createMainWindow, focusMainWindow } from '@main/window'

// 先定数据目录再碰 app 的任何路径 API，保证 db/备份/日志都落在同一个根下
app.setName('CoolingPlatform')
app.setPath('userData', path.join(app.getPath('appData'), 'CoolingPlatform'))
app.setAppUserModelId('com.kelde.coolingplatform')

// 全局兜底：主进程里任何没接住的异常都不许把进程带走，至少写进日志
process.on('uncaughtException', (error) => {
  logger.error('未捕获异常（进程继续运行）', error)
})
process.on('unhandledRejection', (reason) => {
  logger.error('未处理的 Promise 拒绝（进程继续运行）', reason)
})

/** 渲染进程崩了要留痕并自动把界面拉回来，别让用户对着一张白屏 */
let rendererRestarts = 0

app.on('render-process-gone', (_event, contents, details) => {
  logger.error(`渲染进程异常退出：${details.reason}`, details)
  if (details.reason === 'clean-exit') return
  if (rendererRestarts >= 3) {
    logger.error('渲染进程反复崩溃，停止自动重启，请查看日志')
    return
  }
  rendererRestarts += 1
  try {
    if (!contents.isDestroyed()) contents.reload()
  } catch (error) {
    logger.error('重新加载界面失败', error)
  }
})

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

  // 上次在设置页安排过「从备份恢复」的话，必须赶在 initDb 打开任何连接之前替换数据库
  let restoredFile: string | null = null
  try {
    restoredFile = await applyPendingRestore()
  } catch (error) {
    const message = error instanceof AppError ? error.message : '从备份恢复数据失败，原数据库没有改动'
    logger.error('启动时执行数据恢复失败', error)
    dialog.showErrorBox('数据恢复没有成功', `${message}\n\n程序会继续用原来的数据启动。`)
  }

  // 初始化失败也要让窗口起来，用户至少能看到错误提示
  let dbReady = true
  try {
    await initDb()
  } catch (error) {
    dbReady = false
    logger.error('启动初始化失败（数据库）', error)
  }
  if (!dbReady) {
    dialog.showErrorBox(
      '数据库没有打开成功',
      `程序能打开，但保存、新建这些操作都会失败。\n\n请把下面目录里最新的日志发给维护的人：\n${path.join(app.getPath('userData'), 'logs')}`
    )
  } else if (restoredFile) {
    // 等主窗口起来再弹，免得对话框出现在任务栏后面
    const restoredName = restoredFile
    setTimeout(() => {
      dialog
        .showMessageBox({
          type: 'info',
          title: '数据已恢复',
          message: `已从备份「${restoredName}」恢复数据。`,
          detail: '恢复前的数据已自动另存为一份 pre-restore 备份，在设置页的备份列表里还能找到。',
          buttons: ['知道了']
        })
        .catch(() => undefined)
    }, 800)
  }

  // 每日备份要 VACUUM 整库（几十 MB），放后台跑，别拖着首屏
  void ensureDailyBackup().catch((error) => logger.error('每日备份失败', error))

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

  // 窗口都关完、进程退出前才关库。
  // 放 before-quit 的话，菜单退出会先关库，关窗拦截里渲染层最后的落库就写不进去了。
  app.on('will-quit', () => {
    closeDb()
  })

  void bootstrap()
}
logger.info('进程启动')
