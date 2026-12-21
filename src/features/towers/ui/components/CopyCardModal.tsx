import Modal from '@renderer/components/Modal'
import type { TowerPageContext } from '../model/useTowerPage'

export default function CopyCardModal({ vm }: { vm: TowerPageContext }): JSX.Element {
  const { busy, copyCard, copyFrom, copyTo, setCopyFrom, setCopyTo } = vm

  return (
      <Modal
        open={copyFrom !== null}
        title="复制这张卡"
        width={420}
        onClose={() => setCopyFrom(null)}
        footer={
          <>
            <button
              type="button"
              className="btn"
              onClick={() => setCopyFrom(null)}
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              className="btn-primary"
              onClick={() => void copyCard()}
            >
              复制
            </button>
          </>
        }
      >
        <p className="text-[12px] text-slate-500">
          把「{copyFrom?.towerModel}」的 {copyFrom?.itemCount ?? 0} 项物料复制成一张新卡，数量原样带过去。
        </p>
        <input
          autoFocus
          value={copyTo}
          className="mt-2 w-full rounded border border-line px-2.5 py-1.5 text-[12px] outline-none focus:border-brand"
          onChange={(event) => setCopyTo(event.target.value)}
        />
      </Modal>
  )
}
