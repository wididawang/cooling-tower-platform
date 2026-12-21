import EmptyState from '@renderer/components/EmptyState'
import TowerCard from './TowerCard'
import type { TowerPageContext } from '../model/useTowerPage'

export default function TowerCardList({ vm }: { vm: TowerPageContext }): JSX.Element {
  const {
    cardColumns,
    categoryUndo,
    clearSearch,
    filtered,
    loading,
    setKind,
    setMissingCardId,
    setMissingOnly,
    setMissingScope,
    undoRow,
    visibleCards
  } = vm

  if (loading) {
    return <div className="py-10 text-center text-[12px] text-slate-400">正在读卡片…</div>
  }

  if (visibleCards.length === 0) {
    if (filtered) {
      return (
        <EmptyState
          title="没有找到匹配的卡片"
          description="换个关键词，或者把筛选切回「全部」再看看"
          action={
            <button
              type="button"
              className="btn"
              onClick={() => {
                clearSearch()
                setKind('all')
                setMissingOnly(false)
                setMissingCardId(null)
                setMissingScope(new Set())
              }}
            >
              清空搜索和筛选
            </button>
          }
        />
      )
    }
    return (
      <EmptyState
        title="还没有单台用料卡"
        description="点右上角「+ 新建塔型」建一张，然后把这套塔单台要用的板件、风机、填料、冷却器一行行填进去"
      />
    )
  }

  return (
    <div className={`flex items-start gap-3 ${undoRow !== null || categoryUndo !== null ? 'pb-16' : ''}`}>
      {cardColumns.map((columnCards, column) => (
        <div key={column} className="flex min-w-0 flex-1 flex-col gap-3">
          {columnCards.map((card) => (
            <TowerCard key={card.id} card={card} vm={vm} />
          ))}
        </div>
      ))}
    </div>
  )
}