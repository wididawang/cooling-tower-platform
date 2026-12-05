import { z } from 'zod'
import { CHANNELS } from '../../shared/channels'
import type { Material, PurchaseItem, PurchaseOrder, PurchaseOrderDetail } from '../../shared/types'
import { generateDraft } from '../services/purchaseService'
import {
  addItem,
  createOrder,
  getOrderDetail,
  listMaterials,
  listMaterialModels,
  listOrders,
  removeItem,
  removeMaterial,
  removeOrder,
  setOrderStatus,
  updateItem,
  updateOrderMeta,
  upsertMaterial
} from '../repo/purchaseRepo'
import { handle } from './registerIpc'

const idSchema = z.string().trim().min(1, '缺少 ID').max(80)
const text = (max: number): z.ZodString => z.string().trim().min(1).max(max)

const materialQuerySchema = z
  .object({
    keyword: z.string().max(120).optional(),
    towerModel: z.string().max(60).optional(),
    category: z.string().max(30).optional()
  })
  .optional()

const materialSchema = z.object({
  category: text(30),
  towerModel: text(60),
  spec: text(120),
  unit: z.string().max(10).optional(),
  qtyPerTower: z.number().min(0).max(100000).nullable().optional(),
  name: z.string().max(120).optional(),
  note: z.string().max(300).optional(),
  source: z.string().max(60).optional()
})

const statusSchema = z.enum(['draft', 'confirmed', 'history'])

const sourceSchema = z.enum(['template', 'history', 'library', 'contract', 'ai', 'manual'])

const itemSchema = z.object({
  orderId: idSchema,
  category: text(30),
  name: text(120),
  spec: text(120),
  unit: z.string().max(10).optional(),
  qty: z.number().min(0).max(1000000).optional(),
  sourceKind: sourceSchema.optional(),
  note: z.string().max(300).optional(),
  materialId: z.string().max(80).optional()
})

const itemPatchSchema = z.object({
  id: idSchema,
  qty: z.number().min(0).max(1000000).optional(),
  spec: z.string().max(120).optional(),
  name: z.string().max(120).optional(),
  unit: z.string().max(10).nullable().optional(),
  note: z.string().max(300).nullable().optional(),
  conflict: z.string().max(300).nullable().optional(),
  sourceKind: sourceSchema.optional()
})

export function registerPurchaseIpc(): void {
  handle(CHANNELS.material.list, materialQuerySchema, (query): Material[] => listMaterials(query ?? {}))
  handle(CHANNELS.material.models, z.undefined(), (): string[] => listMaterialModels())
  handle(CHANNELS.material.upsert, materialSchema, (input): Material => upsertMaterial(input))
  handle(CHANNELS.material.remove, idSchema, (id): void => removeMaterial(id))

  handle(CHANNELS.purchase.list, z.undefined(), (): PurchaseOrder[] => listOrders())
  handle(CHANNELS.purchase.detail, idSchema, (id): PurchaseOrderDetail => getOrderDetail(id))
  handle(CHANNELS.purchase.create, z.object({
    model: text(60),
    customer: z.string().max(120).optional(),
    towerQty: z.number().min(0).max(1000).optional(),
    note: z.string().max(300).optional()
  }), (input): PurchaseOrderDetail => createOrder(input))
  handle(CHANNELS.purchase.remove, idSchema, (id): void => removeOrder(id))
  handle(CHANNELS.purchase.setStatus, z.object({ id: idSchema, status: statusSchema }), (input): PurchaseOrder =>
    setOrderStatus(input.id, input.status)
  )
  handle(
    CHANNELS.purchase.updateMeta,
    z.object({
      id: idSchema,
      customer: z.string().max(120).nullable().optional(),
      towerQty: z.number().min(0).max(1000).optional(),
      note: z.string().max(500).nullable().optional(),
      shipDate: z.string().max(40).nullable().optional(),
      shipAddress: z.string().max(200).nullable().optional(),
      contactPhone: z.string().max(60).nullable().optional(),
      orderDate: z.string().max(40).nullable().optional()
    }),
    (patch): PurchaseOrder => updateOrderMeta(patch)
  )
  handle(CHANNELS.purchase.addItem, itemSchema, (input): PurchaseItem => addItem(input))
  handle(CHANNELS.purchase.updateItem, itemPatchSchema, (patch): PurchaseItem => updateItem(patch))
  handle(CHANNELS.purchase.removeItem, idSchema, (id): void => removeItem(id))
  handle(CHANNELS.purchase.generateDraft, idSchema, (id): PurchaseOrderDetail => generateDraft(id))
}
