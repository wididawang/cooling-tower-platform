import { useEffect, useRef, useState } from 'react'
import type { AnalysisProgress } from '@shared/types'

/**
 * 合同 / 技术方案识别进度：主进程逐文件、逐阶段推事件，这层只负责显示。
 * 放在 App 根上，采购页拖文件和项目台账拖合同都能看到同一套进度，不用每页各写一份。
 */
export default function AnalysisProgressDialog(): JSX.Element | null {
  const [progress, setProgress] = useState<AnalysisProgress | null>(null)
  const hideTimer = useRef<number | null>(null)

  useEffect(() => {
    const off = window.api.purchase.onAnalyzeProgress((next) => {
      if (hideTimer.current !== null) {
        window.clearTimeout(hideTimer.current)
        hideTimer.current = null
      }
      setProgress(next)
      if (next.percent >= 100) {
        hideTimer.current = window.setTimeout(() => {
          setProgress(null)
          hideTimer.current = null
        }, 500)
      }
    })
    return () => {
      off()
      if (hideTimer.current !== null) window.clearTimeout(hideTimer.current)
    }
  }, [])

  if (!progress) return null

  const percent = Math.max(0, Math.min(100, Math.round(progress.percent)))
  const meta =
    progress.fileName && progress.total && progress.total > 1
      ? `第 ${progress.index ?? 1}/${progress.total} 份 · ${progress.fileName}`
      : progress.fileName

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/35 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="正在识别合同或技术方案"
        className="w-[460px] rounded-card border border-line bg-white p-5 shadow-pop"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#eef4fb]">
            {percent >= 100 ? (
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" className="text-[#2f7d4a]">
                <path d="M3 8.5l3 3 7-7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" className="animate-spin text-brand">
                <path d="M8 1.8a6.2 6.2 0 1 1-4.9 2.3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[14px] font-semibold text-slate-800">
                {percent >= 100 ? '识别完成' : '正在识别文件'}
              </span>
              <span className="text-[12px] tabular-nums text-slate-500">{percent}%</span>
            </div>
            <div className="mt-1 truncate text-[12px] text-slate-500">{progress.label}</div>
            {meta ? <div className="mt-0.5 truncate text-[11px] text-slate-400">{meta}</div> : null}
          </div>
        </div>

        <div
          className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${
              percent >= 100 ? 'bg-[#2f7d4a]' : 'bg-brand'
            }`}
            style={{ width: `${percent}%` }}
          />
        </div>

        <div className="mt-3 text-[11px] leading-5 text-slate-400">
          识别期间请勿关闭窗口；原文件不会上传，只有勾选「在线识别」时才把本机抽出的文字发给在线模型。
        </div>
      </div>
    </div>
  )
}
