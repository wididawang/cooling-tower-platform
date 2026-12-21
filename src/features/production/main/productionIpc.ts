import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import { handle } from '@main/ipc/registerIpc'
import {
  applyPartImport,
  cancelCuttingBatch,
  checkCuttingFiles,
  cloneRevision,
  confirmRevision,
  createAssemblyRecord,
  createCuttingBatch,
  deletePartItem,
  getCuttingBatchDetail,
  listAssemblyRecords,
  listAssemblyTemplates,
  listCuttingBatches,
  listParts,
  listProductionTimeline,
  listRevisions,
  parsePartImportFile,
  recordCuttingResult,
  registerCuttingFile,
  saveAssemblyTemplate,
  savePartItem,
  saveRevision,
  setPartReview,
  signOffAssembly,
  updateAssemblyItem,
  updateAssemblyRecord,
  updateCuttingBatch,
  waiveAssembly
} from '@features/production/main/productionRepo'
import { exportAssemblyExcel, exportPartTemplate, pickAssemblyEvidence, pickExternalFile, pickPartImportFile } from '@features/production/main/productionService'
import type { PartImportPreviewRow, PartItemInput } from '@features/production/types'

const id = z.string().min(1).max(160)
const optText = (max: number) => z.string().max(max).nullable().optional()
const optNum = z.number().min(0).max(1_000_000_000).nullable().optional()

const revisionSchema = z.object({
  id: id.optional(),
  projectId: id,
  revisionNo: z.string().trim().min(1).max(60),
  drawingNo: optText(120),
  drawingVersion: optText(60),
  drawingHash: optText(128),
  note: optText(1000)
})

const partSchema = z.object({
  id: id.optional(),
  revisionId: id,
  modelId: optText(120),
  towerModel: optText(160),
  drawingNo: optText(120),
  drawingVersion: optText(60),
  drawingHash: optText(128),
  partCode: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(200),
  material: optText(120),
  thicknessMm: optNum,
  lengthMm: optNum,
  widthMm: optNum,
  qty: z.number().positive().max(1_000_000_000),
  unit: optText(40),
  note: optText(1000),
  reviewStatus: z.enum(['pending', 'approved', 'rejected']).optional()
})

const importRowSchema = z.object({
  rowNumber: z.number().int().min(1),
  partCode: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(200),
  towerModel: optText(160),
  modelId: optText(120),
  drawingNo: optText(120),
  drawingVersion: optText(60),
  drawingHash: optText(128),
  material: optText(120),
  thicknessMm: optNum,
  lengthMm: optNum,
  widthMm: optNum,
  qty: z.number().positive().max(1_000_000_000),
  unit: optText(40),
  note: optText(1000)
})

const batchSchema = z.object({
  projectId: id,
  revisionId: id,
  plannedDate: optText(20),
  owner: optText(80),
  equipment: optText(120),
  workstation: optText(120),
  materialLot: optText(120),
  note: optText(1000)
})

const resultSchema = z.object({
  batchId: id,
  partItemId: id,
  completedQty: z.number().min(0).max(1_000_000_000),
  scrappedQty: z.number().min(0).max(1_000_000_000),
  reworkedQty: z.number().min(0).max(1_000_000_000),
  reason: optText(1000),
  operator: optText(80),
  attachmentPath: optText(400)
})

