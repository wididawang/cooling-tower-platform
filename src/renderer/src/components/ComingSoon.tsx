interface ComingSoonProps {
  title: string
  summary: string
  bullets: readonly string[]
}

/** 还没开发的页面统一用这张「在路上」卡：说明这一块将来干什么，不摆一张空白页 */
export default function ComingSoon({ title, summary, bullets }: ComingSoonProps): JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="page-title">{title}</h1>
      <div className="card flex flex-col items-center px-6 py-12">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-50">
          <svg width="30" height="30" viewBox="0 0 30 30" fill="none" className="text-brand/70">
            <rect x="4" y="5" width="9" height="9" rx="1.6" stroke="currentColor" strokeWidth="1.4" />
            <rect x="17" y="5" width="9" height="9" rx="1.6" stroke="currentColor" strokeWidth="1.4" />
            <rect x="4" y="18" width="9" height="7" rx="1.6" stroke="currentColor" strokeWidth="1.4" />
            <rect x="17" y="18" width="9" height="7" rx="1.6" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </div>
        <span className="pill mt-3 bg-[#fdf3e3] text-[#a4670f]">待开发</span>
        <div className="mt-2.5 max-w-[560px] text-center text-[13px] leading-6 text-slate-600">{summary}</div>
        <ul className="mt-4 space-y-2 text-left">
          {bullets.map((item) => (
            <li key={item} className="flex items-start gap-2 text-[12px] leading-5 text-slate-500">
              <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-slate-300" />
              {item}
            </li>
          ))}
        </ul>
        <div className="mt-6 border-t border-line pt-3 text-[12px] text-slate-400">
          这块还没排期；现在先用「项目台账 → 单台用料 → 采购清单」这条链路。
        </div>
      </div>
    </div>
  )
}
