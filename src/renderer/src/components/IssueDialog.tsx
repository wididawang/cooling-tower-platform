import { useState } from 'react'
import { router } from '@renderer/router'
import { routeLabel, useIssueStore } from '@renderer/store/issueStore'

const FOCUS_DELAYS = [0, 100, 300, 800] as const

function escapeAttr(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value)
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function flash(element: HTMLElement): void {
  const previousOutline = element.style.outline
  const previousOffset = element.style.outlineOffset
  element.style.outline = '3px solid #c0392b'
  element.style.outlineOffset = '3px'
  window.setTimeout(() => {
    element.style.outline = previousOutline
    element.style.outlineOffset = previousOffset
  }, 3200)
}

function focusElement(element: HTMLElement): void {
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  ) {
    element.focus({ preventScroll: true })
  }
}

/**
 * 跳到问题所在位置：路由切完后页面可能还没渲染，按几档延迟重试；
 * 找不到具体锚点时退回页面级锚点，至少让用户回到对应页面。
 */
function locateIssue(anchorId?: string): void {
  let done = false
  const find = (): HTMLElement | null => {
    const selector = anchorId ? `[data-issue-anchor="${escapeAttr(anchorId)}"]` : '[data-issue-anchor="page"]'
    return document.querySelector<HTMLElement>(selector)
  }

  for (const delay of FOCUS_DELAYS) {
    window.setTimeout(() => {
      if (done) return
      const element = find()
      if (!element) return
      done = true
      element.scrollIntoView({ behavior: 'smooth', block: 'center' })
      flash(element)
      focusElement(element)
    }, delay)
  }

  window.setTimeout(() => {
    if (done) return
    const page = document.querySelector<HTMLElement>('[data-issue-anchor="page"]')
    if (!page) return
    page.scrollIntoView({ behavior: 'smooth', block: 'start' })
    flash(page)
  }, 1000)
}

export default function IssueDialog(): JSX.Element | null {
  const current = useIssueStore((state) => state.items[0])
  const queueLength = useIssueStore((state) => state.items.length)
  const dismiss = useIssueStore((state) => state.dismiss)
  const [navigating, setNavigating] = useState(false)

  if (!current) return null

  const target = current.target
  const targetLabel = target?.label ?? (target ? routeLabel(target.path) : '')

  const go = async (): Promise<void> => {
    if (!target) {
      dismiss()
      return
    }
    setNavigating(true)
    dismiss()
    try {
      await router.navigate(target.path)
    } catch (error) {
      console.error('[问题定位] 页面跳转失败', error)
    }
    locateIssue(target.anchorId)
    setNavigating(false)
  }

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/45 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="issue-dialog-title"
        className="flex max-h-[86vh] w-[560px] max-w-[calc(100vw-48px)] flex-col overflow-hidden rounded-card border border-line bg-white shadow-pop"
      >
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#fef4f3] text-[19px] font-semibold text-[#b1352a]">
            !
          </span>
          <div className="min-w-0 flex-1">
            <div id="issue-dialog-title" className="text-[15px] font-semibold text-slate-800">
              {current.title}
            </div>
            {queueLength > 1 ? (
              <div className="mt-0.5 text-[11px] text-slate-400">
                处理完这条，还有 {queueLength - 1} 条问题会继续提醒
              </div>
            ) : null}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="whitespace-pre-wrap break-words text-[13px] leading-6 text-slate-700">{current.message}</div>
          {targetLabel ? (
            <div className="mt-3 rounded border border-line bg-[#f9fafb] px-3 py-2 text-[12px] text-slate-500">
              位置：{targetLabel}
              {target?.anchorId ? ' · 已定位到具体字段/记录' : ''}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-[#fafbfc] px-5 py-3">
          {target ? (
            <>
              <button type="button" className="btn" onClick={dismiss}>
                稍后处理
              </button>
              <button type="button" className="btn-primary" disabled={navigating} onClick={() => void go()}>
                {navigating ? '正在定位…' : '去处理'}
              </button>
            </>
          ) : (
            <button type="button" className="btn-primary" onClick={dismiss}>
              知道了
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
