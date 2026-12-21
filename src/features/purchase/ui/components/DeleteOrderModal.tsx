import Modal from '@renderer/components/Modal'

import type { PurchasePageContext } from '../usePurchasePage'

export default function DeleteOrderModal({ vm }: { vm: PurchasePageContext }) {
  const { confirmDelete, detail, items, removeOrder, setConfirmDelete, stockUsage } = vm

  return (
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
          订单 {detail?.order.code} 和它的 {items.length}{' '}
          行明细会从列表里移除（不会删硬盘上的合同和方案文件）。删完可以在「最近删除」里找回，保留 30 天。
        </p>
        {stockUsage.length > 0 ? (
          <p className="mt-2 rounded border border-[#e6c07b] bg-[#fff8e6] px-2.5 py-2 text-[12px] leading-relaxed text-[#8a5a00]">
            这张单用过 {stockUsage.length}{' '}
            种库存，直接删除不会退回仓库。要退库请先关掉这个窗口，点详情页的「退回库存」。
          </p>
        ) : null}
      </Modal>
  )
}
