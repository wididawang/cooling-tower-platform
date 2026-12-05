import { BrowserWindow, dialog } from 'electron'
import type { OpenDialogOptions } from 'electron'
import { z } from 'zod'
import { CHANNELS } from '../../shared/channels'
import type { Settings } from '../../shared/types'
import { getSettings, updateSettings } from '../services/settingsService'
import { handle } from './registerIpc'

const emptySchema = z.undefined()

const setSchema = z.object({
  patch: z.object({
    rootDir: z.string().trim().min(1, '资料根目录不能为空').max(260).optional(),
    backupKeep: z.number().int().min(1).max(365).optional()
  })
})

export function registerSettingsIpc(): void {
  handle(CHANNELS.settings.get, emptySchema, (): Settings => getSettings())

  handle(CHANNELS.settings.set, setSchema, (input): Promise<Settings> => updateSettings(input.patch))

  handle(CHANNELS.settings.pickRootDir, emptySchema, async (): Promise<string | null> => {
    const options: OpenDialogOptions = {
      title: '选择项目资料根目录',
      defaultPath: getSettings().rootDir,
      properties: ['openDirectory', 'createDirectory']
    }
    const parent = BrowserWindow.getFocusedWindow()
    const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return null
    return picked.filePaths[0] ?? null
  })
}
