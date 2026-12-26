import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import { handle } from '@main/ipc/registerIpc'
import type { SchemeResult } from '@features/selector/types'
import { buildScheme, generateFormalScheme } from '@features/selector/main/selectorService'

const schemeInputSchema = z.object({
  modelId: z.string().trim().min(1, '先选一个型号').max(80),
  towerQty: z.number().int('设备数量要填整数').min(1, '设备数量要大于 0').max(9999, '设备数量超出上限（9999 台）'),
  customerName: z.string().trim().max(80).optional(),
  note: z.string().trim().max(300).optional()
})

/** 智能选型引擎：按型号读取单台用料并计算采购清单；预览与主动生成分开 */
export function registerSelectorIpc(): void {
  handle(
    CHANNELS.selector.buildScheme,
    schemeInputSchema,
    (input): Promise<SchemeResult> =>
      buildScheme({
        modelId: input.modelId,
        towerQty: input.towerQty,
        customerName: input.customerName,
        note: input.note
      })
  )

  handle(
    CHANNELS.selector.generateScheme,
    schemeInputSchema,
    (input): Promise<SchemeResult> =>
      generateFormalScheme({
        modelId: input.modelId,
        towerQty: input.towerQty,
        customerName: input.customerName,
        note: input.note
      })
  )
}