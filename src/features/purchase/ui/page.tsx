import { useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, ReactNode } from 'react'
import type { AnalysisCandidate, ItemSource, PurchaseDeletedEntry, PurchaseItem } from '@shared/types'
import EmptyState from '@renderer/components/EmptyState'
import Modal from '@renderer/components/Modal'
import { usePurchaseStore } from '@features/purchase/ui/store'
import { parseQtyInput, qtyProblem, unitOfCategory } from '@features/purchase/main/categories'
import { formatUnitTotals } from '@features/purchase/main/units'
import { formatDateTime, PURCHASE_STATUS_BADGE } from '@renderer/utils/format'
import { toastError } from '@renderer/store/toastStore'
import { registerRowFlusher } from '@renderer/utils/rowFlush'

/** 物料库里旧的分类写法，只用于物料表显示 */
const MATERIAL_ALIAS: Record<string, string> = { 冷却器管: '冷却器', 水泵: '循环水泵', 其他: '五金件' }

function aliasCategory(category: string): string {
  return MATERIAL_ALIAS[category] ?? category
}

const SOURCE_LABEL: Record<ItemSource, string> = {
  template: '模板',
  history: '历史',
  library: '资料库',
  contract: '合同',
  ai: '智能分析',
  manual: '手工'
}

interface NewItemForm {
  category: string
  spec: string
  qty: string
  note: string
}

const EMPTY_FORM: NewItemForm = { category: '板件', spec: '', qty: '1', note: '' }

