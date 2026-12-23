import type { Result } from '@shared/result'

/** V4.0 工程资料库（配置化资料库）：塔型档案 → 配置 → 规格参数 / 单台用料 / 配置版本 */

export interface EngineeringModel {
  id: string
  modelCode: string
  normKey: string
  status: string
  note: string | null
  configCount: number
  createdAt: string
  updatedAt: string
}

export interface ConfigSummary {
  id: string
  towerModelId: string
  modelCode: string
  configurationCode: string
  configurationName: string
  productCategory: string | null
  description: string | null
  status: string
  isLegacyDefault: boolean
  currentRevisionId: string | null
  currentRevisionCode: string | null
  materialCount: number
  specCount: number
  createdAt: string
  updatedAt: string
}

export interface ConfigSpec {
  id: string
  configurationId: string
  attributeKey: string
  attributeName: string
  attributeValue: string
  unit: string | null
  createdAt: string
}

export interface ConfigMaterial {
  id: string
  cardId: string | null
  category: string
  name: string
  spec: string
  unit: string
  qtyPerTower: number | null
  /** 客户确认这行单台用量就留空，不再报「单台用量为空」 */
  qtyBlankConfirmed: boolean
  /** 自定义排序号，小的在前 */
  sortOrder: number
  note: string | null
}

export interface ConfigRevisionInfo {
  id: string
  configurationId: string
  revisionCode: string
  status: string
  note: string | null
  createdBy: string | null
  createdAt: string
}

export interface ConfigIssue {
  level: 'error' | 'warn'
  code: string
  message: string
}

export interface ConfigDetail {
  config: ConfigSummary
  specs: ConfigSpec[]
  materials: ConfigMaterial[]
  revisions: ConfigRevisionInfo[]
  issues: ConfigIssue[]
}

export interface ConfigCreateInput {
  towerModelId: string
  configurationCode: string
  configurationName: string
  productCategory?: string
  description?: string
}

export interface ConfigUpdateInput {
  id: string
  configurationName: string
  productCategory?: string
  description?: string
  status?: 'active' | 'disabled'
}

export interface ConfigDuplicateInput {
  sourceId: string
  configurationCode: string
  configurationName: string
}

export interface SpecInput {
  id?: string
  configurationId: string
  attributeKey: string
  attributeName: string
  attributeValue: string
  unit?: string
}

export interface ConfigMaterialInput {
  configurationId: string
  category: string
  name?: string
  spec: string
  unit: string
  qtyPerTower: number | null
  qtyBlankConfirmed?: boolean
  note?: string
}

export interface ConfigMaterialPatch {
  id: string
  configurationId: string
  category: string
  name?: string
  spec: string
  unit: string
  qtyPerTower: number | null
  qtyBlankConfirmed?: boolean
  note?: string
}

/** 拖入采购清单/订单配置表 Excel 识别出的单台用料行 */
export interface MaterialImportRow {
  /** Excel 里的行号，方便回溯 */
  line: number
  category: string
  spec: string
  unit: string
  qtyPerTower: number | null
  note: string | null
  /** 需要人核对的原因（备注提到库存、原表没填数量等），没有为 null */
  warn: string | null
}

export interface MaterialImportSkippedRow {
  line: number
  reason: string
  summary: string
}

export interface MaterialImportPreview {
  fileName: string
  /** 抬头「型号：」，没写为 null */
  towerModel: string | null
  /** 抬头「数量：N台」，没写为 null */
  headerQty: number | null
  rows: MaterialImportRow[]
  skipped: MaterialImportSkippedRow[]
  warnings: string[]
}

export interface MaterialImportRowInput {
  category: string
  spec: string
  unit: string
  qtyPerTower: number | null
  qtyBlankConfirmed?: boolean
  note?: string | null
}

export interface MaterialImportInput {
  configurationId: string
  mode: 'append' | 'replace'
  sourceName?: string
  rows: MaterialImportRowInput[]
}

