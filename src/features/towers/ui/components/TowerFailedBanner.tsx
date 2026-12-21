import type { TowerPageContext } from '../model/useTowerPage'

export default function TowerFailedBanner({ vm }: { vm: TowerPageContext }): JSX.Element | null {
  const { failedExports, failedOpen, setFailedExports, setFailedOpen } = vm

  if (failedExports.length === 0) return null
  return (
        <div className="mb-2 overflow-hidden rounded-ctl border border-amber-200 bg-amber-50/70 text-[12px] text-amber-800">
          <div className="flex items-center gap-2 px-3 py-1.5">
            <span className="truncate">上次导出有 {failedExports.length} 个文件没写成</span>
            <button
              type="button"
              className="shrink-0 text-amber-800 underline decoration-amber-300 decoration-dotted underline-offset-2 hover:text-amber-900"
              onClick={() => setFailedOpen((prev) => !prev)}
            >
              {failedOpen ? '收起' : '看明细'}
            </button>
            <button
              type="button"
              className="ml-auto shrink-0 rounded px-1 text-[13px] leading-none text-amber-600 hover:bg-amber-100 hover:text-amber-800"
              title="不看了，关掉这条"
              onClick={() => {
                setFailedExports([])
                setFailedOpen(false)
              }}
            >
              ×
            </button>
          </div>
          {failedOpen && (
            <ul className="max-h-[150px] overflow-auto border-t border-amber-200/70 px-3 py-1.5">
              {failedExports.map((item) => (
                <li key={item.file} className="flex gap-2 py-0.5">
                  <span className="shrink-0 font-medium">{item.file}</span>
                  <span className="min-w-0 truncate text-amber-700/80">{item.reason || '没给出原因'}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
  )
}

