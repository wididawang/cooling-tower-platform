import Modal from '@renderer/components/Modal'

import type { PurchasePageContext } from '../usePurchasePage'

export default function StockReturnModal({ vm }: { vm: PurchasePageContext }) {
  const { returnStock, returningStock, setStockReturnOpen, stockReturnOpen, stockUsage } = vm

  return (
      <Modal
        open={stockReturnOpen}
        title="把这单用掉的库存退回仓库"
        width={520}
        onClose={() => {
          if (!returningStock) setStockReturnOpen(false)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={returningStock} onClick={() => setStockReturnOpen(false)}>
              取消
            </button>
            <button type="button" className="btn-primary" disabled={returningStock} onClick={() => void returnStock()}>
              {returningStock ? '退回中…' : '确认退回库存'}
            </button>
          </>
        }
      >
        <div className="grid gap-2 text-[12px] text-slate-600">
          <p>这张单还没退回的库存如下，确认后会加回仓库，并记一条「退回」流水。</p>
          {stockUsage.length === 0 ? (
            <div className="py-3 text-center text-slate-400">没有可退回的库存。</div>
          ) : (
            <div className="max-h-[280px] overflow-auto rounded border border-line">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="th">材料名称</th>
                    <th className="th">规格</th>
                    <th className="th w-[110px] text-right">退回数量</th>
                  </tr>
                </thead>
                <tbody>
                  {stockUsage.map((item) => (
                    <tr key={item.itemId} className="even:bg-[#fafbfc]">
                      <td className="td text-slate-700">{item.name}</td>
                      <td className="td text-slate-600">{item.spec}</td>
                      <td className="td whitespace-nowrap text-right tabular-nums text-[#1e7a3f]">
                        +{item.qty.toLocaleString()}
                        {item.unit || ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[11px] text-slate-400">
            退回后如果再从「最近删除」恢复这张订单，库存不会自动重新扣减，需要重新确认用量。
          </p>
        </div>
      </Modal>
  )
}