export interface ConfigMaterialImportResult {
  detail: ConfigDetail
  added: number
  skippedExisting: number
  removed: number
}

export interface FileSetEntry {
  id: string
  relativePath: string
  absolutePath: string
  fileName: string
  fileExtension: string | null
  /** cad_main / cad / iam / ipt / other */
  fileRole: string
  fileSize: number | null
  modifiedAt: string | null
  /** 按需计算的 SHA-256（当前扫描不主动计算，保留字段） */
  fileHash: string | null
  existsStatus: 'exists' | 'missing' | 'unknown'
  createdAt: string
  updatedAt: string
}

export interface EngineeringFileSet {
  id: string
  configurationId: string
  revisionId: string | null
  cadDirectory: string | null
  cadMainFile: string | null
  inventorDirectory: string | null
  inventorAssemblyFile: string | null
  sourceRoot: string | null
  createdAt: string
  updatedAt: string
}

export interface FileSetIssue {
  level: 'error' | 'warn'
  code: string
  message: string
}

export interface FileSetDetail {
  configId: string
  set: EngineeringFileSet | null
  entries: FileSetEntry[]
  issues: FileSetIssue[]
  checkedAt: string
}

export interface FileBindingInput {
  configurationId: string
  sourceRoot?: string | null
  cadDirectory?: string | null
  cadMainFile?: string | null
  inventorDirectory?: string | null
  inventorAssemblyFile?: string | null
}

export interface FilePickInput {
  title?: string
  defaultPath?: string
  extensions?: string[]
}

export interface EngineeringApi {
  models: () => Promise<Result<EngineeringModel[]>>
  fileSet: (configId: string) => Promise<Result<FileSetDetail>>
  saveFileBinding: (input: FileBindingInput) => Promise<Result<FileSetDetail>>
  scanFileSet: (input: { configurationId: string }) => Promise<Result<FileSetDetail>>
  checkFileSet: (configurationId: string) => Promise<Result<FileSetDetail>>
  pickDir: (input: FilePickInput) => Promise<Result<string | null>>
  pickFile: (input: FilePickInput) => Promise<Result<string | null>>
  openFile: (absPath: string) => Promise<Result<void>>
  openFolder: (absPath: string) => Promise<Result<void>>
  createModel: (input: { modelCode: string; note?: string }) => Promise<Result<EngineeringModel>>
  removeModel: (modelId: string) => Promise<Result<void>>
  configs: (modelId?: string) => Promise<Result<ConfigSummary[]>>
  configDetail: (configId: string) => Promise<Result<ConfigDetail>>
  createConfig: (input: ConfigCreateInput) => Promise<Result<ConfigDetail>>
  duplicateConfig: (input: ConfigDuplicateInput) => Promise<Result<ConfigDetail>>
  updateConfig: (input: ConfigUpdateInput) => Promise<Result<ConfigDetail>>
  removeConfig: (configId: string) => Promise<Result<void>>
  saveSpec: (input: SpecInput) => Promise<Result<ConfigDetail>>
  removeSpec: (input: { id: string; configurationId: string }) => Promise<Result<ConfigDetail>>
  addMaterial: (input: ConfigMaterialInput) => Promise<Result<ConfigDetail>>
  updateMaterial: (input: ConfigMaterialPatch) => Promise<Result<ConfigDetail>>
  removeMaterial: (input: { id: string; configurationId: string }) => Promise<Result<ConfigDetail>>
  parseMaterialImport: (file: string) => Promise<Result<MaterialImportPreview>>
  importMaterials: (input: MaterialImportInput) => Promise<Result<ConfigMaterialImportResult>>
  confirmBlankQty: (input: { configurationId: string }) => Promise<Result<ConfigDetail>>
  reorderMaterials: (input: { configurationId: string; orderedIds: string[] }) => Promise<Result<ConfigDetail>>
}