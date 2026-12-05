import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type { Drawing } from '@shared/types'
import { createDrawing, listDrawings, removeDrawing, updateDrawing } from '@features/project/main/drawingService'
import { handle } from '@main/ipc/registerIpc'

const createSchema = z.object({
  projectId: z.string().min(1, '缺少项目 ID'),
  drawingNo: z.string().trim().min(1, '图纸编号不能为空').max(60, '图纸编号不能超过 60 个字符'),
  name: z.string().trim().max(80, '图纸名称不能超过 80 个字符').optional(),
  rev: z.string().trim().max(30, '版本号不能超过 30 个字符').optional(),
  filePath: z.string().trim().max(260).optional()
})

const updateSchema = z.object({
  id: z.string().min(1, '缺少图纸 ID'),
  patch: z.object({
    name: z.string().trim().max(80, '图纸名称不能超过 80 个字符').nullable().optional(),
    rev: z.string().trim().max(30, '版本号不能超过 30 个字符').nullable().optional(),
    filePath: z.string().trim().max(260).nullable().optional()
  })
})

export function registerDrawingIpc(): void {
  handle(CHANNELS.drawing.list, z.string().min(1, '缺少项目 ID'), (projectId): Drawing[] => listDrawings(projectId))

  handle(CHANNELS.drawing.create, createSchema, (input): Drawing => createDrawing(input))

  handle(CHANNELS.drawing.update, updateSchema, (input): Drawing => updateDrawing(input))

  handle(CHANNELS.drawing.remove, z.string().min(1, '缺少图纸 ID'), (id): void => removeDrawing(id))
}
