import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import { handle } from '@main/ipc/registerIpc'
import type { SchemeResult } from '@features/selector/types'
import { buildScheme } from '@features/selector/main/selectorService'

/** V4.0 智能选型引擎：生成采购方案（纯计算在主进程完成，渲染层只拿结果展示） */
export function registerSelectorIpc(): void {
  handle(
    CHANNELS.selector.buildScheme,
    z.object({
      configurationId: z.string().trim().min(1, '先选一个配置').max(80),
      towerQty: z.number().int('设备数量要填整数').min(1, '设备数量要大于 0').max(9999, '设备数量超出上限（9999 台）'),
      customerName: z.string().trim().max(80).optional(),
      note: z.string().trim().max(300).optional()
    }),
    (input): SchemeResult =>
      buildScheme({
        configurationId: input.configurationId,
        towerQty: input.towerQty,
        customerName: input.customerName,
        note: input.note
      })
  )
}