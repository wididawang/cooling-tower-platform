import { create } from 'zustand'
import type {
  AnalysisCandidate,
  Material,
  PurchaseDeletedEntry,
  PurchaseGroup,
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
  moveItem: (itemId: string, dir: 'up' | 'down') => Promise<void>
  moveItemTo: (itemId: string, targetId: string) => Promise<void>
  renameGroup: (key: string, name: string) => Promise<void>
  moveGroup: (key: string, dir: 'up' | 'down') => Promise<void>
  reorderGroups: (fromKey: string, toKey: string) => Promise<void>
  addGroup: (name: string) => Promise<void>
  removeGroup: (key: string) => Promise<void>
  saveGroupTemplate: () => Promise<void>
  undoLabels: string[]
  undoDelete: () => Promise<void>
  redoDelete: () => Promise<void>
  listDeleted: () => Promise<PurchaseDeletedEntry[]>
  restoreDeleted: (kind: 'order' | 'item', id: string) => Promise<void>
  purgeDeleted: (kind: 'order' | 'item', id: string) => Promise<void>
  clearUndo: () => void
  showSource: boolean
  toggleSource: () => void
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

/** 保存组件分组（顺序 + 名字），成功后只换本地 groups，不重新拉整单 */
async function saveGroups(
  set: (patch: Partial<PurchaseState>) => void,
  detail: PurchaseOrderDetail,
  groups: PurchaseGroup[]
): Promise<void> {
  const result = await window.api.purchase.updateGroups(detail.order.id, groups)
  if (!result.ok) {
    toastError(result.error)
    return
  }
  set({ detail: { ...detail, groups: result.data } })
}

export const usePurchaseStore = create<PurchaseState>((set, get) => ({
  orders: [],
  activeId: null,
  detail: null,
  materials: [],
  materialKeyword: '',
  loading: false,
  busy: false,
  showSource: localStorage.getItem('purchase.showSource') === '1',
  undoLabels: [],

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
    const detail = get().detail
    const label =
      detail && detail.order.id === id
        ? `已删除订单 ${detail.order.code}（含 ${detail.items.length} 行）`
        : '已删除订单'
    const result = await window.api.purchase.remove(id)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    const orders = await window.api.purchase.list()
    set({
      orders: orders.ok ? orders.data : [],
      activeId: null,
      detail: null,
      undoLabels: [...get().undoLabels, label]
    })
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
      note: candidate.notes.join('；') || undefined,
      sourceFiles: candidate.files.map((file) => file.path)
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
    set({ undoLabels: [...get().undoLabels, '已删除 1 行明细'] })
    const id = get().activeId
    if (id) await reload(set, id)
  },

  moveItem: async (itemId, dir) => {
    const result = await window.api.purchase.moveItem(itemId, dir)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    const id = get().activeId
    if (id) await reload(set, id)
  },

  moveItemTo: async (itemId, targetId) => {
    const result = await window.api.purchase.moveItemTo(itemId, targetId)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    const id = get().activeId
    if (id) await reload(set, id)
  },

  renameGroup: async (key, name) => {
    const detail = get().detail
    const trimmed = name.trim()
    if (!detail || !trimmed) return
    await saveGroups(
      set,
      detail,
      detail.groups.map((group) => (group.key === key ? { ...group, name: trimmed } : group))
    )
  },

  moveGroup: async (key, dir) => {
    const detail = get().detail
    if (!detail) return
    const groups = [...detail.groups]
    const index = groups.findIndex((group) => group.key === key)
    const target = dir === 'up' ? index - 1 : index + 1
    if (index < 0 || target < 0 || target >= groups.length) return
    const moved = groups[index]
    groups[index] = groups[target]
    groups[target] = moved
    await saveGroups(set, detail, groups)
  },

  addGroup: async (name) => {
    const detail = get().detail
    const trimmed = name.trim()
    if (!detail || !trimmed) return
    const used = new Set(detail.groups.map((group) => group.key))
    let index = 1
    while (used.has(`自定义-${index}`)) index += 1
    await saveGroups(set, detail, [...detail.groups, { key: `自定义-${index}`, name: trimmed }])
  },

  reorderGroups: async (fromKey, toKey) => {
    const detail = get().detail
    if (!detail || fromKey === toKey) return
    const groups = [...detail.groups]
    const from = groups.findIndex((group) => group.key === fromKey)
    const to = groups.findIndex((group) => group.key === toKey)
    if (from < 0 || to < 0) return
    const [moved] = groups.splice(from, 1)
    groups.splice(to, 0, moved)
    await saveGroups(set, detail, groups)
  },

  saveGroupTemplate: async () => {
    const detail = get().detail
    if (!detail) return
    const result = await window.api.purchase.saveGroupTemplate(detail.groups)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess('已存为默认组件模板，以后新建订单直接套用')
  },

  toggleSource: () => {
    const next = !get().showSource
    localStorage.setItem('purchase.showSource', next ? '1' : '0')
    set({ showSource: next })
  },

  removeGroup: async (key) => {
    const id = get().activeId
    if (!id) return
    const detail = get().detail
    const name = detail?.groups.find((group) => group.key === key)?.name ?? key
    const count = detail?.items.filter((item) => item.category === key).length ?? 0
    const result = await window.api.purchase.removeGroup(id, key)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    await reload(set, id)
    const orders = await window.api.purchase.list()
    if (orders.ok) set({ orders: orders.data })
    set({ undoLabels: [...get().undoLabels, `已删除组件「${name}」和它下面的 ${count} 行明细`] })
    toastSuccess('组件和它的明细已删除')
  },

  undoDelete: async () => {
    const result = await window.api.purchase.undoDelete()
    if (!result.ok) {
      toastError(result.error)
      return
    }
    if (!result.data) {
      set({ undoLabels: [] })
      toastError('没有可撤销的删除')
      return
    }
    const labels = [...get().undoLabels]
    labels.pop()
    set({ undoLabels: labels })
    if (get().activeId === result.data.orderId) await reload(set, result.data.orderId)
    const orders = await window.api.purchase.list()
    if (orders.ok) set({ orders: orders.data })
    if (!get().activeId) await get().select(result.data.orderId)
    toastSuccess(`已撤销：${result.data.label}`)
  },

  clearUndo: () => set({ undoLabels: [] }),

  redoDelete: async () => {
    const result = await window.api.purchase.redoDelete()
    if (!result.ok) {
      toastError(result.error)
      return
    }
    if (!result.data) {
      toastError('没有可重做的删除')
      return
    }
    const data = result.data
    set({ undoLabels: [...get().undoLabels, `重做：${data.label}`] })
    if (get().activeId === data.orderId) {
      const detail = await window.api.purchase.detail(data.orderId)
      if (detail.ok) set({ detail: detail.data })
      else set({ activeId: null, detail: null })
    }
    const orders = await window.api.purchase.list()
    if (orders.ok) set({ orders: orders.data })
    if (!get().activeId && orders.ok && orders.data.length > 0) await get().select(orders.data[0].id)
    toastSuccess('已重做删除')
  },

  listDeleted: async () => {
    const result = await window.api.purchase.listDeleted()
    if (!result.ok) {
      toastError(result.error)
      return []
    }
    return result.data
  },

  restoreDeleted: async (kind, id) => {
    const result = await window.api.purchase.restoreDeleted(kind, id)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    const orders = await window.api.purchase.list()
    if (orders.ok) set({ orders: orders.data })
    const activeId = get().activeId
    if (!activeId) await get().select(id)
    else await reload(set, activeId)
    toastSuccess('已恢复')
  },

  purgeDeleted: async (kind, id) => {
    const result = await window.api.purchase.purgeDeleted(kind, id)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    const orders = await window.api.purchase.list()
    if (orders.ok) set({ orders: orders.data })
    const activeId = get().activeId
    if (activeId) await reload(set, activeId)
    toastSuccess('已彻底删除')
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
