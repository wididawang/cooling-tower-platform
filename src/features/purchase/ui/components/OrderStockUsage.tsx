import { aliasCategory } from '../model/purchaseUi'

import type { PurchasePageContext } from '../usePurchasePage'

export default function OrderStockUsage({ vm }: { vm: PurchasePageContext }) {
  const { activeTower, detail, filteredMaterials, materialKeyword, materialOpen, materials, setMaterialKeyword, setMaterialOpen } = vm
  if (!detail) return null

  return (
            <div className="tech-panel shrink-0 overflow-hidden">
              <button
                type="button"
                className="flex w-full items-center justify-between px-3 py-2 text-left"
                onClick={() => setMaterialOpen((prev) => !prev)}
              >
                <span className="text-[13px] font-medium text-slate-800">
                  单台用料 · {activeTower?.model ?? detail.order.model}（{materials.length} 项）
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
  )
}
