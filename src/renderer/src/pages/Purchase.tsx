import { useEffect, useMemo, useState } from 'react'
import type { ItemSource, PurchaseItem, PurchaseStatus } from '../../../shared/types'
import EmptyState from '../components/EmptyState'
import Modal from '../components/Modal'
import { usePurchaseStore } from '../store/purchaseStore'

const STATUS_LABEL: Record<PurchaseStatus, string> = {
  draft: '草稿',
  confirmed: '已确认',
  history: '历史订单'
}

const STATUS_STYLE: Record<PurchaseStatus, string> = {
  draft: 'bg-[#eef4fb] text-brand',
  confirmed: 'bg-[#e8f5ec] text-[#1e7b43]',
  history: 'bg-slate-100 text-slate-500'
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
  name: string
  spec: string
  unit: string
  qty: string
}

const EMPTY_FORM: NewItemForm = { category: '板件', name: '', spec: '', unit: '件', qty: '1' }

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
    generateDraft,
    updateQty,
    addItem,
    removeItem,
    loadOrders,
    setMaterialKeyword
  } = usePurchaseStore()

  // 进页面只拉一次列表；物料随选中订单的型号切换
  useEffect(() => {
    void loadOrders()
  }, [loadOrders])

  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState({ model: '', customer: '' , towerQty: '1' })
  const [itemOpen, setItemOpen] = useState(false)
  const [itemForm, setItemForm] = useState<NewItemForm>(EMPTY_FORM)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [materialOpen, setMaterialOpen] = useState(true)

  const items = detail?.items ?? []
  const conflictCount = items.filter((item) => item.conflict).length
  const filteredMaterials = useMemo(() => {
    const kw = materialKeyword.trim().toLowerCase()
    if (!kw) return materials
    return materials.filter(
      (item) =>
        item.category.includes(kw) ||
        item.spec.toLowerCase().includes(kw) ||
        item.name.toLowerCase().includes(kw)
    )
  }, [materials, materialKeyword])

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
          {loading ? (
            <div className="py-10 text-center text-[12px] text-slate-400">正在读取订单…</div>
          ) : orders.length === 0 ? (
            <div className="px-2 py-10 text-center text-[12px] text-slate-400">
              还没有订单。
              <br />
              新建一个订单，或把历史配置表导入成历史订单。
            </div>
          ) : (
            <ul className="space-y-1.5">
              {orders.map((order) => (
                <li key={order.id}>
                  <button
                    type="button"
                    data-order-id={order.id}
                    onClick={() => void select(order.id)}
                    className={`w-full rounded border px-2.5 py-2 text-left transition-colors ${
                      activeId === order.id
                        ? 'border-brand bg-[#eef4fb]'
                        : 'border-transparent hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-medium text-slate-800">{order.model}</span>
                      <span className={`rounded px-1.5 py-0.5 text-[11px] ${STATUS_STYLE[order.status]}`}>
                        {STATUS_LABEL[order.status]}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-500">
                      {order.customer || '未填客户'} · {order.towerQty} 台 · {order.itemCount} 项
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
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-semibold text-slate-800">{detail.order.model}</span>
                    <span className={`rounded px-1.5 py-0.5 text-[11px] ${STATUS_STYLE[detail.order.status]}`}>
                      {STATUS_LABEL[detail.order.status]}
                    </span>
                    <span className="text-[12px] text-slate-400">{detail.order.code}</span>
                  </div>
                  <div className="mt-1 text-[12px] text-slate-500">
                    客户：{detail.order.customer || '未填'} · 台数：{detail.order.towerQty} · 明细：
                    {items.length} 项
                    {conflictCount > 0 ? ` · 数量待核对 ${conflictCount} 项` : ''}
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                  <button type="button" className="btn" disabled={busy} onClick={() => void generateDraft()}>
                    {busy ? '生成中…' : '按资料库生成草稿'}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || detail.order.status === 'confirmed'}
                    onClick={() => void setStatus(detail.order.id, 'confirmed')}
                  >
                    确认订单
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || detail.order.status === 'history'}
                    onClick={() => void setStatus(detail.order.id, 'history')}
                  >
                    存为历史订单
                  </button>
                  <button type="button" className="btn" onClick={() => setConfirmDelete(true)}>
                    删除
                  </button>
                </div>
              </div>
            </div>

            <div className="card flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2">
                <span className="text-[13px] font-medium text-slate-800">采购明细</span>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-400">数量可直接改，来源标注这行是怎么来的</span>
                  <button
                    type="button"
                    className="btn h-7 px-2 text-[12px]"
                    onClick={() => {
                      setItemForm(EMPTY_FORM)
                      setItemOpen(true)
                    }}
                  >
                    ＋ 添加行
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-auto">
                {items.length === 0 ? (
                  <div className="px-4 py-12 text-center text-[12px] text-slate-400">
                    这个订单还没有明细。点「按资料库生成草稿」按 {detail.order.model} 的标准用量铺一遍。
                  </div>
                ) : (
                  <table className="w-full border-collapse">
                    <thead className="sticky top-0 z-10">
                      <tr>
                        <th className="th w-[46px]">序号</th>
                        <th className="th w-[84px]">类别</th>
                        <th className="th">名称</th>
                        <th className="th w-[160px]">规格</th>
                        <th className="th w-[54px]">单位</th>
                        <th className="th w-[92px]">数量</th>
                        <th className="th w-[80px]">来源</th>
                        <th className="th">备注</th>
                        <th className="th w-[52px]">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((item, index) => (
                        <tr key={item.id} className={item.conflict ? 'bg-[#fff7f6]' : undefined}>
                          <td className="td text-slate-400">{index + 1}</td>
                          <td className="td">{item.category}</td>
                          <td className="td">{item.name}</td>
                          <td className="td">{item.spec}</td>
                          <td className="td">{item.unit || '件'}</td>
                          <td className="td">
                            <QtyInput item={item} onCommit={(qty) => void updateQty(item.id, qty)} />
                          </td>
                          <td className="td">
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
                              {SOURCE_LABEL[item.sourceKind]}
                            </span>
                          </td>
                          <td className="td">
                            {item.conflict ? (
                              <span className="text-[11px] text-[#c0392b]">{item.conflict}</span>
                            ) : (
                              <span className="text-[11px] text-slate-400">{item.note || item.evidence || '—'}</span>
                            )}
                          </td>
                          <td className="td">
                            <button
                              type="button"
                              className="text-[11px] text-slate-400 hover:text-[#c0392b]"
                              onClick={() => void removeItem(item.id)}
                            >
                              删除
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            <div className="card shrink-0 overflow-hidden">
              <button
                type="button"
                className="flex w-full items-center justify-between px-3 py-2 text-left"
                onClick={() => setMaterialOpen((prev) => !prev)}
              >
                <span className="text-[13px] font-medium text-slate-800">
                  物料库 · {detail.order.model}（{materials.length} 项）
                </span>
                <span className="text-[11px] text-slate-400">{materialOpen ? '收起' : '展开'}</span>
              </button>
              {materialOpen ? (
                <div className="max-h-[220px] overflow-auto border-t border-line">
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
                          <th className="th w-[84px]">类别</th>
                          <th className="th w-[170px]">规格</th>
                          <th className="th">名称</th>
                          <th className="th w-[96px]">单台用量</th>
                          <th className="th w-[56px]">单位</th>
                          <th className="th w-[110px]">来源</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredMaterials.map((material) => (
                          <tr key={material.id}>
                            <td className="td">{material.category}</td>
                            <td className="td">{material.spec}</td>
                            <td className="td">{material.name}</td>
                            <td className="td">{material.qtyPerTower ?? '—'}</td>
                            <td className="td">{material.unit || '件'}</td>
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
                void createOrder({
                  model: form.model.trim().toUpperCase(),
                  customer: form.customer.trim() || undefined,
                  towerQty: Number(form.towerQty) || 1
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
            <label className="label">客户 / 项目</label>
            <input
              className="input"
              placeholder="聚利泰合国际贸易有限公司"
              value={form.customer}
              onChange={(event) => setForm((prev) => ({ ...prev, customer: event.target.value }))}
            />
          </div>
          <div>
            <label className="label">台数</label>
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
                void addItem({
                  category: itemForm.category.trim() || '其他',
                  name: itemForm.name.trim() || `${itemForm.category} ${spec}`,
                  spec,
                  unit: itemForm.unit.trim() || '件',
                  qty: Number(itemForm.qty) || 0,
                  sourceKind: 'manual'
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
            <label className="label">类别</label>
            <input
              className="input"
              value={itemForm.category}
              onChange={(event) => setItemForm((prev) => ({ ...prev, category: event.target.value }))}
            />
          </div>
          <div>
            <label className="label">规格</label>
            <input
              className="input"
              placeholder="3000*1250*1.8"
              value={itemForm.spec}
              onChange={(event) => setItemForm((prev) => ({ ...prev, spec: event.target.value }))}
            />
          </div>
          <div className="col-span-2">
            <label className="label">名称（可不填，自动用「类别 + 规格」）</label>
            <input
              className="input"
              value={itemForm.name}
              onChange={(event) => setItemForm((prev) => ({ ...prev, name: event.target.value }))}
            />
          </div>
          <div>
            <label className="label">单位</label>
            <input
              className="input"
              value={itemForm.unit}
              onChange={(event) => setItemForm((prev) => ({ ...prev, unit: event.target.value }))}
            />
          </div>
          <div>
            <label className="label">数量</label>
            <input
              className="input"
              inputMode="numeric"
              value={itemForm.qty}
              onChange={(event) => setItemForm((prev) => ({ ...prev, qty: event.target.value }))}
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
          订单 {detail?.order.code} 和它的 {items.length} 行明细都会从本机数据库删除，不会删硬盘上的合同和方案文件。
        </p>
      </Modal>
    </div>
  )
}

/** 数量输入：失焦或回车提交，避免每敲一下就写库 */
function QtyInput({ item, onCommit }: { item: PurchaseItem; onCommit: (qty: number) => void }): JSX.Element {
  const [value, setValue] = useState(String(item.qty))
  const [editing, setEditing] = useState(false)
  const shown = editing ? value : String(item.qty)

  return (
    <input
      className="input h-7 w-[76px] text-right"
      inputMode="numeric"
      value={shown}
      onFocus={() => {
        setEditing(true)
        setValue(String(item.qty))
      }}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => {
        setEditing(false)
        const next = Number(value)
        if (Number.isFinite(next) && next >= 0 && next !== item.qty) onCommit(next)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}
