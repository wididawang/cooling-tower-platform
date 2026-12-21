import { EMPTY_FORM, SOURCE_LABEL } from '../model/purchaseUi'
import { EditableText, QtyCell } from './EditableCells'

import type { PurchasePageContext } from '../usePurchasePage'

export default function OrderMaterials({ vm }: { vm: PurchasePageContext }) {
  const {
    clearUndo, detail, dropTarget, groups, items, listDeleted, moveGroup, moveItem, moveItemTo, onGroupDrop,
    redoDelete, removeItem, renameGroup, rowsOf, saveGroupTemplate, setDeletedList, setDeletedOpen, setDropTarget,
    setGroupName, setGroupOpen, setGroupToRemove, setItemForm, setItemOpen, showSource, toggleSource, undoDelete,
    undoLabels, unitTotals, updateItem, updateMeta, updateQty, zeroQtyCount,
  } = vm
  if (!detail) return null

  return (
            <div className="tech-panel flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2">
                <span className="shrink-0 whitespace-nowrap text-[13px] font-medium text-slate-800">
                  冷却塔订单配置表
                </span>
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
                  <button type="button" className="btn h-7 px-2 text-[12px]" onClick={() => void saveGroupTemplate()}>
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
                          {group.note ? (
                            <div
                              className="mt-1 max-w-[190px] truncate text-[11px] leading-4 text-slate-400"
                              title={group.note}
                            >
                              备注：{group.note}
                            </div>
                          ) : null}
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
                        {groups.length} 组 · {items.length} 行{unitTotals ? ` · 合计 ${unitTotals}` : ''}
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
  )
}
