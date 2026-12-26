import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import { handle } from '@main/ipc/registerIpc'
import type {
  MaterialImportApplyResult,
  MaterialImportBatch,
  MaterialImportBatchDetail,
  MaterialImportCreateResult,
  MaterialImportDiff
} from '@features/materialImport/types'
import {
  approveMaterialImportBatch,
  createMaterialImportBatch,
  diffMaterialImportBatch,
  getMaterialImportBatch,
  listMaterialImportBatches,
  rejectMaterialImportBatch
} from '@features/materialImport/main/materialImportService'

const idSchema = z.string().trim().min(1, '缺少批次 ID').max(80)
const statusSchema = z.enum(['pending', 'approved', 'rejected', 'applied']).optional()
const approveSchema = z.object({
  batchId: idSchema,
  operator: z.string().trim().min(1, '缺少审核人').max(80),
  note: z.string().max(500).optional(),
  confirmQtyBlank: z.boolean().optional()
})
const rejectSchema = z.object({
  batchId: idSchema,
  operator: z.string().trim().min(1, '缺少审核人').max(80),
  note: z.string().max(500).optional()
})

/** 待审核通道：豆包 JSON 导入校验、差异报告、审核入库/拒绝（UI 待后续接入） */
export function registerMaterialImportIpc(): void {
  // 豆包 JSON 结构由 service 按整理规范整批校验并返回错误清单，这里只挡非对象入参
  handle(CHANNELS.materialImport.createBatch, z.record(z.string(), z.unknown()), (input): MaterialImportCreateResult =>
    createMaterialImportBatch(input)
  )
  handle(CHANNELS.materialImport.listBatches, statusSchema, (status): MaterialImportBatch[] =>
    listMaterialImportBatches(status)
  )
  handle(CHANNELS.materialImport.batchDetail, idSchema, (batchId): MaterialImportBatchDetail =>
    getMaterialImportBatch(batchId)
  )
  handle(CHANNELS.materialImport.diff, idSchema, (batchId): MaterialImportDiff => diffMaterialImportBatch(batchId))
  handle(CHANNELS.materialImport.approve, approveSchema, (input): MaterialImportApplyResult =>
    approveMaterialImportBatch(input)
  )
  handle(CHANNELS.materialImport.reject, rejectSchema, (input): MaterialImportBatch => rejectMaterialImportBatch(input))
}
