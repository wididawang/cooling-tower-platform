import { randomUUID } from 'crypto'
import { getConfigDetail } from '@features/engineering/main/engineeringRepo'
import {
  getConfigurationLibraryContext,
  readConfigurationLibraryFileText
} from '@features/library/main/libraryService'
import { recordSchemeGeneration } from '@features/library/main/libraryUsageRepo'
import type { ConfigurationLibraryContext, LibraryFileUsageSnapshot } from '@features/library/types'
import { computeProcurement } from '@features/selector/domain/calculation'
import type { CalcMaterialInput } from '@features/selector/domain/calculation'
import { withAuditAsync } from '@main/utils/auditLog'
import type {
  SchemeBuildInput,
  SchemeEngineeringFiles,
  SchemeIssue,
  SchemeResult
} from '@features/selector/types'

export interface BuildSchemeOptions {
  /** 受管资料库根目录（主进程由 getLibraryStorageDir() 传入；不暴露给 Renderer） */
  libraryRootDir?: string
  /**
   * 是否写入正式方案生成记录及资料引用快照。
   * 默认 false：页面初始化、自动预览、刷新只计算和读取，不产生正式方案历史；
   * 只有用户主动生成正式方案才传 true（或调用 generateFormalScheme）；订单内部重算固定 false，由订单事务写 order 引用。
   */
  recordUsage?: boolean
}

function buildLibraryIssues(context: ConfigurationLibraryContext, unreadableCompleted: string[]): SchemeIssue[] {
  const issues: SchemeIssue[] = []
  const sample = (names: string[]): string => `${names.slice(0, 3).join('、')}${names.length > 3 ? ' 等' : ''}`
  if (context.skippedFiles.length > 0) {
    issues.push({
      level: 'warn',
      code: 'LIBRARY_STORAGE_MISSING',
      message: `关联资料有 ${context.skippedFiles.length} 个受管文件缺失或校验异常，未纳入本次方案：${sample(
        context.skippedFiles.map((item) => item.name)
      )}`,
      source: 'library'
    })
  }
  const failed = context.files.filter((file) => file.parseStatus === 'failed')
  if (failed.length > 0) {
    issues.push({
      level: 'warn',
      code: 'LIBRARY_PARSE_FAILED',
      message: `关联资料有 ${failed.length} 个解析失败，仅按文件元数据保留引用：${sample(failed.map((file) => file.name))}`,
      source: 'library'
    })
  }
  const unsupported = context.files.filter((file) => file.parseStatus === 'unsupported')
  if (unsupported.length > 0) {
    issues.push({
      level: 'warn',
      code: 'LIBRARY_UNSUPPORTED',
      message: `关联资料有 ${unsupported.length} 个格式暂不支持文本解析，仅作为文件元数据参考：${sample(
        unsupported.map((file) => file.name)
      )}`,
      source: 'library'
    })
  }
  const pending = context.files.filter((file) => file.parseStatus === 'pending' || file.parseStatus === 'processing')
  if (pending.length > 0) {
    issues.push({
      level: 'warn',
      code: 'LIBRARY_PARSE_PENDING',
      message: `关联资料有 ${pending.length} 个尚未解析完成，当前未读取正文：${sample(pending.map((file) => file.name))}`,
      source: 'library'
    })
  }
  if (unreadableCompleted.length > 0) {
    issues.push({
      level: 'warn',
      code: 'LIBRARY_TEXT_UNAVAILABLE',
      message: `关联资料有 ${unreadableCompleted.length} 个已解析但正文暂时无法读取，仅保留文件元数据：${sample(
        unreadableCompleted
      )}`,
      source: 'library'
    })
  }
  return issues
}

/**
 * 智能选型服务（主进程）：
 * 1) 用唯一配置 ID 精确读取配置资料（不走旧采购的塔型名称模糊匹配）
 * 2) 取当前配置版本
 * 3) 调纯函数 computeProcurement 计算采购清单（算法、参数与结果完全不变）
 * 4) 汇总配置完整性异常、计算异常与工程文件异常（文件只读检查，不复制）
 * 5) 通过统一资料读取服务读取配置关联资料；默认只预览不写正式历史，只有 options.recordUsage === true 或 generateFormalScheme 才记录正式方案快照
 */
