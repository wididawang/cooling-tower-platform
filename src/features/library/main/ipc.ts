import { BrowserWindow, dialog } from 'electron'
import type { OpenDialogOptions } from 'electron'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type {
  LibraryDirNode,
  LibraryExportResult,
  LibraryPage,
  LibraryScanOptions,
  LibraryScanResult,
  LibraryStats
} from '@shared/types'
import {
  addLibraryRoot,
  cancelLibraryScan,
  exportLibraryIndex,
  getLibraryRoot,
  getLibraryRoots,
  getLibraryStats,
  libraryTree,
  openLibraryFile,
  queryLibrary,
  removeLibraryRoot,
  revealLibraryFile,
  scanLibrary,
  setDirCategory,
  setFileCategory,
  syncLibraryIndexRoots
} from '@features/library/main/libraryService'
import { handle } from '@main/ipc/registerIpc'

const emptySchema = z.undefined()

const categorySchema = z.enum(['closed', 'open', 'other'])

const querySchema = z.object({
  keyword: z.string().max(200).optional(),
  category: categorySchema.optional(),
  dir: z.string().max(500).optional(),
  ext: z.string().max(20).optional(),
  exts: z.array(z.string().max(20)).max(30).optional(),
  page: z.number().int().min(1).optional(),
  pageSize: z.number().int().min(10).max(500).optional()
})

const pathSchema = z.string().trim().min(3, '缺少路径').max(500)

const setCategorySchema = z.object({
  path: pathSchema,
  category: categorySchema
})

const setDirSchema = z.object({
  dir: pathSchema,
  category: categorySchema
})

const scanSchema = z
  .object({
    allowPartial: z.boolean().optional()
  })
  .optional()

export function registerLibraryIpc(): void {
  // 来源目录可能在设置页被换过，启动时把旧索引对齐到当前来源，免得列表里还挂着已关掉的目录
  try {
    syncLibraryIndexRoots()
  } catch {
    // 索引对齐失败不影响正常使用，扫描时会重建
  }
  handle(CHANNELS.library.scan, scanSchema, (input): Promise<LibraryScanResult> =>
    scanLibrary((input ?? {}) as LibraryScanOptions)
  )

  handle(CHANNELS.library.cancelScan, emptySchema, (): boolean => cancelLibraryScan())

  handle(CHANNELS.library.stats, emptySchema, (): LibraryStats => getLibraryStats())

  handle(CHANNELS.library.query, querySchema, (input): LibraryPage => queryLibrary(input))

  handle(CHANNELS.library.tree, z.string().max(500).optional(), (parent): LibraryDirNode[] =>
    libraryTree(parent ?? '')
  )

  handle(CHANNELS.library.setCategory, setCategorySchema, (input): LibraryStats =>
    setFileCategory(input.path, input.category)
  )

  handle(CHANNELS.library.setDirCategory, setDirSchema, (input): number =>
    setDirCategory(input.dir, input.category)
  )

  handle(CHANNELS.library.open, pathSchema, (target): Promise<void> => openLibraryFile(target))

  handle(CHANNELS.library.reveal, pathSchema, (target): void => revealLibraryFile(target))

  handle(CHANNELS.library.exportIndex, emptySchema, (): LibraryExportResult => exportLibraryIndex())

  handle(CHANNELS.library.roots, emptySchema, (): string[] => getLibraryRoots())

  handle(CHANNELS.library.pickRoot, emptySchema, async (): Promise<string | null> => {
    const options: OpenDialogOptions = {
      title: '选择要加入资料库的文件夹（只读索引，不复制、不搬动文件）',
      defaultPath: getLibraryRoot(),
      properties: ['openDirectory']
    }
    const parent = BrowserWindow.getFocusedWindow()
    const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || picked.filePaths.length === 0) return null
    return picked.filePaths[0] ?? null
  })

  handle(CHANNELS.library.addRoot, pathSchema, (dirPath): string[] => addLibraryRoot(dirPath))

  handle(CHANNELS.library.removeRoot, pathSchema, (dirPath): string[] => removeLibraryRoot(dirPath))
}
