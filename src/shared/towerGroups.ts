/** 塔型分组：项目台账里按「闭式塔 / 开式塔 / 其他」分开窗口，和识别结果共用一套归一规则 */

export type TowerKind = 'closed' | 'open' | 'other'

export interface TowerGroup {
  kind: TowerKind
  label: string
  models: string[]
}

export const TOWER_KIND_LABELS: Record<TowerKind, string> = {
  closed: '闭式塔',
  open: '开式塔',
  other: '其他塔型'
}

export const TOWER_KINDS: TowerKind[] = ['closed', 'open', 'other']

const CLOSED_FAMILIES = new Set(['KBL', 'KEDK', 'DFNL', 'DFPL', 'GDNT'])
const OPEN_FAMILIES = new Set(['KEDB', 'KED', 'DFN', 'DFP'])

/** 按型号前缀判断塔型；认不出就放「其他」，不硬猜 */
export function towerKindForModel(model: string): TowerKind {
  const family =
    model
      .trim()
      .toUpperCase()
      .match(/^([A-Z]+)/)?.[1] ?? ''
  if (CLOSED_FAMILIES.has(family)) return 'closed'
  if (OPEN_FAMILIES.has(family)) return 'open'
  return 'other'
}

export function towerKindLabel(kind: TowerKind): string {
  return TOWER_KIND_LABELS[kind] ?? TOWER_KIND_LABELS.other
}

/** 没有分组信息时，按型号前缀把一串型号还原成闭塔 / 开塔 / 其他三组 */
export function inferTowerGroups(models: string[]): TowerGroup[] {
  const buckets: Record<TowerKind, string[]> = { closed: [], open: [], other: [] }
  const seen = new Set<string>()
  for (const raw of models) {
    const model = raw.trim()
    if (!model) continue
    const key = model.toUpperCase()
    if (seen.has(key)) continue
    seen.add(key)
    buckets[towerKindForModel(model)].push(model)
  }
  return TOWER_KINDS.filter((kind) => buckets[kind].length > 0).map((kind) => ({
    kind,
    label: towerKindLabel(kind),
    models: buckets[kind]
  }))
}

function trimmed(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function isTowerKind(value: unknown): value is TowerKind {
  return value === 'closed' || value === 'open' || value === 'other'
}

/** 接口/数据库统一入口：去空行、去重、限制数量；全空返回 null */
export function sanitizeTowerGroups(value: unknown): TowerGroup[] | null {
  if (!Array.isArray(value)) return null
  const groups: TowerGroup[] = []
  const seenModels = new Set<string>()
  let totalModels = 0
  const seenLabels = new Map<string, number>()

  for (const raw of value.slice(0, 6)) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as { kind?: unknown; label?: unknown; models?: unknown }
    const kind = isTowerKind(item.kind) ? item.kind : 'other'
    const models: string[] = []
    if (Array.isArray(item.models)) {
      for (const modelValue of item.models.slice(0, 6)) {
        if (totalModels >= 6) break
        const model = trimmed(modelValue, 40)
        if (!model) continue
        const key = model.toUpperCase()
        if (seenModels.has(key)) continue
        seenModels.add(key)
        models.push(model)
        totalModels += 1
      }
    }
    if (models.length === 0) continue
    const labelBase = trimmed(item.label, 40) || towerKindLabel(kind)
    const labelCount = seenLabels.get(labelBase) ?? 0
    seenLabels.set(labelBase, labelCount + 1)
    const label = labelCount === 0 ? labelBase : `${labelBase}${labelCount + 1}`
    groups.push({ kind, label, models })
  }

  return groups.length > 0 ? groups : null
}

export function parseTowerGroupsJson(value: string | null | undefined): TowerGroup[] | null {
  if (!value) return null
  try {
    return sanitizeTowerGroups(JSON.parse(value))
  } catch {
    return null
  }
}

export function serializeTowerGroups(value: unknown): string | null {
  const groups = sanitizeTowerGroups(value)
  return groups ? JSON.stringify(groups) : null
}

/** 台账/详情页展示用：闭式塔 KBL-100T；开式塔 KEDB-250T */
export function formatTowerGroups(groups: TowerGroup[] | null | undefined, fallback: string | null): string {
  if (!groups || groups.length === 0) return fallback ?? '—'
  return groups.map((group) => `${group.label} ${group.models.join('、')}`).join('；')
}
