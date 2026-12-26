import type {
  CalculationStep,
  ProcurementRow,
  ProcurementSource,
  SchemeAdjustments,
  SchemeIssue,
  UnitTotal
} from '../types'

/**
 * V4.0 采购清单计算（纯函数，独立于 React / 数据库，方便 Vitest 测试）。
 * 规则：
 * - 总需求量 = 单台用量 × 设备数量，结果保留 3 位小数（浮点收口）
 * - 单台用量为空 / 不是正数 → 报异常、该行总量为 null，绝不当成 0 或丢弃
 * - 不自动加损耗、不跨单位换算
 * - 合并：有物料编码时按「编码 + 规格 + 单位」；没有编码（当前口径：先不动物料编码）时按「分类 + 名称 + 规格 + 单位」并给提醒
 * - 同编码（无编码时同分类+名称+规格）单位不一致 → 报异常、不合并
 */

export interface CalcMaterialInput {
  materialId: string
  category: string
  name: string
  spec: string
  unit: string
  qtyPerTower: number | null
  /** 客户确认这行单台用量就留空：行保留、总量为 null，不报「单台用量为空」 */
  qtyBlankConfirmed?: boolean
  materialCode?: string | null
  /** 单台用料备注（使用库存/制做尺寸等），必须随行保留到采购清单，留空原因靠它说明 */
  note?: string | null
}

export interface CalcResult {
  rows: ProcurementRow[]
  steps: CalculationStep[]
  totalsByUnit: UnitTotal[]
  issues: SchemeIssue[]
}

/** 浮点收口：保留 3 位小数 */
export function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000
}

/** 设备数量：正整数，1 ~ 9999 */
export function validateTowerQty(value: number): string | null {
  if (!Number.isFinite(value) || !Number.isInteger(value)) return '设备数量要填整数'
  if (value < 1) return '设备数量要大于 0'
  if (value > 9999) return '设备数量超出上限（9999 台）'
  return null
}

function isPositiveQty(value: number | null): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function sumByUnit(rows: ProcurementRow[]): UnitTotal[] {
  const totals = new Map<string, number>()
  for (const row of rows) {
    if (row.qty === null) continue
    totals.set(row.unit, roundQty((totals.get(row.unit) ?? 0) + row.qty))
  }
  return Array.from(totals.entries()).map(([unit, qty]) => ({ unit, qty }))
}

function sourceLabel(source: ProcurementSource): string {
  return `${source.category} ${source.name} ${source.spec}`.trim()
}

function formulaOf(row: ProcurementRow, towerQty: number): string {
  const parts = row.sources.map((source) =>
    source.qtyPerTower === null || !isPositiveQty(source.qtyPerTower) ? '用量缺失' : String(source.qtyPerTower)
  )
  const left = parts.join(' + ')
  const right = row.qty === null ? '无法计算' : String(row.qty)
  return `${left} × ${towerQty} 台 = ${right}`
}

function detailOf(row: ProcurementRow): string {
  if (row.origin === 'manual') return row.note ? `手动添加 · ${row.note}` : '手动添加'
  return row.sources.map(sourceLabel).join('；')
}

