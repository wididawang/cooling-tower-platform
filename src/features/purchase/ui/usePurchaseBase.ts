import { useEffect, useMemo, useState } from 'react'
import type { DragEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { InventoryOrderUsage, PurchaseDeletedEntry, PurchaseItem } from '@shared/types'
import { askConfirm } from '@renderer/store/confirmStore'
import { usePurchaseStore } from '@features/purchase/ui/store'
import { formatUnitTotals } from '@features/purchase/main/units'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import type { NewItemForm } from './model/purchaseUi'
import { EMPTY_FORM } from './model/purchaseUi'

export function usePurchaseBase() {
  const {
    orders,
    activeId,
    detail,
    materials,
    materialKeyword,
    loading,
    busy,
    select,
    createOrder,
    removeOrder,
    setStatus,
    updateMeta,
    generateDraft,
    generateTowerDraft,
    exportXlsx,
    analyzeFiles,
    analyzePaths,
    savePreview,
    exportToDir,
    updateQty,
    updateItem,
    addItem,
    removeItem,
    moveItem,
    moveItemTo,
    renameGroup,
    moveGroup,
    reorderGroups,
    addGroup,
    removeGroup,
    saveGroupTemplate,
    undoLabels,
    undoDelete,
    redoDelete,
    listDeleted,
    restoreDeleted,
    purgeDeleted,
    clearUndo,
    showSource,
    toggleSource,
    loadOrders,
    loadMaterials,
    setMaterialKeyword
  } = usePurchaseStore()
  const [searchParams] = useSearchParams()

  useEffect(() => {
    void loadOrders()
  }, [loadOrders])

  const orderIdParam = searchParams.get('orderId') ?? ''
  useEffect(() => {
    if (orderIdParam) void select(orderIdParam)
  }, [orderIdParam, select])

  // Ctrl+Z 撤销删除，Ctrl+Shift+Z 重做；正在输入框里打字时不抢快捷键
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return
      // 弹窗开着时 Ctrl+Z 交给弹窗自己（比如输入框里的撤销），别顺手撤掉后台的删除
      if (document.querySelector('[role=dialog]')) return
      event.preventDefault()
      if (event.shiftKey) void redoDelete()
      else void undoDelete()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [undoDelete, redoDelete])
  const [itemOpen, setItemOpen] = useState(false)
  const [itemForm, setItemForm] = useState<NewItemForm>(EMPTY_FORM)
  const [groupOpen, setGroupOpen] = useState(false)
  const [groupName, setGroupName] = useState('')
  const [groupToRemove, setGroupToRemove] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [deletedOpen, setDeletedOpen] = useState(false)
  const [deletedList, setDeletedList] = useState<PurchaseDeletedEntry[]>([])
  const [clearingDeleted, setClearingDeleted] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [stockUsage, setStockUsage] = useState<InventoryOrderUsage[]>([])
  const [stockReturnOpen, setStockReturnOpen] = useState(false)
  const [returningStock, setReturningStock] = useState(false)
  const [materialOpen, setMaterialOpen] = useState(false)
  const [detailTower, setDetailTower] = useState<string | null>(null)
  const [orderKeyword, setOrderKeyword] = useState('')
  const towerList = detail?.order.towers ?? []
  const activeTower =
    towerList.length > 1 ? (towerList.find((tower) => tower.model === detailTower) ?? towerList[0]) : null
  const items = detail
    ? activeTower
      ? detail.items.filter((item) => item.towerModel === activeTower.model)
      : detail.items
    : []
  const groups = detail?.groups ?? []
  const conflictCount = items.filter((item) => item.conflict).length
  const zeroQtyCount = items.filter((item) => item.qty === 0).length
  const unitTotals = formatUnitTotals(items)
  const detailId = detail?.order.id ?? null
  // 换订单时塔型页签回到第一台，不把上一张单的选中状态带过来
  useEffect(() => {
    setDetailTower(null)
  }, [detailId])

  // 合并订单切塔型时，右下角「单台用料」跟着当前塔型换
  const detailTowerModel = activeTower?.model
  useEffect(() => {
    if (detailTowerModel) void loadMaterials(detailTowerModel)
  }, [detailTowerModel, loadMaterials])

  // 这张单用过多少库存：删除前要提醒，详情页里也可以一键退回
  useEffect(() => {
    let cancelled = false
    setStockUsage([])
    if (!detailId) return
    void window.api.inventory.orderUsage(detailId).then((result) => {
      if (!cancelled && result.ok) setStockUsage(result.data)
    })
    return () => {
      cancelled = true
    }
  }, [detailId])

  // 最近删除的条数：入口和弹窗标题上都显示，订单/明细有增删时顺手刷新一次
  useEffect(() => {
    let cancelled = false
    void listDeleted().then((list) => {
      if (!cancelled) setDeletedList(list)
    })
    return () => {
      cancelled = true
    }
  }, [listDeleted, orders.length, items.length])
  const returnStock = async (): Promise<void> => {
    if (!detail) return
    setReturningStock(true)
    const result = await window.api.inventory.returnOrder(detail.order.id)
    setReturningStock(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`已把 ${result.data.returned} 种库存退回到仓库`)
    setStockUsage([])
    setStockReturnOpen(false)
  }
  // 抬头台数改了、但草稿还是按老台数算的：这种单子最危险，必须在界面上喊出来
  const staleDraftQty =
    detail && detail.order.draftTowerQty !== null && detail.order.draftTowerQty !== detail.order.towerQty
      ? detail.order.draftTowerQty
      : null
  // 多塔型页签要按“这台塔自己的台数”判断：总台数没变也可能某一台塔改过
  const activeTowerDraftIssue = activeTower
    ? items.length === 0
      ? ('empty' as const)
      : activeTower.draftQty === undefined
        ? ('missing' as const)
        : activeTower.draftQty !== activeTower.qty
          ? ('stale' as const)
          : null
    : null
  const rowsOf = (key: string): PurchaseItem[] => items.filter((item) => item.category === key)
  const groupToRemoveName = groups.find((group) => group.key === groupToRemove)?.name ?? ''

  /** 组头接收拖放：拖组=调顺序，拖行=把这行挪进本组 */
  const onGroupDrop = (event: DragEvent<HTMLTableCellElement>, key: string): void => {
    event.preventDefault()
    const raw = event.dataTransfer.getData('text/plain')
    if (raw.startsWith('group:')) void reorderGroups(raw.slice(6), key)
    else if (raw.startsWith('item:')) void updateItem(raw.slice(5), { category: key })
  }
  const filteredMaterials = useMemo(() => {
    const kw = materialKeyword.trim().toLowerCase()
    if (!kw) return materials
    return materials.filter(
      (item) =>
        item.category.includes(kw) || item.spec.toLowerCase().includes(kw) || item.name.toLowerCase().includes(kw)
    )
  }, [materials, materialKeyword])
  const visibleOrders = useMemo(() => {
    const kw = orderKeyword.trim().toLowerCase()
    if (!kw) return orders
    return orders.filter((order) => `${order.model} ${order.code} ${order.customer ?? ''}`.toLowerCase().includes(kw))
  }, [orders, orderKeyword])
  /** 一键清空「最近删除」：连订单带明细一起从库里清掉，不能恢复 */
  const purgeAllDeleted = async (): Promise<void> => {
    if (clearingDeleted || deletedList.length === 0) return
    const confirmed = await askConfirm({
      title: '彻底删除最近删除',
      description: `把「最近删除」里的 ${deletedList.length} 条记录全部彻底删除？删了不能恢复；硬盘上的合同和方案文件不受影响。`,
      confirmLabel: '彻底删除'
    })
    if (!confirmed) return
    setClearingDeleted(true)
    try {
      const result = await window.api.purchase.purgeAllDeleted()
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setDeletedList(await listDeleted())
      toastSuccess(`已彻底删除 ${result.data.orders} 张订单、${result.data.items} 行明细`)
    } finally {
      setClearingDeleted(false)
    }
  }

  return {
    searchParams,
    orders, activeId, detail, materials, materialKeyword, loading, busy,
    select, createOrder, removeOrder, setStatus, updateMeta, generateDraft, generateTowerDraft, exportXlsx,
    analyzeFiles, analyzePaths, savePreview, exportToDir,
    updateQty, updateItem, addItem, removeItem, moveItem, moveItemTo, renameGroup, moveGroup, reorderGroups,
    addGroup, removeGroup, saveGroupTemplate, undoLabels, undoDelete, redoDelete,
    listDeleted, restoreDeleted, purgeDeleted, clearUndo, showSource, toggleSource, loadOrders, loadMaterials, setMaterialKeyword,
    itemOpen, setItemOpen, itemForm, setItemForm, groupOpen, setGroupOpen, groupName, setGroupName,
    groupToRemove, setGroupToRemove, dropTarget, setDropTarget, deletedOpen, setDeletedOpen, deletedList, setDeletedList,
    clearingDeleted, setClearingDeleted, confirmDelete, setConfirmDelete, stockUsage, setStockUsage,
    stockReturnOpen, setStockReturnOpen, returningStock, setReturningStock, materialOpen, setMaterialOpen,
    detailTower, setDetailTower, orderKeyword, setOrderKeyword,
    towerList, activeTower, items, groups, conflictCount, zeroQtyCount, unitTotals, detailId,
    returnStock, staleDraftQty, activeTowerDraftIssue, rowsOf, groupToRemoveName,
    onGroupDrop, filteredMaterials, visibleOrders, purgeAllDeleted
  }
}
