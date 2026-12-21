import Modal from '@renderer/components/Modal'
import { parseQtyInput, unitOfCategory } from '@features/purchase/main/categories'
import { toastError } from '@renderer/store/toastStore'

import type { PurchasePageContext } from '../usePurchasePage'

export default function AddItemModal({ vm }: { vm: PurchasePageContext }) {
  const { activeTower, addItem, groups, itemForm, itemOpen, setItemForm, setItemOpen } = vm

  return (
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
                  towerModel: activeTower?.model,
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
            <label className="label">数量（{unitOfCategory(itemForm.category) ?? '件'}）</label>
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
  )
}