/** 原始选型计算：输入单台用料 + 设备数量，输出合并后的采购清单、计算过程、异常 */
export function computeProcurement(input: { towerQty: number; items: CalcMaterialInput[] }): CalcResult {
  const { towerQty, items } = input
  const issues: SchemeIssue[] = []
  const qtyError = validateTowerQty(towerQty)
  if (qtyError) {
    issues.push({ level: 'error', code: 'TOWER_QTY_INVALID', message: qtyError, source: 'calculation' })
    return { rows: [], steps: [], totalsByUnit: [], issues }
  }

  // 单位一致性检查用的键：有编码按编码，无编码按 分类+名称+规格
  const unitSeen = new Map<string, { unit: string; label: string }>()
  // 同一配置内 分类+规格 重复属于资料重复
  const dupSeen = new Set<string>()

  interface Builder {
    row: ProcurementRow
  }
  const groups = new Map<string, Builder>()
  const ordered: Builder[] = []

  for (const item of items) {
    const category = item.category.trim()
    const name = (item.name || `${category} ${item.spec}`).trim()
    const spec = item.spec.trim()
    const unit = item.unit.trim()
    const code = (item.materialCode ?? '').trim()
    const label = `${category || '未填分类'} ${spec || '未填规格'}`.trim()

    if (!category) {
      issues.push({ level: 'error', code: 'CATEGORY_EMPTY', message: `有一行物料没填分类（规格：${spec || '空'}）`, source: 'calculation' })
    }
    if (!spec) {
      issues.push({ level: 'error', code: 'SPEC_EMPTY', message: `「${label}」没填规格`, source: 'calculation' })
    }
    if (!unit) {
      issues.push({ level: 'error', code: 'UNIT_EMPTY', message: `「${label}」没填单位`, source: 'calculation' })
    }

    const dupKey = `${category}\u0000${spec}`
    if (dupSeen.has(dupKey)) {
      issues.push({
        level: 'error',
        code: 'DUPLICATE_MATERIAL',
        message: `「${label}」在同一型号里重复出现，请到工程资料库核对`,
        source: 'calculation'
      })
    }
    dupSeen.add(dupKey)

    const perTower = item.qtyPerTower
    let validPerTower: number | null = null
    if (perTower === null || perTower === undefined || !Number.isFinite(perTower)) {
      if (!item.qtyBlankConfirmed) {
        issues.push({ level: 'error', code: 'QTY_MISSING', message: `「${label}」单台用量为空`, source: 'calculation' })
      }
    } else if (perTower <= 0) {
      issues.push({
        level: 'error',
        code: 'QTY_NOT_POSITIVE',
        message: `「${label}」单台用量为 ${perTower}，不是正数`,
        source: 'calculation'
      })
    } else {
      validPerTower = perTower
    }

    const unitKey = code ? `code|${code}` : `attrs|${category}|${name}|${spec}`
    const seen = unitSeen.get(unitKey)
    if (seen && seen.unit !== unit) {
      issues.push({
        level: 'error',
        code: 'UNIT_MISMATCH',
        message: `「${seen.label}」和「${label}」是同一物料但单位不一致（${seen.unit || '空'} / ${unit || '空'}），不能合并`,
        source: 'calculation'
      })
    } else if (!seen) {
      unitSeen.set(unitKey, { unit, label })
    }

    const mergeKey = code ? `code|${code}|${spec}|${unit}` : `attrs|${category}|${name}|${spec}|${unit}`
    const note = (item.note ?? '').trim() || null
    const source: ProcurementSource = {
      materialId: item.materialId,
      category,
      name,
      spec,
      unit,
      qtyPerTower: perTower === null || perTower === undefined ? null : perTower,
      note
    }

    const existing = groups.get(mergeKey)
    if (existing) {
      existing.row.sources.push(source)
      // 合并行备注去重拼接，工程说明不能因合并丢失
      if (note && !(existing.row.note ?? '').split('；').includes(note)) {
        existing.row.note = existing.row.note ? `${existing.row.note}；${note}` : note
      }
      existing.row.merged = true
      existing.row.mergeBasis = code ? 'material_code' : 'same_attrs_no_code'
      existing.row.qty = existing.row.qty === null || validPerTower === null ? null : roundQty(existing.row.qty + roundQty(validPerTower * towerQty))
      existing.row.perTowerQty =
        existing.row.perTowerQty === null || validPerTower === null ? null : roundQty(existing.row.perTowerQty + validPerTower)
      continue
    }

    const row: ProcurementRow = {
      rowId: `row-${ordered.length + 1}`,
      category,
      name,
      spec,
      unit,
      materialCode: code || null,
      perTowerQty: validPerTower,
      towerQty,
      qty: validPerTower === null ? null : roundQty(validPerTower * towerQty),
      sources: [source],
      merged: false,
      mergeBasis: 'single',
      origin: 'model',
      edited: false,
      note
    }
    const builder: Builder = { row }
    groups.set(mergeKey, builder)
    ordered.push(builder)
  }

  const rows = ordered.map((builder) => builder.row)
  const steps: CalculationStep[] = rows.map((row) => ({
    rowId: row.rowId,
    formula: formulaOf(row, towerQty),
    detail: detailOf(row)
  }))

  for (const row of rows) {
    if (row.merged && row.mergeBasis === 'same_attrs_no_code') {
      issues.push({
        level: 'warn',
        code: 'MERGED_WITHOUT_CODE',
        message: `「${row.category} ${row.name} ${row.spec}」没有物料编码，按分类+名称+规格+单位一致合并，请核对`,
        source: 'calculation',
        rowId: row.rowId
      })
    }
  }

  return { rows, steps, totalsByUnit: sumByUnit(rows), issues }
}

