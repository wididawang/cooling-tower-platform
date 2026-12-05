import { create } from 'zustand'
import type {
  AnalysisCandidate,
  Material,
  PurchaseItem,
  PurchaseItemInput,
  PurchaseItemPatch,
  PurchaseMetaPatch,
  PurchaseOrder,
  PurchaseOrderDetail,
  PurchaseStatus
} from '@shared/types'
import { toastError, toastSuccess } from '@renderer/store/toastStore'

interface PurchaseState {
  orders: PurchaseOrder[]
  activeId: string | null
  detail: PurchaseOrderDetail | null
  materials: Material[]
  materialKeyword: string
  loading: boolean
  busy: boolean
  loadOrders: () => Promise<void>
  select: (id: string) => Promise<void>
  createOrder: (input: { model: string; customer?: string; towerQty?: number }) => Promise<void>
  removeOrder: (id: string) => Promise<void>
  setStatus: (id: string, status: PurchaseStatus) => Promise<void>
  updateMeta: (patch: Omit<PurchaseMetaPatch, 'id'>) => Promise<void>
  generateDraft: () => Promise<void>
  exportXlsx: () => Promise<void>
  analyzeFiles: () => Promise<AnalysisCandidate | null>
  createFromAnalysis: (candidate: AnalysisCandidate, customer?: string) => Promise<void>
  updateQty: (itemId: string, qty: number) => Promise<void>
  updateItem: (itemId: string, patch: Omit<PurchaseItemPatch, 'id'>) => Promise<void>
  addItem: (input: Omit<PurchaseItemInput, 'orderId'>) => Promise<void>
  removeItem: (itemId: string) => Promise<void>
  loadMaterials: (towerModel?: string) => Promise<void>
  setMaterialKeyword: (value: string) => void
}

async function reload(set: (patch: Partial<PurchaseState>) => void, id: string): Promise<PurchaseOrderDetail | null> {
  const result = await window.api.purchase.detail(id)
  if (!result.ok) {
    toastError(result.error)
    return null
  }
  set({ detail: result.data })
  return result.data
}

export const usePurchaseStore = create<PurchaseState>((set, get) => ({
  orders: [],
  activeId: null,
  detail: null,
  materials: [],
  materialKeyword: '',
  loading: false,
  busy: false,

  loadOrders: async () => {
    set({ loading: true })
    const result = await window.api.purchase.list()
    if (!result.ok) {
      toastError(result.error)
      set({ loading: false })
      return
    }
    set({ orders: result.data, loading: false })
    if (!get().activeId && result.data.length > 0) await get().select(result.data[0].id)
  },

  select: async (id) => {
    set({ activeId: id })
    const detail = await reload(set, id)
    if (detail) await get().loadMaterials(detail.order.model)
  },

  createOrder: async (input) => {
    const result = await window.api.purchase.create(input)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`已创建订单 ${result.data.order.code}`)
    const orders = await window.api.purchase.list()
    set({
      orders: orders.ok ? orders.data : get().orders,
      activeId: result.data.order.id,
      detail: result.data
    })
    await get().loadMaterials(result.data.order.model)
  },

  removeOrder: async (id) => {
    const result = await window.api.purchase.remove(id)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    const orders = await window.api.purchase.list()
    set({ orders: orders.ok ? orders.data : [], activeId: null, detail: null })
    if (orders.ok && orders.data.length > 0) await get().select(orders.data[0].id)
    toastSuccess('订单已删除')
  },

  setStatus: async (id, status) => {
    const result = await window.api.purchase.setStatus(id, status)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    await get().loadOrders()
    await reload(set, id)
    toastSuccess(status === 'confirmed' ? '订单已确认' : status === 'history' ? '已标记为历史订单，可作后续对照' : '已改回草稿')
  },

  updateMeta: async (patch) => {
    const id = get().activeId
    if (!id) return
    const result = await window.api.purchase.updateMeta({ ...patch, id })
    if (!result.ok) {
      toastError(result.error)
      return
    }
    const detail = get().detail
    if (detail) set({ detail: { ...detail, order: result.data } })
    const orders = await window.api.purchase.list()
    if (orders.ok) set({ orders: orders.data })
    toastSuccess('订单信息已保存')
  },

  generateDraft: async () => {
    const id = get().activeId
    if (!id) return
    set({ busy: true })
    const result = await window.api.purchase.generateDraft(id)
    set({ busy: false })
    if (!result.ok) {
      toastError(result.error)
      return
    }
    set({ detail: result.data })
    const orders = await window.api.purchase.list()
    if (orders.ok) set({ orders: orders.data })
    const conflict = result.data.items.filter((item) => item.conflict)
    toastSuccess(
      conflict.length > 0
        ? `已按资料库生成 ${result.data.items.length} 行，其中 ${conflict.length} 行与历史订单数量不一致`
        : `已按资料库生成 ${result.data.items.length} 行`
    )
  },

  createFromAnalysis: async (candidate, customer) => {
    if (!candidate.model) {
      toastError('没识别出型号，先把型号填上再生成')
      return
    }
    const result = await window.api.purchase.create({
      model: candidate.model,
      customer: customer?.trim() || undefined,
      towerQty: candidate.towerQty || 1,
      note: candidate.notes.join('；') || undefined
    })
    if (!result.ok) {
      toastError(result.error)
      return
    }
    const orders = await window.api.purchase.list()
    set({
      orders: orders.ok ? orders.data : get().orders,
      activeId: result.data.order.id,
      detail: result.data
    })
    await get().loadMaterials(result.data.order.model)
    await get().generateDraft()
  },

  analyzeFiles: async () => {
    const result = await window.api.purchase.analyzeFiles()
    if (!result.ok) {
      toastError(result.error)
      return null
    }
    return result.data
  },

  exportXlsx: async () => {
    const id = get().activeId
    if (!id) return
    set({ busy: true })
    const result = await window.api.purchase.exportXlsx(id)
    set({ busy: false })
    if (!result.ok) {
      toastError(result.error)
      return
    }
    if (result.data) toastSuccess('已导出并打开 Excel')
  },

  updateQty: async (itemId, qty) => {
    await get().updateItem(itemId, { qty })
  },

  updateItem: async (itemId, patch) => {
    const result = await window.api.purchase.updateItem({ ...patch, id: itemId })
    if (!result.ok) {
      toastError(result.error)
      return
    }
    const current = get().detail
    if (!current) return
    set({
      detail: {
        ...current,
        items: current.items.map((item): PurchaseItem => (item.id === itemId ? result.data : item))
      }
    })
  },

  addItem: async (input) => {
    const id = get().activeId
    if (!id) return
    const result = await window.api.purchase.addItem({ ...input, orderId: id })
    if (!result.ok) {
      toastError(result.error)
      return
    }
    const detail = await reload(set, id)
    if (detail) {
      const orders = await window.api.purchase.list()
      if (orders.ok) set({ orders: orders.data })
    }
  },

  removeItem: async (itemId) => {
    const result = await window.api.purchase.removeItem(itemId)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    const id = get().activeId
    if (id) await reload(set, id)
  },

  loadMaterials: async (towerModel) => {
    const result = await window.api.material.list(
      towerModel ? { towerModel } : undefined
    )
    if (!result.ok) {
      toastError(result.error)
      return
    }
    set({ materials: result.data })
  },

  setMaterialKeyword: (value) => set({ materialKeyword: value })
}))
