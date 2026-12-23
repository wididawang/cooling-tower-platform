import { getConfigDetail } from '@features/engineering/main/engineeringRepo'
import { getFileSetDetail } from '@features/engineering/main/fileSetRepo'
import { computeProcurement } from '@features/selector/domain/calculation'
import type { CalcMaterialInput } from '@features/selector/domain/calculation'
import type {
  SchemeBuildInput,
  SchemeEngineeringFiles,
  SchemeIssue,
  SchemeResult
} from '@features/selector/types'

/**
 * 智能选型服务（主进程）：
 * 1) 用唯一配置 ID 精确读取配置资料（不走旧采购的塔型名称模糊匹配）
 * 2) 取当前配置版本
 * 3) 调纯函数 computeProcurement 计算采购清单
 * 4) 汇总配置完整性异常、计算异常与工程文件异常（文件只读检查，不复制）
 */
export function buildScheme(input: SchemeBuildInput): SchemeResult {
  const detail = getConfigDetail(input.configurationId)
  const { config, specs, materials, revisions, issues: configIssues } = detail
  const revision = revisions.find((rev) => rev.id === config.currentRevisionId) ?? null
  const revisionCode = revision?.revisionCode ?? '未定版'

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

  // 工程文件：读取绑定并实时检查存在状态（不写库）
  const fileDetail = getFileSetDetail(config.id, { record: false })
  const fileIssues: SchemeIssue[] = fileDetail.issues.map((issue) => ({
    level: issue.level,
    code: issue.code,
    message: issue.message,
    source: 'file'
  }))
  const engineeringFiles: SchemeEngineeringFiles = {
    status: fileDetail.set ? 'bound' : 'not_bound',
    set: fileDetail.set
      ? {
          id: fileDetail.set.id,
          configurationId: fileDetail.set.configurationId,
          revisionId: fileDetail.set.revisionId,
          sourceRoot: fileDetail.set.sourceRoot,
          cadDirectory: fileDetail.set.cadDirectory,
          cadMainFile: fileDetail.set.cadMainFile,
          inventorDirectory: fileDetail.set.inventorDirectory,
          inventorAssemblyFile: fileDetail.set.inventorAssemblyFile,
          updatedAt: fileDetail.set.updatedAt
        }
      : null,
    entries: fileDetail.entries.map((entry) => ({
      relativePath: entry.relativePath,
      absolutePath: entry.absolutePath,
      fileName: entry.fileName,
      fileRole: entry.fileRole,
      existsStatus: entry.existsStatus,
      fileSize: entry.fileSize
    })),
    issues: fileIssues,
    note: fileDetail.set
      ? `工程文件已绑定：CAD 目录 ${fileDetail.set.cadDirectory ?? '未绑定'}；Inventor 目录 ${
          fileDetail.set.inventorDirectory ?? '未绑定'
        }。只读引用原始文件，不复制、不修改。`
      : '工程文件尚未绑定：到「工程资料库」给这套配置绑定 CAD 图纸目录、CAD 主图和 Inventor 模型目录后，这里显示原始路径与存在状态。',
    checkedAt: fileDetail.checkedAt
  }

  // 配置 / 计算 / 工程文件问题合并去重（同一个问题只报一次；等级不同时以更严重的 error 为准）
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
  for (const issue of fileIssues) pushIssue(issue)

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
    generatedAt: new Date().toISOString()
  }
}