export async function buildScheme(input: SchemeBuildInput, options: BuildSchemeOptions = {}): Promise<SchemeResult> {
  const detail = getConfigDetail(input.configurationId)
  const { config, specs, materials, revisions, issues: configIssues } = detail
  const revision = revisions.find((rev) => rev.id === config.currentRevisionId) ?? null
  const revisionCode = revision?.revisionCode ?? '未定版'
  const generatedAt = new Date().toISOString()
  const libraryRootDir = options.libraryRootDir ?? ''

  const items: CalcMaterialInput[] = materials.map((row) => ({
    materialId: row.id,
    configurationId: config.id,
    configurationCode: config.configurationCode,
    configurationName: config.configurationName,
    revisionCode,
    category: row.category,
    name: row.name,
    spec: row.spec,
    unit: row.unit,
    qtyPerTower: row.qtyPerTower,
    materialCode: null
  }))

  const calc = computeProcurement({ towerQty: input.towerQty, items })

  // 第 10 阶段：CAD / Inventor 等工程资料统一通过内置资料库读取（按配置关联文件夹 → fileId/版本），
  // 不再 stat/readdir/readFile 任何历史外部路径；这里仅保留只读归档说明以兼容旧界面字段。
  const engineeringFiles: SchemeEngineeringFiles = {
    status: 'not_bound',
    set: null,
    entries: [],
    issues: [],
    note: '工程资料已统一切换到内置资料库：CAD、Inventor、说明书等按配置关联的资料库文件夹读取 fileId 与版本，不再访问本地路径。',
    checkedAt: generatedAt
  }

  // 配置关联资料：统一走资料库读取服务；只读取 completed 且当前版本可用的解析文本，不把正文写入历史表
  const libraryContext = await getConfigurationLibraryContext(config.id, libraryRootDir)
  const contentUsed = new Set<string>()
  const unreadableCompleted: string[] = []
  for (const file of libraryContext.files) {
    if (file.parseStatus !== 'completed' || !file.contentAvailable) continue
    try {
      const textResult = await readConfigurationLibraryFileText(config.id, file.fileId, libraryRootDir)
      if (textResult.status === 'completed' && typeof textResult.text === 'string') {
        contentUsed.add(file.fileId)
      } else {
        unreadableCompleted.push(file.name)
      }
    } catch {
      unreadableCompleted.push(file.name)
    }
  }
  const libraryRefs: LibraryFileUsageSnapshot[] = libraryContext.files.map((file) => ({
    configurationId: config.id,
    fileId: file.fileId,
    fileVersionId: file.versionId,
    versionNumber: file.versionNumber,
    fileName: file.name,
    folderId: file.folderId,
    folderPath: file.folderPath,
    fileSize: file.fileSize,
    checksum: file.checksum,
    parseStatus: file.parseStatus,
    contentUsed: contentUsed.has(file.fileId),
    usedAt: generatedAt
  }))
  const libraryIssues = buildLibraryIssues(libraryContext, unreadableCompleted)

  let schemeId: string | null = null
  if (options.recordUsage === true) {
    schemeId = randomUUID()
    recordSchemeGeneration({
      schemeId,
      configurationId: config.id,
      revisionId: revision?.id ?? null,
      towerQty: input.towerQty,
      customerName: (input.customerName ?? '').trim() || null,
      note: (input.note ?? '').trim() || null,
      generatedAt,
      refs: libraryRefs
    })
  }

  // 配置 / 计算 / 工程文件 / 关联资料问题合并去重（同一个问题只报一次；等级不同时以更严重的 error 为准）
  const issues: SchemeIssue[] = []
  const indexByKey = new Map<string, number>()
  const pushIssue = (issue: SchemeIssue): void => {
    const key = `${issue.code}|${issue.message}`
    const existing = indexByKey.get(key)
    if (existing === undefined) {
      indexByKey.set(key, issues.length)
      issues.push(issue)
      return
    }
    if (issues[existing]?.level === 'warn' && issue.level === 'error') issues[existing] = issue
  }
  for (const issue of configIssues) {
    pushIssue({ level: issue.level, code: issue.code, message: issue.message, source: 'config' })
  }
  for (const issue of calc.issues) pushIssue(issue)
  for (const issue of libraryIssues) pushIssue(issue)

  return {
    customer: {
      name: (input.customerName ?? '').trim(),
      note: (input.note ?? '').trim() || null
    },
    towerQty: input.towerQty,
    config: {
      id: config.id,
      modelCode: config.modelCode,
      configurationCode: config.configurationCode,
      configurationName: config.configurationName,
      productCategory: config.productCategory,
      status: config.status
    },
    revision,
    specs,
    rawMaterials: materials,
    rows: calc.rows,
    steps: calc.steps,
    totalsByUnit: calc.totalsByUnit,
    issues,
    engineeringFiles,
    library: {
      schemeId,
      generatedAt,
      context: libraryContext,
      refs: libraryRefs
    },
    generatedAt
  }
}

/**
 * 用户主动生成正式方案：仅此入口创建 scheme_generations 记录并写入 scheme 类型资料引用。
 * 预览、页面初始化、刷新、订单内部重算都不调用它。
 */
export async function generateFormalScheme(
  input: SchemeBuildInput,
  options: { libraryRootDir?: string } = {}
): Promise<SchemeResult> {
  return withAuditAsync(
    {
      operation: 'scheme.generate',
      objectType: 'tower_configuration',
      businessId: input.configurationId,
      detail: { towerQty: input.towerQty, customerName: input.customerName ?? null }
    },
    () => buildScheme(input, { libraryRootDir: options.libraryRootDir, recordUsage: true }),
    (result) => ({
      objectType: 'scheme_generation',
      objectId: result.library.schemeId,
      detail: { towerQty: result.towerQty, libraryRefCount: result.library.refs.length }
    })
  )
}