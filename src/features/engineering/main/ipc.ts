import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import { handle } from '@main/ipc/registerIpc'
import type { EngineeringModel, ModelDetail } from '@features/engineering/types'
import { getModelDetail, listModels } from '@features/engineering/main/engineeringRepo'

const idSchema = z.string().trim().min(1, '缺少 ID').max(80)

/** 工程资料库（型号级）：型号列表、按型号读取单台用料 */
export function registerEngineeringIpc(): void {
  handle(CHANNELS.engineering.models, z.undefined(), (): EngineeringModel[] => listModels())
  handle(CHANNELS.engineering.modelDetail, idSchema, (modelId): ModelDetail => getModelDetail(modelId))
}