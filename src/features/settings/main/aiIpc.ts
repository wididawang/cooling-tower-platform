import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type { AiSettings, AiTestResult } from '@shared/types'
import { getAiSettings, testAiSettings, updateAiSettings } from '@features/settings/main/aiSettings'
import { handle } from '@main/ipc/registerIpc'

const patchSchema = z.object({
  enabled: z.boolean().optional(),
  baseUrl: z.string().max(500).optional(),
  model: z.string().max(200).optional(),
  apiKey: z.string().max(300).optional(),
  timeoutSec: z.number().int().min(5).max(120).optional()
})

export function registerAiIpc(): void {
  handle(CHANNELS.ai.get, z.undefined(), (): AiSettings => getAiSettings())
  handle(CHANNELS.ai.set, patchSchema, (input): AiSettings => updateAiSettings(input))
  handle(CHANNELS.ai.test, z.undefined(), (): Promise<AiTestResult> => testAiSettings())
}