export function registerProductionIpc(): void {
  handle(CHANNELS.business.productionRevisions, id, (projectId) => listRevisions(projectId))
  handle(CHANNELS.business.productionRevisionSave, revisionSchema, (input) => saveRevision(input))
  handle(CHANNELS.business.productionRevisionConfirm, z.object({ id, confirmedBy: optText(80) }), (input) => confirmRevision(input.id, input.confirmedBy))
  handle(CHANNELS.business.productionRevisionClone, z.object({ id, newRevisionNo: optText(60) }), (input) => cloneRevision(input.id, input.newRevisionNo))
  handle(CHANNELS.business.productionParts, id, (revisionId) => listParts(revisionId))
  handle(CHANNELS.business.productionPartSave, partSchema, (input) => savePartItem(input as PartItemInput))
  handle(CHANNELS.business.productionPartDelete, id, (partId) => {
    deletePartItem(partId)
  })
  handle(CHANNELS.business.productionPartReview, z.object({ id, status: z.enum(['pending', 'approved', 'rejected']) }), (input) => setPartReview(input.id, input.status))
  handle(CHANNELS.business.productionPartPickImport, z.undefined(), () => pickPartImportFile())
  handle(CHANNELS.business.productionPartPreviewImport, z.string().min(1).max(500), (filePath) => parsePartImportFile(filePath))
  handle(
    CHANNELS.business.productionPartApplyImport,
    z.object({ projectId: id, revisionId: id, sourceFilePath: z.string().max(500), rows: z.array(importRowSchema).max(5000) }),
    (input) => applyPartImport({ ...input, rows: input.rows as PartImportPreviewRow[] })
  )
  handle(CHANNELS.business.productionPartExportTemplate, z.undefined(), () => exportPartTemplate())

  handle(CHANNELS.business.productionBatches, z.string().max(160).optional(), (projectId) => listCuttingBatches(projectId))
  handle(CHANNELS.business.productionBatchDetail, id, (batchId) => getCuttingBatchDetail(batchId))
  handle(CHANNELS.business.productionBatchCreate, batchSchema, (input) => createCuttingBatch(input))
  handle(
    CHANNELS.business.productionBatchUpdate,
    z.object({
      id,
      plannedDate: optText(20),
      owner: optText(80),
      equipment: optText(120),
      workstation: optText(120),
      materialLot: optText(120),
      note: optText(1000)
    }),
    (input) => updateCuttingBatch(input)
  )
  handle(CHANNELS.business.productionBatchCancel, z.object({ id, reason: optText(500) }), (input) => cancelCuttingBatch(input.id, input.reason))
  handle(CHANNELS.business.productionCuttingResult, resultSchema, (input) => recordCuttingResult(input))
  handle(
    CHANNELS.business.productionCuttingFileRegister,
    z.object({ batchId: id, filePath: z.string().trim().min(1).max(500), fileType: optText(40), fileVersion: optText(60), note: optText(500) }),
    (input) => registerCuttingFile(input)
  )
  handle(CHANNELS.business.productionCuttingFileCheck, id, (batchId) => checkCuttingFiles(batchId))
  handle(CHANNELS.business.productionPickExternalFile, z.enum(['nc', 'attachment']).optional(), (kind) => pickExternalFile(kind ?? 'nc'))

  handle(CHANNELS.business.productionAssemblyTemplates, id, (projectId) => listAssemblyTemplates(projectId))
  handle(
    CHANNELS.business.productionAssemblyTemplateSave,
    z.object({
      id: id.optional(),
      projectId: id,
      name: z.string().trim().min(1).max(120),
      note: optText(500),
      items: z.array(z.object({ title: z.string().trim().min(1).max(200), required: z.boolean().optional() })).min(1).max(100)
    }),
    (input) => saveAssemblyTemplate(input)
  )
  handle(CHANNELS.business.productionAssemblyList, z.string().max(160).optional(), (projectId) => listAssemblyRecords(projectId))
  handle(
    CHANNELS.business.productionAssemblyCreate,
    z.object({ batchId: id, templateId: optText(120), title: optText(200), owner: optText(80), note: optText(1000) }),
    (input) => createAssemblyRecord(input)
  )
  handle(
    CHANNELS.business.productionAssemblyUpdate,
    z.object({ id, title: z.string().trim().min(1).max(200).optional(), owner: optText(80), note: optText(1000) }),
    (input) => updateAssemblyRecord(input)
  )
  handle(
    CHANNELS.business.productionAssemblyItemUpdate,
    z.object({
      id,
      result: z.enum(['pending', 'pass', 'fail', 'waived']),
      note: optText(1000),
      photoPath: optText(400),
      checkedBy: optText(80)
    }),
    (input) => updateAssemblyItem(input)
  )
  handle(CHANNELS.business.productionAssemblySignOff, z.object({ id, signoffName: z.string().trim().min(1).max(80) }), (input) => signOffAssembly(input.id, input.signoffName))
  handle(
    CHANNELS.business.productionAssemblyWaive,
    z.object({ id, waivedBy: z.string().trim().min(1).max(80), reason: z.string().trim().min(1).max(1000) }),
    (input) => waiveAssembly(input)
  )
  handle(CHANNELS.business.productionAssemblyExport, id, (recordId) => exportAssemblyExcel(recordId))
  handle(CHANNELS.business.productionAssemblyPickEvidence, id, (projectId) => pickAssemblyEvidence(projectId))
  handle(CHANNELS.business.productionTimeline, id, (projectId) => listProductionTimeline(projectId))
}