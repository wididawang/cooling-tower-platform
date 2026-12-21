export type PartRevisionStatus = 'draft' | 'confirmed'
export type PartReviewStatus = 'pending' | 'approved' | 'rejected'
export type CuttingBatchStatus = 'planned' | 'in_progress' | 'completed' | 'cancelled'
export type AssemblyRecordStatus = 'open' | 'completed' | 'waived'
export type AssemblyItemResult = 'pending' | 'pass' | 'fail' | 'waived'

export interface PartRevision {
  id: string
  projectId: string
  projectCode: string | null
  projectName: string | null
  revisionNo: string
  drawingNo: string | null
  drawingVersion: string | null
  drawingHash: string | null
  sourceType: 'manual' | 'import'
  sourceFilePath: string | null
  sourceFileHash: string | null
  status: PartRevisionStatus
  confirmedBy: string | null
  confirmedAt: string | null
  note: string | null
  createdAt: string
  updatedAt: string
  itemCount: number
  approvedCount: number
  totalQty: number
}

export interface PartItem {
  id: string
  revisionId: string
  projectId: string
  modelId: string | null
  towerModel: string | null
  drawingNo: string | null
  drawingVersion: string | null
  drawingHash: string | null
  partCode: string
  name: string
  material: string | null
  thicknessMm: number | null
  lengthMm: number | null
  widthMm: number | null
  qty: number
  unit: string
  note: string | null
  sourceType: 'manual' | 'import'
  reviewStatus: PartReviewStatus
  createdAt: string
  updatedAt: string
}

export interface PartItemInput {
  id?: string
  revisionId: string
  modelId?: string | null
  towerModel?: string | null
  drawingNo?: string | null
  drawingVersion?: string | null
  drawingHash?: string | null
  partCode: string
  name: string
  material?: string | null
  thicknessMm?: number | null
  lengthMm?: number | null
  widthMm?: number | null
  qty: number
  unit?: string | null
  note?: string | null
  reviewStatus?: PartReviewStatus
}

export interface PartImportPreviewRow {
  rowNumber: number
  partCode: string
  name: string
  towerModel: string | null
  modelId: string | null
  drawingNo: string | null
  drawingVersion: string | null
  drawingHash: string | null
  material: string | null
  thicknessMm: number | null
  lengthMm: number | null
  widthMm: number | null
  qty: number
  unit: string
  note: string | null
}

export interface PartImportPreview {
  filePath: string
  fileName: string
  sheetName: string
  rows: PartImportPreviewRow[]
  invalidRows: { rowNumber: number; message: string }[]
  totalRows: number
}

export interface CuttingBatchItem {
  id: string
  batchId: string
  partItemId: string
  partCode: string
  partName: string
  towerModel: string | null
  drawingNo: string | null
  material: string | null
  unit: string
  plannedQty: number
  completedQty: number
  scrappedQty: number
  reworkedQty: number
  note: string | null
  updatedAt: string
}

export interface CuttingFile {
  id: string
  batchId: string
  fileType: string | null
  filePath: string
  fileHash: string
  fileSize: number
  fileVersion: string | null
  note: string | null
  changedFlag: boolean
  lastCheckedAt: string | null
  createdAt: string
}

export interface CuttingBatch {
  id: string
  batchNo: string
  projectId: string
  projectCode: string | null
  projectName: string | null
  revisionId: string
  revisionNo: string | null
  plannedDate: string | null
  owner: string | null
  equipment: string | null
  workstation: string | null
  materialLot: string | null
  status: CuttingBatchStatus
  note: string | null
  createdBy: string | null
  createdAt: string
  updatedAt: string
  itemCount: number
  totalPlanned: number
  totalCompleted: number
  totalScrapped: number
  items?: CuttingBatchItem[]
  files?: CuttingFile[]
}

export interface CuttingFileCheckResult {
  fileId: string
  filePath: string
  status: 'ok' | 'changed' | 'missing'
  storedHash: string
  currentHash: string | null
}

export interface AssemblyTemplateItem {
  id: string
  templateId: string
  title: string
  required: boolean
  sortOrder: number
}

export interface AssemblyTemplate {
  id: string
  projectId: string
  name: string
  note: string | null
  createdAt: string
  updatedAt: string
  items: AssemblyTemplateItem[]
}

export interface AssemblyItem {
  id: string
  recordId: string
  title: string
  required: boolean
  result: AssemblyItemResult
  note: string | null
  photoPath: string | null
  checkedBy: string | null
  checkedAt: string | null
  sortOrder: number
}

export interface AssemblyRecord {
  id: string
  batchId: string
  batchNo: string | null
  projectId: string
  projectCode: string | null
  projectName: string | null
  templateId: string | null
  title: string
  status: AssemblyRecordStatus
  owner: string | null
  note: string | null
  completedAt: string | null
  signoffName: string | null
  signoffAt: string | null
  waivedBy: string | null
  waiveReason: string | null
  createdAt: string
  updatedAt: string
  items: AssemblyItem[]
  pendingCount: number
  failedCount: number
  waivedItemCount: number
}

export interface ProductionEvent {
  id: number
  projectId: string
  entityType: string
  entityId: string
  action: string
  detail: string | null
  operator: string | null
  createdAt: string
}

