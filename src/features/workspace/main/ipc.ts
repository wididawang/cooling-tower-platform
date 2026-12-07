import { BrowserWindow, dialog } from 'electron'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type {
  CadImportResult,
  Workspace,
  WorkspaceDetail,
  WorkspaceFilePage
} from '@shared/types'
import {
  addPaths,
  createWorkspace,
  importCadFiles,
  listAllWorkspaces,
  openWorkspaceFile,
  queryWorkspaceFiles,
  removeRoot,
  removeWorkspace,
  renameWorkspace,
  rescanWorkspace,
  revealWorkspaceFile,
  resolveWorkspaceDetail
} from '@features/workspace/main/workspaceService'
import { handle } from '@main/ipc/registerIpc'

const emptySchema = z.undefined()

const idSchema = z.string().trim().min(1, '缺少窗口 ID').max(80)

const kindSchema = z.enum([
  'inventor',
  'cad',
  'sheet',
  'doc',
  'pdf',
  'image',
  'model3d',
  'archive',
  'other'
])

const querySchema = z.object({
  workspaceId: idSchema.optional(),
  keyword: z.string().max(200).optional(),
  kind: kindSchema.optional(),
  page: z.number().int().min(1).optional(),
  pageSize: z.number().int().min(10).max(500).optional()
})

const renameSchema = z.object({
  id: idSchema,
  patch: z.object({
    name: z.string().trim().min(1).max(60).optional(),
    note: z.string().max(500).nullable().optional()
  })
})

const addPathsSchema = z.object({
  workspaceId: idSchema,
  paths: z.array(z.string().trim().min(1).max(1000)).min(1).max(200)
})

export function registerWorkspaceIpc(): void {
  handle(CHANNELS.workspace.list, emptySchema, (): Workspace[] => listAllWorkspaces())

  handle(CHANNELS.workspace.detail, idSchema, (id): WorkspaceDetail => resolveWorkspaceDetail(id))

  handle(CHANNELS.workspace.create, z.string().max(60).optional(), (name): Workspace => createWorkspace(name))

  handle(CHANNELS.workspace.rename, renameSchema, (input): Workspace => renameWorkspace(input.id, input.patch))

  handle(CHANNELS.workspace.remove, idSchema, (id): void => removeWorkspace(id))

  handle(CHANNELS.workspace.addPaths, addPathsSchema, (input): Promise<WorkspaceDetail> =>
    addPaths(input.workspaceId, input.paths)
  )

  handle(
    CHANNELS.workspace.pickAndAdd,
    z.object({ workspaceId: idSchema, mode: z.enum(['file', 'directory']) }),
    async (input): Promise<WorkspaceDetail | null> => {
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const picked =
        input.mode === 'directory'
          ? await dialog.showOpenDialog(window, {
              title: '选择冷却塔资料文件夹',
              properties: ['openDirectory']
            })
          : await dialog.showOpenDialog(window, {
              title: '选择冷却塔文件',
              properties: ['openFile', 'multiSelections']
            })
      if (picked.canceled || picked.filePaths.length === 0) return null
      return addPaths(input.workspaceId, picked.filePaths)
    }
  )

  // CAD 卡拖入：复制进「CAD 图纸库」再登记；原文件不动
  handle(
    CHANNELS.workspace.importCadFiles,
    z.object({
      workspaceId: idSchema,
      paths: z.array(z.string().trim().min(1).max(500)).min(1).max(200)
    }),
    (input): Promise<CadImportResult> => importCadFiles(input.workspaceId, input.paths)
  )

  // CAD 卡「添加 CAD」：选 dwg/dxf 后同样复制入库
  handle(
    CHANNELS.workspace.pickCad,
    z.object({ workspaceId: idSchema }),
    async (input): Promise<CadImportResult | null> => {
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const picked = await dialog.showOpenDialog(window, {
        title: '选择 CAD 图纸（可多选，会复制到 CAD 图纸库）',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'CAD 图纸（dwg/dxf）', extensions: ['dwg', 'dxf'] }]
      })
      if (picked.canceled || picked.filePaths.length === 0) return null
      return importCadFiles(input.workspaceId, picked.filePaths)
    }
  )

  handle(
    CHANNELS.workspace.removeRoot,
    z.object({ workspaceId: idSchema, rootPath: z.string().trim().min(1).max(1000) }),
    (input): Promise<WorkspaceDetail> => removeRoot(input.workspaceId, input.rootPath)
  )

  handle(CHANNELS.workspace.rescan, idSchema, (id): Promise<WorkspaceDetail> => rescanWorkspace(id))

  handle(CHANNELS.workspace.query, querySchema, (input): WorkspaceFilePage => queryWorkspaceFiles(input))

  handle(CHANNELS.workspace.open, z.number().int().positive(), (id): Promise<void> => openWorkspaceFile(id))

  handle(CHANNELS.workspace.reveal, z.number().int().positive(), (id): void => revealWorkspaceFile(id))
}
