import type { TowerPageContext } from '../model/useTowerPage'
import { UNIT_OPTIONS } from '../model/towersUi'

export default function TowerToolbar({ vm }: { vm: TowerPageContext }): JSX.Element {
  const { cards, categoryOptions, exportAll, exportProgress, exportVisible, filtered, importFiles, openRecycle, setCreateOpen, shownRowCount, transfer, visibleCards, visibleProgress } = vm
  return (
    <>
      <datalist id="tower-unit-options">
        {UNIT_OPTIONS.map((item) => (
          <option key={item} value={item} />
        ))}
      </datalist>
      <datalist id="tower-category-options">
        {categoryOptions.map((item) => (
          <option key={item} value={item} />
        ))}
      </datalist>

      <div className="relative z-30 mb-2 flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-[12px] text-tertiary">
          {filtered ? `共 ${cards.length} 张 · 匹配 ${visibleCards.length} 张` : `共 ${cards.length} 张卡`}
          <span className="text-slate-300">·</span>
          <span title={filtered ? '当前筛出来的行数' : '全部单台用料行数'}>{shownRowCount} 项</span>
        </span>
        <button type="button" className="btn" disabled={transfer !== null} onClick={() => void importFiles()}>
          {transfer === 'import' ? '导入中…' : '导入 Excel'}
        </button>
        <button
          type="button"
          className="btn"
          disabled={transfer !== null || (filtered && visibleCards.length === 0)}
          onClick={() => void (filtered ? exportVisible() : exportAll())}
        >
          {transfer === 'all'
            ? exportProgress
              ? `导出中 ${exportProgress.done}/${exportProgress.total}`
              : '导出中…'
            : transfer === 'visible'
              ? visibleProgress
                ? `导出中 ${visibleProgress.done}/${visibleProgress.total}`
                : '导出中…'
              : filtered
                ? `导出当前 ${visibleCards.length} 张`
                : '全部导出'}
        </button>
        <button type="button" className="btn" onClick={() => void openRecycle()}>
          回收站
        </button>
        <button type="button" className="btn-primary" onClick={() => setCreateOpen(true)}>
          ＋ 新建塔型
        </button>
      </div>
    </>
  )
}
