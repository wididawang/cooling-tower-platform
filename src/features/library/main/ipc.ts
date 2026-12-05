import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type {
  LibraryDirNode,
  LibraryExportResult,
  LibraryPage,
  LibraryScanResult,
  LibraryStats
} from '@shared/types'
import {
  exportLibraryIndex,
  getLibraryRoot,
  getLibraryStats,
  libraryTree,
  openLibraryFile,
  queryLibrary,
  revealLibraryFile,
  scanLibrary,
  setDirCategory,
  setFileCategory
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

export function registerLibraryIpc(): void {
  handle(CHANNELS.library.scan, emptySchema, (): Promise<LibraryScanResult> => scanLibrary())

  handle(CHANNELS.library.stats, emptySchema, (): LibraryStats => getLibraryStats())

  handle(CHANNELS.library.query, querySchema, (input): LibraryPage => queryLibrary(input))

  handle(CHANNELS.library.tree, z.string().max(500).optional(), (parent): LibraryDirNode[] =>
    libraryTree(parent ?? getLibraryRoot())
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
}
