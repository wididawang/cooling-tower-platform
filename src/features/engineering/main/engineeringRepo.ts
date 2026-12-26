import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { compareTowerModel } from '@features/engineering/domain/modelRules'
import { checkModelMaterials } from '@features/engineering/domain/modelCheck'
import type { EngineeringModel, ModelDetail, ModelMaterial } from '@features/engineering/types'

/**
 * 工程资料库仓库（型号级）：塔型档案（tower_models）→ 单台用料（materials，挂在 material_cards 上）。
 * 「配置」功能已删除：型号下只有一张用料卡，单台用料即采购清单来源。
 */

type Db = ReturnType<typeof getDb>

interface ModelRow {
  id: string
  model_code: string
  norm_key: string
  status: string
  note: string | null
  product_category: string | null
  material_count: number
  created_at: string
  updated_at: string
}

function mapModel(row: ModelRow): EngineeringModel {
  return {
    id: row.id,
    modelCode: row.model_code,
    normKey: row.norm_key,
    status: row.status,
    note: row.note,
    productCategory: row.product_category,
    materialCount: row.material_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

const MODEL_SELECT = `
  SELECT t.*,
    (SELECT mc.kind FROM material_cards mc
      WHERE mc.model_id = t.id AND mc.deleted_at IS NULL
      ORDER BY mc.created_at LIMIT 1) AS product_category,
    (SELECT COUNT(*) FROM materials m JOIN material_cards mc ON mc.id = m.card_id
      WHERE mc.model_id = t.id AND mc.deleted_at IS NULL) AS material_count
  FROM tower_models t`

export function listModels(): EngineeringModel[] {
  const rows = getDb().prepare(MODEL_SELECT).all() as unknown as ModelRow[]
  return rows.map(mapModel).sort((left, right) => compareTowerModel(left.modelCode, right.modelCode))
}

function readModelRow(db: Db, id: string): ModelRow {
  const row = db
    .prepare(`${MODEL_SELECT} WHERE t.id = ?`)
    .get(id) as unknown as ModelRow | undefined
  if (!row) throw new AppError('塔型不存在')
  return row
}

interface MaterialRow {
  id: string
  card_id: string | null
  category: string
  name: string
  spec: string
  unit: string
  qty_per_tower: number | null
  qty_blank_confirmed: number
  sort_order: number
  note: string | null
}

function listModelMaterials(db: Db, modelId: string): ModelMaterial[] {
  const rows = db
    .prepare(
      `SELECT m.id, m.card_id, m.category, m.name, m.spec, m.unit, m.qty_per_tower, m.qty_blank_confirmed,
              m.sort_order, m.note
       FROM materials m JOIN material_cards mc ON mc.id = m.card_id
       WHERE mc.model_id = ? AND mc.deleted_at IS NULL
       ORDER BY m.sort_order, m.category, m.spec`
    )
    .all(modelId) as unknown as MaterialRow[]
  return rows.map((row) => ({
    id: row.id,
    cardId: row.card_id,
    category: row.category,
    name: row.name,
    spec: row.spec,
    unit: row.unit,
    qtyPerTower: row.qty_per_tower,
    qtyBlankConfirmed: row.qty_blank_confirmed === 1 && row.qty_per_tower === null,
    sortOrder: row.sort_order,
    note: row.note
  }))
}

export function getModelDetail(modelId: string): ModelDetail {
  const db = getDb()
  const model = mapModel(readModelRow(db, modelId))
  const materials = listModelMaterials(db, modelId)
  const issues = checkModelMaterials(materials)
  return { model, materials, issues }
}