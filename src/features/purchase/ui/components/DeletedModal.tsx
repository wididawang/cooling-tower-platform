import Modal from '@renderer/components/Modal'
import { askConfirm } from '@renderer/store/confirmStore'
import { formatDateTime } from '@renderer/utils/format'

import type { PurchasePageContext } from '../usePurchasePage'

export default function DeletedModal({ vm }: { vm: PurchasePageContext }) {
  const {
    clearingDeleted, deletedList, deletedOpen, listDeleted, purgeAllDeleted, purgeDeleted, restoreDeleted,
    setDeletedList, setDeletedOpen,
  } = vm

  return (
      <Modal
        open={deletedOpen}
        title={`最近删除（${deletedList.length}）`}
        width={640}
        onClose={() => setDeletedOpen(false)}
        footer={
          <button type="button" className="btn" onClick={() => setDeletedOpen(false)}>
            关闭
          </button>
        }
      >
        <div className="mb-2 flex items-start justify-between gap-3">
          <p className="text-[11px] text-slate-400">
            删除的记录保留 30 天，30 天后自动清掉；「彻底删除」立刻清掉，不能恢复。
          </p>
          <button
            type="button"
            className="shrink-0 text-[12px] text-[#b1352a] hover:underline disabled:cursor-not-allowed disabled:text-slate-300"
            disabled={deletedList.length === 0 || clearingDeleted}
            onClick={() => void purgeAllDeleted()}
          >
            {clearingDeleted ? '正在删除…' : '一键删除（全部）'}
          </button>
        </div>
        {deletedList.length === 0 ? (
          <p className="py-6 text-center text-[12px] text-slate-400">没有删除记录</p>
        ) : (
          <ul className="divide-y divide-line">
            {deletedList.map((entry) => (
              <li key={`${entry.kind}-${entry.id}`} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-[12px] text-slate-700">{entry.label}</div>
                  <div className="text-[11px] text-slate-400">
                    {entry.detail} · {formatDateTime(entry.deletedAt)}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    className="btn h-7 px-2 text-[12px]"
                    onClick={() => {
                      void (async () => {
                        await restoreDeleted(entry.kind, entry.id)
                        setDeletedList(await listDeleted())
                      })()
                    }}
                  >
                    恢复
                  </button>
                  <button
                    type="button"
                    className="text-[12px] text-red-500 hover:underline"
                    onClick={() => {
                      void (async () => {
                        const ok = await askConfirm({
                          title: '彻底删除',
                          description: `彻底删除「${entry.label}」？删了不能恢复。`,
                          confirmLabel: '彻底删除'
                        })
                        if (!ok) return
                        await purgeDeleted(entry.kind, entry.id)
                        setDeletedList(await listDeleted())
                      })()
                    }}
                  >
                    彻底删除
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Modal>
  )
}
