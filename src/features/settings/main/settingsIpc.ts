import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type { Settings } from '@shared/types'
import { getSettings, updateSettings } from '@features/settings/main/settingsService'
import { handle } from '@main/ipc/registerIpc'

const emptySchema = z.undefined()

const setSchema = z.object({
  patch: z.object({
    backupKeep: z.number().int().min(1).max(365).optional(),
    offsiteBackupDir: z.string().max(500).optional()
  })
})

export function registerSettingsIpc(): void {
  handle(CHANNELS.settings.get, emptySchema, (): Settings => getSettings())

  handle(CHANNELS.settings.set, setSchema, (input): Promise<Settings> => updateSettings(input.patch))
}