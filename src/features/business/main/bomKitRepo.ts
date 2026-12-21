import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { parseTowerGroupsJson } from '@shared/towerGroups'
import { flattenTowerModels } from '@shared/modelQty'
import type { BomKitLine, BomKitResult } from '@features/business/types'

/**
 * 真实 BOM 齐套：项目塔型 × 台数 × 单台用料，扣掉库存和别人的预留，算出缺料。
 * 之前只按预留覆盖率估算，这版改成按 materials 表逐行算。
 */

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

interface ProjectRow {
  id: string
  code: string
  name: string
  tower_type: string | null
  tower_groups: string | null
}

interface MaterialRow {
  name: string
  spec: string | null
  unit: string
  qty_per_tower: number
}

interface StockRow {
  qty: number
}

interface ReserveRow {
  own: number
  others: number
}

export function computeBomKit(projectId: string): BomKitResult {
  const db = getDb()
  const project = db
    .prepare('SELECT id, code, name, tower_type, tower_groups FROM projects WHERE id = ? AND deleted_at IS NULL')
    .get(projectId) as ProjectRow | undefined
  if (!project) throw new AppError('项目不存在或已删除')

  const models = flattenTowerModels(parseTowerGroupsJson(project.tower_groups), project.tower_type)
  if (models.length === 0) throw new AppError('项目还没填塔型，先去项目台账补齐塔型和台数')

  const materialStmt = db.prepare(
    `SELECT name, spec, unit, qty_per_tower FROM materials
     WHERE tower_model = ?
        OR tower_model LIKE ? || '（%'
        OR tower_model LIKE ? || '(%'
        OR (model_id IS NOT NULL AND model_id IN (SELECT id FROM tower_models WHERE model_code = ?))`
  )

  interface Accumulated {
    name: string
    spec: string
    unit: string
    required: number
    detail: string[]
  }
  const bucket = new Map<string, Accumulated>()
  const missingModels: string[] = []

  for (const { model, qty } of models) {
    const rows = materialStmt.all(model, model, model, model) as unknown as MaterialRow[]
    if (rows.length === 0) {
      missingModels.push(model)
      continue
    }
    for (const row of rows) {
      const spec = row.spec ?? ''
      const key = `${row.name}\u0000${spec}\u0000${row.unit}`
      const perTower = Number(row.qty_per_tower ?? 0)
      const existing = bucket.get(key)
      if (existing) {
        existing.required += perTower * qty
        existing.detail.push(`${model}×${qty}：${round3(perTower)}/台`)
      } else {
        bucket.set(key, {
          name: row.name,
          spec,
          unit: row.unit,
          required: perTower * qty,
          detail: [`${model}×${qty}：${round3(perTower)}/台`]
        })
      }
    }
  }

  if (bucket.size === 0) {
    throw new AppError(`塔型「${models.map((item) => item.model).join('、')}」在材料库里没有单台用料，先补 BOM`)
  }

  const stockStmt = db.prepare(
    `SELECT COALESCE(SUM(qty), 0) AS qty FROM inventory_items
     WHERE deleted_at IS NULL AND name = ? AND IFNULL(spec, '') = ?`
  )
  const reserveStmt = db.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN r.project_id = ? THEN r.qty ELSE 0 END), 0) AS own,
       COALESCE(SUM(CASE WHEN r.project_id IS NULL OR r.project_id <> ? THEN r.qty ELSE 0 END), 0) AS others
     FROM inventory_reservations r
     JOIN inventory_items i ON i.id = r.item_id
     WHERE r.status = 'active' AND i.deleted_at IS NULL AND i.name = ? AND IFNULL(i.spec, '') = ?`
  )
  const inTransitStmt = db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN t.ordered_qty > t.received_qty THEN t.ordered_qty - t.received_qty ELSE 0 END), 0) AS qty
     FROM purchase_trackings t
     WHERE t.deleted_at IS NULL AND t.status NOT IN ('cancelled', 'received')
       AND t.material_name = ? AND IFNULL(t.spec, '') = ?`
  )

  const lines: BomKitLine[] = []
  for (const item of bucket.values()) {
    const stock = Number((stockStmt.get(item.name, item.spec) as unknown as StockRow).qty ?? 0)
    const reserved = reserveStmt.get(project.id, project.id, item.name, item.spec) as unknown as ReserveRow
    const reservedOwn = Number(reserved.own ?? 0)
    const reservedOthers = Number(reserved.others ?? 0)
    const available = round3(stock - reservedOthers + reservedOwn)
    const inTransit = Number((inTransitStmt.get(item.name, item.spec) as unknown as StockRow).qty ?? 0)
    const required = round3(item.required)
    lines.push({
      name: item.name,
      spec: item.spec,
      unit: item.unit,
      required,
      requiredDetail: item.detail.join('；'),
      stock: round3(stock),
      reservedOwn: round3(reservedOwn),
      reservedOthers: round3(reservedOthers),
      available,
      stockAvailable: round3(Math.max(0, stock - reservedOwn - reservedOthers)),
      allocated: round3(reservedOwn + reservedOthers),
      pendingInspection: 0,
      inTransit: round3(inTransit),
      shortage: required > available ? round3(required - available) : 0
    })
  }

  lines.sort((a, b) => b.shortage - a.shortage || a.name.localeCompare(b.name, 'zh-CN'))

  return {
    projectId: project.id,
    projectCode: project.code,
    projectName: project.name,
    models,
    missingModels,
    lineCount: lines.length,
    shortageLines: lines.filter((line) => line.shortage > 0).length,
    lines
  }
}