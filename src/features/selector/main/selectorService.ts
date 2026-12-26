import { getModelDetail } from '@features/engineering/main/engineeringRepo'
import { listModelLibraryFiles } from '@features/library/main/libraryRepo'
import { computeProcurement } from '@features/selector/domain/calculation'
import type { CalcMaterialInput } from '@features/selector/domain/calculation'
import { withAuditAsync } from '@main/utils/auditLog'
import type { SchemeBuildInput, SchemeIssue, SchemeResult } from '@features/selector/types'

/**
 * 智能选型服务（主进程）：
 * 1) 按型号读取单台用料（采购清单来源，不再有配置层）
 * 2) 调纯函数 computeProcurement 计算采购清单（算法、参数与结果完全不变）
 * 3) 汇总型号单台用料完整性异常与计算异常
 * 4) 按型号名到资料库匹配 CAD / Inventor 文件（只读引用，不绑定文件夹）
 */
export async function buildScheme(input: SchemeBuildInput): Promise<SchemeResult> {
  const { model, materials, issues: modelIssues } = getModelDetail(input.modelId)
  const generatedAt = new Date().toISOString()

  const items: CalcMaterialInput[] = materials.map((row) => ({
    materialId: row.id,
    category: row.category,
    name: row.name,
    spec: row.spec,
    unit: row.unit,
    qtyPerTower: row.qtyPerTower,
    qtyBlankConfirmed: row.qtyBlankConfirmed,
    materialCode: null,
    note: row.note
  }))

  const calc = computeProcurement({ towerQty: input.towerQty, items })
  const libraryFiles = listModelLibraryFiles(model.modelCode)

  // 单台用料 / 计算问题合并去重（同一个问题只报一次；等级不同时以更严重的 error 为准）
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
  for (const issue of modelIssues) {
    pushIssue({ level: issue.level, code: issue.code, message: issue.message, source: 'model' })
  }
  for (const issue of calc.issues) pushIssue(issue)

  // CAD 匹配异常化：缺图/同名多文件冲突必须显式报异常，禁止静默缺图或给错图（宁缺勿错）
  if (libraryFiles.length === 0) {
    pushIssue({
      level: 'warn',
      code: 'LIBRARY_FILES_MISSING',
      message: `资料库未匹配到型号 ${model.modelCode} 的 CAD/工程图纸，订单文件夹将缺图，请核对资料库或图纸命名`,
      source: 'library'
    })
  } else {
    const byName = new Map<string, number>()
    for (const file of libraryFiles) {
      const key = file.name.trim().toLowerCase()
      byName.set(key, (byName.get(key) ?? 0) + 1)
    }
    const conflicts = [...byName.entries()].filter(([, count]) => count > 1).map(([name]) => name)
    if (conflicts.length > 0) {
      pushIssue({
        level: 'error',
        code: 'LIBRARY_FILE_CONFLICT',
        message: `资料库中型号 ${model.modelCode} 存在同名多份图纸（多版本冲突）：${conflicts.join('、')}，请先清理或确认版本后再生成订单`,
        source: 'library'
      })
    }
  }

  return {
    customer: {
      name: (input.customerName ?? '').trim(),
      note: (input.note ?? '').trim() || null
    },
    towerQty: input.towerQty,
    model: {
      id: model.id,
      modelCode: model.modelCode,
      productCategory: model.productCategory
    },
    rawMaterials: materials,
    rows: calc.rows,
    steps: calc.steps,
    totalsByUnit: calc.totalsByUnit,
    issues,
    library: {
      generatedAt,
      files: libraryFiles
    },
    generatedAt
  }
}

/** 用户主动生成正式方案：记录一条审计日志（不再有方案生成记录表与资料引用快照表） */
export async function generateFormalScheme(input: SchemeBuildInput): Promise<SchemeResult> {
  return withAuditAsync(
    {
      operation: 'scheme.generate',
      objectType: 'tower_model',
      businessId: input.modelId,
      detail: { towerQty: input.towerQty, customerName: input.customerName ?? null }
    },
    () => buildScheme(input),
    (result) => ({
      objectId: result.model.id,
      detail: { towerQty: result.towerQty, libraryFileCount: result.library.files.length }
    })
  )
}