import Modal from '@renderer/components/Modal'
import type { TowerPageContext } from '../model/useTowerPage'

export default function CreateCardModal({ vm }: { vm: TowerPageContext }): JSX.Element {
  const { busy, createCard, createOpen, newModel, setCreateOpen, setNewModel } = vm

  return (
      <Modal
        open={createOpen}
        title="新建单台用料卡"
        width={420}
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button
              type="button"
              className="btn"
              onClick={() => setCreateOpen(false)}
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              className="btn-primary"
              onClick={() => void createCard()}
            >
              建卡
            </button>
          </>
        }
      >
        <label className="block text-[12px] text-slate-500">塔型</label>
        <input
          autoFocus
          value={newModel}
          placeholder="如 KBL-500T、400K-C"
          className="mt-1 w-full rounded border border-line px-2.5 py-1.5 text-[12px] outline-none focus:border-brand"
          onChange={(event) => setNewModel(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') void createCard()
          }}
        />
        <p className="mt-2 text-[11px] leading-5 text-slate-400">
          名字要和合同里识别出来的型号对得上，生成草稿时按这个名字找卡；同一吨位不同配置就起成不同名字。
        </p>
      </Modal>
  )
}
