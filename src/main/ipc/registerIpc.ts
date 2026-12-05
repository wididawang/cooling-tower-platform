import { ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import type { z } from 'zod'
import type { Result } from '@shared/types'
import { logger } from '@main/utils/logger'
import { fail, ok, toErrorMessage } from '@main/utils/result'
import { registerAppIpc } from '@features/settings/main/appIpc'
import { registerAttachmentIpc } from '@features/project/main/attachmentIpc'
import { registerDrawingIpc } from '@features/project/main/drawingIpc'
import { registerLibraryIpc } from '@features/library/main/ipc'
import { registerProjectIpc } from '@features/project/main/projectIpc'
import { registerPurchaseIpc } from '@features/purchase/main/ipc'
import { registerSettingsIpc } from '@features/settings/main/settingsIpc'
import { registerWorkspaceIpc } from '@features/workspace/main/ipc'

/**
 * 统一包装：zod 校验入参 -> 调业务 -> Result 包装 -> 异常兜底。
 * 任何异常都不允许抛到渲染层，否则界面只会白屏。
 */
export function handle<S extends z.ZodTypeAny, R>(
  channel: string,
  schema: S,
  handler: (input: z.infer<S>) => Promise<R> | R
): void {
  ipcMain.handle(channel, async (_event: IpcMainInvokeEvent, raw: unknown): Promise<Result<R>> => {
    const parsed = schema.safeParse(raw)
    if (!parsed.success) {
      logger.warn(`IPC 入参校验失败：${channel}`, parsed.error.issues.map((issue) => issue.message).join('；'))
      return fail('参数不合法')
    }
    try {
      return ok<R>(await handler(parsed.data))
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
  registerPurchaseIpc()
  registerWorkspaceIpc()
  registerSettingsIpc()
  logger.info('IPC 通道注册完成')
}
