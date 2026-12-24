import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import { handle } from '@main/ipc/registerIpc'
import { getLibraryStorageDir } from '@main/utils/paths'
import type { SchemeResult } from '@features/selector/types'
import { buildScheme, generateFormalScheme } from '@features/selector/main/selectorService'

const schemeInputSchema = z.object({
  configurationId: z.string().trim().min(1, '先选一个配置').max(80),
  towerQty: z.number().int('设备数量要填整数').min(1, '设备数量要大于 0').max(9999, '设备数量超出上限（9999 台）'),
  customerName: z.string().trim().max(80).optional(),
  note: z.string().trim().max(300).optional()
})

/** V4.0 智能选型引擎：预览计算与主动生成正式方案分开，预览绝不写正式方案历史 */
export function registerSelectorIpc(): void {
  handle(
    CHANNELS.selector.buildScheme,
    schemeInputSchema,
    (input): Promise<SchemeResult> =>
      buildScheme(
        {
          configurationId: input.configurationId,
          towerQty: input.towerQty,
          customerName: input.customerName,
          note: input.note
        },
        { libraryRootDir: getLibraryStorageDir(), recordUsage: false }
      )
  )

  handle(
    CHANNELS.selector.generateScheme,
    schemeInputSchema,
    (input): Promise<SchemeResult> =>
      generateFormalScheme(
        {
          configurationId: input.configurationId,
          towerQty: input.towerQty,
          customerName: input.customerName,
          note: input.note
        },
        { libraryRootDir: getLibraryStorageDir() }
      )
  )
}