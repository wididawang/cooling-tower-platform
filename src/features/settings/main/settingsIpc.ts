import { BrowserWindow, dialog } from 'electron'
import type { OpenDialogOptions } from 'electron'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type { Settings } from '@shared/types'
import { getSettings, updateSettings } from '@features/settings/main/settingsService'
import { handle } from '@main/ipc/registerIpc'

const emptySchema = z.undefined()

const setSchema = z.object({
  patch: z.object({
    rootDir: z.string().trim().min(1, '资料根目录不能为空').max(260).optional(),
    libraryRoot: z.string().trim().min(1, '资料库目录不能为空').max(260).optional(),
    libraryRoots: z.array(z.string().trim().min(1).max(260)).max(30).optional(),
    materialExportDir: z.string().trim().min(1, '单台用料保存目录不能为空').max(260).optional(),
    purchaseExportDir: z.string().trim().min(1, '采购清单保存目录不能为空').max(260).optional(),
    inventoryExportDir: z.string().trim().min(1, '库存材料保存目录不能为空').max(260).optional(),
    cadLibraryDir: z.string().trim().min(1, 'CAD 图纸保存目录不能为空').max(260).optional(),
    inventorDir: z.string().trim().max(260).optional(),
    backupKeep: z.number().int().min(1).max(365).optional()
  })
})

async function pickDirectory(title: string, defaultPath: string): Promise<string | null> {
  const options: OpenDialogOptions = {
    title,
    defaultPath,
    properties: ['openDirectory']
  }
  const parent = BrowserWindow.getFocusedWindow()
  const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  if (picked.canceled || picked.filePaths.length === 0) return null
  return picked.filePaths[0] ?? null
}

export function registerSettingsIpc(): void {
  handle(CHANNELS.settings.get, emptySchema, (): Settings => getSettings())

  handle(CHANNELS.settings.set, setSchema, (input): Promise<Settings> => updateSettings(input.patch))

  handle(CHANNELS.settings.pickRootDir, emptySchema, (): Promise<string | null> =>
    pickDirectory('选择项目资料根目录', getSettings().rootDir)
  )

  handle(CHANNELS.settings.pickLibraryRoot, emptySchema, (): Promise<string | null> =>
    pickDirectory('选择资料库根目录（既有文件所在处，不会搬动文件）', getSettings().libraryRoot)
  )

  handle(CHANNELS.settings.pickMaterialDir, emptySchema, (): Promise<string | null> =>
    pickDirectory('选择单台用料 Excel 保存目录（每个塔型一个文件）', getSettings().materialExportDir)
  )

  handle(CHANNELS.settings.pickPurchaseDir, emptySchema, (): Promise<string | null> =>
    pickDirectory('选择采购清单 Excel 保存目录（每张单一个文件）', getSettings().purchaseExportDir)
  )

  handle(CHANNELS.settings.pickInventoryDir, emptySchema, (): Promise<string | null> =>
    pickDirectory('选择库存材料 Excel 保存目录', getSettings().inventoryExportDir)
  )

  handle(CHANNELS.settings.pickCadDir, emptySchema, (): Promise<string | null> =>
    pickDirectory('选择 CAD 图纸库保存目录（拖入的 dwg/dxf 会复制到这里）', getSettings().cadLibraryDir)
  )

  handle(CHANNELS.settings.pickInventorDir, emptySchema, (): Promise<string | null> =>
    pickDirectory('选择 Inventor 模型目录（只读引用，不复制文件）', getSettings().inventorDir)
  )
}
