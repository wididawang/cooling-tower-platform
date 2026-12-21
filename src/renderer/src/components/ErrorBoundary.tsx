import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { reportIssue } from '@renderer/store/issueStore'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

/**
 * 页面级兜底：某个页面组件抛错时只坏这一页，左边导航还能点、能切去别的页面，
 * 不再整棵树卸载变白屏。切路由时由外面用 key 重置。
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[页面崩溃]', error, info.componentStack)
    reportIssue({
      title: '这个页面出错了',
      message: error.message || String(error),
      target: { path: '/', label: '仪表盘' }
    })
  }

  render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="text-[15px] font-semibold text-slate-800">这个页面出错了</div>
        <div className="max-w-[560px] break-all rounded bg-[#fdf3f2] px-3 py-2 text-[12px] text-[#b1352a]">
          {error.message || String(error)}
        </div>
        <div className="text-[12px] text-slate-500">
          先点左边别的页面继续用；这个页面刷新后一般能恢复。数据都在本地库里，不会因为这个丢。
        </div>
        <button type="button" className="btn-primary" onClick={() => window.location.reload()}>
          重新加载页面
        </button>
      </div>
    )
  }
}
