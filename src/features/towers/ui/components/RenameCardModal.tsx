import Modal from '@renderer/components/Modal'
import type { TowerPageContext } from '../model/useTowerPage'

export default function RenameCardModal({ vm }: { vm: TowerPageContext }): JSX.Element {
  const { busy, renameCard, renameTarget, renameTo, setRenameTarget, setRenameTo } = vm

  return (
      <Modal
        open={renameTarget !== null}
        title="改这张卡的名字"
        width={420}
        onClose={() => setRenameTarget(null)}
        footer={
          <>
            <button
              type="button"
              className="btn"
              onClick={() => setRenameTarget(null)}
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              className="btn-primary"
              onClick={() => void renameCard()}
            >
              改名
            </button>
          </>
        }
      >
        <p className="text-[12px] text-slate-500">
          卡里的 {renameTarget?.itemCount ?? 0} 项物料跟着一起改到新名字，数量不变。已经生成的订单明细不受影响。
        </p>
        <input
          autoFocus
          value={renameTo}
          className="mt-2 w-full rounded border border-line px-2.5 py-1.5 text-[12px] outline-none focus:border-brand"
          onChange={(event) => setRenameTo(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') void renameCard()
          }}
        />
        <p className="mt-2 text-[11px] leading-5 text-slate-400">
          已导出的 Excel 文件名不会自动改，需要重新导出一次。
        </p>
      </Modal>
  )
}
