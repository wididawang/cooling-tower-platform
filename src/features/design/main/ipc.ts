import { BrowserWindow, dialog, shell } from 'electron'
import type { OpenDialogOptions } from 'electron'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type { DesignBuildResult, DesignParsedRequirement, DesignProjectScan } from '@shared/types'
import type { LibraryProjectResult, LibraryTower } from '@features/design/types'
import { buildElbow } from '@features/design/main/elbowBuild'
import { DEFAULT_PROJECT_DIR, scanProject } from '@features/design/main/scan'
import { importRequirement } from '@features/design/main/parseRequirement'
import { ensureOutDir, generateLibraryProject, listLibraryTowers } from '@features/design/main/libraryProject'
import { handle } from '@main/ipc/registerIpc'

const elbowSchema = z.object({
  od: z.number().min(1).max(2000),
  wall: z.number().min(0.1).max(200),
  rb: z.number().min(1).max(5000),
  leg: z.number().min(1).max(5000),
  sockD: z.number().min(1).max(2000),
  sockDepth: z.number().min(1).max(2000),
  outPath: z.string().max(500).optional()
})

const scanSchema = z.object({ dir: z.string().max(500).optional() })

async function pickProjectDir(): Promise<string | null> {
  const options: OpenDialogOptions = {
    title: '选择 Inventor 项目文件夹',
    defaultPath: DEFAULT_PROJECT_DIR,
    properties: ['openDirectory']
  }
  const parent = BrowserWindow.getFocusedWindow()
  const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  if (picked.canceled || picked.filePaths.length === 0) return null
  return picked.filePaths[0] ?? null
}

async function pickRequirementFiles(): Promise<string[]> {
  const options: OpenDialogOptions = {
    title: '选需求材料（参数表照片 / Excel / 型号文本）',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: '需求材料', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'xlsx', 'txt', 'json', 'csv', 'md'] },
      { name: '全部文件', extensions: ['*'] }
    ]
  }
  const parent = BrowserWindow.getFocusedWindow()
  const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  if (picked.canceled) return []
  return picked.filePaths
}

async function pickLibraryOutDir(): Promise<string | null> {
  const options: OpenDialogOptions = {
    title: '选择生成项目结构的输出目录',
    defaultPath: 'G:\\lc\\AI产出\\项目',
    properties: ['openDirectory', 'createDirectory']
  }
  const parent = BrowserWindow.getFocusedWindow()
  const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  if (picked.canceled || picked.filePaths.length === 0) return null
  return ensureOutDir(picked.filePaths[0] ?? '')
}

export function registerDesignIpc(): void {
  handle(CHANNELS.design.buildElbow, elbowSchema, (input): Promise<DesignBuildResult> => buildElbow(input))
  handle(CHANNELS.design.scanProject, scanSchema, (input): DesignProjectScan => scanProject(input.dir))
  handle(CHANNELS.design.pickProjectDir, z.undefined(), (): Promise<string | null> => pickProjectDir())
  handle(CHANNELS.design.pickRequirementFiles, z.undefined(), (): Promise<string[]> => pickRequirementFiles())
  handle(
    CHANNELS.design.importRequirement,
    z.array(z.string().max(500)).min(1).max(12),
    (paths): Promise<DesignParsedRequirement> => importRequirement(paths)
  )
  handle(CHANNELS.design.openPath, z.string().max(500), async (absPath): Promise<void> => {
    const error = await shell.openPath(absPath)
    if (error) throw new Error(`打不开这个文件：${error}`)
  })

  handle(CHANNELS.design.listLibraryTowers, z.undefined(), (): LibraryTower[] => listLibraryTowers())
  handle(
    CHANNELS.design.generateLibraryProject,
    z.object({
      tower: z.string().min(1).max(40),
      qty: z.number().min(1).max(50),
      outDir: z.string().max(500).optional()
    }),
    (input): LibraryProjectResult => generateLibraryProject(input)
  )
  handle(CHANNELS.design.pickLibraryOutDir, z.undefined(), (): Promise<string | null> => pickLibraryOutDir())
}
