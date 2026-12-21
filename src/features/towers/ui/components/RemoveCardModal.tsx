import Modal from '@renderer/components/Modal'
import type { TowerPageContext } from '../model/useTowerPage'

export default function RemoveCardModal({ vm }: { vm: TowerPageContext }): JSX.Element {
  const { busy, removeCard, removeTarget, setRemoveTarget } = vm

  return (
      <Modal
        open={removeTarget !== null}
        title="删除这张卡"
        width={420}
        onClose={() => setRemoveTarget(null)}
        footer={
          <>
            <button
              type="button"
              className="btn"
              onClick={() => setRemoveTarget(null)}
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              className="rounded bg-red-500 px-3 py-1.5 text-[12px] text-white disabled:opacity-60"
              onClick={() => void removeCard()}
            >
              放进回收站
            </button>
          </>
        }
      >
        <p className="text-[12px] leading-6 text-slate-600">
          删除「{removeTarget?.towerModel}」这张卡，卡里的 {removeTarget?.itemCount ?? 0} 项单台用料会一起停用。
          30 天内在「回收站」里可以恢复；已经生成的订单明细不受影响。
        </p>
      </Modal>
  )
}
