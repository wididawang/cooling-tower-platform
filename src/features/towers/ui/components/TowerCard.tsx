import type { MaterialCard } from '@shared/types'
import AddRow from './AddRow'
import RowEditor from './RowEditor'
import { ROW_GRID, kindOf, sortRows, unitSummary } from '../model/towersUi'
import type { TowerPageContext } from '../model/useTowerPage'

export default function TowerCard({ card, vm }: { card: MaterialCard; vm: TowerPageContext }): JSX.Element {
  const {
    cardMenu, collapsed, dragCategory, dropCardId, exportingModel, focusCardId, handleAdded, handleDeleted, handleSaved,
    inlineAdd, missingCardId, missingOnly, missingScope, moveCategory, overRow, readDroppedCardFile, resetCategoryOrder,
    rowsOf, saveCard, setCardMenu, setCopyFrom, setCopyRow, setCopyTo, setDragCategory, setDropCardId, setInlineAdd,
    setOverRow, setRemoveTarget, setRenameTarget, setRenameTo, setSummaryCard, summaryCard, toggleCardMissing,
    toggleCollapse, toggleKind, transfer
  } = vm

            const rows = sortRows(rowsOf.get(card.towerModel) ?? [], card.categoryOrder)
            const { text: unitText, missing, unitCount } = unitSummary(rows)
            const summary = [
              `${rows.length} 项`,
              unitCount > 1 ? `${unitCount} 种单位` : unitText
            ]
              .filter((item) => item !== '')
              .join(' · ')
            const summaryTip = [
              `${rows.length} 项`,
              unitText,
              missing > 0 ? `缺数量 ${missing} 项` : ''
            ]
              .filter((item) => item !== '')
              .join(' · ')
            const missingActive = missingOnly || missingCardId === card.id
            let displayRows = rows
            if (missingActive) displayRows = displayRows.filter((row) => missingScope.has(row.id))
            const rowFiltered = missingActive
            const folded = collapsed.has(card.id)
            // 收起时给一眼分类构成，扫榜单时不用挨个点开
            const categories = [...new Set(rows.map((row) => row.category))]
            const categoryText =
              categories.length === 0
                ? ''
                : categories.length <= 3
                  ? categories.join('、')
                  : `${categories.slice(0, 3).join('、')} 等 ${categories.length} 类`
            return (
              <section
                key={card.id}
                data-card-id={card.id}
                onClick={(event) => {
                  // 按钮、输入框、拖拽把手、行与加行表单、单位合计面板各管各的，点它们不算「点空白」
                  const target = event.target as HTMLElement
                  if (
                    target.closest(
                      'button, input, select, textarea, a, label, [draggable="true"], [data-no-fold], [data-summary-card]'
                    )
                  ) {
                    return
                  }
                  // 在卡里拖选文字（复制规格去搜）松手也会冒泡出 click，这种不算点空白
                  const selection = window.getSelection()
                  if (
                    selection !== null &&
                    !selection.isCollapsed &&
                    selection.toString().trim() !== '' &&
                    selection.anchorNode !== null &&
                    event.currentTarget.contains(selection.anchorNode)
                  ) {
                    return
                  }
                  void toggleCollapse(card)
                }}
                onDragOver={(event) => {
                  if (!event.dataTransfer.types.includes('Files')) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'copy'
                  if (dropCardId !== card.id) setDropCardId(card.id)
                }}
                onDragLeave={(event) => {
                  const next = event.relatedTarget as Node | null
                  if (next && event.currentTarget.contains(next)) return
                  if (dropCardId === card.id) setDropCardId(null)
                }}
                onDrop={(event) => {
                  if (!event.dataTransfer.types.includes('Files')) return
                  event.preventDefault()
                  setDropCardId(null)
                  void readDroppedCardFile(card, Array.from(event.dataTransfer.files ?? []))
                }}
                className={`rounded-card border bg-white p-3 shadow-card transition-shadow hover:shadow-pop ${
                  dropCardId === card.id
                    ? 'border-brand bg-brand-soft/30 ring-2 ring-brand/40'
                    : focusCardId === card.id
                      ? 'border-brand/60 ring-2 ring-brand/30'
                      : 'border-line'
                }`}
              >
                {dropCardId === card.id ? (
                  <div className="mb-2 rounded border border-dashed border-brand px-2 py-1 text-[11px] text-brand">
                    松开鼠标，把识别出的用料导入到「{card.towerModel}」
                  </div>
                ) : null}
                <div
                  className="relative mb-2 flex cursor-pointer items-center gap-2"
                  title={
                    folded
                      ? '点卡片任意空白处展开（其它卡会自动收起）'
                      : '点卡片空白处收起，整页只留一张开着'
                  }
                >
                  <button
                    type="button"
                    className="shrink-0 text-[11px] text-slate-400 transition-colors hover:text-brand"
                    title={folded ? '展开这张卡' : '收起这张卡'}
                    onClick={() => void toggleCollapse(card)}
                  >
                    {folded ? '▸' : '▾'}
                  </button>
                  <span className="shrink-0 whitespace-nowrap text-[14px] font-semibold tracking-[-0.2px] text-slate-800">
                    {card.towerModel}
                  </span>
                  <button
                    type="button"
                    className={`rounded-full border px-2 py-[1px] text-[11px] transition-colors ${
                      kindOf(card) === 'closed'
                        ? 'border-brand/20 bg-brand-50 text-brand hover:bg-brand-100'
                        : 'border-[#bfe6cf] bg-[#eef9f2] text-[#1e7a3f] hover:bg-[#e2f4ea]'
                    }`}
                    title="点一下切换开式 / 闭式"
                    onClick={() => void toggleKind(card)}
                  >
                    {kindOf(card) === 'closed' ? '闭式' : '开式'}
                  </button>
                  {unitCount > 1 ? (
                    <button
                      type="button"
                      data-summary-card={card.id}
                      className="min-w-0 truncate rounded-full bg-slate-50 px-2 py-[2px] text-[11px] text-slate-500 underline decoration-slate-300 decoration-dotted underline-offset-2 hover:bg-slate-100"
                      title={`${summaryTip}；点开看每种单位合计`}
                      onClick={() => {
                        setCardMenu(null)
                        setSummaryCard((prev) => (prev === card.id ? null : card.id))
                      }}
                    >
                      {summary}
                    </button>
                  ) : (
                    <span
                      className="min-w-0 truncate rounded-full bg-slate-50 px-2 py-[2px] text-[11px] text-slate-500"
                      title={summaryTip}
                    >
                      {summary}
                    </span>
                  )}
                  {missing > 0 && (
                    <button
                      type="button"
                      className={`shrink-0 rounded-full border px-2 py-[2px] text-[11px] transition-colors ${
                        missingCardId === card.id
                          ? 'border-amber-300 bg-amber-50 text-amber-700'
                          : 'border-amber-200 bg-amber-50/60 text-amber-700 hover:bg-amber-100'
                      }`}
                      title="点一下只看这张卡缺数量的行"
                      onClick={() => toggleCardMissing(card.id)}
                    >
                      缺 {missing} 项
                    </button>
                  )}
                  <span className="relative ml-auto flex shrink-0 items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      className="text-slate-400 hover:text-brand"
                      onClick={() => {
                        setCardMenu(null)
                        setRenameTarget(card)
                        setRenameTo(card.towerModel)
                      }}
                    >
                      改名
                    </button>
                    <button
                      type="button"
                      className="text-slate-400 hover:text-brand"
                      onClick={() => {
                        setCardMenu(null)
                        setCopyFrom(card)
                        setCopyTo(`${card.towerModel}-B`)
                      }}
                    >
                      复制
                    </button>
                    <button
                      type="button"
                      data-card-menu={card.id}
                      className="rounded px-1 text-[15px] leading-none text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      title="更多操作"
                      onClick={() => {
                        setSummaryCard(null)
                        setCardMenu((prev) => (prev === card.id ? null : card.id))
                      }}
                    >
                      ⋯
                    </button>
                    {cardMenu === card.id && (
                      <div
                        data-card-menu={card.id}
                        className="absolute right-0 top-6 z-30 w-[152px] overflow-hidden rounded-ctl border border-line bg-white py-1 text-[11px] shadow-pop"
                      >
                        <button
                          type="button"
                          className="flex w-full items-center px-3 py-1.5 text-left text-brand hover:bg-brand-50 disabled:opacity-50"
                          disabled={exportingModel !== null || transfer !== null}
                          onClick={() => {
                            setCardMenu(null)
                            void saveCard(card)
                          }}
                        >
                          {exportingModel === card.towerModel ? '导出中…' : '导出 Excel'}
                        </button>
                        <button
                          type="button"
                          className="flex w-full items-center px-3 py-1.5 text-left text-slate-600 hover:bg-slate-50"
                          onClick={() => {
                            setCardMenu(null)
                            setRenameTarget(card)
                            setRenameTo(card.towerModel)
                          }}
                        >
                          改名
                        </button>
                        <button
                          type="button"
                          className="flex w-full items-center px-3 py-1.5 text-left text-slate-600 hover:bg-slate-50"
                          onClick={() => {
                            setCardMenu(null)
                            setCopyFrom(card)
                            setCopyTo(`${card.towerModel}-B`)
                          }}
                        >
                          复制成新卡
                        </button>
                        {card.categoryOrder.length > 0 && (
                          <button
                            type="button"
                            className="flex w-full items-center px-3 py-1.5 text-left text-slate-600 hover:bg-slate-50"
                            onClick={() => void resetCategoryOrder(card)}
                          >
                            恢复默认顺序
                          </button>
                        )}
                        <button
                          type="button"
                          className="flex w-full items-center px-3 py-1.5 text-left text-red-500 hover:bg-red-50"
                          onClick={() => {
                            setCardMenu(null)
                            setRemoveTarget(card)
                          }}
                        >
                          删除这张卡
                        </button>
                      </div>
                    )}
                  </span>
                </div>

                {summaryCard === card.id && unitCount > 1 && (
                  <div
                    data-summary-card={card.id}
                    className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-ctl border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600"
                  >
                    <span className="font-medium text-slate-700">单位合计</span>
                    <span>{unitText}</span>
                    {missing > 0 && <span className="text-amber-600">其中 {missing} 项未填数量</span>}
                  </div>
                )}

                {folded ? (
                  <div className="flex flex-wrap items-center gap-x-2 border-t border-slate-100 pt-1.5 text-[11px] text-slate-400">
                    <span>已收起</span>
                    {categoryText ? (
                      <span className="min-w-0 truncate" title={categories.join('、')}>
                        {categoryText}
                      </span>
                    ) : null}
                    {unitCount > 1 && unitText ? (
                      <span className="text-amber-600" title={summaryTip}>
                        {unitText}
                      </span>
                    ) : null}
                    {missing > 0 ? <span className="text-amber-600">缺 {missing} 项</span> : null}
                  </div>
                ) : (
                  <>
                    <div className={`grid ${ROW_GRID} gap-1 border-b border-slate-200 pb-1 text-[11px] text-slate-400`}>
                      <span>分类</span>
                      <span>规格</span>
                      <span className="text-right">单台数量</span>
                      <span>单位</span>
                      <span>备注</span>
                      <span />
                    </div>

                    {rows.length === 0 ? (
                      <div className="py-3 text-center text-[12px] text-slate-400">卡里还没物料，点下面加一行</div>
                    ) : (
                      displayRows.map((row, index) => {
                        const first = index === 0 || displayRows[index - 1].category !== row.category
                        const last =
                          index === displayRows.length - 1 || displayRows[index + 1].category !== row.category
                        const dragging = dragCategory?.cardId === card.id && dragCategory.category === row.category
                        const drop = overRow?.cardId === card.id && overRow.category === row.category ? overRow.after : null
                        const fullGroupRows = rows.filter((item) => item.category === row.category)
                        const shownGroupRows = displayRows.filter((item) => item.category === row.category)
                        const group = unitSummary(fullGroupRows)
                        const addingHere =
                          inlineAdd?.cardId === card.id && inlineAdd.category === row.category
                        return (
                          <div key={row.id} data-no-fold>
                            <RowEditor
                              row={row}
                              onSaved={handleSaved}
                              onDeleted={handleDeleted}
                              onCopy={setCopyRow}
                              drag={rowFiltered ? undefined : {
                                handle: first,
                                onStart: (event) => {
                                  event.dataTransfer.effectAllowed = 'move'
                                  event.dataTransfer.setData('text/plain', row.category)
                                  setDragCategory({ cardId: card.id, category: row.category })
                                },
                                onEnd: () => {
                                  setDragCategory(null)
                                  setOverRow(null)
                                },
                                onOver: (event) => {
                                  if (!dragCategory || dragCategory.cardId !== card.id) return
                                  event.preventDefault()
                                  const rect = event.currentTarget.getBoundingClientRect()
                                  const after = event.clientY > rect.top + rect.height / 2
                                  setOverRow({ cardId: card.id, category: row.category, after })
                                },
                                onLeave: () => setOverRow(null),
                                onDrop: (event) => {
                                  if (!dragCategory || dragCategory.cardId !== card.id) return
                                  event.preventDefault()
                                  const rect = event.currentTarget.getBoundingClientRect()
                                  const after = event.clientY > rect.top + rect.height / 2
                                  const from = dragCategory.category
                                  setDragCategory(null)
                                  setOverRow(null)
                                  void moveCategory(card, from, row.category, after)
                                },
                                highlight: drop === null || dragging ? 'none' : drop ? 'after' : 'before'
                              }}
                            />
                            {last && (
                              <>
                                <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 py-1 pl-1 pr-1 text-[10px] text-slate-400">
                                  <span className="truncate" title={`${row.category} 共 ${fullGroupRows.length} 项`}>
                                    {row.category} · {fullGroupRows.length} 项
                                    {group.text ? (
                                      <span
                                        className={group.unitCount > 1 ? 'text-amber-600' : ''}
                                        title={
                                          group.unitCount > 1
                                            ? '这个分类里有多种单位，检查一下是不是录错了'
                                            : undefined
                                        }
                                      >
                                        {group.unitCount > 1 ? ' ● ' : ' · '}
                                        {group.text}
                                      </span>
                                    ) : null}
                                    {group.missing > 0 ? ` · 缺 ${group.missing} 项` : ''}
                                    {shownGroupRows.length < fullGroupRows.length
                                      ? ` · 筛选中 ${shownGroupRows.length}/${fullGroupRows.length}`
                                      : ''}
                                  </span>
                                  {!rowFiltered && (
                                    <button
                                      type="button"
                                      className="ml-auto rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-brand-50 hover:text-brand"
                                      onClick={() =>
                                        setInlineAdd(
                                          addingHere ? null : { cardId: card.id, category: row.category }
                                        )
                                      }
                                    >
                                      {addingHere ? '收起' : '＋ 再加一行'}
                                    </button>
                                  )}
                                </div>
                                {!rowFiltered && addingHere && (
                                  <div className="px-1 pb-1" data-no-fold>
                                    <AddRow
                                      towerModel={card.towerModel}
                                      onAdded={handleAdded}
                                      existingSpecs={rows.map((item) => item.spec)}
                                      defaultCategory={row.category}
                                      defaultUnit={row.unit || '件'}
                                      compact
                                      initialOpen
                                      onClose={() => setInlineAdd(null)}
                                    />
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        )
                      })
                    )}

                    {rows.length === 0 && (
                      <div data-no-fold>
                        <AddRow
                          towerModel={card.towerModel}
                          onAdded={handleAdded}
                          existingSpecs={rows.map((item) => item.spec)}
                        />
                      </div>
                    )}
                  </>
                )}
              </section>
            )
}
