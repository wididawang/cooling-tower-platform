import Modal from '@renderer/components/Modal'
import { toastError } from '@renderer/store/toastStore'

import type { PurchasePageContext } from '../usePurchasePage'

export default function CreateOrderModal({ vm }: { vm: PurchasePageContext }) {
  const { createOpen, createOrder, form, projects, setCreateOpen, setForm } = vm

  return (
      <Modal
        open={createOpen}
        title="手动新建采购订单"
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
                  projectId: form.projectId || null,
                  towerQty: qty
                })
                setCreateOpen(false)
                setForm({ model: '', customer: '', projectId: '', towerQty: '1' })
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
            <label className="label">关联项目</label>
            <select
              className="input"
              value={form.projectId}
              onChange={(event) => setForm((prev) => ({ ...prev, projectId: event.target.value }))}
            >
              <option value="">不关联项目（临时清单）</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.code} · {project.name}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-slate-400">采购单会出现在项目详情的「采购」里，也可以留空。</p>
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
  )
}
