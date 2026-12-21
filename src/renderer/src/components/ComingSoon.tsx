import { useNavigate } from 'react-router-dom'

interface ComingSoonProps {
  title: string
  summary: string
  bullets: readonly string[]
  /** 开始开发/使用前需要先准备好的数据或资料 */
  needs: readonly string[]
  /** 当前版本可走的替代业务入口 */
  nextTo: string
  nextLabel: string
}

/**
 * 规划中模块说明页：明确“尚未开放”、说明需要的数据和现有替代路径，
 * 不放假按钮、不读写任何业务数据。
 */
export default function ComingSoon({ title, summary, bullets, needs, nextTo, nextLabel }: ComingSoonProps): JSX.Element {
  const navigate = useNavigate()

  return (
    <div className="space-y-4">
      <div>
        <div className="section-label">ROADMAP MODULE</div>
        <h1 className="page-title mt-1">{title}</h1>
      </div>

      <div className="tech-panel flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/70 pb-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="chip chip-warn">规划中 · 尚未开放</span>
              <span className="chip chip-muted">当前版本不读取也不写入数据</span>
            </div>
            <div className="mt-2 max-w-[720px] text-[13px] leading-6 text-slate-600">{summary}</div>
          </div>
          <button type="button" className="btn" onClick={() => navigate('/help')}>
            查看路线图与说明
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-ctl border border-line bg-[#0c1f31] p-4">
            <div className="text-[13px] font-semibold text-slate-800">这部分计划解决什么</div>
            <ul className="mt-2 space-y-2">
              {bullets.map((item) => (
                <li key={item} className="flex items-start gap-2 text-[12px] leading-5 text-slate-500">
                  <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-brand/70" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-ctl border border-line bg-[#0c1f31] p-4">
            <div className="text-[13px] font-semibold text-slate-800">开始前需要准备的数据</div>
            <ul className="mt-2 space-y-2">
              {needs.map((item) => (
                <li key={item} className="flex items-start gap-2 text-[12px] leading-5 text-slate-500">
                  <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-[#f2b84b]" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3 border-t border-line/70 pt-2 text-[11px] leading-5 text-slate-400">
              该模块还没有正式排期；先把前置数据在现有模块里维护完整，后续开放时才能直接衔接。
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-ctl border border-[rgba(53,208,223,0.25)] bg-[rgba(53,208,223,0.06)] px-4 py-3">
          <div className="text-[12px] leading-5 text-slate-600">
            现在先用现有链路继续处理：
            <span className="font-medium text-slate-800">{nextLabel}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary" onClick={() => navigate(nextTo)}>
              {nextLabel}
            </button>
            <button type="button" className="btn" onClick={() => navigate('/')}>
              返回首页
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}