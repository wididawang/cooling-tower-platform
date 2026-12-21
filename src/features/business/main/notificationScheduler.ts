import { BrowserWindow } from 'electron'
import { logger } from '@main/utils/logger'

let timer: ReturnType<typeof setTimeout> | null = null

/** 业务写入后延迟节流同步通知，并把最新未读数广播给界面角标 */
export function scheduleNotificationSync(delayMs = 1800): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void import('@features/business/main/notificationsRepo')
      .then((repo) => {
        repo.syncNotifications()
        const unread = repo.getUnreadNotificationCount()
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) win.webContents.send('notifications:updated', unread)
        }
      })
      .catch((error) => logger.warn('业务写入后同步通知失败', error))
  }, delayMs)
}