export interface ProductionOverview {
  projectId: string
  revisions: PartRevision[]
  batches: CuttingBatch[]
  assembly: AssemblyRecord[]
  events: ProductionEvent[]
}

export interface ProductionApi {
  revisions: (projectId: string) => Promise<import('@shared/result').Result<PartRevision[]>>
  saveRevision: (input: {
    id?: string
    projectId: string
    revisionNo: string
    drawingNo?: string | null
    drawingVersion?: string | null
    drawingHash?: string | null
    note?: string | null
  }) => Promise<import('@shared/result').Result<PartRevision>>
  confirmRevision: (id: string, confirmedBy?: string | null) => Promise<import('@shared/result').Result<PartRevision>>
  cloneRevision: (id: string, newRevisionNo?: string | null) => Promise<import('@shared/result').Result<PartRevision>>
  parts: (revisionId: string) => Promise<import('@shared/result').Result<PartItem[]>>
  savePart: (input: PartItemInput) => Promise<import('@shared/result').Result<PartItem>>
  deletePart: (id: string) => Promise<import('@shared/result').Result<void>>
  setPartReview: (id: string, status: PartReviewStatus) => Promise<import('@shared/result').Result<PartItem>>
  pickPartImportFile: () => Promise<import('@shared/result').Result<string | null>>
  previewPartImport: (filePath: string) => Promise<import('@shared/result').Result<PartImportPreview>>
  applyPartImport: (input: {
    projectId: string
    revisionId: string
    sourceFilePath: string
    rows: PartImportPreviewRow[]
  }) => Promise<import('@shared/result').Result<{ inserted: number; skipped: number; revisionId: string }>>
  exportPartTemplate: () => Promise<import('@shared/result').Result<{ file: string | null; canceled?: boolean }>>
  batches: (projectId?: string) => Promise<import('@shared/result').Result<CuttingBatch[]>>
  batchDetail: (id: string) => Promise<import('@shared/result').Result<CuttingBatch | null>>
  createBatch: (input: {
    projectId: string
    revisionId: string
    plannedDate?: string | null
    owner?: string | null
    equipment?: string | null
    workstation?: string | null
    materialLot?: string | null
    note?: string | null
  }) => Promise<import('@shared/result').Result<CuttingBatch>>
  updateBatch: (input: {
    id: string
    plannedDate?: string | null
    owner?: string | null
    equipment?: string | null
    workstation?: string | null
    materialLot?: string | null
    note?: string | null
  }) => Promise<import('@shared/result').Result<CuttingBatch>>
  cancelBatch: (id: string, reason?: string | null) => Promise<import('@shared/result').Result<CuttingBatch>>
  recordCuttingResult: (input: {
    batchId: string
    partItemId: string
    completedQty: number
    scrappedQty: number
    reworkedQty: number
    reason?: string | null
    operator?: string | null
    attachmentPath?: string | null
  }) => Promise<import('@shared/result').Result<CuttingBatch>>
  registerCuttingFile: (input: {
    batchId: string
    filePath: string
    fileType?: string | null
    fileVersion?: string | null
    note?: string | null
  }) => Promise<import('@shared/result').Result<CuttingFile[]>>
  checkCuttingFiles: (batchId: string) => Promise<import('@shared/result').Result<CuttingFileCheckResult[]>>
  pickExternalFile: (kind?: 'nc' | 'attachment') => Promise<import('@shared/result').Result<string | null>>
  templates: (projectId: string) => Promise<import('@shared/result').Result<AssemblyTemplate[]>>
  saveTemplate: (input: {
    id?: string
    projectId: string
    name: string
    note?: string | null
    items: { title: string; required?: boolean }[]
  }) => Promise<import('@shared/result').Result<AssemblyTemplate>>
  createAssemblyRecord: (input: {
    batchId: string
    templateId?: string | null
    title?: string | null
    owner?: string | null
    note?: string | null
  }) => Promise<import('@shared/result').Result<AssemblyRecord>>
  updateAssemblyItem: (input: {
    id: string
    result: AssemblyItemResult
    note?: string | null
    photoPath?: string | null
    checkedBy?: string | null
  }) => Promise<import('@shared/result').Result<AssemblyRecord>>
  updateAssemblyRecord: (input: {
    id: string
    title?: string
    owner?: string | null
    note?: string | null
  }) => Promise<import('@shared/result').Result<AssemblyRecord>>
  signOffAssembly: (id: string, signoffName: string) => Promise<import('@shared/result').Result<AssemblyRecord>>
  waiveAssembly: (input: { id: string; waivedBy: string; reason: string }) => Promise<import('@shared/result').Result<AssemblyRecord>>
  exportAssemblyExcel: (id: string) => Promise<import('@shared/result').Result<{ file: string | null; canceled?: boolean }>>
  pickAssemblyEvidence: (projectId: string) => Promise<import('@shared/result').Result<{ relPath: string; fileName: string } | null>>
  assemblyRecords: (projectId?: string) => Promise<import('@shared/result').Result<AssemblyRecord[]>>
  timeline: (projectId: string) => Promise<import('@shared/result').Result<ProductionEvent[]>>
}