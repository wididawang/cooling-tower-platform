import { ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import type { z } from 'zod'
import type { Result } from '@shared/types'
import { logger } from '@main/utils/logger'
import { scheduleNotificationSync } from '@features/business/main/notificationScheduler'
import { runNotifySyncAfterWrite, type HandleOptions } from '@main/ipc/notifySyncPolicy'
import { fail, ok, toErrorMessage } from '@main/utils/result'
import { evaluateIpcCall, snapshotFromEvent } from '@main/ipc/ipcTrust'
import { registerAppIpc } from '@features/settings/main/appIpc'
import { registerAttachmentIpc } from '@features/project/main/attachmentIpc'
import { registerDrawingIpc } from '@features/project/main/drawingIpc'
import { registerInventoryIpc } from '@features/inventory/main/ipc'
import { registerLibraryIpc } from '@features/library/main/ipc'
import { registerProductIpc } from '@features/products/main/ipc'
import { registerProjectIpc } from '@features/project/main/projectIpc'
import { registerPurchaseIpc } from '@features/purchase/main/ipc'
import { registerSettingsIpc } from '@features/settings/main/settingsIpc'
import { registerAiIpc } from '@features/settings/main/aiIpc'
import { registerWorkspaceIpc } from '@features/workspace/main/ipc'
import { registerDesignIpc } from '@features/design/main/ipc'
import { registerDocumentsIpc } from '@features/documents/main/ipc'
import { registerDashboardIpc } from '@features/dashboard/main/dashboardIpc'
import { registerWorkcenterIpc } from '@features/workcenter/main/ipc'
import { registerBusinessIpc } from '@features/business/main/ipc'
import { registerEngineeringIpc } from '@features/engineering/main/ipc'
import { registerSelectorIpc } from '@features/selector/main/ipc'
import { registerOrdersIpc } from '@features/orders/main/ipc'

/**
 * 统一包装：可信来源校验 -> fatal 状态检查 -> zod 校验入参 -> 调业务 -> Result 包装 -> 异常兜底。
 * 任何异常都不允许抛到渲染层，否则界面只会白屏。
 */
export function handle<S extends z.ZodTypeAny, R>(
  channel: string,
  schema: S,
  handler: (input: z.infer<S>) => Promise<R> | R,
  options?: HandleOptions
): void {
  ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown): Promise<Result<R>> => {
    const denied = evaluateIpcCall(snapshotFromEvent(event))
    if (denied) {
      logger.warn(`IPC 调用被拒绝：${channel}（${denied}）`)
      return fail(denied)
    }
    const parsed = schema.safeParse(raw)
    if (!parsed.success) {
      logger.warn(`IPC 入参校验失败：${channel}`, parsed.error.issues.map((issue) => issue.message).join('；'))
      // zod 里我们自己写的中文提示（如「台数只能填整数」）直接给用户看，英文默认文案统一收成「参数不合法」
      const first = parsed.error.issues[0]
      const message = first && /[\u4e00-\u9fa5]/.test(first.message) ? first.message : '参数不合法'
      return fail(message)
    }
    try {
      const result = await handler(parsed.data)
      runNotifySyncAfterWrite(options, scheduleNotificationSync)
      return ok<R>(result)
    } catch (error) {
      logger.error(`IPC 处理失败：${channel}`, error)
      return fail(toErrorMessage(error))
    }
  })
}

export function registerAllIpc(): void {
  registerAppIpc()
  registerProjectIpc()
  registerAttachmentIpc()
  registerDrawingIpc()
  registerLibraryIpc()
  registerProductIpc()
  registerInventoryIpc()
  registerPurchaseIpc()
  registerWorkspaceIpc()
  registerSettingsIpc()
  registerAiIpc()
  registerDesignIpc()
  registerDocumentsIpc()
  registerDashboardIpc()
  registerWorkcenterIpc()
  registerBusinessIpc()
  registerEngineeringIpc()
  registerSelectorIpc()
  registerOrdersIpc()
  logger.info('IPC 通道注册完成')
}