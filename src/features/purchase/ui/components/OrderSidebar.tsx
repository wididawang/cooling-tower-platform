import { PURCHASE_STATUS_BADGE } from '@renderer/utils/format'

import type { PurchasePageContext } from '../usePurchasePage'

export default function OrderSidebar({ vm }: { vm: PurchasePageContext }) {
  const {
    activeId, deletedList, listDeleted, loading, orderKeyword, orders, select, setAnalysis, setDeletedList,
    setDeletedOpen, setOrderKeyword, setPreview, setSavedOrderId, setWizardOpen, visibleOrders,
  } = vm

  return (
      <aside className="flex w-[288px] shrink-0 flex-col gap-3">
        <div className="tech-panel flex shrink-0 items-center justify-between px-3 py-2">
          <div>
            <div className="section-label">PURCHASE ORDERS</div>
            <span className="text-[13px] font-medium text-primary">采购订单（{orders.length}）</span>
          </div>
          <button
            type="button"
            className="btn-primary h-7 px-2 text-[12px]"
            onClick={() => {
              setAnalysis(null)
              setPreview(null)
              setSavedOrderId(null)
              setWizardOpen(true)
            }}
          >
            ＋ 新建订单
          </button>
        </div>

        <div className="tech-panel min-h-0 flex-1 overflow-y-auto p-2">
          {orders.length > 0 ? (
            <input
              className="input mb-2 h-7"
              placeholder="搜型号 / 编号 / 单位"
              aria-label="搜索采购订单"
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
              <div className="mt-2">
                <button
                  type="button"
                  className="text-brand hover:underline"
                  onClick={() => {
                    setDeletedOpen(true)
                    void listDeleted().then(setDeletedList)
                  }}
                >
                  查看最近删除
                </button>
              </div>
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
                    className={`w-full rounded-ctl border px-2.5 py-2 text-left transition-all ${
                      activeId === order.id
                        ? 'border-brand/60 bg-brand/10 shadow-[inset_2px_0_0_rgb(var(--accent-rgb))]'
                        : 'border-transparent hover:border-line hover:bg-surface2'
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

        <button
          type="button"
          className="tech-panel flex shrink-0 items-center justify-between px-3 py-2 text-left transition-colors hover:border-brand/50"
          onClick={() => {
            setDeletedOpen(true)
            void listDeleted().then(setDeletedList)
          }}
        >
          <span className="text-[12px] text-slate-600">最近删除（{deletedList.length}）</span>
          <span className="text-[11px] text-slate-400">找回删掉的订单 / 明细 →</span>
        </button>
      </aside>
  )
}
