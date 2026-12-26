import type { ModelIssue, ModelMaterial } from '@features/engineering/types'

/** 单台用料完整性检查（纯数据，不依赖数据库，方便单测） */
export function checkModelMaterials(materials: ModelMaterial[]): ModelIssue[] {
  const issues: ModelIssue[] = []

  if (materials.length === 0) {
    issues.push({ level: 'error', code: 'NO_MATERIALS', message: '这个型号没有单台用料' })
  }

  const seen = new Map<string, ModelMaterial>()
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

  return issues
}