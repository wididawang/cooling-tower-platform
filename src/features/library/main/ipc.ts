import { BrowserWindow, dialog, shell } from 'electron'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import { handle } from '@main/ipc/registerIpc'
import { getLibraryStorageDir } from '@main/utils/paths'
import {
  listAllLibraryFiles,
  listFolderSummaries,
  listLibraryFiles,
  searchLibraryFiles,
  getLibraryFile,
  getLibraryFileVersions,
  resetLibraryFileContentForParse
} from './libraryRepo'
import {
  addConfigurationLibraryBinding,
  addLibraryFileVersionFromSource,
  copyLibraryFile,
  createFolderService,
  deleteFolderService,
  deleteLibraryFileService,
  downloadLibraryFileTo,
  getConfigurationLibraryContext,
  getLibraryFilePreview,
  importLibraryFile,
  listConfigurationLibraryBindings,
  moveFolderService,
  moveLibraryFileService,
  readConfigurationLibraryFileText,
  removeConfigurationLibraryBinding,
  renameFolderService,
  renameLibraryFileService,
  resolveLibraryFileForSystemOpen,
  restoreLibraryFileService,
  saveConfigurationLibraryBindings,
  updateConfigurationLibraryBinding
} from './libraryService'
import { enqueueLibraryParse } from './libraryParser'
import { rebuildLibrarySearchIndex, searchLibrary, syncLibrarySearchFile } from './librarySearch'
import { scanLibraryImportFolder } from './libraryFolderImport'
import {
  createImportJob,
  getImportJobDetail,
  pauseImportJob,
  retryFailedImportItems,
  startImportJob
} from './libraryImportJob'
import { listImportJobs } from './libraryImportRepo'
import { cleanupOrphanLibraryFiles } from './libraryOrphanCleanup'
import type {
  ConfigurationBoundFolder,
  ConfigurationLibraryContext,
  ConfigurationLibraryTextResult,
  DeleteFolderResult,
  LibraryFile,
  LibraryFilePreview,
  LibraryFileVersion,
  LibraryFolder,
  LibraryFolderImportPlan,
  LibraryFolderSummary,
  LibraryImportJob,
  LibraryImportJobCreateResult,
  LibraryImportJobDetail,
  LibraryImportResult,
  LibraryOrphanCleanupResult,
  LibrarySearchIndexRebuildResult,
  LibrarySearchResult
} from '../types'

const folderNameSchema = z
  .string()
  .trim()
  .min(1, '文件夹名称不能为空')
  .max(120, '文件夹名称不能超过 120 个字符')
const folderIdSchema = z.string().trim().min(1, '文件夹 ID 不能为空').max(80, '文件夹 ID 不合法')
const fileIdSchema = z.string().trim().min(1, '文件 ID 不能为空').max(120, '文件 ID 不合法')
const nullableParentSchema = z.string().trim().min(1, '目标文件夹 ID 不合法').max(80).nullable()
const configurationIdSchema = z.string().trim().min(1, '配置 ID 不能为空').max(100, '配置 ID 不合法')
const jobIdSchema = z.string().trim().min(1, '导入任务 ID 不能为空').max(80, '导入任务 ID 不合法')

function focusedWindow(): BrowserWindow | undefined {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
}

