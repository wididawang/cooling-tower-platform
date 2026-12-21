import Modal from '@renderer/components/Modal'

import type { PurchasePageContext } from '../usePurchasePage'

export default function AddGroupModal({ vm }: { vm: PurchasePageContext }) {
  const { addGroup, groupName, groupOpen, setGroupName, setGroupOpen } = vm

  return (
      <Modal
        open={groupOpen}
        title="新增组件"
        width={400}
        onClose={() => setGroupOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setGroupOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!groupName.trim()}
              onClick={() => {
                void addGroup(groupName)
                setGroupOpen(false)
              }}
            >
              添加
            </button>
          </>
        }
      >
        <div>
          <label className="label">组件名称（加到表格最后，之后可自行调顺序）</label>
          <input
            className="input"
            autoFocus
            placeholder="如：其他配件"
            value={groupName}
            onChange={(event) => setGroupName(event.target.value)}
          />
        </div>
      </Modal>
  )
}
