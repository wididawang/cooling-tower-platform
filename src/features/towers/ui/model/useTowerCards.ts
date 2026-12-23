import { useEffect, useMemo, useRef, useState } from 'react'
import type { Material, MaterialCard, MaterialCardDeleted, MaterialExportProgress, MaterialImportPreview } from '@shared/types'
import { toastError } from '@renderer/store/toastStore'
import { CATEGORY_ORDER } from '@features/purchase/main/categories'
import { kindOf, modelHitsAll, parseTokens, searchKey, sortRows } from './towersUi'

export function useTowerCards() {
  const [cards, setCards] = useState<MaterialCard[]>([])
  const [materials, setMaterials] = useState<Material[]>([])
  const [loading, setLoading] = useState(true)
  const [keyword, setKeyword] = useState('')
  /**
   * keyword 是搜索框里正在打的字（即时回显），query 是真正拿去筛选和重排的口径。
   * 中间隔 220ms：敲字时只更新输入框，等手停下来才筛一次。
   * 不这么做的话，每敲一个字符就会把全页卡片摊开、挂上百行，重渲染跟不上手速，
   * 输入框里的字会被状态回写盖掉，看上去像「卡住不动、得再点一下」。
   */
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<'all' | 'closed' | 'open'>('all')
  const [createOpen, setCreateOpen] = useState(false)
  const [newModel, setNewModel] = useState('')
  const [copyFrom, setCopyFrom] = useState<MaterialCard | null>(null)
  const [copyTo, setCopyTo] = useState('')
  const [removeTarget, setRemoveTarget] = useState<MaterialCard | null>(null)
  const [renameTarget, setRenameTarget] = useState<MaterialCard | null>(null)
  const [renameTo, setRenameTo] = useState('')
  const [recycleOpen, setRecycleOpen] = useState(false)
  const [deletedCards, setDeletedCards] = useState<MaterialCardDeleted[]>([])
  const [purgeConfirmId, setPurgeConfirmId] = useState<string | null>(null)
  /** 上次导出没写成的文件，点「看明细」才展开 */
  const [failedExports, setFailedExports] = useState<{ file: string; reason: string }[]>([])
  const [failedOpen, setFailedOpen] = useState(false)
  /** 导出后发现的旧文件：列给用户看，点「删除」才动手 */
  const [cleanupPrompt, setCleanupPrompt] = useState<{
    dir: string
    /** 本次写成的文件 + 没写成但目标路径不能删的占位，用来保护最新版本 */
    keepFiles: string[]
    /** 本次真正导出的文件数，弹窗里显示用 */
    exported: number
    previous: string[]
  } | null>(null)
  const [cleaning, setCleaning] = useState(false)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  // 手停下来 220ms 才把搜索词交给筛选；敲字期间界面不重排，输入才连贯
  useEffect(() => {
    if (keyword === query) return
    const timer = window.setTimeout(() => setQuery(keyword), 220)
    return () => window.clearTimeout(timer)
  }, [keyword, query])
  const [cardMenu, setCardMenu] = useState<string | null>(null)
  const [summaryCard, setSummaryCard] = useState<string | null>(null)
  const [categoryUndo, setCategoryUndo] = useState<{
    cardId: string
    towerModel: string
    previous: string[]
  } | null>(null)
  const [missingScope, setMissingScope] = useState<Set<string>>(new Set())
  /** 卡头「缺 N 项」只筛这一张卡；顶部按钮仍是全页 */
  const [missingCardId, setMissingCardId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [exportDir, setExportDir] = useState('')
  const [transfer, setTransfer] = useState<'all' | 'visible' | 'import' | 'dir' | null>(null)
  const [exportingModel, setExportingModel] = useState<string | null>(null)
  const [exportProgress, setExportProgress] = useState<MaterialExportProgress | null>(null)
  const [visibleProgress, setVisibleProgress] = useState<{ done: number; total: number } | null>(null)
  const [undoRow, setUndoRow] = useState<{ row: Material; towerModel: string } | null>(null)
  const [undoingDelete, setUndoingDelete] = useState(false)
  const undoRowRef = useRef<Material | null>(null)
  const [dragCategory, setDragCategory] = useState<{ cardId: string; category: string } | null>(null)
  const [overRow, setOverRow] = useState<{ cardId: string; category: string; after: boolean } | null>(null)
  const [missingOnly, setMissingOnly] = useState(false)
  const [inlineAdd, setInlineAdd] = useState<{ cardId: string; category: string } | null>(null)
  const [copyRow, setCopyRow] = useState<Material | null>(null)
  /** 新建/复制/改名/恢复后滚过去并闪一下，不然新卡可能落在榜单最下面 */
  const [focusCardId, setFocusCardId] = useState<string | null>(null)
  /** 拖着采购清单 Excel 悬在哪张卡上 */
  const [dropCardId, setDropCardId] = useState<string | null>(null)
  /** 拖入识别后的预览（目标卡片 + 识别结果） */
  const [importPreview, setImportPreview] = useState<{ card: MaterialCard; preview: MaterialImportPreview } | null>(null)
  const [importBusy, setImportBusy] = useState(false)

  const reload = async (): Promise<void> => {
    const [cardResult, materialResult] = await Promise.all([
      window.api.material.cards(),
      window.api.material.list()
    ])
    if (!cardResult.ok) toastError(cardResult.error)
    else setCards(cardResult.data)
    if (!materialResult.ok) toastError(materialResult.error)
    else setMaterials(materialResult.data)
  }

  const loadInitial = async (): Promise<void> => {
    const [cardResult, materialResult, dirResult] = await Promise.all([
      window.api.material.cards(),
      window.api.material.list(),
      window.api.material.exportDir()
    ])
    if (cardResult.ok) {
      setCards(cardResult.data)
      // 每次进入单台用料页，所有卡都从折叠状态开始，避免上次展开的卡挡住整页
      setCollapsed(new Set(cardResult.data.map((card) => card.id)))
    } else toastError(cardResult.error)
    if (materialResult.ok) {
      // 只在整页读库时排一次序，之后编辑不动顺序
      const grouped = new Map<string, Material[]>()
      for (const row of materialResult.data) {
        grouped.set(row.towerModel, [...(grouped.get(row.towerModel) ?? []), row])
      }
      const ordered: Material[] = []
      for (const list of grouped.values()) ordered.push(...sortRows(list))
      setMaterials(ordered)
    } else {
      toastError(materialResult.error)
    }
    if (dirResult.ok) setExportDir(dirResult.data)
  }

  useEffect(() => {
    void (async () => {
      setLoading(true)
      await loadInitial()
      setLoading(false)
    })()
  }, [])

  // 回收站的「彻底删除」点一次只是变成确认，3 秒不再点就自动复位，免得一直挂在那儿
  useEffect(() => {
    if (purgeConfirmId === null) return
    const timer = window.setTimeout(() => setPurgeConfirmId(null), 3000)
    return () => window.clearTimeout(timer)
  }, [purgeConfirmId])

  // 全部导出时主进程逐卡推进度，这里只负责显示
  useEffect(() => {
    const off = window.api.material.onExportProgress((progress) => {
      setExportProgress(progress.done < progress.total ? progress : null)
    })
    return off
  }, [])

  // 关窗前的落库由根组件统一处理（@renderer/App），这里不再重复注册

  // 老版本可能存了好几张同时展开；读库后把多出来的收起来，保证一屏只开一张
  const normalizedOpenRef = useRef(false)
  useEffect(() => {
    if (normalizedOpenRef.current || cards.length === 0) return
    normalizedOpenRef.current = true
    const openCards = cards.filter((card) => !collapsed.has(card.id))
    if (openCards.length <= 1) return
    setCollapsed((prev) => {
      const next = new Set(prev)
      for (const card of openCards.slice(1)) next.add(card.id)
      return next
    })
  }, [cards, collapsed])

  // 切闭式 / 开式只换列表，卡片保持收起；缺数量筛选要展开才能看到缺项行
  const filterSig = `${kind}\u0001${missingOnly ? '1' : '0'}`
  const lastFilterSig = useRef(filterSig)
  const preFilterCollapsed = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (lastFilterSig.current === filterSig) return
    const [prevKind, prevMissingFlag] = lastFilterSig.current.split('\u0001')
    lastFilterSig.current = filterSig

    // 塔型筛选变化：所有卡片重新收起，不沿用上一轮展开状态
    if (kind !== prevKind) {
      preFilterCollapsed.current = null
      setCollapsed(new Set(cards.map((card) => card.id)))
      return
    }

    const prevMissing = prevMissingFlag === '1'
    if (missingOnly === prevMissing) return
    if (missingOnly) {
      setCollapsed((prev) => {
        if (preFilterCollapsed.current === null) preFilterCollapsed.current = new Set(prev)
        return prev.size === 0 ? prev : new Set<string>()
      })
      return
    }

    const back = preFilterCollapsed.current
    preFilterCollapsed.current = null
    if (back !== null) setCollapsed(back)
  }, [filterSig, kind, missingOnly, cards])

  /**
   * 手风琴切换会连带收起别的卡，被点的那张会被顶上或顶下。
   * 这里把它钉回原来的屏幕高度，眼睛不用重新找。
   */
  const collapseAnchor = useRef<{ id: string; top: number } | null>(null)
  useEffect(() => {
    const anchor = collapseAnchor.current
    if (anchor === null) return
    collapseAnchor.current = null
    const frame = window.requestAnimationFrame(() => {
      const node = document.querySelector(`[data-card-id="${anchor.id}"]`)
      if (node === null) return
      const delta = node.getBoundingClientRect().top - anchor.top
      if (Math.abs(delta) <= 2) return
      // 页面滚动在 main 里，不是 window，往上一层找能滚的容器
      let scroller: HTMLElement | null = node.parentElement
      while (scroller !== null) {
        const overflowY = window.getComputedStyle(scroller).overflowY
        if ((overflowY === 'auto' || overflowY === 'scroll') && scroller.scrollHeight > scroller.clientHeight) break
        scroller = scroller.parentElement
      }
      if (scroller === null) return
      const max = scroller.scrollHeight - scroller.clientHeight
      scroller.scrollTop = Math.min(Math.max(scroller.scrollTop + delta, 0), max)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [collapsed])

  // 卡头“更多”和单位明细都靠点击空白 / Esc 收起
  useEffect(() => {
    if (cardMenu === null && summaryCard === null) return
    const close = (event: MouseEvent): void => {
      if (!(event.target instanceof Element)) return
      if (event.target.closest('[data-card-menu], [data-summary-card]')) return
      setCardMenu(null)
      setSummaryCard(null)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setCardMenu(null)
        setSummaryCard(null)
      }
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [cardMenu, summaryCard])

  useEffect(() => {
    if (categoryUndo === null) return
    const timer = window.setTimeout(() => setCategoryUndo(null), 10000)
    return () => window.clearTimeout(timer)
  }, [categoryUndo])

  const rowsOf = useMemo(() => {
    const map = new Map<string, Material[]>()
    for (const row of materials) {
      map.set(row.towerModel, [...(map.get(row.towerModel) ?? []), row])
    }
    return map
  }, [materials])

  // 卡级「缺 N 项」筛完、数量补齐后按钮就没了，得自动退出，不然会卡在只剩一行
  useEffect(() => {
    if (missingCardId === null) return
    const card = cards.find((item) => item.id === missingCardId)
    if (!card) {
      setMissingCardId(null)
      return
    }
    const rows = rowsOf.get(card.towerModel) ?? []
    if (!rows.some((row) => row.qtyPerTower === null)) setMissingCardId(null)
  }, [missingCardId, cards, rowsOf])

  // 新卡落地后滚到它身上并高亮两秒，省得自己在长榜单里找
  useEffect(() => {
    if (focusCardId === null) return
    const scrollTimer = window.setTimeout(() => {
      document
        .querySelector(`[data-card-id="${focusCardId}"]`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }, 120)
    const clearTimer = window.setTimeout(() => setFocusCardId(null), 2400)
    return () => {
      window.clearTimeout(scrollTimer)
      window.clearTimeout(clearTimer)
    }
  }, [focusCardId])

  /** 分类候选：模板 13 类 + 库里已经用过的自定义分类 */
  const categoryOptions = useMemo(() => {
    const list: string[] = [...CATEGORY_ORDER]
    for (const row of materials) {
      if (!list.includes(row.category)) list.push(row.category)
    }
    return list
  }, [materials])


  const tokens = useMemo(() => parseTokens(query), [query])

  const visibleCards = useMemo(() => {
    return cards.filter((card) => {
      // 和卡头显示同一口径：老卡 kind 为空时按型号兜底，不然会「显示闭式却筛不出来」
      const cardKind = kindOf(card)
      if (kind === 'closed' && cardKind !== 'closed') return false
      if (kind === 'open' && cardKind !== 'open') return false
      const rows = rowsOf.get(card.towerModel) ?? []
      if (missingOnly && !rows.some((row) => missingScope.has(row.id))) return false
      // 搜索只认卡片名（塔型），行里的分类 / 规格 / 备注不参与检索
      if (tokens.length === 0) return true
      return modelHitsAll(searchKey(card.towerModel), tokens)
    })
  }, [cards, kind, tokens, rowsOf, missingOnly, missingScope])

  const missingTotal = useMemo(
    () => materials.filter((row) => row.qtyPerTower === null).length,
    [materials]
  )

  const filtered = query.trim() !== '' || kind !== 'all' || missingOnly || missingCardId !== null

  /** 筛选时顶上不该还写全量行数——按当前真正摊在屏幕上的行数算 */
  const shownRowCount = useMemo(() => {
    if (!filtered) return materials.length
    let total = 0
    for (const card of visibleCards) {
      let rows = rowsOf.get(card.towerModel) ?? []
      if (missingOnly || missingCardId === card.id) rows = rows.filter((row) => missingScope.has(row.id))
      total += rows.length
    }
    return total
  }, [filtered, materials.length, visibleCards, rowsOf, missingOnly, missingCardId, missingScope])

  /** 单台用料卡固定单列排列，不再按窗口宽度分 2/3 列 */
  const cardColumns = useMemo(() => [visibleCards], [visibleCards])

  return {
    cards, setCards, materials, setMaterials, loading, setLoading, keyword, setKeyword, query, setQuery,
    kind, setKind, createOpen, setCreateOpen, newModel, setNewModel, copyFrom, setCopyFrom, copyTo, setCopyTo,
    removeTarget, setRemoveTarget, renameTarget, setRenameTarget, renameTo, setRenameTo, recycleOpen, setRecycleOpen,
    deletedCards, setDeletedCards, purgeConfirmId, setPurgeConfirmId, failedExports, setFailedExports, failedOpen,
    setFailedOpen, cleanupPrompt, setCleanupPrompt, cleaning, setCleaning, collapsed, setCollapsed, cardMenu,
    setCardMenu, summaryCard, setSummaryCard, categoryUndo, setCategoryUndo, missingScope, setMissingScope,
    missingCardId, setMissingCardId, busy, setBusy, exportDir, setExportDir, transfer, setTransfer, exportingModel,
    setExportingModel, exportProgress, setExportProgress, visibleProgress, setVisibleProgress, undoRow, setUndoRow,
    undoingDelete, setUndoingDelete, undoRowRef, dragCategory, setDragCategory, overRow, setOverRow, missingOnly,
    setMissingOnly, inlineAdd, setInlineAdd, copyRow, setCopyRow, focusCardId, setFocusCardId, reload, loadInitial,
    dropCardId, setDropCardId, importPreview, setImportPreview, importBusy, setImportBusy,
    rowsOf, categoryOptions, tokens, visibleCards, missingTotal, filtered, shownRowCount, collapseAnchor, cardColumns
  }
}

export type TowerCardsState = ReturnType<typeof useTowerCards>
