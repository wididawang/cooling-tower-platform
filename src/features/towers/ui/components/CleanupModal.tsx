import Modal from '@renderer/components/Modal'
import type { TowerPageContext } from '../model/useTowerPage'

export default function CleanupModal({ vm }: { vm: TowerPageContext }): JSX.Element {
  const { cleaning, cleanupOldExports, cleanupPrompt, setCleanupPrompt } = vm

  return (
      <Modal
        open={cleanupPrompt !== null}
        title="导出完成：要删掉旧版本吗？"
        width={560}
        onClose={() => {
          if (!cleaning) setCleanupPrompt(null)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={cleaning} onClick={() => setCleanupPrompt(null)}>
              保留旧版本
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={cleaning}
              onClick={() => void cleanupOldExports()}
            >
              {cleaning ? '删除中…' : '删除旧版本，只留最新'}
            </button>
          </>
        }
      >
        {cleanupPrompt && (
          <div className="grid gap-3 text-[12px] leading-relaxed text-slate-600">
            <div className="break-all">
              本次已导出 <b>{cleanupPrompt.exported}</b> 个文件，保存目录：
              <span className="font-mono text-slate-700">{cleanupPrompt.dir}</span>
            </div>
            <div>
              目录里还有 <b>{cleanupPrompt.previous.length}</b> 个之前导出的单台用料旧文件：
            </div>
            <div className="max-h-[220px] overflow-auto rounded border border-line bg-[#fafbfc] px-3 py-2 font-mono text-[11px] text-slate-500">
              {cleanupPrompt.previous.map((name) => (
                <div key={name} className="break-all">
                  {name}
                </div>
              ))}
            </div>
            <div>
              点「删除旧版本」只删这些本软件导出的单台用料 Excel（塔型改名、删卡或重复导出后留下的），你自己放进目录的其他文件不动。不想删就点「保留旧版本」。
            </div>
          </div>
        )}
      </Modal>
  )
}
