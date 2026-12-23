import type { Material, MaterialCard, MaterialCardDeleted, MaterialImportPreview, MaterialImportRowInput } from '@shared/types'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { flushAllRows } from '@renderer/utils/rowFlush'
import { isClosed, kindOf, sortRows } from './towersUi'
import type { TowerCardsState } from './useTowerCards'

export function useTowerActions(state: TowerCardsState) {
  const {
    cards, categoryUndo, materials, missingCardId, missingOnly, rowsOf, setCardMenu, setCards, setCategoryUndo,
    setCollapsed, setFocusCardId, setKeyword, setKind, setMissingCardId, setMissingOnly, setMissingScope, setQuery,
    collapseAnchor, copyFrom, copyTo, newModel, purgeConfirmId, reload, removeTarget, renameTarget, renameTo, setBusy,
    setCopyFrom, setCreateOpen, setDeletedCards, setMaterials, setNewModel, setPurgeConfirmId, setRecycleOpen,
    setRemoveTarget, setRenameTarget, setUndoingDelete, setUndoRow, undoingDelete, undoRowRef, visibleCards,
    importBusy, importPreview, setImportBusy, setImportPreview
  } = state

  const moveCategory = async (
    card: MaterialCard,
    from: string,
    to: string,
    after: boolean
  ): Promise<void> => {
    if (from === to) return
    const rows = sortRows(rowsOf.get(card.towerModel) ?? [], card.categoryOrder)
    const categories = [...new Set(rows.map((row) => row.category))]
    if (!categories.includes(from) || !categories.includes(to)) return
    const next = categories.filter((category) => category !== from)
    const target = next.indexOf(to)
    if (target < 0) return
    next.splice(target + (after ? 1 : 0), 0, from)
    const result = await window.api.material.setCardCategoryOrder(card.id, next)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setCards((prev) => prev.map((item) => (item.id === card.id ? result.data : item)))
    setCategoryUndo({ cardId: card.id, towerModel: card.towerModel, previous: [...card.categoryOrder] })
  }

  const undoCategoryOrder = async (): Promise<void> => {
    if (categoryUndo === null) return
    const result = await window.api.material.setCardCategoryOrder(
      categoryUndo.cardId,
      categoryUndo.previous
    )
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setCards((prev) => prev.map((item) => (item.id === categoryUndo.cardId ? result.data : item)))
    setCategoryUndo(null)
    toastSuccess('分类顺序已撤销')
  }

  const resetCategoryOrder = async (card: MaterialCard): Promise<void> => {
    if (card.categoryOrder.length === 0) return
    const result = await window.api.material.setCardCategoryOrder(card.id, [])
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setCards((prev) => prev.map((item) => (item.id === card.id ? result.data : item)))
    setCategoryUndo({ cardId: card.id, towerModel: card.towerModel, previous: [...card.categoryOrder] })
    setCardMenu(null)
    toastSuccess(`${card.towerModel} 分类顺序已恢复默认`)
  }

  const toggleMissing = (): void => {
    setMissingCardId(null)
    if (missingOnly) {
      setMissingOnly(false)
      return
    }
    setMissingScope(new Set(materials.filter((row) => row.qtyPerTower === null).map((row) => row.id)))
    setMissingOnly(true)
  }

  /** 卡头「缺 N 项」：只筛这一张卡，同时只让这张卡开着 */
  const toggleCardMissing = (cardId: string): void => {
    if (missingCardId === cardId) {
      setMissingCardId(null)
      return
    }
    setMissingOnly(false)
    setMissingScope(new Set(materials.filter((row) => row.qtyPerTower === null).map((row) => row.id)))
    setMissingCardId(cardId)
    setCollapsed((prev) => {
      const next = new Set(prev)
      for (const item of cards) next.add(item.id)
      next.delete(cardId)
      return next
    })
  }

  const clearSearch = (): void => {
    setKeyword('')
    setQuery('')
  }

  /** 新建/复制/改名/恢复后：先撤掉所有筛选，保证新卡一定看得见，再滚过去 */
  const revealCard = (id: string): void => {
    clearSearch()
    setKind('all')
    setMissingOnly(false)
    setMissingCardId(null)
    setMissingScope(new Set())
    setFocusCardId(id)
    // 新卡要直接摊开才看得见内容，其它卡跟着收起来
    setCollapsed((prev) => {
      const next = new Set(prev)
      for (const card of cards) next.add(card.id)
      next.delete(id)
      return next
    })
  }

  const refreshCards = async (): Promise<void> => {
    const result = await window.api.material.cards()
    if (result.ok) setCards(result.data)
  }

  const handleSaved = (next: Material): void => {
    setMaterials((prev) => prev.map((row) => (row.id === next.id ? next : row)))
  }

  const handleAdded = (next: Material): void => {
    setMaterials((prev) => [...prev, next])
    void refreshCards()
  }

  const handleDeleted = async (row: Material): Promise<boolean> => {
    const result = await window.api.material.remove(row.id)
    if (!result.ok) {
      toastError(result.error)
      return false
    }
    setMaterials((prev) => prev.filter((item) => item.id !== row.id))
    undoRowRef.current = row
    setUndoRow({ row, towerModel: row.towerModel })
    window.setTimeout(() => {
      if (undoRowRef.current?.id === row.id) {
        undoRowRef.current = null
        setUndoRow(null)
      }
    }, 10000)
    await refreshCards()
    return true
  }

  const undoDelete = async (): Promise<void> => {
    const row = undoRowRef.current
    if (!row || undoingDelete) return
    setUndoingDelete(true)
    try {
      const result = await window.api.material.upsert({
        category: row.category,
        towerModel: row.towerModel,
        spec: row.spec,
        unit: row.unit,
        qtyPerTower: row.qtyPerTower,
        note: row.note ?? undefined,
        strict: true
      })
      // 失败就保留浮条，别把唯一的撤销入口收掉
      if (!result.ok) {
        toastError(result.error)
        return
      }
      undoRowRef.current = null
      setUndoRow(null)
      setMaterials((prev) => [...prev, result.data])
      await refreshCards()
      toastSuccess('已撤销删除')
    } finally {
      setUndoingDelete(false)
    }
  }

  const createCard = async (): Promise<void> => {
    const model = newModel.trim()
    if (!model) {
      toastError('先填塔型，如 KBL-500T')
      return
    }
    setBusy(true)
    try {
      const result = await window.api.material.createCard({
        towerModel: model,
        // 先按型号给个初值，建完在卡上一点就能改
        kind: isClosed(model) ? 'closed' : 'open'
      })
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setCreateOpen(false)
      setNewModel('')
      await reload()
      revealCard(result.data.id)
      toastSuccess(`已建卡 ${model}`)
    } finally {
      setBusy(false)
    }
  }

  const copyCard = async (): Promise<void> => {
    if (!copyFrom) return
    setBusy(true)
    try {
      const result = await window.api.material.copyCard({ fromModel: copyFrom.towerModel, toModel: copyTo.trim() })
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setCopyFrom(null)
      await reload()
      revealCard(result.data.id)
      toastSuccess(`已复制成 ${copyTo.trim()}`)
    } finally {
      setBusy(false)
    }
  }

  const removeCard = async (): Promise<void> => {
    if (!removeTarget) return
    setBusy(true)
    try {
      await flushAllRows()
      const result = await window.api.material.removeCard(removeTarget.id)
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setRemoveTarget(null)
      await reload()
      toastSuccess(`「${removeTarget.towerModel}」已放进回收站，30 天内可以恢复`)
    } finally {
      setBusy(false)
    }
  }

  const renameCard = async (): Promise<void> => {
    if (!renameTarget) return
    const next = renameTo.trim()
    if (!next) {
      toastError('塔型名字不能为空')
      return
    }
    setBusy(true)
    try {
      await flushAllRows()
      const result = await window.api.material.renameCard(renameTarget.id, next)
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setRenameTarget(null)
      await reload()
      revealCard(result.data.id)
      toastSuccess(`已改名成 ${next}`)
    } finally {
      setBusy(false)
    }
  }

  const openRecycle = async (): Promise<void> => {
    const result = await window.api.material.deletedCards()
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setDeletedCards(result.data)
    setPurgeConfirmId(null)
    setRecycleOpen(true)
  }

  const restoreCard = async (item: MaterialCardDeleted): Promise<void> => {
    setBusy(true)
    try {
      const result = await window.api.material.restoreCard(item.id)
      if (!result.ok) {
        toastError(result.error)
        return
      }
      const list = await window.api.material.deletedCards()
      if (list.ok) setDeletedCards(list.data)
      await reload()
      setRecycleOpen(false)
      revealCard(item.id)
      toastSuccess(`已恢复「${item.towerModel}」`)
    } finally {
      setBusy(false)
    }
  }

  const purgeCard = async (item: MaterialCardDeleted): Promise<void> => {
    // 彻底删除不可恢复：第一次点只是让按钮变成"确认"，第二次才真删
    if (purgeConfirmId !== item.id) {
      setPurgeConfirmId(item.id)
      return
    }
    setPurgeConfirmId(null)
    setBusy(true)
    try {
      const result = await window.api.material.purgeCard(item.id)
      if (!result.ok) {
        toastError(result.error)
        return
      }
      const list = await window.api.material.deletedCards()
      if (list.ok) setDeletedCards(list.data)
      toastSuccess(`已彻底删除「${item.towerModel}」`)
    } finally {
      setBusy(false)
    }
  }

  /** 开式 / 闭式点一下就切，不再靠型号里有没有 KBL 猜 */
  const toggleKind = async (card: MaterialCard): Promise<void> => {
    const next: 'open' | 'closed' = kindOf(card) === 'closed' ? 'open' : 'closed'
    setBusy(true)
    try {
      const result = await window.api.material.setCardKind(card.id, next)
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setCards((prev) => prev.map((item) => (item.id === card.id ? result.data : item)))
    } finally {
      setBusy(false)
    }
  }

  /**
   * 开合一张卡：点收起的就只开这一张（别的自动收起），点开着的就把它自己收起来。
   * 这样点开新卡时一屏只有一张摊开，点自己也不会牵连别的卡。
   */
  const toggleCollapse = async (card: MaterialCard): Promise<void> => {
    await flushAllRows()
    const node = document.querySelector(`[data-card-id="${card.id}"]`)
    if (node !== null) {
      collapseAnchor.current = { id: card.id, top: node.getBoundingClientRect().top }
    }
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (!prev.has(card.id)) {
        // 这张本来是开着的：只收它自己，不牵连别的卡
        next.add(card.id)
        return next
      }
      // 这张是收起的：展开它，其余全部收起
      for (const item of visibleCards) next.add(item.id)
      next.delete(card.id)
      return next
    })
  }

  const setAllCollapsed = async (expand: boolean): Promise<void> => {
    await flushAllRows()
    setCollapsed((prev) => {
      const next = new Set(prev)
      for (const card of visibleCards) {
        if (expand) next.delete(card.id)
        else next.add(card.id)
      }
      return next
    })
  }

  /** 把采购清单 Excel 拖到某张卡上：解析后先弹预览，确认才写库 */
  const readDroppedCardFile = async (card: MaterialCard, files: File[]): Promise<void> => {
    if (files.length === 0 || importBusy) return
    const paths = window.api.purchase.pathsFromDrop(files)
    const target = paths.find((item) => /\.(xlsx|xlsm)$/i.test(item)) ?? paths[0]
    if (!target) {
      toastError('没拿到文件路径，请从资源管理器直接拖 Excel 文件进来')
      return
    }
    if (!/\.(xlsx|xlsm)$/i.test(target)) {
      toastError('只认 .xlsx 格式的采购清单或订单配置表')
      return
    }
    setImportBusy(true)
    try {
      const res = await window.api.engineering.parseMaterialImport(target)
      if (!res.ok) {
        toastError(res.error)
        return
      }
      if (res.data.rows.length === 0) {
        toastError(
          res.data.skipped.length > 0 ? '这个文件里的行都缺型号规格，没识别出能导入的物料' : '这个文件里没识别出物料行'
        )
        return
      }
      setImportPreview({ card, preview: res.data satisfies MaterialImportPreview })
    } finally {
      setImportBusy(false)
    }
  }

  const confirmCardImport = async (rows: MaterialImportRowInput[], mode: 'append' | 'replace'): Promise<void> => {
    if (!importPreview || importBusy) return
    const { card, preview } = importPreview
    setImportBusy(true)
    try {
      const res = await window.api.material.importCardMaterials({
        cardId: card.id,
        mode,
        sourceName: preview.fileName,
        rows
      })
      if (!res.ok) {
        toastError(res.error)
        return
      }
      await reload()
      revealCard(card.id)
      const parts: string[] = []
      if (res.data.removed > 0) parts.push(`覆盖 ${res.data.removed} 条`)
      parts.push(`新增 ${res.data.added} 条`)
      if (res.data.skippedExisting > 0) parts.push(`跳过已有 ${res.data.skippedExisting} 条`)
      toastSuccess(`已导入到「${card.towerModel}」：${parts.join('，')}`)
      setImportPreview(null)
    } finally {
      setImportBusy(false)
    }
  }

  return {
    moveCategory, undoCategoryOrder, resetCategoryOrder, toggleMissing, toggleCardMissing, clearSearch, revealCard,
    refreshCards, handleSaved, handleAdded, handleDeleted, undoDelete, createCard, copyCard, removeCard, renameCard,
    openRecycle, restoreCard, purgeCard, toggleKind, toggleCollapse, setAllCollapsed,
    readDroppedCardFile, confirmCardImport
  }
}
