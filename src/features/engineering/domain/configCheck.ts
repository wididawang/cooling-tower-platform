import type { ConfigIssue } from '@features/engineering/types'

/** 资料完整性检查用到的字段子集（纯数据，不依赖数据库，方便单测） */
export interface IntegrityConfig {
  status: string
  currentRevisionId: string | null
  configurationCode: string
  configurationName: string
}

export interface IntegritySpec {
  attributeKey: string
  attributeName: string
  attributeValue: string
}

export interface IntegrityMaterial {
  category: string
  spec: string
  unit: string
  qtyPerTower: number | null
  qtyBlankConfirmed?: boolean
}

export interface IntegrityInput {
  config: IntegrityConfig
  specs: IntegritySpec[]
  materials: IntegrityMaterial[]
}

/**
 * 配置资料完整性检查（V4.0 §6.3 里不依赖工程文件的那些项）。
 * 工程文件目录/主文件/装配文件的检查等 P3 接入文件集合后再补。
 */
export function checkConfigIntegrity(input: IntegrityInput): ConfigIssue[] {
  const issues: ConfigIssue[] = []
  const { config, specs, materials } = input

  if (config.status !== 'active') {
    issues.push({ level: 'error', code: 'CONFIG_DISABLED', message: '配置已停用，不能用于选型' })
  }
  if (!config.currentRevisionId) {
    issues.push({ level: 'error', code: 'NO_REVISION', message: '配置没有当前版本' })
  }
  if (materials.length === 0) {
    issues.push({ level: 'error', code: 'NO_MATERIALS', message: '配置没有单台用料' })
  }

  const seen = new Map<string, IntegrityMaterial>()
  for (const row of materials) {
    const label = `${row.category || '未填分类'} ${row.spec || '未填规格'}`.trim()
    if (!row.category.trim()) {
      issues.push({ level: 'error', code: 'CATEGORY_EMPTY', message: `有一行物料没填分类（规格：${row.spec || '空'}）` })
    }
    if (!row.spec.trim()) {
      issues.push({ level: 'error', code: 'SPEC_EMPTY', message: `「${label}」没填规格` })
    }
    if (!row.unit.trim()) {
      issues.push({ level: 'error', code: 'UNIT_EMPTY', message: `「${label}」没填单位` })
    }
    if (row.qtyPerTower === null && !row.qtyBlankConfirmed) {
      issues.push({ level: 'error', code: 'QTY_MISSING', message: `「${label}」单台用量为空` })
    } else if (row.qtyPerTower !== null && row.qtyPerTower <= 0) {
      issues.push({ level: 'warn', code: 'QTY_NOT_POSITIVE', message: `「${label}」单台用量为 ${row.qtyPerTower}，不是正数` })
    }

    const key = `${row.category}\u0000${row.spec}`
    const prev = seen.get(key)
    if (prev) {
      if (prev.unit !== row.unit) {
        issues.push({
          level: 'error',
          code: 'UNIT_MISMATCH',
          message: `「${label}」出现两行，单位不一致（${prev.unit || '空'} / ${row.unit || '空'}）`
        })
      } else {
        issues.push({ level: 'error', code: 'DUPLICATE_MATERIAL', message: `「${label}」重复出现` })
      }
    } else {
      seen.set(key, row)
    }
  }

  for (const spec of specs) {
    if (!spec.attributeKey.trim() || !spec.attributeName.trim() || !spec.attributeValue.trim()) {
      issues.push({
        level: 'error',
        code: 'SPEC_PARAM_INCOMPLETE',
        message: `规格参数「${spec.attributeName || spec.attributeKey || '未命名'}」字段不完整`
      })
    }
  }

  return issues
}