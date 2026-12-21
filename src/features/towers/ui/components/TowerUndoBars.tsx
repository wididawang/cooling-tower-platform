import type { TowerPageContext } from '../model/useTowerPage'

export default function TowerUndoBars({ vm }: { vm: TowerPageContext }): JSX.Element | null {
  const { categoryUndo, undoCategoryOrder, undoDelete, undoRow, undoingDelete } = vm

  if (undoRow === null && categoryUndo === null) return null
  return (
        <div className="pointer-events-none fixed bottom-4 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-[560px] -translate-x-1/2 flex-col gap-2">
          {undoRow !== null && (
            <div className="pointer-events-auto flex items-center gap-2 rounded-card border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800 shadow-[0_8px_28px_rgba(15,23,42,0.16)]">
              <span className="truncate">
                已删除 {undoRow.towerModel} · {undoRow.row.category} {undoRow.row.spec}
              </span>
              <button
                type="button"
                disabled={undoingDelete}
                className="ml-auto shrink-0 rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px] text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                onClick={() => void undoDelete()}
              >
                {undoingDelete ? '撤销中…' : '撤销'}
              </button>
            </div>
          )}
          {categoryUndo !== null && (
            <div className="pointer-events-auto flex items-center gap-2 rounded-card border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800 shadow-[0_8px_28px_rgba(15,23,42,0.16)]">
              <span className="truncate">已调整 {categoryUndo.towerModel} 的分类顺序</span>
              <button
                type="button"
                className="ml-auto shrink-0 rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px] text-amber-800 hover:bg-amber-100"
                onClick={() => void undoCategoryOrder()}
              >
                撤销
              </button>
            </div>
          )}
        </div>
  )
}

