import type { Result } from '@shared/types'
import { toastError, toastSuccess } from '@renderer/store/toastStore'

/** 统一处理 IPC Result：成功提示、失败弹问题框；返回 data 或 null */
export async function runAction<T>(promise: Promise<Result<T>>, successText?: string): Promise<T | null> {
  try {
    const response = await promise
    if (response.ok) {
      if (successText) toastSuccess(successText)
      return response.data
    }
    toastError(response.error)
    return null
  } catch (error) {
    toastError(error instanceof Error ? error.message : '操作失败，请重试')
    return null
  }
}