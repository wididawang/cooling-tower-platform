import { randomUUID } from 'crypto'
import type { Drawing, DrawingInput, DrawingPatch, DrawingUpdateInput } from '@shared/types'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'
import * as drawingRepo from '@features/project/main/drawingRepo'
import * as projectRepo from '@features/project/main/projectRepo'

function normalizeText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function assertProject(projectId: string): void {
  const project = projectRepo.findById(projectId)
  if (!project) throw new AppError('项目不存在或已删除')
}

export function listDrawings(projectId: string): Drawing[] {
  assertProject(projectId)
  return drawingRepo.listByProject(projectId)
}

export function createDrawing(input: DrawingInput): Drawing {
  assertProject(input.projectId)
  const drawingNo = input.drawingNo.trim()
  if (!drawingNo) throw new AppError('图纸编号不能为空')
  if (drawingNo.length > 60) throw new AppError('图纸编号不能超过 60 个字符')
  if (drawingRepo.existsByNo(input.projectId, drawingNo)) throw new AppError('该图纸编号已登记过')

  const name = normalizeText(input.name)
  if (name && name.length > 80) throw new AppError('图纸名称不能超过 80 个字符')
  const rev = normalizeText(input.rev)
  if (rev && rev.length > 30) throw new AppError('版本号不能超过 30 个字符')

  const id = randomUUID()
  drawingRepo.insertDrawing(id, { ...input, drawingNo, name: name ?? undefined, rev: rev ?? undefined }, new Date().toISOString())
  const created = drawingRepo.findById(id)
  if (!created) throw new AppError('图纸登记失败')
  logger.info(`登记图纸 ${created.drawingNo}（${created.projectId}）`)
  return created
}

export function updateDrawing(input: DrawingUpdateInput): Drawing {
  const current = drawingRepo.findById(input.id)
  if (!current) throw new AppError('图纸记录不存在')

  const patch: DrawingPatch = {}
  if (input.patch.name !== undefined) {
    const name = normalizeText(input.patch.name)
    if (name && name.length > 80) throw new AppError('图纸名称不能超过 80 个字符')
    patch.name = name
  }
  if (input.patch.rev !== undefined) {
    const rev = normalizeText(input.patch.rev)
    if (rev && rev.length > 30) throw new AppError('版本号不能超过 30 个字符')
    patch.rev = rev
  }
  if (input.patch.filePath !== undefined) patch.filePath = normalizeText(input.patch.filePath)

  drawingRepo.applyPatch(current.id, patch)
  const updated = drawingRepo.findById(current.id)
  if (!updated) throw new AppError('图纸记录不存在')
  logger.info(`更新图纸 ${updated.drawingNo}`)
  return updated
}

/** 只删登记行，磁盘上的图纸文件不动 */
export function removeDrawing(id: string): void {
  const current = drawingRepo.findById(id)
  if (!current) throw new AppError('图纸记录不存在')
  drawingRepo.removeDrawing(id)
  logger.info(`删除图纸登记 ${current.drawingNo}`)
}
