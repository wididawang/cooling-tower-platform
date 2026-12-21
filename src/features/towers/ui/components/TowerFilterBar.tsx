import type { TowerPageContext } from '../model/useTowerPage'

export default function TowerFilterBar({ vm }: { vm: TowerPageContext }): JSX.Element {
  const { clearSearch, collapsed, exportDir, exportLabel, keyword, kind, missingOnly, missingTotal, openExportDir, pickDir, setAllCollapsed, setKeyword, setKind, toggleMissing, transfer, visibleCards } = vm

  return (
      <div className="sticky top-0 z-20 -mx-1 mb-2 bg-[#f4f6f9]/95 px-1 pb-1 pt-1 backdrop-blur-sm before:pointer-events-none before:absolute before:-top-5 before:left-0 before:right-0 before:h-5 before:bg-[#f4f6f9] before:content-['']">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-[240px]">
            <input
              value={keyword}
              placeholder="搜塔型 / 卡片名"
              title="按卡片名（塔型）匹配；多个词用空格隔开，要同时对得上"
              className="input h-8 w-full pr-7"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  clearSearch()
                }
              }}
            />
            {keyword !== '' && (
              <button
                type="button"
                aria-label="清空搜索"
                className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-[13px] text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                onClick={clearSearch}
              >
                ×
              </button>
            )}
          </div>
          <div className="flex overflow-hidden rounded-ctl border border-line bg-white text-[12px]">
            {(
              [
                ['all', '全部'],
                ['closed', '闭式'],
                ['open', '开式']
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`px-3 py-[7px] transition-colors ${
                  kind === value ? 'bg-brand text-white' : 'text-slate-600 hover:bg-brand-50 hover:text-brand'
                }`}
                onClick={() => setKind(value)}
              >
                {label}
              </button>
            ))}
          </div>
          {(missingTotal > 0 || missingOnly) && (
            <button
              type="button"
              className={`rounded-full border px-2 py-[3px] text-[11px] transition-colors ${
                missingOnly
                  ? 'border-amber-300 bg-amber-50 text-amber-700'
                  : 'border-line bg-white text-slate-500 hover:border-amber-300 hover:text-amber-700'
              }`}
              onClick={toggleMissing}
            >
              {missingOnly ? '退出缺数量' : `缺数量 ${missingTotal}`}
            </button>
          )}
          <div className="ml-auto flex items-center gap-1.5 text-[11px] text-slate-500">
            <button
              type="button"
              className="flex max-w-[190px] items-center gap-1 truncate rounded bg-slate-100 px-2 py-1 hover:bg-slate-200/70 disabled:hover:bg-slate-100"
              title={exportDir ? `${exportDir}\n点一下在资源管理器里打开这个保存文件夹` : '还没读到保存目录'}
              disabled={!exportDir}
              onClick={() => void openExportDir()}
            >
              <span className="shrink-0 text-slate-400">保存到</span>
              <span className="truncate">{exportLabel || '读取中…'}</span>
              <span className="shrink-0 text-slate-400">↗</span>
            </button>
            <button
              type="button"
              className="rounded px-1.5 py-0.5 text-slate-500 hover:bg-white hover:text-brand disabled:cursor-not-allowed disabled:opacity-40"
              disabled={transfer !== null}
              onClick={() => void pickDir()}
            >
              {transfer === 'dir' ? '选择中…' : '改目录'}
            </button>
          </div>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-3 text-[10px] text-slate-400">
          <span title="每个分类第一行前的 ⠿ 可以按住拖动，整组会一起换位置">⠿ 按住分类首行可拖动排序</span>
          <span title="点卡片任意空白处开合，同一时间只留一张详细开着">点空白开合 · 一次一张</span>
          {visibleCards.length > 0 && (
            <>
              <span className="h-px w-px" />
              <button
                type="button"
                className="hover:text-brand disabled:cursor-not-allowed disabled:opacity-40"
                disabled={visibleCards.every((card) => collapsed.has(card.id))}
                onClick={() => void setAllCollapsed(false)}
              >
                全部收起
              </button>
              <button
                type="button"
                className="hover:text-brand disabled:cursor-not-allowed disabled:opacity-40"
                disabled={visibleCards.every((card) => !collapsed.has(card.id))}
                onClick={() => void setAllCollapsed(true)}
              >
                全部展开
              </button>
            </>
          )}
        </div>
      </div>
  )
}
