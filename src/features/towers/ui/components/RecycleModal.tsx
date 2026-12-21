import Modal from '@renderer/components/Modal'
import { formatDateTime } from '@renderer/utils/format'
import type { TowerPageContext } from '../model/useTowerPage'

export default function RecycleModal({ vm }: { vm: TowerPageContext }): JSX.Element {
  const { busy, deletedCards, purgeCard, purgeConfirmId, recycleOpen, restoreCard, setRecycleOpen } = vm

  return (
      <Modal
        open={recycleOpen}
        title="回收站"
        width={560}
        onClose={() => setRecycleOpen(false)}
        footer={
          <button
            type="button"
            className="rounded border border-line px-3 py-1.5 text-[12px] text-slate-600 hover:bg-slate-50"
            onClick={() => setRecycleOpen(false)}
          >
            关闭
          </button>
        }
      >
        {deletedCards.length === 0 ? (
          <p className="py-6 text-center text-[12px] text-slate-400">回收站是空的。删掉的卡片会在这里留 30 天。</p>
        ) : (
          <div className="max-h-[420px] overflow-auto">
            <table className="w-full text-[12px]">
              <thead className="text-[11px] text-slate-400">
                <tr className="border-b border-slate-200">
                  <th className="py-1 text-left font-normal">塔型</th>
                  <th className="py-1 text-right font-normal">行数</th>
                  <th className="py-1 text-left font-normal">删除时间</th>
                  <th className="py-1 text-right font-normal">操作</th>
                </tr>
              </thead>
              <tbody>
                {deletedCards.map((item) => (
                  <tr key={item.id} className="border-b border-slate-100">
                    <td className="py-1.5 text-slate-700">{item.towerModel}</td>
                    <td className="py-1.5 text-right text-slate-500">{item.itemCount}</td>
                    <td className="py-1.5 text-slate-500">{formatDateTime(item.deletedAt)}</td>
                    <td className="py-1.5 text-right">
                      <button
                        type="button"
                        disabled={busy}
                        className="text-brand hover:underline disabled:opacity-50"
                        onClick={() => void restoreCard(item)}
                      >
                        恢复
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className={
                          purgeConfirmId === item.id
                            ? 'ml-3 font-medium text-red-600 hover:underline disabled:opacity-50'
                            : 'ml-3 text-slate-400 hover:text-red-500 disabled:opacity-50'
                        }
                        title="彻底删除后不可恢复，卡里的用料也一起删掉"
                        onClick={() => void purgeCard(item)}
                      >
                        {purgeConfirmId === item.id ? '再点一次彻底删除' : '彻底删除'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
  )
}