/**
 * 套用人工调整：改数量 / 删除行 / 手动添加。
 * 纯函数：不修改传入的 base 与 adjustments；返回新的行、计算过程、按单位合计与调整产生的异常。
 */
export function applyAdjustments(base: CalcResult, adjustments: SchemeAdjustments): CalcResult {
  const issues: SchemeIssue[] = []
  const removed = new Set(adjustments.removedRowIds)
  const rows: ProcurementRow[] = []
  const steps: CalculationStep[] = []

  const baseSteps = new Map(base.steps.map((step) => [step.rowId, step]))

  for (const row of base.rows) {
    if (removed.has(row.rowId)) continue
    let next = row
    if (Object.prototype.hasOwnProperty.call(adjustments.qtyEdits, row.rowId)) {
      const editedQty = adjustments.qtyEdits[row.rowId]
      if (typeof editedQty !== 'number' || !Number.isFinite(editedQty) || editedQty <= 0) {
        issues.push({
          level: 'error',
          code: 'EDIT_QTY_INVALID',
          message: `「${row.category} ${row.name} ${row.spec}」改后的数量必须是正数`,
          source: 'calculation',
          rowId: row.rowId
        })
      } else {
        const rounded = roundQty(editedQty)
        if (row.qty === null || rounded !== row.qty) {
          next = { ...row, qty: rounded, edited: true }
        }
      }
    }
    rows.push(next)
    if (next.edited && row.qty !== null) {
      const original = baseSteps.get(row.rowId)
      steps.push({
        rowId: next.rowId,
        formula: `人工调整：${next.qty} ${next.unit}（系统计算 ${row.qty} ${row.unit}）`,
        detail: original ? original.detail : detailOf(row)
      })
    } else {
      steps.push(baseSteps.get(row.rowId) ?? { rowId: next.rowId, formula: formulaOf(next, next.towerQty), detail: detailOf(next) })
    }
  }

  for (const manual of adjustments.addedRows) {
    const category = manual.category.trim()
    const spec = manual.spec.trim()
    const unit = manual.unit.trim()
    const name = (manual.name ?? '').trim() || `${category} ${spec}`.trim()
    const label = `${category || '未填分类'} ${name || '未填名称'} ${spec || '未填规格'}`.trim()
    if (!category || !spec || !unit) {
      issues.push({
        level: 'error',
        code: 'MANUAL_ROW_INCOMPLETE',
        message: `手动添加的「${label}」分类、规格、单位都要填`,
        source: 'calculation',
        rowId: `manual:${manual.id}`
      })
      continue
    }
    if (!Number.isFinite(manual.qty) || manual.qty <= 0) {
      issues.push({
        level: 'error',
        code: 'MANUAL_ROW_QTY_INVALID',
        message: `手动添加的「${label}」数量必须是正数`,
        source: 'calculation',
        rowId: `manual:${manual.id}`
      })
      continue
    }
    const qty = roundQty(manual.qty)
    const row: ProcurementRow = {
      rowId: `manual:${manual.id}`,
      category,
      name,
      spec,
      unit,
      materialCode: null,
      perTowerQty: null,
      towerQty: 0,
      qty,
      sources: [],
      merged: false,
      mergeBasis: 'single',
      origin: 'manual',
      edited: false,
      note: manual.note?.trim() || null
    }
    rows.push(row)
    steps.push({
      rowId: row.rowId,
      formula: `手动添加：${qty} ${unit}`,
      detail: row.note ? `手动添加 · ${row.note}` : '手动添加'
    })
  }

  // 人工改动记录里若指向已不存在的行，提示一下但不阻塞
  const knownIds = new Set(base.rows.map((row) => row.rowId))
  for (const id of Object.keys(adjustments.qtyEdits)) {
    if (!knownIds.has(id)) continue
    if (removed.has(id)) {
      issues.push({ level: 'warn', code: 'EDIT_ON_REMOVED_ROW', message: `有一行已删除但仍带着改数量记录（${id}），已按删除处理`, source: 'calculation', rowId: id })
    }
  }

  return {
    rows,
    steps,
    totalsByUnit: sumByUnit(rows),
    issues: [...base.issues, ...issues]
  }
}