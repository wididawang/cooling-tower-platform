import Modal from '@renderer/components/Modal'

import type { PurchasePageContext } from '../usePurchasePage'

export default function StockDialogModal({ vm }: { vm: PurchasePageContext }) {
  const { confirmStockUse, declineStock, savingPreview, setStockDialog, stockDialog } = vm

  return (
      <Modal
        open={stockDialog !== null}
        title="仓库里还有这些材料"
        width={760}
        onClose={() => {
          if (savingPreview) return
          // 关窗等于这次先不保存，回到清单确认窗；不会扣库存
          setStockDialog(null)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={savingPreview} onClick={declineStock}>
              不用库存，下一步
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={savingPreview}
              onClick={() => void confirmStockUse()}
            >
              {savingPreview ? '正在保存…' : '使用库存，下一步'}
            </button>
          </>
        }
      >
        {stockDialog ? (
          <div className="space-y-3">
            <p className="text-[12px] leading-relaxed text-slate-600">
              这次清单里有 <b>{stockDialog.matches.length}</b> 项仓库里还有的材料。勾上要用的，
              确认后库存按「本次使用」扣减，这张清单的采购数量也相应减少；
              <span className="text-slate-500">单台用料卡里的数量不动</span>。
            </p>
            <div className="max-h-[46vh] overflow-auto rounded border border-line">
              <table className="w-full min-w-[640px] border-collapse">
                <thead className="sticky top-0 z-10">
                  <tr>
                    <th className="th w-[46px] text-center">用</th>
                    <th className="th">材料</th>
                    <th className="th w-[92px] text-right">本单需要</th>
                    <th className="th w-[92px] text-right">仓库库存</th>
                    <th className="th w-[96px] text-right">本次使用</th>
                    <th className="th w-[100px] text-right">用后剩余</th>
                  </tr>
                </thead>
                <tbody>
                  {stockDialog.matches.map((match) => {
                    const plan = stockDialog.plans.find((item) => item.key === match.key)
                    const used = plan?.checked ? Number(plan.use.trim()) : 0
                    const remaining = Number.isFinite(used) ? match.stockQty - used : match.stockQty
                    return (
                      <tr key={match.key} className="even:bg-[#fafbfc]">
                        <td className="td text-center">
                          <input
                            type="checkbox"
                            className="h-3.5 w-3.5 accent-[#1d5db1]"
                            checked={plan?.checked ?? false}
                            disabled={savingPreview}
                            onChange={(event) =>
                              setStockDialog((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      plans: prev.plans.map((item) =>
                                        item.key === match.key ? { ...item, checked: event.target.checked } : item
                                      )
                                    }
                                  : prev
                              )
                            }
                          />
                        </td>
                        <td className="td">
                          <div className="font-medium text-slate-700">{match.name}</div>
                          <div className="text-[11px] text-slate-400">{match.spec}</div>
                        </td>
                        <td className="td whitespace-nowrap text-right tabular-nums text-slate-600">
                          {match.needQty}
                          {match.needUnit}
                        </td>
                        <td className="td whitespace-nowrap text-right tabular-nums text-[#1e7a3f]">
                          {match.stockQty}
                          {match.stockUnit}
                        </td>
                        <td className="td whitespace-nowrap text-right">
                          <input
                            className="input h-7 w-[72px] text-right tabular-nums"
                            value={plan?.use ?? ''}
                            disabled={savingPreview || !plan?.checked}
                            onChange={(event) =>
                              setStockDialog((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      plans: prev.plans.map((item) =>
                                        item.key === match.key ? { ...item, use: event.target.value } : item
                                      )
                                    }
                                  : prev
                              )
                            }
                          />
                        </td>
                        <td className="td whitespace-nowrap text-right tabular-nums text-slate-600">
                          {remaining >= 0 ? remaining : '—'}
                          {match.stockUnit}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] leading-5 text-slate-400">
              最多能用 min(本单需要, 仓库库存)。清单里某行用完库存后数量变 0，就不再有这一行要采购。
              点「不用库存」库存原样不动；两种方式都会正常保存清单，单台用料卡都不动。
            </p>
          </div>
        ) : null}
      </Modal>
  )
}
