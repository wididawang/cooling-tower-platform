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
  createFromAnalysis: (candidate: AnalysisCandidate, customer?: string) => Promise<boolean>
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

async function reload(
  set: (patch: Partial<PurchaseState>) => void,
  id: string,
  isCurrent: () => boolean = () => true
): Promise<PurchaseOrderDetail | null> {
  const result = await window.api.purchase.detail(id)
  if (!result.ok) {
    toastError(result.error)
    return null
  }
  // 连着点两张单时，先点的那张晚回来也不能把后点的那张盖掉
  if (!isCurrent()) return null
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
    // 撤销提示只对当前这张单有意义，切单就收起（主进程的撤销栈按单分开存，不会丢）
    set({ activeId: id, undoLabels: [] })
    const detail = await reload(set, id, () => get().activeId === id)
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
    set({
      orders: orders.ok ? orders.data : [],
      activeId: null,
      detail: null,
      // 订单级别的恢复统一走「最近删除」，这里不留撤销提示（切单后提示条会失效）
      undoLabels: []
    })
    if (orders.ok && orders.data.length > 0) await get().select(orders.data[0].id)
    toastSuccess('订单已删除，可在「最近删除」里找回')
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
    const current = get().detail
    if (current && current.order.id === id && current.order.status === 'confirmed') {
      const go = window.confirm(
        `订单 ${current.order.code} 已经确认过了，重新生成会把自动带入的行替换掉（手工加的行不动）。确定继续吗？`
      )
      if (!go) return
    }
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
    // 生成草稿在主进程里也记了一步撤销，这里把它接上，不然提示条不出现、用户不知道能撤
    set({ undoLabels: [...get().undoLabels, `按单台用料生成草稿（${result.data.items.length} 行）`] })
    toastSuccess(`已按单台用料生成 ${result.data.items.length} 行`)
  },

  createFromAnalysis: async (candidate, customer) => {
    if (!candidate.model) {
      toastError('没识别出型号，先把型号填上再生成')
      return false
    }
    // 先确认卡在、卡里有数，再落单；不然会留下一张生成不出东西的空单
    const ready = await window.api.purchase.checkDraft(candidate.model)
    if (!ready.ok) {
      toastError(ready.error)
      return false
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
      return false
    }
    const orders = await window.api.purchase.list()
    set({
      orders: orders.ok ? orders.data : get().orders,
      activeId: result.data.order.id,
      detail: result.data
    })
    await get().loadMaterials(result.data.order.model)
    await get().generateDraft()
    return true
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
    const orderId = get().activeId
    if (!orderId) {
      toastError('先在左边选一张采购单')
      return
    }
    const result = await window.api.purchase.undoDelete(orderId)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    if (!result.data) {
      set({ undoLabels: [] })
      toastError('这张单没有可撤销的操作')
      return
    }
    const labels = [...get().undoLabels]
    labels.pop()
    set({ undoLabels: labels })
    await reload(set, orderId)
    const orders = await window.api.purchase.list()
    if (orders.ok) set({ orders: orders.data })
    toastSuccess(`已撤销：${result.data.label}`)
  },

  clearUndo: () => {
    const orderId = get().activeId
    set({ undoLabels: [] })
    if (orderId) void window.api.purchase.clearUndo(orderId)
  },

  redoDelete: async () => {
    const orderId = get().activeId
    if (!orderId) {
      toastError('先在左边选一张采购单')
      return
    }
    const result = await window.api.purchase.redoDelete(orderId)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    if (!result.data) {
      toastError('这张单没有可重做的操作')
      return
    }
    const data = result.data
    set({ undoLabels: [...get().undoLabels, `重做：${data.label}`] })
    await reload(set, orderId)
    const orders = await window.api.purchase.list()
    if (orders.ok) set({ orders: orders.data })
    toastSuccess('已重做')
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
    // 只有恢复的是「整张订单」时才可能去选中它；恢复明细行得刷新当前那张单
    if (kind === 'order' && !activeId) await get().select(id)
    else if (activeId) await reload(set, activeId)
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
    const result = await window.api.material.list(towerModel ? { towerModel } : undefined)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    // 已经切到别的订单时，上一张单的物料晚回来也不能盖到当前这张上
    if (towerModel && get().detail?.order.model !== towerModel) return
    set({ materials: result.data })
  },

  setMaterialKeyword: (value) => set({ materialKeyword: value })
}))
