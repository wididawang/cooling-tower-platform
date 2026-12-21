import Modal from '@renderer/components/Modal'

import type { PurchasePageContext } from '../usePurchasePage'

export default function RemoveGroupModal({ vm }: { vm: PurchasePageContext }) {
  const { groupToRemove, groupToRemoveName, removeGroup, rowsOf, setGroupToRemove } = vm

  return (
      <Modal
        open={groupToRemove !== null}
        title={`删除组件「${groupToRemoveName}」`}
        width={420}
        onClose={() => setGroupToRemove(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setGroupToRemove(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn-danger"
              onClick={() => {
                if (groupToRemove) void removeGroup(groupToRemove)
                setGroupToRemove(null)
              }}
            >
              删除
            </button>
          </>
        }
      >
        <p className="text-[13px] text-slate-600">
          这个组件和它下面的 {groupToRemove ? rowsOf(groupToRemove).length : 0}{' '}
          行明细会一起从订单里删掉，删完可以从上方提示条撤销。
        </p>
      </Modal>
  )
}