export function registerLibraryIpc(): void {
  handle(CHANNELS.library.listFolders, z.undefined(), (): LibraryFolderSummary[] => listFolderSummaries())

  handle(
    CHANNELS.library.createFolder,
    z.object({
      name: folderNameSchema,
      parentId: nullableParentSchema.optional()
    }),
    (input): LibraryFolder => createFolderService({ name: input.name, parentId: input.parentId ?? null })
  )

  handle(
    CHANNELS.library.renameFolder,
    z.object({
      folderId: folderIdSchema,
      name: folderNameSchema
    }),
    (input): LibraryFolder => renameFolderService(input.folderId, input.name)
  )

  handle(
    CHANNELS.library.moveFolder,
    z.object({
      folderId: folderIdSchema,
      parentId: nullableParentSchema
    }),
    (input): LibraryFolder => moveFolderService(input.folderId, input.parentId)
  )

  handle(
    CHANNELS.library.deleteFolder,
    z.object({
      folderId: folderIdSchema,
      confirmNonEmpty: z.boolean().optional()
    }),
    (input): DeleteFolderResult => deleteFolderService(input.folderId, { confirmNonEmpty: input.confirmNonEmpty === true })
  )

  handle(
    CHANNELS.library.listFiles,
    z
      .object({
        folderId: z.string().trim().min(1).max(80).nullable().optional()
      })
      .optional(),
    (input): LibraryFile[] => {
      const folderId = input?.folderId ?? null
      return folderId ? listLibraryFiles(folderId) : listAllLibraryFiles()
    }
  )

  handle(
    CHANNELS.library.searchFiles,
    z
      .object({
        folderId: z.string().trim().min(1).max(80).nullable().optional(),
        keyword: z.string().max(200, '搜索关键词过长').optional(),
        extension: z.string().max(30).optional()
      })
      .optional(),
    (input): LibraryFile[] =>
      searchLibraryFiles({
        folderId: input?.folderId ?? null,
        keyword: input?.keyword ?? '',
        extension: input?.extension ?? 'all'
      })
  )

  handle(
    CHANNELS.library.searchLibrary,
    z
      .object({
        folderId: z.string().trim().min(1).max(80).nullable().optional(),
        scope: z.enum(['folder', 'subtree', 'all']).optional(),
        view: z.enum(['browse', 'recent']).optional(),
        keyword: z.string().max(200, '搜索关键词过长').optional(),
        extension: z.string().max(30).optional(),
        sort: z.enum(['name', 'updated', 'created', 'size']).optional(),
        order: z.enum(['asc', 'desc']).optional(),
        page: z.number().int().min(1).max(100000).optional(),
        pageSize: z.number().int().min(1).max(200).optional()
      })
      .optional(),
    (input): LibrarySearchResult => searchLibrary(input ?? {})
  )

  handle(CHANNELS.library.rebuildSearchIndex, z.undefined(), async (): Promise<LibrarySearchIndexRebuildResult> => {
    return rebuildLibrarySearchIndex(getLibraryStorageDir())
  })

  handle(CHANNELS.library.restoreFile, z.object({ fileId: fileIdSchema }), async (input): Promise<LibraryFile> => {
    return restoreLibraryFileService(input.fileId, getLibraryStorageDir())
  })

  handle(CHANNELS.library.pickImportFiles, z.undefined(), async (): Promise<string[]> => {
    const parent = focusedWindow()
    const options = {
      title: '选择要导入资料库的文件',
      properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[]
    }
    const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    return picked.canceled ? [] : picked.filePaths
  })

  // 整夹导入：主进程弹文件夹选择框并扫描（不把任意文件系统扫描能力开放给渲染层）；
  // 冒烟构建可用 KELDE_SMOKE_IMPORT_FOLDER 指定目录跳过原生选择框，正式构建编译期消除
  handle(CHANNELS.library.pickImportFolder, z.undefined(), async (): Promise<LibraryFolderImportPlan | null> => {
    const smokeFolder =
      typeof __KELDE_SMOKE__ !== 'undefined' && __KELDE_SMOKE__ ? process.env.KELDE_SMOKE_IMPORT_FOLDER : undefined
    let pickedPath: string | null = null
    if (smokeFolder) {
      pickedPath = smokeFolder
    } else {
      const parent = focusedWindow()
      const options = {
        title: '选择要导入资料库的文件夹（保留内部子文件夹层级）',
        properties: ['openDirectory'] as 'openDirectory'[]
      }
      const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
      if (picked.canceled || !picked.filePaths[0]) return null
      pickedPath = picked.filePaths[0]
    }
    return scanLibraryImportFolder(pickedPath, getLibraryStorageDir())
  })

  handle(
    CHANNELS.library.importFile,
    z.object({
      folderId: folderIdSchema,
      sourcePath: z.string().trim().min(1, '导入文件路径不能为空').max(1000)
    }),
    (input): Promise<LibraryImportResult> => importLibraryFile(input, getLibraryStorageDir())
  )

  // 第 11 阶段：批量导入任务（主进程后台执行；整夹导入不再在渲染层逐文件排队）
  handle(
    CHANNELS.library.createImportJob,
    z.object({
      sourceRoot: z.string().trim().min(1, '导入来源文件夹不能为空').max(1000),
      targetParentId: nullableParentSchema
    }),
    (input): Promise<LibraryImportJobCreateResult> =>
      createImportJob({ sourceRoot: input.sourceRoot, targetParentId: input.targetParentId }, getLibraryStorageDir())
  )

  handle(
    CHANNELS.library.listImportJobs,
    z.object({ limit: z.number().int().min(1).max(50).optional() }).optional(),
    (input): LibraryImportJob[] => listImportJobs(input?.limit ?? 10)
  )

  handle(CHANNELS.library.getImportJobDetail, z.object({ jobId: jobIdSchema }), (input): LibraryImportJobDetail => {
    return getImportJobDetail(input.jobId)
  })

  handle(CHANNELS.library.startImportJob, z.object({ jobId: jobIdSchema }), (input): Promise<LibraryImportJob> => {
    return startImportJob(input.jobId, getLibraryStorageDir())
  })

  handle(CHANNELS.library.pauseImportJob, z.object({ jobId: jobIdSchema }), (input): Promise<LibraryImportJob> => {
    return pauseImportJob(input.jobId)
  })

  handle(
    CHANNELS.library.retryFailedImportItems,
    z.object({ jobId: jobIdSchema }),
    (input): Promise<LibraryImportJob> => retryFailedImportItems(input.jobId, getLibraryStorageDir())
  )

  handle(
    CHANNELS.library.renameFile,
    z.object({
      fileId: fileIdSchema,
      name: z.string().trim().min(1, '文件名称不能为空').max(255, '文件名称不能超过 255 个字符')
    }),
    (input): LibraryFile => renameLibraryFileService(input.fileId, input.name)
  )

  handle(
    CHANNELS.library.moveFile,
    z.object({ fileId: fileIdSchema, folderId: folderIdSchema }),
    (input): LibraryFile => moveLibraryFileService(input.fileId, input.folderId)
  )

  handle(
    CHANNELS.library.copyFile,
    z.object({ fileId: fileIdSchema, folderId: folderIdSchema }),
    (input): Promise<LibraryFile> => copyLibraryFile(input, getLibraryStorageDir())
  )

  handle(CHANNELS.library.deleteFile, z.object({ fileId: fileIdSchema }), (input): LibraryFile => {
    return deleteLibraryFileService(input.fileId)
  })

  handle(CHANNELS.library.downloadFile, fileIdSchema, async (fileId): Promise<string | null> => {
    const file = getLibraryFile(fileId)
    const parent = focusedWindow()
    const options = {
      title: '下载资料到指定位置',
      defaultPath: file.name
    }
    const picked = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return null
    return downloadLibraryFileTo(fileId, picked.filePath, getLibraryStorageDir())
  })

  handle(CHANNELS.library.openWithSystem, fileIdSchema, async (fileId): Promise<void> => {
    const target = await resolveLibraryFileForSystemOpen(fileId, getLibraryStorageDir())
    const failure = await shell.openPath(target)
    if (failure) throw new Error(`无法调用系统程序打开：${failure}`)
  })

  handle(
    CHANNELS.library.getPreview,
    fileIdSchema,
    (fileId): Promise<LibraryFilePreview> => getLibraryFilePreview(fileId, getLibraryStorageDir())
  )

  handle(CHANNELS.library.listVersions, fileIdSchema, (fileId): LibraryFileVersion[] => getLibraryFileVersions(fileId))

  handle(CHANNELS.library.retryParse, fileIdSchema, (fileId): LibraryFile => {
    resetLibraryFileContentForParse(fileId)
    // 重新解析期间先清空该文件当前版本正文索引，解析完成后再写入新正文
    try {
      syncLibrarySearchFile(fileId, { body: '' })
    } catch {
      /* 索引异常不影响重新解析 */
    }
    enqueueLibraryParse(fileId)
    return getLibraryFile(fileId)
  })

  handle(CHANNELS.library.addVersion, fileIdSchema, async (fileId): Promise<LibraryFile | null> => {
    const file = getLibraryFile(fileId)
    const parent = focusedWindow()
    const options = {
      title: `选择「${file.name}」的新版本文件`,
      properties: ['openFile'] as 'openFile'[]
    }
    const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return null
    return addLibraryFileVersionFromSource(fileId, picked.filePaths[0], getLibraryStorageDir())
  })

  // ---------- 工程配置（tower_configurations.id）关联资料库文件夹 ----------
  handle(
    CHANNELS.library.listConfigurationBindings,
    configurationIdSchema,
    (configurationId): ConfigurationBoundFolder[] => listConfigurationLibraryBindings(configurationId)
  )

  handle(
    CHANNELS.library.configurationLibraryContext,
    configurationIdSchema,
    (configurationId): Promise<ConfigurationLibraryContext> =>
      getConfigurationLibraryContext(configurationId, getLibraryStorageDir())
  )

  handle(
    CHANNELS.library.addConfigurationBinding,
    z.object({
      configurationId: configurationIdSchema,
      folderId: folderIdSchema,
      includeSubfolders: z.boolean().optional()
    }),
    (input): ConfigurationBoundFolder[] => addConfigurationLibraryBinding(input)
  )

  handle(
    CHANNELS.library.removeConfigurationBinding,
    z.object({
      configurationId: configurationIdSchema,
      folderId: folderIdSchema
    }),
    (input): ConfigurationBoundFolder[] => removeConfigurationLibraryBinding(input)
  )

  handle(
    CHANNELS.library.updateConfigurationBinding,
    z.object({
      configurationId: configurationIdSchema,
      folderId: folderIdSchema,
      includeSubfolders: z.boolean()
    }),
    (input): ConfigurationBoundFolder[] => updateConfigurationLibraryBinding(input)
  )

  handle(
    CHANNELS.library.saveConfigurationBindings,
    z.object({
      configurationId: configurationIdSchema,
      folderIds: z.array(folderIdSchema).max(200, '关联文件夹数量不能超过 200 个'),
      includeSubfolders: z.boolean().optional(),
      includeSubfoldersByFolder: z
        .record(z.string().max(80, '文件夹 ID 不合法'), z.boolean())
        .refine((map) => Object.keys(map).length <= 200, '关联文件夹选项不能超过 200 个')
        .optional()
    }),
    (input): ConfigurationBoundFolder[] => saveConfigurationLibraryBindings(input)
  )

  handle(
    CHANNELS.library.readConfigurationFileText,
    z.object({
      configurationId: configurationIdSchema,
      fileId: fileIdSchema
    }),
    (input): Promise<ConfigurationLibraryTextResult> =>
      readConfigurationLibraryFileText(input.configurationId, input.fileId, getLibraryStorageDir())
  )

  // ---------- 孤儿受管副本安全清理（第 11B 前置修复） ----------
  handle(
    CHANNELS.library.cleanupOrphanFiles,
    z.object({
      keys: z.array(z.string().trim().min(1).max(300)).max(5000, '一次最多处理 5000 个候选文件'),
      confirm: z.boolean()
    }),
    (input): Promise<LibraryOrphanCleanupResult> =>
      cleanupOrphanLibraryFiles({ rootDir: getLibraryStorageDir(), keys: input.keys, confirm: input.confirm })
  )
}