export default function Purchase(): JSX.Element {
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
    exportXlsx,
    analyzeFiles,
    createFromAnalysis,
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
    setMaterialKeyword
  } = usePurchaseStore()

  useEffect(() => {
    void loadOrders()
  }, [loadOrders])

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

  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState({ model: '', customer: '', towerQty: '1' })
  const [itemOpen, setItemOpen] = useState(false)
  const [itemForm, setItemForm] = useState<NewItemForm>(EMPTY_FORM)
  const [groupOpen, setGroupOpen] = useState(false)
  const [groupName, setGroupName] = useState('')
  const [groupToRemove, setGroupToRemove] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [deletedOpen, setDeletedOpen] = useState(false)
  const [deletedList, setDeletedList] = useState<PurchaseDeletedEntry[]>([])
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [materialOpen, setMaterialOpen] = useState(false)
  const [analysis, setAnalysis] = useState<AnalysisCandidate | null>(null)
  const [analysisForm, setAnalysisForm] = useState({ model: '', towerQty: '1', customer: '' })
  const [analysisBusy, setAnalysisBusy] = useState(false)
  const [orderKeyword, setOrderKeyword] = useState('')

  const items = detail?.items ?? []
  const groups = detail?.groups ?? []
  const conflictCount = items.filter((item) => item.conflict).length
  const zeroQtyCount = items.filter((item) => item.qty === 0).length
  const unitTotals = formatUnitTotals(items)
  // 抬头台数改了、但草稿还是按老台数算的：这种单子最危险，必须在界面上喊出来
  const staleDraftQty =
    detail && detail.order.draftTowerQty !== null && detail.order.draftTowerQty !== detail.order.towerQty
      ? detail.order.draftTowerQty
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
      (item) => item.category.includes(kw) || item.spec.toLowerCase().includes(kw) || item.name.toLowerCase().includes(kw)
    )
  }, [materials, materialKeyword])
  const visibleOrders = useMemo(() => {
    const kw = orderKeyword.trim().toLowerCase()
    if (!kw) return orders
    return orders.filter((order) =>
      `${order.model} ${order.code} ${order.customer ?? ''}`.toLowerCase().includes(kw)
    )
  }, [orders, orderKeyword])

  return (
    <div className="flex h-full min-h-0 gap-3">
      <aside className="flex w-[288px] shrink-0 flex-col gap-3">
        <div className="card flex shrink-0 items-center justify-between px-3 py-2">
          <span className="text-[13px] font-medium text-slate-800">采购订单（{orders.length}）</span>
          <button type="button" className="btn-primary h-7 px-2 text-[12px]" onClick={() => setCreateOpen(true)}>
            ＋ 新建订单
          </button>
        </div>

        <div className="card min-h-0 flex-1 overflow-y-auto p-2">
          {orders.length > 0 ? (
            <input
              className="input mb-2 h-7"
              placeholder="搜型号 / 编号 / 单位"
              value={orderKeyword}
              onChange={(event) => setOrderKeyword(event.target.value)}
            />
          ) : null}
          {loading ? (
            <div className="py-10 text-center text-[12px] text-slate-400">正在读取订单…</div>
          ) : orders.length === 0 ? (
            <div className="px-2 py-10 text-center text-[12px] text-slate-400">
              还没有订单。
              <br />
              新建一个订单，或把历史配置表导入成历史订单。
            </div>
          ) : visibleOrders.length === 0 ? (
            <div className="px-2 py-10 text-center text-[12px] text-slate-400">没有匹配「{orderKeyword}」的订单</div>
          ) : (
            <ul className="space-y-1.5">
              {visibleOrders.map((order) => (
                <li key={order.id}>
                  <button
                    type="button"
                    data-order-id={order.id}
                    onClick={() => void select(order.id)}
                    className={`w-full rounded border px-2.5 py-2 text-left transition-colors ${
                      activeId === order.id ? 'border-brand bg-[#eef4fb]' : 'border-transparent hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-medium text-slate-800">{order.model}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] ${PURCHASE_STATUS_BADGE[order.status].className}`}
                      >
                        {PURCHASE_STATUS_BADGE[order.status].label}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-500">
                      {order.customer || '未填单位'} · {order.towerQty} 台 · {order.itemCount} 项
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">{order.code}</div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col gap-3">
        {!detail ? (
          <div className="card flex flex-1 items-center justify-center">
            <EmptyState
              title="左侧选一个订单"
              description="新建订单后，用资料库的标准用量生成采购草稿，再按合同核对数量。"
            />
          </div>
        ) : (
          <>
            <div className="card shrink-0 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <EditableText
                  value={detail.order.model}
                  onCommit={(value) => void updateMeta({ model: value })}
                  className="w-[168px] page-title"
                />
                <span
                  className={`rounded px-1.5 py-0.5 text-[11px] ${PURCHASE_STATUS_BADGE[detail.order.status].className}`}
                >
                  {PURCHASE_STATUS_BADGE[detail.order.status].label}
                </span>
                <span className="text-[12px] text-slate-400">{detail.order.code}</span>
                {conflictCount > 0 ? (
                  <span className="text-[11px] text-[#b03a2e]">· 数量待核对 {conflictCount} 行</span>
                ) : null}
              </div>
              <div className="mt-2 grid grid-cols-3 gap-x-5 gap-y-1 text-[12px] text-slate-500">
                <MetaField
                  label="单位名称"
                  value={detail.order.customer}
                  onCommit={(value) => void updateMeta({ customer: value })}
                />
                <MetaField
                  label="数量"
                  value={String(detail.order.towerQty)}
                  suffix="台"
                  inputMode="numeric"
                  onCommit={(value) => {
                    const text = value.trim()
                    if (text === '') return
                    const next = Number(text)
                    if (!Number.isFinite(next) || !Number.isInteger(next)) {
                      toastError('台数只能填整数，比如 2')
                      return
                    }
                    if (next < 1) {
                      toastError('台数至少 1 台')
                      return
                    }
                    if (next > 1000) {
                      toastError('台数最多 1000 台')
                      return
                    }
                    if (next !== detail.order.towerQty) void updateMeta({ towerQty: next })
                  }}
                />
                <MetaField
                  label="发货日期"
                  value={detail.order.shipDate}
                  placeholder="未填"
                  onCommit={(value) => void updateMeta({ shipDate: value })}
                />
                <MetaField
                  label="发货地址"
                  value={detail.order.shipAddress}
                  onCommit={(value) => void updateMeta({ shipAddress: value })}
                />
                <MetaField
                  label="联系电话"
                  value={detail.order.contactPhone}
                  onCommit={(value) => void updateMeta({ contactPhone: value })}
                />
                <MetaField
                  label="下单日期"
                  value={detail.order.orderDate}
                  onCommit={(value) => void updateMeta({ orderDate: value })}
                />
              </div>
              {staleDraftQty !== null ? (
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded border border-[#e6c07b] bg-[#fff8e6] px-2.5 py-2 text-[12px] text-[#8a5a00]">
                  <span className="min-w-0 flex-1 leading-relaxed">
                    台数已改成 {detail.order.towerQty} 台，明细还是按 {staleDraftQty} 台算的，数量没跟着变。
                    重算会替换自动生成的行、保留你手工加的行，算错了还能撤销。
                  </span>
                  <button type="button" className="btn shrink-0" disabled={busy} onClick={() => void generateDraft()}>
                    按 {detail.order.towerQty} 台重算
                  </button>
                </div>
              ) : null}
              {detail.order.sourceFiles.length > 0 ? (
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
                  <span>来源文件：</span>
                  {detail.order.sourceFiles.map((file) => (
                    <button
                      key={file}
                      type="button"
                      title={file}
                      className="text-brand hover:underline"
                      onClick={() => void window.api.app.openPath(file)}
                    >
                      {file.split(/[\\/]/).pop()}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn"
                    disabled={analysisBusy}
                    onClick={() => {
                      void (async () => {
                        setAnalysisBusy(true)
                        const candidate = await analyzeFiles()
                        setAnalysisBusy(false)
                        if (!candidate) return
                        setAnalysis(candidate)
                        setAnalysisForm({
                          model: candidate.model ?? '',
                          towerQty: String(candidate.towerQty || 1),
                          customer: ''
                        })
                      })()
                    }}
                  >
                    {analysisBusy ? '识别中…' : '分析合同 / 技术方案'}
                  </button>
                  <button type="button" className="btn-primary" disabled={busy} onClick={() => void exportXlsx()}>
                    导出 Excel
                  </button>
                  <button type="button" className="btn" disabled={busy} onClick={() => void generateDraft()}>
                    {busy ? '生成中…' : '按单台用料生成草稿'}
                  </button>
                  {detail.order.status === 'confirmed' ? (
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => void setStatus(detail.order.id, 'draft')}
                      title="点错了就退回草稿，继续改"
                    >
                      退回草稿
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => void setStatus(detail.order.id, 'confirmed')}
                    >
                      确认订单
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || detail.order.status === 'history'}
                    onClick={() => void setStatus(detail.order.id, 'history')}
                  >
                    存为历史
                  </button>
                  <button
                    type="button"
                    className="btn text-[#b1352a] hover:border-[#e2b3ad] hover:bg-[#fdf2f1] hover:text-[#9c2f26]"
                    onClick={() => setConfirmDelete(true)}
                  >
                    删除
                  </button>
                </div>
            </div>

            <div className="card flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2">
                <span className="shrink-0 whitespace-nowrap text-[13px] font-medium text-slate-800">冷却塔订单配置表</span>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <span className="text-[11px] text-slate-400">回车存 · Esc 取消，点单位可换</span>
                  <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-400">
                    <input type="checkbox" checked={showSource} onChange={toggleSource} />
                    显示来源
                  </label>
                  <button
                    type="button"
                    className="btn h-7 px-2 text-[12px]"
                    onClick={() => {
                      setDeletedOpen(true)
                      void listDeleted().then(setDeletedList)
                    }}
                  >
                    最近删除
                  </button>
                  <button
                    type="button"
                    className="btn h-7 px-2 text-[12px]"
                    onClick={() => void saveGroupTemplate()}
                  >
                    存为默认组件
                  </button>
                  <button
                    type="button"
                    className="btn h-7 px-2 text-[12px]"
                    onClick={() => {
                      setGroupName('')
                      setGroupOpen(true)
                    }}
                  >
                    ＋ 组件
                  </button>
                  <button
                    type="button"
                    className="btn h-7 px-2 text-[12px]"
                    onClick={() => {
                      setItemForm({ ...EMPTY_FORM, category: groups[0]?.key ?? '' })
                      setItemOpen(true)
                    }}
                  >
                    ＋ 添加行
                  </button>
                </div>
              </div>

              {undoLabels.length > 0 ? (
                <div className="flex shrink-0 items-center justify-between border-b border-line bg-[#fffaf0] px-3 py-1.5 text-[12px] text-[#8a6d3b]">
                  <span>
                    {undoLabels[undoLabels.length - 1]}
                    {undoLabels.length > 1 ? `（还可撤销 ${undoLabels.length - 1} 步）` : ''}
                  </span>
                  <div className="flex items-center gap-3">
                    <button type="button" className="text-brand hover:underline" onClick={() => void undoDelete()}>
                      撤销 <span className="text-[11px] text-slate-400">Ctrl+Z</span>
                    </button>
                    <button type="button" className="text-brand hover:underline" onClick={() => void redoDelete()}>
                      重做 <span className="text-[11px] text-slate-400">Ctrl+Shift+Z</span>
                    </button>
                    <button type="button" className="text-slate-400 hover:underline" onClick={clearUndo}>
                      关闭
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full border-collapse">
                  <thead className="sticky top-0 z-10">
                    <tr>
                      <th className="th w-[48px] text-center">序号</th>
                      <th className="th w-[120px]">组件名称</th>
                      <th className="th">型号规格</th>
                      <th className="th w-[118px] text-center">数量 / 单位</th>
                      <th className="th">备注</th>
                      {showSource ? <th className="th w-[76px] text-center">来源</th> : null}
                      <th className="th w-[84px] text-center">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map((group, groupIndex) => {
                      const rows = rowsOf(group.key)
                      const head = (
                        <td
                          className={`td align-top text-slate-700 ${
                            dropTarget === `group:${group.key}` ? 'bg-[#eef4fb]' : ''
                          }`}
                          rowSpan={Math.max(rows.length, 1)}
                          onDragOver={(event) => {
                            if (!event.dataTransfer.types.includes('text/plain')) return
                            event.preventDefault()
                            setDropTarget(`group:${group.key}`)
                          }}
                          onDragLeave={(event) => {
                            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
                            setDropTarget((prev) => (prev === `group:${group.key}` ? null : prev))
                          }}
                          onDrop={(event) => {
                            setDropTarget(null)
                            onGroupDrop(event, group.key)
                          }}
                        >
                          <div className="flex items-start gap-1">
                            <span
                              draggable
                              title="拖动调整组顺序；也可把某一行拖到本组"
                              className="cursor-move select-none text-[11px] leading-5 text-slate-300"
                              onDragStart={(event) => {
                                event.dataTransfer.setData('text/plain', `group:${group.key}`)
                                event.dataTransfer.effectAllowed = 'move'
                              }}
                              onDragEnd={() => setDropTarget(null)}
                            >
                              ⠿
                            </span>
                            <EditableText
                              value={group.name}
                              className="text-[12px] font-medium"
                              onCommit={(value) => void renameGroup(group.key, value)}
                            />
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 text-[11px] leading-none text-slate-400">
                            <button
                              type="button"
                              title="上移本组"
                              disabled={groupIndex === 0}
                              className="hover:text-brand disabled:opacity-30"
                              onClick={() => void moveGroup(group.key, 'up')}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              title="下移本组"
                              disabled={groupIndex === groups.length - 1}
                              className="hover:text-brand disabled:opacity-30"
                              onClick={() => void moveGroup(group.key, 'down')}
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              title="在本组加一行"
                              className="text-brand"
                              onClick={() => {
                                setItemForm({ ...EMPTY_FORM, category: group.key })
                                setItemOpen(true)
                              }}
                            >
                              ＋
                            </button>
                            <button
                              type="button"
                              title="删除本组"
                              className="hover:text-[#c0392b]"
                              onClick={() => setGroupToRemove(group.key)}
                            >
                              ✕
                            </button>
                          </div>
                        </td>
                      )
                      if (rows.length === 0) {
                        return (
                          <tr key={group.key} className="group-row">
                            <td className="td text-center text-slate-400">{groupIndex + 1}</td>
                            {head}
                            <td className="td text-slate-400" colSpan={2}>
                              未填
                            </td>
                            <td className="td text-slate-400">—</td>
                            {showSource ? <td className="td" /> : null}
                            <td className="td text-center">
                              <button
                                type="button"
                                className="text-[11px] text-brand hover:underline"
                                onClick={() => {
                                  setItemForm({ ...EMPTY_FORM, category: group.key })
                                  setItemOpen(true)
                                }}
                              >
                                添加
                              </button>
                            </td>
                          </tr>
                        )
                      }
                      return rows.map((item, idx) => (
                        <tr
                          key={item.id}
                          className={`${idx === 0 ? 'group-row ' : ''}${item.conflict ? 'bg-[#fff7f6]' : ''} ${
                            dropTarget === `item:${item.id}` ? 'shadow-[inset_0_2px_0_0_#2f6fed]' : ''
                          }`}
                          onDragOver={(event) => {
                            if (!event.dataTransfer.types.includes('text/plain')) return
                            event.preventDefault()
                            setDropTarget(`item:${item.id}`)
                          }}
                          onDragLeave={(event) => {
                            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
                            setDropTarget((prev) => (prev === `item:${item.id}` ? null : prev))
                          }}
                          onDrop={(event) => {
                            setDropTarget(null)
                            const raw = event.dataTransfer.getData('text/plain')
                            if (!raw.startsWith('item:')) return
                            event.preventDefault()
                            event.stopPropagation()
                            void moveItemTo(raw.slice(5), item.id)
                          }}
                        >
                          {idx === 0 ? (
                            <>
                              <td className="td text-center text-slate-500" rowSpan={rows.length}>
                                {groupIndex + 1}
                              </td>
                              {head}
                            </>
                          ) : null}
                          <td className="td">
                            <EditableText
                              value={item.spec || item.name}
                              placeholder="未填"
                              onCommit={(value) =>
                                void updateItem(item.id, item.spec ? { spec: value } : { name: value })
                              }
                            />
                          </td>
                          <td className="td text-center">
                            <QtyCell
                              item={item}
                              onCommit={(qty) => void updateQty(item.id, qty)}
                              onUnit={(unit) => void updateItem(item.id, { unit })}
                            />
                          </td>
                          <td className="td">
                            {item.conflict ? (
                              <div className="mb-0.5 text-[11px] text-[#c0392b]">{item.conflict}</div>
                            ) : null}
                            <EditableText
                              value={item.note ?? ''}
                              placeholder="—"
                              className="text-[11px]"
                              onCommit={(value) => void updateItem(item.id, { note: value })}
                            />
                          </td>
                          {showSource ? (
                            <td className="td text-center">
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
                                {SOURCE_LABEL[item.sourceKind]}
                              </span>
                            </td>
                          ) : null}
                          <td className="td whitespace-nowrap text-center">
                            <span
                              draggable
                              title="拖动这行到别的位置"
                              className="mr-1 cursor-move select-none text-[11px] text-slate-300"
                              onDragStart={(event) => {
                                event.dataTransfer.setData('text/plain', `item:${item.id}`)
                                event.dataTransfer.effectAllowed = 'move'
                              }}
                              onDragEnd={() => setDropTarget(null)}
                            >
                              ⠿
                            </span>
                            <button
                              type="button"
                              title="本组内上移"
                              disabled={idx === 0}
                              className="text-[11px] text-slate-400 hover:text-brand disabled:opacity-30"
                              onClick={() => void moveItem(item.id, 'up')}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              title="本组内下移"
                              disabled={idx === rows.length - 1}
                              className="ml-1 text-[11px] text-slate-400 hover:text-brand disabled:opacity-30"
                              onClick={() => void moveItem(item.id, 'down')}
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              className="ml-1.5 text-[11px] text-slate-400 hover:text-[#c0392b]"
                              onClick={() => void removeItem(item.id)}
                            >
                              删除
                            </button>
                          </td>
                        </tr>
                      ))
                    })}
                    <tr className="bg-[#fafbfc]">
                      <td className="td" colSpan={2}>
                        合计
                      </td>
                      <td className="td text-slate-500" colSpan={3}>
                        {groups.length} 组 · {items.length} 行
                        {unitTotals ? ` · 合计 ${unitTotals}` : ''}
                        {zeroQtyCount > 0 ? (
                          <span className="ml-2 text-[#a4670f]">（{zeroQtyCount} 行数量为 0，导出前再看一眼）</span>
                        ) : null}
                      </td>
                      <td className="td" colSpan={showSource ? 1 : 0} />
                    </tr>
                    <tr>
                      <td className="td text-center text-slate-500">备注</td>
                      <td className="td text-slate-700" colSpan={showSource ? 6 : 5}>
                        <EditableText
                          value={detail.order.note ?? ''}
                          placeholder="未填，点这里写订单备注"
                          onCommit={(value) => void updateMeta({ note: value })}
                        />
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card shrink-0 overflow-hidden">
              <button
                type="button"
                className="flex w-full items-center justify-between px-3 py-2 text-left"
                onClick={() => setMaterialOpen((prev) => !prev)}
              >
                <span className="text-[13px] font-medium text-slate-800">
                  单台用料 · {detail.order.model}（{materials.length} 项）
                </span>
                <span className="text-[11px] text-slate-400">{materialOpen ? '收起' : '展开'}</span>
              </button>
              {materialOpen ? (
                <div className="max-h-[200px] overflow-auto border-t border-line">
                  <div className="sticky top-0 z-10 border-b border-line bg-white px-3 py-2">
                    <input
                      className="input h-7"
                      placeholder="搜规格或名称，如 915*1648 / 11# / 弯头"
                      value={materialKeyword}
                      onChange={(event) => setMaterialKeyword(event.target.value)}
                    />
                  </div>
                  {filteredMaterials.length === 0 ? (
                    <div className="px-4 py-8 text-center text-[12px] text-slate-400">
                      资料库里还没有这个型号的物料，后续可在物料库补录。
                    </div>
                  ) : (
                    <table className="w-full border-collapse">
                      <thead>
                        <tr>
                          <th className="th w-[92px]">组件</th>
                          <th className="th w-[170px]">规格</th>
                          <th className="th">名称</th>
                          <th className="th w-[96px] text-center">单台用量</th>
                          <th className="th w-[110px]">来源</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredMaterials.map((material) => (
                          <tr key={material.id}>
                            <td className="td">{aliasCategory(material.category)}</td>
                            <td className="td">{material.spec}</td>
                            <td className="td">{material.name}</td>
                            <td className="td text-center">{material.qtyPerTower ?? '—'}</td>
                            <td className="td text-slate-400">{material.source || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              ) : null}
            </div>
          </>
        )}
      </section>

      <Modal
        open={analysis !== null}
        title="合同 / 技术方案识别结果"
        width={620}
        onClose={() => setAnalysis(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setAnalysis(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!analysisForm.model.trim()}
              onClick={() => {
                if (!analysis) return
                const qty = Number(analysisForm.towerQty.trim() || '1')
                if (!Number.isInteger(qty) || qty < 1 || qty > 1000) {
                  toastError('台数要填 1–1000 的整数')
                  return
                }
                const form = analysisForm
                void createFromAnalysis(
                  {
                    ...analysis,
                    model: form.model.trim().toUpperCase(),
                    towerQty: qty
                  },
                  form.customer
                ).then((done) => {
                  // 建单或生成失败时把识别结果窗口留着，别让用户白挑一次文件
                  if (done) setAnalysis(null)
                })
              }}
            >
              用这个新建订单并生成草稿
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label">型号</label>
              <input
                className="input"
                value={analysisForm.model}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, model: event.target.value }))}
              />
              {analysis && analysis.modelOptions.length > 1 ? (
                <div className="mt-1 flex flex-wrap gap-1">
                  {analysis.modelOptions.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={`rounded border px-1.5 py-0.5 text-[11px] ${
                        analysisForm.model === option ? 'border-brand text-brand' : 'border-line text-slate-500'
                      }`}
                      onClick={() => setAnalysisForm((prev) => ({ ...prev, model: option }))}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <div>
              <label className="label">台数</label>
              <input
                className="input"
                inputMode="numeric"
                value={analysisForm.towerQty}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, towerQty: event.target.value }))}
              />
              {analysis && analysis.qtyOptions.length > 1 ? (
                <div className="mt-1 flex flex-wrap gap-1">
                  {analysis.qtyOptions.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={`rounded border px-1.5 py-0.5 text-[11px] ${
                        analysisForm.towerQty === String(option) ? 'border-brand text-brand' : 'border-line text-slate-500'
                      }`}
                      onClick={() => setAnalysisForm((prev) => ({ ...prev, towerQty: String(option) }))}
                    >
                      {option} 台
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <div>
              <label className="label">单位名称</label>
              <input
                className="input"
                value={analysisForm.customer}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, customer: event.target.value }))}
              />
            </div>
          </div>

          {analysis && analysis.notes.length > 0 ? (
            <div className="rounded border border-[#f0d9a8] bg-[#fffaf0] px-3 py-2 text-[12px] text-[#8a6d3b]">
              {analysis.notes.map((note) => (
                <div key={note}>· {note}</div>
              ))}
            </div>
          ) : null}

          <div className="space-y-2">
            {analysis?.files.map((file) => (
              <div key={file.path} className="rounded border border-line px-3 py-2">
                <div className="flex items-center justify-between">
                  <span className="truncate text-[12px] font-medium text-slate-700">{file.name}</span>
                  <span className="ml-2 shrink-0 text-[11px] text-slate-400">
                    {file.textSource === 'ocr' ? (
                      <span className="mr-1 rounded bg-[#eef4ff] px-1 py-0.5 text-[#2f6fed]">OCR</span>
                    ) : null}
                    {file.ext.replace('.', '').toUpperCase()} · {file.charCount} 字
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  型号：{file.model ?? '未识别'} · 台数：{file.towerQty ?? '未识别'}
                  {file.circulation ? ` · 循环水量：${file.circulation}` : ''}
                </div>
                {file.snippets.length > 0 ? (
                  <div className="mt-1 space-y-0.5 text-[11px] text-slate-400">
                    {file.snippets.map((snippet) => (
                      <div key={snippet} className="truncate">
                        「{snippet}」
                      </div>
                    ))}
                  </div>
                ) : null}
                {file.textSource === 'ocr' ? (
                  <div className="mt-1 text-[11px] text-[#8a6d3b]">扫描件 / 图片，已用本机 OCR 读取，型号和台数请核对</div>
                ) : null}
                {file.warnings.length > 0 && !file.model && !file.towerQty ? (
                  <div className="mt-1 text-[11px] text-[#c0392b]">{file.warnings.join('；')}</div>
                ) : null}
              </div>
            ))}
          </div>

          <p className="text-[11px] leading-5 text-slate-400">
            识别是本地规则（不联网、不调用外部模型）：xlsx / docx / pdf 的文字直接读，扫描件和 jpg / png 图片用 Windows
            自带 OCR 读；型号和台数会给几个候选，点一下就能换。老 .doc、字太小或拍得糊的时候可能读不全，可把文件发我解析后再导入。
          </p>
        </div>
      </Modal>

      <Modal
        open={createOpen}
        title="新建采购订单"
        width={460}
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setCreateOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!form.model.trim()}
              onClick={() => {
                const qtyText = form.towerQty.trim()
                const qty = Number(qtyText || '1')
                if (!Number.isInteger(qty) || qty < 1 || qty > 1000) {
                  toastError('台数要填 1–1000 的整数')
                  return
                }
                void createOrder({
                  model: form.model.trim().toUpperCase(),
                  customer: form.customer.trim() || undefined,
                  towerQty: qty
                })
                setCreateOpen(false)
                setForm({ model: '', customer: '', towerQty: '1' })
              }}
            >
              创建
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">塔型型号（如 KBL-400T / 400K）</label>
            <input
              className="input"
              autoFocus
              placeholder="KBL-400T"
              value={form.model}
              onChange={(event) => setForm((prev) => ({ ...prev, model: event.target.value }))}
            />
            <p className="mt-1 text-[11px] text-slate-400">
              型号决定用资料库里哪一组标准用量；和「冷却塔项目文件」里的卡片同名时可直接对应。
            </p>
          </div>
          <div>
            <label className="label">单位名称</label>
            <input
              className="input"
              placeholder="聚利泰合国际贸易有限公司"
              value={form.customer}
              onChange={(event) => setForm((prev) => ({ ...prev, customer: event.target.value }))}
            />
          </div>
          <div>
            <label className="label">数量（台）</label>
            <input
              className="input w-[120px]"
              inputMode="numeric"
              value={form.towerQty}
              onChange={(event) => setForm((prev) => ({ ...prev, towerQty: event.target.value }))}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={itemOpen}
        title="添加明细行"
        width={460}
        onClose={() => setItemOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setItemOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!itemForm.spec.trim()}
              onClick={() => {
                const spec = itemForm.spec.trim()
                const label = groups.find((group) => group.key === itemForm.category)?.name ?? itemForm.category
                const unit = unitOfCategory(itemForm.category) ?? '件'
                const parsed = parseQtyInput(unit, itemForm.qty)
                if (parsed.error) {
                  toastError(`${parsed.error}；这一行的单位是「${unit}」`)
                  return
                }
                void addItem({
                  category: itemForm.category,
                  name: `${label} ${spec}`,
                  spec,
                  unit,
                  qty: parsed.value,
                  sourceKind: 'manual',
                  note: itemForm.note.trim() || undefined
                })
                setItemOpen(false)
              }}
            >
              添加
            </button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">组件名称</label>
            <select
              className="input"
              value={itemForm.category}
              onChange={(event) => setItemForm((prev) => ({ ...prev, category: event.target.value }))}
            >
              {groups.map((group) => (
                <option key={group.key} value={group.key}>
                  {group.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">型号规格</label>
            <input
              className="input"
              placeholder="3000*1250*1.8"
              value={itemForm.spec}
              onChange={(event) => setItemForm((prev) => ({ ...prev, spec: event.target.value }))}
            />
          </div>
          <div>
            <label className="label">
              数量（{unitOfCategory(itemForm.category) ?? '件'}）
            </label>
            <input
              className="input"
              inputMode="numeric"
              value={itemForm.qty}
              onChange={(event) => setItemForm((prev) => ({ ...prev, qty: event.target.value }))}
            />
            <p className="mt-1 text-[11px] text-slate-400">件 / 台 / 张 这类单位只能填整数；米、千克可以填小数。</p>
          </div>
          <div>
            <label className="label">备注</label>
            <input
              className="input"
              value={itemForm.note}
              onChange={(event) => setItemForm((prev) => ({ ...prev, note: event.target.value }))}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={confirmDelete}
        title="删除订单"
        width={400}
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn-danger"
              onClick={() => {
                if (detail) void removeOrder(detail.order.id)
                setConfirmDelete(false)
              }}
            >
              删除
            </button>
          </>
        }
      >
        <p className="text-[13px] text-slate-600">
          订单 {detail?.order.code} 和它的 {items.length} 行明细会从列表里移除（不会删硬盘上的合同和方案文件）。删完可以在「最近删除」里找回，保留 30 天。
        </p>
      </Modal>

      <Modal
        open={groupOpen}
        title="新增组件"
        width={400}
        onClose={() => setGroupOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setGroupOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!groupName.trim()}
              onClick={() => {
                void addGroup(groupName)
                setGroupOpen(false)
              }}
            >
              添加
            </button>
          </>
        }
      >
        <div>
          <label className="label">组件名称（加到表格最后，之后可自行调顺序）</label>
          <input
            className="input"
            autoFocus
            placeholder="如：其他配件"
            value={groupName}
            onChange={(event) => setGroupName(event.target.value)}
          />
        </div>
      </Modal>

      <Modal
        open={groupToRemove !== null}
        title={`删除组件「${groupToRemoveName}」`}
        width={420}
        onClose={() => setGroupToRemove(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setGroupToRemove(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn-danger"
              onClick={() => {
                if (groupToRemove) void removeGroup(groupToRemove)
                setGroupToRemove(null)
              }}
            >
              删除
            </button>
          </>
        }
      >
        <p className="text-[13px] text-slate-600">
          这个组件和它下面的 {groupToRemove ? rowsOf(groupToRemove).length : 0} 行明细会一起从订单里删掉，删完可以从上方提示条撤销。
        </p>
      </Modal>

      <Modal
        open={deletedOpen}
        title="最近删除"
        width={640}
        onClose={() => setDeletedOpen(false)}
        footer={
          <button type="button" className="btn" onClick={() => setDeletedOpen(false)}>
            关闭
          </button>
        }
      >
        <p className="mb-2 text-[11px] text-slate-400">删除的记录保留 30 天，30 天后自动清掉；「彻底删除」立刻清掉，不能恢复。</p>
        {deletedList.length === 0 ? (
          <p className="py-6 text-center text-[12px] text-slate-400">没有删除记录</p>
        ) : (
          <ul className="divide-y divide-line">
            {deletedList.map((entry) => (
              <li key={`${entry.kind}-${entry.id}`} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-[12px] text-slate-700">{entry.label}</div>
                  <div className="text-[11px] text-slate-400">
                    {entry.detail} · {formatDateTime(entry.deletedAt)}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    className="btn h-7 px-2 text-[12px]"
                    onClick={() => {
                      void (async () => {
                        await restoreDeleted(entry.kind, entry.id)
                        setDeletedList(await listDeleted())
                      })()
                    }}
                  >
                    恢复
                  </button>
                  <button
                    type="button"
                    className="text-[12px] text-red-500 hover:underline"
                    onClick={() => {
                      if (!window.confirm(`彻底删除「${entry.label}」？删了不能恢复。`)) return
                      void (async () => {
                        await purgeDeleted(entry.kind, entry.id)
                        setDeletedList(await listDeleted())
                      })()
                    }}
                  >
                    彻底删除
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </div>
  )
}

/** 通用输入格：失焦或回车提交，值为空时按空串处理 */
function EditableText({
  value,
  onCommit,
  placeholder = '未填',
  className = '',
  inputMode,
  suffix
}: {
  value: string | null
  onCommit: (value: string) => void
  placeholder?: string
  className?: string
  inputMode?: 'text' | 'numeric'
  /** 格子里跟在数字后面的单位，如「件」「米」，也可以放一个可点的小控件 */
  suffix?: ReactNode
}): JSX.Element {
  const [text, setText] = useState(value ?? '')
  const [editing, setEditing] = useState(false)
  // Esc 取消本次编辑：不进库，也不把临时文本留在格子里
  const cancelRef = useRef(false)
  useEffect(() => {
    if (!editing) setText(value ?? '')
  }, [value, editing])

  // 关窗前把正在编辑但还没失焦的值提交掉，别在关窗这一步丢刚敲的数
  const latest = useRef({ editing, text, value, onCommit })
  latest.current = { editing, text, value, onCommit }
  useEffect(
    () =>
      registerRowFlusher(async () => {
        const state = latest.current
        if (!state.editing) return
        const next = state.text.trim()
        if (next !== (state.value ?? '').trim()) state.onCommit(next)
      }),
    []
  )

  const inputClass = `${suffix ? 'min-w-0 flex-1' : 'w-full min-w-0'} border-b border-dashed border-slate-200 bg-transparent px-1 py-0.5 text-slate-700 outline-none transition-colors hover:border-slate-300 hover:bg-white focus:border-solid focus:border-brand focus:bg-white ${className}`
  const input = (
    <input
      className={inputClass}
      value={editing ? text : value ?? ''}
      placeholder={placeholder}
      inputMode={inputMode}
      onFocus={() => {
        cancelRef.current = false
        setEditing(true)
        setText(value ?? '')
      }}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        setEditing(false)
        if (cancelRef.current) {
          cancelRef.current = false
          setText(value ?? '')
          return
        }
        const next = text.trim()
        if (next !== (value ?? '').trim()) onCommit(next)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          cancelRef.current = true
          event.currentTarget.blur()
        }
      }}
    />
  )
  if (!suffix) return input
  return (
    <span className="flex min-w-0 items-center justify-end gap-1">
      {input}
      <span className="shrink-0 text-[11px] font-normal text-slate-400">{suffix}</span>
    </span>
  )
}

/** 抬头字段：标签 + 可编辑值 + 可选单位 */
function MetaField({
  label,
  value,
  onCommit,
  placeholder = '未填',
  suffix,
  inputMode
}: {
  label: string
  value: string | null
  onCommit: (value: string) => void
  placeholder?: string
  suffix?: string
  inputMode?: 'text' | 'numeric'
}): JSX.Element {
  return (
    <label className="flex min-w-0 items-center gap-0.5">
      <span className="shrink-0">{label}：</span>
      <EditableText
        value={value}
        onCommit={onCommit}
        placeholder={placeholder}
        inputMode={inputMode}
        className="min-w-0 flex-1"
      />
      {suffix ? <span className="shrink-0">{suffix}</span> : null}
    </label>
  )
}

/** 采购明细常用单位；选不到的直接改选「当前值」，历史里的怪单位也丢不了 */
const PURCHASE_UNITS = [
  '件',
  '台',
  '套',
  '米',
  '千克',
  '吨',
  '张',
  '个',
  '组',
  '根',
  '块',
  '片',
  '支',
  '只',
  '把',
  '副',
  '座',
  '扇',
  '层',
  '条',
  '立方米',
  '平方米'
]

/** 单位尾巴：点一下变成下拉，选完立刻写库；当前数量和新单位对不上时由主进程拦下并说明原因 */
function UnitSuffix({ item, onCommit }: { item: PurchaseItem; onCommit: (unit: string) => void }): JSX.Element {
  const current = item.unit?.trim() || '件'
  const options = PURCHASE_UNITS.includes(current) ? PURCHASE_UNITS : [current, ...PURCHASE_UNITS]
  return (
    <span className="relative shrink-0" onClick={(event) => event.stopPropagation()}>
      <select
        title="点一下改单位"
        className="cursor-pointer appearance-none rounded-[4px] py-0.5 pl-1 pr-3 text-[11px] font-normal text-slate-400 outline-none transition-colors hover:bg-brand-50 hover:text-brand focus:bg-brand-50 focus:text-brand"
        value={current}
        onChange={(event) => {
          const next = event.target.value
          if (next !== current) onCommit(next)
        }}
      >
        {options.map((unit) => (
          <option key={unit} value={unit}>
            {unit}
          </option>
        ))}
      </select>
      <svg
        viewBox="0 0 10 10"
        aria-hidden="true"
        className="pointer-events-none absolute right-0.5 top-1/2 h-2 w-2 -translate-y-1/2 text-slate-300"
      >
        <path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    </span>
  )
}

/** 数量格：数字提交；单位和数量对不上时（件/台带小数）直接拦下，规则和「单台用料」页一致 */
function QtyCell({
  item,
  onCommit,
  onUnit
}: {
  item: PurchaseItem
  onCommit: (qty: number) => void
  onUnit: (unit: string) => void
}): JSX.Element {
  return (
    <EditableText
      value={String(item.qty)}
      inputMode="numeric"
      className="text-right font-semibold tabular-nums"
      suffix={<UnitSuffix item={item} onCommit={onUnit} />}
      onCommit={(value) => {
        const text = value.trim()
        if (text === '') return
        const qty = Number(text)
        if (!Number.isFinite(qty) || qty < 0) {
          toastError('数量要填 0 以上的数字')
          return
        }
        const problem = qtyProblem(item.unit?.trim() || '件', qty)
        if (problem) {
          toastError(problem)
          return
        }
        if (qty !== item.qty) onCommit(qty)
      }}
    />
  )
}
